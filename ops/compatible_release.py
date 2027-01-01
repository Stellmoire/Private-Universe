"""Conservative compatible-runtime release evidence and transaction.

Only an operator-reviewed exact release with unchanged backend and
dependencies is eligible. No schema migration, data restoration, auto deploy
or remote executable selection. Trusted host adapter owns Docker and smoke
operations; this module owns lock, durable phases and failure ordering.
"""
from contextlib import contextmanager
import copy
import fcntl
import hashlib
import os
import re
from pathlib import Path
import stat
import subprocess
import tempfile

if __package__:
    from . import capture_point, offsite, recover_once, release_gate, release_evidence, release_approval, release_schema_probe, migration_intent, restore_snapshot
else:
    import capture_point
    import offsite
    import recover_once
    import release_gate
    import release_evidence
    import release_approval
    import release_schema_probe
    import migration_intent
    import restore_snapshot

need = offsite.need
SHA = capture_point.SHA
DIGEST = capture_point.DIGEST

# Fixed diagnostics only. Never persist arbitrary exception text, URLs, paths,
# command arguments or runtime configuration.
HOLD_CODES = frozenset({
    "REMOTE_MAIN_UNAVAILABLE", "REMOTE_MAIN_MISMATCH",
    "REMOTE_REVIEW_UNAVAILABLE", "REMOTE_REVIEW_MISMATCH",
    "RELEASE_CI_TIMEOUT", "RELEASE_ARTIFACT_TIMEOUT", "RELEASE_IMAGE_TIMEOUT",
    "RELEASE_PROXY_TIMEOUT", "RELEASE_OLD_TIMEOUT",
    "OLD_SHELL_MISMATCH", "NEW_SHELL_MISMATCH",
    "CANDIDATE_CONFIG", "CANDIDATE_HEALTH", "CANDIDATE_AUTH",
    "CANDIDATE_PILOT", "CANDIDATE_PROXY", "OPERATOR_HOLD",
    "PROOF_OR_CAPTURE_FAILED", "COMMAND_TIMEOUT", "IO_ERROR",
    "RELEASE_INTERRUPTED", "SERVER_MUTATION_HOLD",
})


class ReleaseHold(ValueError):
    def __init__(self, code):
        if code not in HOLD_CODES:
            code = "OPERATOR_HOLD"
        self.code = code
        super().__init__(code)


def failure_code(exc):
    if isinstance(exc, ReleaseHold):
        return exc.code if exc.code in HOLD_CODES else "OPERATOR_HOLD"
    if isinstance(exc, (TimeoutError, subprocess.TimeoutExpired)):
        return "COMMAND_TIMEOUT"
    if isinstance(exc, OSError):
        return "IO_ERROR"
    if isinstance(exc, (KeyboardInterrupt, SystemExit)):
        return "RELEASE_INTERRUPTED"
    return "OPERATOR_HOLD"

# The Dockerfile copies only these runtime paths. Do not silently include new
# asset types, workflow changes, dependency changes or unknown operations.
ASSETS = frozenset({"public/app.js", "public/style.css", "public/index.html",
                    "public/entry-art.js"})
PRIVATE_OPS = frozenset({
    "ops/systemd/velour-delivery.service",
    "ops/systemd/velour-delivery.timer",
    "ops/systemd/README.md",
    "ops/README.md", "ops/capture_host.py", "ops/capture_point.py",
    "ops/offsite.py", "ops/recover_once.py", "ops/recovery_units.py",
    "ops/release_evidence.py", "ops/release_gate.py", "ops/restore_snapshot.py",
    "ops/compatible_release.py", "ops/compatible_host.py", "ops/release_approval.py",
    "ops/release_schema_probe.py",
    "ops/migration_intent.py", "ops/server_host.py",
    "ops/release_operator.py", "ops/server_rehearsal.py", "ops/rootless_rehearsal.py",
    "ops/release_ci_host.py",
    "ops/telegram_archive.py",
    "ops/telegram_archive_queue.py",
    "ops/telegram_archive_catalog.py",
    "ops/telegram_archive_recurring.py",
    "ops/telegram_archive_units.py",
    "ops/telegram_handoff.py",
    "ops/telegram_handoff_operator.py",
    "ops/telegram_handoff_route.py",
    "ops/telegram_handoff_entry.py",
})


def runtime_tree(repo,revision):
    need(isinstance(revision,str) and SHA.fullmatch(revision),"Exact runtime revision required")
    raw=release_gate.git(str(repo),"ls-tree","-r","-z",revision,"--",
                         "server","package.json","package-lock.json","Dockerfile",".dockerignore")
    need(raw,"Missing runtime tree")
    return raw


def compatible_plan(repo, live, target):
    """Additional narrow eligibility proof, not a replacement for release_gate."""
    plan = release_gate.plan(str(repo), live, target)
    changed = set(plan["paths"])
    need(live != target and bool(changed & ASSETS), "No compatible UI release")
    need(all(p in ASSETS or p in PRIVATE_OPS or p == ".gitignore"
             or p.startswith(("docs/", "test/")) for p in changed),
         "Runtime or unreviewed path changed")
    old, new = runtime_tree(repo,live), runtime_tree(repo,target)
    need(old == new, "Backend or build contract changed")
    return {"live":live, "target":target, "paths":sorted(changed),
            "unchanged_runtime_tree_sha256":hashlib.sha256(old).hexdigest(),
            "risk":plan["risk"], "migration_allowed":False,
            "deploy_authorized":False}



def review_identity(value):
    need(isinstance(value,dict) and set(value)=={"pr","merge","main","main_ci_run","workflow_id"}
         and all(type(value[k]) is int and value[k]>0 for k in ("pr","main_ci_run","workflow_id"))
         and all(isinstance(value[k],str) and SHA.fullmatch(value[k]) for k in ("merge","main")),
         "Exact reviewed UI identity required")
    return dict(value)


def reviewed_ui_plan(repo,live,target,review):
    """A distinct reviewed projection, never a substitute for main/server approval."""
    review=review_identity(review)
    git=lambda *args:release_gate.git(str(repo),*args)
    main,merge=review["main"],review["merge"]
    need(all(isinstance(x,str) and SHA.fullmatch(x) for x in (live,target))
         and len({live,target,main,merge})==4,"Distinct exact review identities required")
    for sha in (live,target,main,merge):
        need(git("rev-parse",sha+"^{commit}").decode().strip()==sha,"Commit identity mismatch")
    need(git("rev-parse","origin/main").decode().strip()==main,"Reviewed main changed")
    git("merge-base","--is-ancestor",live,main)
    # The distinct runtime revision must remain an ancestor of future main
    # releases; never disguise a projection as the newer full main image.
    git("merge-base","--is-ancestor",target,main)
    need(git("show","-s","--format=%P",target).decode().split()==[live]
         and git("show","-s","--format=%P",merge).decode().split()==[live,target],
         "Review does not test the exact live base and candidate")
    tree=git("rev-parse",target+"^{tree}").decode().strip()
    need(git("rev-parse",merge+"^{tree}").decode().strip()==tree,"Tested merge tree differs")
    changed=sorted(p.decode("utf-8","strict") for p in
        git("diff","--no-renames","--name-only","-z",live,target).split(b"\0") if p)
    need(bool(set(changed)&ASSETS)
         and all(p in ASSETS or p.startswith(("docs/worklog/","test/")) for p in changed),
         "Only reviewed public assets and neutral review evidence allowed")
    def runtime(sha):
        raw=git("ls-tree","-r","-z",sha,"--","server",*sorted(release_gate.BUILD))
        rows=[row for row in raw.split(b"\0") if row]
        need(rows and all(row.startswith(b"100644 blob ") for row in rows),
             "Unexpected backend/build inventory")
        names={row.split(b"\t",1)[1].decode() for row in rows}
        need(len(names)==len(rows) and (release_gate.BUILD|{"server/main.mjs"})<=names
             and all(p in release_gate.BUILD or release_gate.SERVER.fullmatch(p) for p in names),
             "Unknown or missing backend/build input")
        return raw
    old=runtime(live)
    need(old==runtime(target),"Backend or build contract changed")
    def public(sha):
        raw=git("ls-tree","-r","-z",sha,"--","public")
        rows=[row for row in raw.split(b"\0") if row]
        need(len(rows)==len(ASSETS) and all(row.startswith(b"100644 blob ") for row in rows)
             and {row.split(b"\t",1)[1].decode() for row in rows}==ASSETS,
             "Unexpected public inventory")
        return raw
    public(live)
    need(public(target)==public(main),"Candidate UI is not exact current-main UI")
    workflow=git("ls-tree",target,"--",".github/workflows/ci.yml").decode().strip()
    need(workflow.startswith("100644 blob ") and
         workflow==git("ls-tree",live,"--",".github/workflows/ci.yml").decode().strip(),
         "Reviewed CI workflow changed")
    return {"live":live,"target":target,"paths":changed,"risk":release_gate.classify(changed),
            "unchanged_runtime_tree_sha256":hashlib.sha256(old).hexdigest(),
            "review_ui":{**review,"tree":tree,"workflow_blob":workflow.split()[2]},
            "migration_allowed":False,"deploy_authorized":False}


def locked_reviewed_ui_release(adapter, backup_root, lock_path, *,
                              live,target,old_id,expected_image,approve_target,
                              publish_and_verify,approval_check,schema_check,uid=0):
    """Legacy UI projection uses fresh independent recovery, never a ledger bypass."""
    need(all(callable(x) for x in (publish_and_verify,approval_check,schema_check)),
         "Reviewed UI requires protected approval, schema and fresh recovery")
    return _locked_release(adapter,backup_root,lock_path,live=live,target=target,
        old_id=old_id,expected_image=expected_image,approve_target=approve_target,
        publish_and_verify=publish_and_verify,recent=None,uid=uid,
        approval_check=approval_check,schema_check=schema_check,reviewed_ui=True)


def locked_release(adapter, backup_root, lock_path, *,
                   live, target, old_id, expected_image, approve_target,
                   publish_and_verify, uid=0, approval_check=None, schema_check=None):
    """Existing conservative path: always fresh quiesced proof."""
    need(callable(publish_and_verify), "Fresh proof provider required")
    return _locked_release(adapter, backup_root, lock_path, live=live, target=target,
                           old_id=old_id, expected_image=expected_image,
                           approve_target=approve_target, publish_and_verify=publish_and_verify,
                           recent=None, uid=uid, approval_check=approval_check, schema_check=schema_check)


def locked_presentation_release(adapter, backup_root, lock_path, *,
                                live, target, old_id, expected_image, approve_target,
                                capture_name, export, acks, signers, reader_uid,
                                attest_schema_epoch, uid=0, approval_check=None,
                                schema_check=None, compatible_ui=False,
                                host_epoch=False, describe_only=False):
    """Source-only presentation tier; no CLI or host installation in this slice.

    Trusted local adapter must independently attest current schema/storage
    epoch in both running and stopped states. No network/user callback or
    caller-provided unverified epoch is an authority. No fallback from this
    entry point to a less restrictive path; missing evidence is HOLD.
    """
    need(callable(attest_schema_epoch), "Trusted schema epoch attestation required")
    # The approved path must use both gates, never only one. The existing
    # explicitly supervised legacy path is separate and not a fallback.
    need((approval_check is None and schema_check is None)
         or (callable(approval_check) and callable(schema_check)),
         "Approved presentation requires both approval and schema gates")
    need(type(compatible_ui) is bool,"Invalid recent compatibility mode")
    need(type(host_epoch) is bool and type(describe_only) is bool and
         (not host_epoch or callable(approval_check)) and (not describe_only or host_epoch),
         'Protected host recent release required')
    if compatible_ui:
        need(callable(approval_check) and callable(schema_check),
             "Compatible UI requires protected approval and paired schema checks")
        pair_check=schema_check
        def schema_check():
            reports=pair_check()
            need(isinstance(reports,tuple) and len(reports)==2,
                 "Old and target schema observations required")
            old,new=(release_schema_probe.noop(report) for report in reports)
            need(old==new,"Old and target schema observations differ")
            return new
    epoch_binding = None
    if approval_check is not None:
        probe = schema_check
        def schema_check():
            report = release_schema_probe.noop(probe())
            need(epoch_binding is not None and
                 release_approval.digest(report) == epoch_binding["schema_plan_sha256"],
                 "Quiesced schema differs from attested recovery epoch")
            return report
    def recent(*, running, journal_not_before_ns, active=None):
        nonlocal epoch_binding
        epoch = (attest_schema_epoch(running=running,active=active) if host_epoch else
                 attest_schema_epoch(running=running))
        # Protected approval must bind the complete trusted observation, not
        # only a caller-provided date. The legacy supervised API stays separate.
        binding = None
        if approval_check is not None:
            binding = release_evidence.presentation_epoch(
                epoch, live=live, old_id=old_id, capture_name=capture_name)
            if running:
                epoch_binding = binding
            else:
                need(binding == epoch_binding, "Schema/storage epoch observation changed")
            epoch = binding["schema_not_before"]
        proof = release_evidence.verify_recent_capture(
            backup_root, capture_name, export, acks, signers, reader_uid,
            expected_revision=live, expected_container=old_id,
            schema_not_before=epoch, journal_not_before_ns=journal_not_before_ns, uid=uid,
            epoch_binding=binding)
        if binding is None:
            return proof
        need(proof["snapshot_id"] == binding["snapshot_id"] and
             proof["capture_evidence_sha256"] == binding["capture_evidence_sha256"] and
             release_approval.hex_digest(proof.get("capture_epoch_sha256")),
             "Signed recovery differs from attested capture")
        return {**proof, "epoch_binding": binding}
    return _locked_release(adapter, backup_root, lock_path, live=live, target=target,
                           old_id=old_id, expected_image=expected_image,
                           approve_target=approve_target, publish_and_verify=None,
                           recent=recent, uid=uid, approval_check=approval_check,
                           schema_check=schema_check, recent_compatible_ui=compatible_ui,
                           recent_host=host_epoch, describe_recent=describe_only)


def locked_server_release(adapter, backup_root, lock_path, *,
                          live, target, old_id, expected_image, approve_target,
                          expected_plan, expected_counts, publish_and_verify,
                          verify_recovery, approval_check, uid=0):
    """Internal server transaction, not a host CLI or deployment grant.

    A separately reviewed local adapter must attest candidate provenance and
    tested schema/runtime compatibility; the actual protected approval must
    bind the entire context passed to approval_check. Recovery must be freshly
    and independently verified, not a caller-generated receipt.
    """
    need(all(callable(x) for x in (publish_and_verify, verify_recovery, approval_check,
                                  adapter.server_preflight, adapter.server_evidence,
                                  adapter.schema_plan, adapter.advance_schema,
                                  adapter.hold_after_mutation)),
         "Complete trusted server release adapter required")
    expected_plan = copy.deepcopy(migration_intent.plan_report(expected_plan))
    need(isinstance(expected_counts, tuple) and len(expected_counts)==2
         and all(type(n) is int and 0<=n<=64 for n in expected_counts)
         and sum(expected_counts)>0
         and (expected_plan["decision"] == "pending" and
              expected_counts == (len(expected_plan["pending"]), 0)
              or expected_plan["decision"] == "reconciliation-required" and
              expected_counts[1] == len(expected_plan["reconciliation"])),
         "Explicit schema-changing plan required")
    return _locked_release(adapter, backup_root, lock_path, live=live, target=target,
                           old_id=old_id, expected_image=expected_image,
                           approve_target=approve_target, publish_and_verify=publish_and_verify,
                           recent=None, uid=uid, approval_check=approval_check,
                           server=(expected_plan, expected_counts, verify_recovery))


def locked_server_noop_release(adapter, backup_root, lock_path, *,
                          live, target, old_id, expected_image, approve_target,
                          expected_plan, expected_counts, publish_and_verify,
                          verify_recovery, approval_check, uid=0):
    """Separate signed compatible server route. No migration executor.

    The host must provide independently verified exact-image compatibility,
    including post-write old-runtime ACL and data compatibility. Keep fresh
    recovery for this first source slice; a recent epoch policy is separate.
    """
    need(all(callable(x) for x in (publish_and_verify, verify_recovery, approval_check,
                                  adapter.server_preflight, adapter.server_evidence,
                                  adapter.schema_plan)),
         "Complete trusted server no-op adapter required")
    expected_plan=copy.deepcopy(release_schema_probe.noop(expected_plan))
    need(type(expected_counts) is tuple and len(expected_counts)==2
         and all(type(n) is int and n==0 for n in expected_counts),
         "No-op requires zero migration counts")
    return _locked_release(adapter,backup_root,lock_path,live=live,target=target,
        old_id=old_id,expected_image=expected_image,approve_target=approve_target,
        publish_and_verify=publish_and_verify,recent=None,uid=uid,approval_check=approval_check,
        server=(expected_plan,expected_counts,verify_recovery),server_noop=True)


def locked_server_queued_noop_release(adapter, backup_root, lock_path, *,
                          live, target, old_id, expected_image, approve_target,
                          expected_plan, expected_counts, capture_name, export, acks,
                          signers, reader_uid, reader_gid, attest_schema_epoch,
                          approval_check, uid=0, describe_only=False):
    """Internal reversible no-op server route; never a host or deploy grant.

    The reviewed adapter must verify the exact signed reversible server
    rehearsal (including old-runtime post-write compatibility), not a
    forward-only rehearsal. The trusted observer supplies current epoch
    evidence, not request-controlled dates or hashes.
    """
    need(all(callable(x) for x in (approval_check,attest_schema_epoch,
         adapter.server_preflight,adapter.server_evidence,adapter.schema_plan)),
         "Complete trusted queued server adapter required")
    expected_plan=copy.deepcopy(release_schema_probe.noop(expected_plan))
    need(type(expected_counts) is tuple and len(expected_counts)==2
         and all(type(n) is int and n==0 for n in expected_counts),
         "Queued server requires zero migration counts")
    need(type(reader_gid) is int and reader_gid>=0,"Invalid encrypted queue reader group")
    need(type(describe_only) is bool,"Invalid queued server description mode")
    def prior(*,running,journal_not_before_ns,active=None):
        binding=release_evidence.presentation_epoch(
            attest_schema_epoch(running=running,active=active),
            live=live,old_id=old_id,capture_name=capture_name)
        need(binding["schema_plan_sha256"]==release_approval.digest(expected_plan),
             "Recent recovery epoch differs from approved no-op schema")
        proof=release_evidence.verify_recent_capture(
            backup_root,capture_name,export,acks,signers,reader_uid,
            expected_revision=live,expected_container=old_id,
            schema_not_before=binding["schema_not_before"],
            journal_not_before_ns=journal_not_before_ns,uid=uid,epoch_binding=binding)
        need(proof["snapshot_id"]==binding["snapshot_id"]
             and proof["capture_evidence_sha256"]==binding["capture_evidence_sha256"]
             and release_approval.hex_digest(proof.get("capture_epoch_sha256"))
             and proof.get("independent_restore_verified") is True
             and proof.get("deploy_authorized") is False,
             "Signed recovery differs from reviewed epoch")
        return {**proof,"epoch_binding":binding}
    return _locked_release(adapter,backup_root,lock_path,live=live,target=target,
        old_id=old_id,expected_image=expected_image,approve_target=approve_target,
        publish_and_verify=None,recent=None,uid=uid,approval_check=approval_check,
        server=(expected_plan,expected_counts,None),server_noop=True,
        queued_server=(prior,export,reader_gid),describe_recent=describe_only)


def locked_server_forward_noop_release(adapter, backup_root, lock_path, *,
                          live, target, old_id, expected_image, approve_target,
                          expected_plan, expected_counts, publish_and_verify,
                          verify_recovery, approval_check, uid=0):
    """No migration, but old runtime is not safe after candidate writes.

    A distinct exact signed forward-only rehearsal and approval are required.
    Fresh recovery is mandatory. Before switch intent the old runtime can be
    resumed. After durable switch intent a lost start response is ambiguous:
    contain both exact containers and keep all data, never resume old.
    """
    need(all(callable(x) for x in (publish_and_verify, verify_recovery, approval_check,
                                  adapter.server_preflight, adapter.server_evidence,
                                  adapter.schema_plan, adapter.hold_after_mutation)),
         "Complete trusted forward-only server adapter required")
    expected_plan=copy.deepcopy(release_schema_probe.noop(expected_plan))
    need(type(expected_counts) is tuple and len(expected_counts)==2
         and all(type(n) is int and n==0 for n in expected_counts),
         "Forward no-op requires zero migration counts")
    return _locked_release(adapter,backup_root,lock_path,live=live,target=target,
        old_id=old_id,expected_image=expected_image,approve_target=approve_target,
        publish_and_verify=publish_and_verify,recent=None,uid=uid,approval_check=approval_check,
        server=(expected_plan,expected_counts,verify_recovery),server_noop=True,server_forward=True)


# Internal forward recovery transaction, not an operator entry point. The
# installed host must separately supply reviewed current-target capture,
# proof, approval and runtime adapters. Never dispatch the retained old image.
@contextmanager
def forward_recovery_lock(backup_root,lock_path,uid):
    rootfd=offsite.dir_fd(backup_root,uid,0o077)
    lock=None
    try:
        lock=os.open(lock_path,os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK)
        st=os.fstat(lock)
        need(stat.S_ISREG(st.st_mode) and st.st_uid==uid and not st.st_mode&0o077,
             "Unprotected release lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield
    finally:
        if lock is not None: os.close(lock)
        os.close(rootfd)


FORWARD_RECONCILED = "reconciled.json"


def verified_forward_resume(folder,original_raw,resume_raw):
    """Validate the immutable successful transaction, not a new resume permit."""
    original=offsite.object_json(original_raw)
    resume=offsite.object_json(resume_raw)
    need(isinstance(original,dict) and original.get("phase")=="SERVER_FORWARD_HOLD"
         and original.get("failed_phase")=="CANDIDATE_SMOKE"
         and original.get("failure_code")=="CANDIDATE_HEALTH"
         and original.get("old_runtime_resume_allowed") is False
         and re.fullmatch(r"server-release-[A-Za-z0-9_]{8}",folder.name)
         and all(type(original.get(k)) is int and original[k]==0
                 for k in ("migration_applied","migration_reconciled")),
         "Unsupported original forward HOLD")
    need(isinstance(resume,dict) and set(resume)=={
         "format","phase","review","captured_at","proof","binding","approval"}
         and type(resume["format"]) is int and resume["format"]==1
         and resume["phase"]=="RESUME_VERIFIED","Forward resume not verified")
    report,proof=resume["review"],resume["proof"]
    need(isinstance(report,dict) and isinstance(proof,dict)
         and report.get("classification")=="forward-noop-health-hold"
         and report.get("journal")==folder.name
         and report.get("original_state_sha256")==hashlib.sha256(original_raw).hexdigest()
         and report.get("old_runtime_resume_allowed") is False
         and report.get("current_data_verified") is False
         and report.get("deploy_authorized") is False
         and report.get("historical_restore_verified") is True
         and all(report.get(r)==original.get(k) for r,k in (
             ("old_revision","live"),("target_revision","target"),("old_container","old_id"),
             ("target_container","new_id"),("target_image","image"),("snapshot_id","snapshot_id"),
             ("schema_plan_sha256","schema_plan_sha256")))
         and report["old_container"]!=report["target_container"]
         and report["old_revision"]!=report["target_revision"]
         and proof.get("old_id")==report["target_container"]
         and proof.get("deploy_authorized") is False
         and proof.get("snapshot_id")!=report["snapshot_id"]
         and resume["binding"]==forward_recovery_binding(report,proof),
         "Forward resume evidence changed")
    old_approval=release_approval.receipt(original["approval"])
    resume_approval=release_approval.receipt(resume["approval"])
    need(old_approval["nonce"]!=resume_approval["nonce"],"Forward approval reused")
    return original,resume,{old_approval["nonce"],resume_approval["nonce"]}


def forward_reconciliation_binding(folder,original_raw,resume_raw,runtime_sha256):
    _,resume,_=verified_forward_resume(folder,original_raw,resume_raw)
    b=resume["binding"]
    return release_approval.forward_reconciliation_binding({
        "policy":"server-forward-reconciliation-v1",
        "original_state_sha256":hashlib.sha256(original_raw).hexdigest(),
        "resume_state_sha256":hashlib.sha256(resume_raw).hexdigest(),
        "fresh_proof_sha256":b["fresh_proof_sha256"],
        "target_revision":b["target_revision"],"target_container":b["target_container"],
        "target_image":b["target_image"],"runtime_sha256":runtime_sha256,
        "snapshot_id":b["snapshot_id"],"deploy_authorized":False})


def effective_release_journal(folder,raw,uid=0):
    """Append-only reconciliation; original HOLD and resume bytes never change.

    Returns the effective phase, receipt bytes (if terminalized), all
    additional consumed nonces, and the reconciliation completion mtime.
    Caller holds the release lock and has securely read the original.
    """
    state=offsite.object_json(raw)
    need(isinstance(state,dict),"Invalid release journal")
    work=folder/"forward-recovery"
    if not work.exists() and not work.is_symlink():
        return state,raw,set(),0
    fd=offsite.dir_fd(work,uid,0o077)
    try:
        try:
            f=offsite.open_at(fd,FORWARD_RECONCILED,offsite.MAX_META,uid,0o077)
        except FileNotFoundError:
            return state,raw,set(),0
        with f:
            receipt_raw=f.read(offsite.MAX_META+1)
            completed_ns=os.fstat(f.fileno()).st_mtime_ns
        resume_raw=capture_point.journal_bytes(fd,"state.json",uid)
    finally:
        os.close(fd)
    original,resume,nonces=verified_forward_resume(folder,raw,resume_raw)
    receipt=offsite.object_json(receipt_raw)
    need(isinstance(receipt,dict) and set(receipt)=={
         "format","kind","binding","approval","completed_at","client_acceptance","deploy_authorized"}
         and type(receipt["format"]) is int and receipt["format"]==1
         and receipt["kind"]=="forward-recovery-reconciled"
         and receipt["client_acceptance"]=="PENDING"
         and receipt["deploy_authorized"] is False
         and receipt_raw==offsite.json_bytes(receipt)
         and isinstance(receipt["binding"],dict)
         and receipt["binding"]==forward_reconciliation_binding(folder,raw,resume_raw,
                      receipt["binding"].get("runtime_sha256"))
         and release_approval.timestamp(resume["proof"]["verified_at"])<=
             release_approval.timestamp(receipt["completed_at"])<=offsite.utc(),
         "Forward reconciliation receipt changed")
    approved=release_approval.receipt(receipt["approval"])
    need(approved["nonce"] not in nonces,"Reconciliation approval reused")
    return {**original,"phase":"ACCEPTED","snapshot_id":resume["proof"]["snapshot_id"],
            "forward_reconciled_runtime_sha256":receipt["binding"]["runtime_sha256"]},receipt_raw,nonces|{approved["nonce"]},completed_ns


def forward_recovery_review(adapter,backup_root,uid):
    """Read the exact immutable original HOLD and all prior approval nonces."""
    held=[]
    consumed=set()
    for d in sorted([*backup_root.glob("server-release-*"),*backup_root.glob("compatible-release-*")]):
        fd=offsite.dir_fd(d,uid,0o077)
        try:
            raw=capture_point.journal_bytes(fd,"state.json",uid)
        finally:
            os.close(fd)
        state,_,extra,_=effective_release_journal(d,raw,uid)
        consumed.update(extra)
        if "approval" in state:
            consumed.add(release_approval.receipt(state["approval"])["nonce"])
        if state.get("phase") not in {"ACCEPTED","ROLLED_BACK"}:
            held.append((d,raw,state))
    need(len(held)==1,"Expected one unresolved forward release")
    d,raw,state=held[0]
    need(re.fullmatch(r"server-release-[A-Za-z0-9_]{8}",d.name)
         and state.get("phase")=="SERVER_FORWARD_HOLD"
         and state.get("failed_phase")=="CANDIDATE_SMOKE"
         and state.get("failure_code")=="CANDIDATE_HEALTH"
         and state.get("old_runtime_resume_allowed") is False
         and all(type(state.get(k)) is int and state[k]==0
                 for k in ("migration_applied","migration_reconciled")),
         "Unsupported forward HOLD")
    capture_point.check_prior_captures(backup_root,uid)
    report=adapter.review_held()
    fields={"classification","journal","old_revision","target_revision","old_container",
            "target_container","target_image","snapshot_id","schema_plan_sha256",
            "old_runtime_resume_allowed","fresh_current_recovery_required","deploy_authorized",
            "original_state_sha256","target_runtime_sha256","historical_evidence_sha256",
            "historical_ack_sha256","historical_restore_verified","current_data_verified",
            "relay_identity_preflight_required","target_state_sha256","protected_inputs_sha256"}
    need(isinstance(report,dict) and set(report)==fields
         and report["classification"]=="forward-noop-health-hold"
         and report["journal"]==d.name
         and report["original_state_sha256"]==hashlib.sha256(raw).hexdigest()
         and all(report[r]==state.get(k) for r,k in (
             ("old_revision","live"),("target_revision","target"),("old_container","old_id"),
             ("target_container","new_id"),("target_image","image"),("snapshot_id","snapshot_id"),
             ("schema_plan_sha256","schema_plan_sha256")))
         and all(isinstance(report[k],str) and SHA.fullmatch(report[k])
                 for k in ("old_revision","target_revision"))
         and report["old_revision"]!=report["target_revision"]
         and all(release_approval.hex_digest(report[k]) for k in (
             "old_container","target_container","schema_plan_sha256","target_runtime_sha256",
             "historical_evidence_sha256","historical_ack_sha256",
             "target_state_sha256","protected_inputs_sha256"))
         and report["old_container"]!=report["target_container"]
         and isinstance(report["target_image"],str) and report["target_image"].startswith("sha256:")
         and release_approval.hex_digest(report["target_image"][7:])
         and isinstance(report["snapshot_id"],str) and offsite.ID.fullmatch(report["snapshot_id"])
         and all(report[k] is True for k in ("fresh_current_recovery_required",
             "historical_restore_verified","relay_identity_preflight_required"))
         and all(report[k] is False for k in ("old_runtime_resume_allowed",
             "deploy_authorized","current_data_verified")),
         "Invalid protected held-target review")
    return d,copy.deepcopy(report),consumed


def forward_recovery_proof(sealed,captured_at,report,proof,uid):
    data=historical_forward_recovery_proof(sealed,captured_at,report,proof,uid)
    recover_once.fresh(proof["snapshot_id"],3600)
    return data


def historical_forward_recovery_proof(sealed,captured_at,report,proof,uid):
    """Integrity-only audit; expiry is NOT waived for a new activation."""
    raw,e=release_evidence.read_evidence(sealed,uid,0o077)
    fd=offsite.dir_fd(sealed,uid,0o077)
    try:
        with offsite.open_at(fd,"recovery.cms",offsite.MAX_ARCHIVE,uid,0o077) as f:
            need(hashlib.file_digest(f,"sha256").hexdigest()==e["encrypted_sha256"],
                 "Sealed recovery archive changed")
    finally:
        os.close(fd)
    stamp=release_approval.timestamp(captured_at)
    ident="snap-"+stamp.strftime("%Y%m%dT%H%M%SZ")+"-"+e["encrypted_sha256"][:12]
    historical=report["snapshot_id"]
    need(ident!=historical and ident[5:21]>historical[5:21]
         and e["revision"]==report["target_revision"]
         and e["old_id"]==report["target_container"],
         "Fresh capture must describe the stopped target, not its retained predecessor")
    need(isinstance(proof,dict) and set(proof)=={"snapshot_id","capture_evidence_sha256",
         "old_id","verified_at","restore","deploy_authorized"}
         and proof["snapshot_id"]==ident and proof["old_id"]==e["old_id"]
         and proof["capture_evidence_sha256"]==hashlib.sha256(raw).hexdigest()
         and proof["restore"]=={**{k:e[k] for k in offsite.BOUND},
                                "independent_restore":"operator-verified-pass"}
         and proof["deploy_authorized"] is False
         and stamp<=release_approval.timestamp(proof["verified_at"])<=offsite.utc(),
         "Independent current-target proof mismatch")
    return {k:e[k] for k in ("native_tree_sha256","relay_logical_sha256","totals","workspaces")}


def forward_recovery_binding(report,proof):
    """Distinct context for a separately issued protected one-use approval."""
    return release_approval.forward_recovery_binding({
            "policy":"server-forward-recovery-v1","held_review_sha256":release_approval.digest(report),
            "original_state_sha256":report["original_state_sha256"],
            "target_revision":report["target_revision"],"target_container":report["target_container"],
            "target_image":report["target_image"],"target_runtime_sha256":report["target_runtime_sha256"],
            "schema_plan_sha256":report["schema_plan_sha256"],"snapshot_id":proof["snapshot_id"],
            "fresh_proof_sha256":release_approval.digest(proof),"deploy_authorized":False})


def prepare_forward_recovery(adapter,backup_root,lock_path,*,publish_and_verify,uid=0):
    """Prepare a fresh independently restored target capture; never start anything."""
    need(all(callable(x) for x in (adapter.review_held,adapter.relay_preflight,
         adapter.snapshot_current,adapter.encrypt,publish_and_verify)),"Incomplete recovery adapter")
    with forward_recovery_lock(backup_root,lock_path,uid):
        d,report,_=forward_recovery_review(adapter,backup_root,uid)
        work=d/"forward-recovery"
        need(not work.exists() and not work.is_symlink(),"Prior recovery attempt requires reconciliation")
        adapter.relay_preflight()
        need(forward_recovery_review(adapter,backup_root,uid)[:2]==(d,report),
             "Held target changed before capture")
        work.mkdir(mode=0o700)
        offsite.sync_dir(d)
        state={"format":1,"phase":"CAPTURE_INTENT","review":report}
        def mark(phase,**extra):
            state.update(phase=phase,**extra)
            capture_point.durable_json(work/"state.json",state)
        mark("CAPTURE_INTENT",captured_at=offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"))
        try:
            data=adapter.snapshot_current(work/"native",work.name)
            need(isinstance(data,dict) and set(data)=={
                 "native_tree_sha256","relay_logical_sha256","totals","workspaces"},
                 "Invalid current native evidence")
            need(forward_recovery_review(adapter,backup_root,uid)[:2]==(d,report),
                 "Held target changed after capture")
            mark("NATIVE_CAPTURED")
            sealed=work/"sealed";sealed.mkdir(mode=0o700)
            digest=adapter.encrypt(work/"native",sealed/"recovery.cms")
            e={**data,"revision":report["target_revision"],"old_id":report["target_container"],
               "encrypted_sha256":digest}
            offsite.evidence(offsite.json_bytes(e))
            need(offsite.sha(sealed/"recovery.cms")==digest,"Encrypted recovery digest mismatch")
            capture_point.durable_json(sealed/"backup-evidence.json",e)
            mark("SEALED")
            proof=publish_and_verify(sealed,state["captured_at"])
            need(forward_recovery_proof(sealed,state["captured_at"],report,proof,uid)==data,
                 "Fresh capture evidence changed")
            need(forward_recovery_review(adapter,backup_root,uid)[:2]==(d,report),
                 "Held target changed during independent restore")
            check=adapter.snapshot_current(work/"recheck-prepare",work.name+"-recheck-prepare")
            need(check==data and forward_recovery_review(adapter,backup_root,uid)[:2]==(d,report),
                 "Current data or target changed after independent restore")
            recover_once.fresh(proof["snapshot_id"],3600)
            binding=forward_recovery_binding(report,proof)
            mark("RECOVERY_PREPARED",proof=proof,binding=binding)
            return binding
        except BaseException as exc:
            mark("RECOVERY_PREPARE_HOLD",failed_phase=state["phase"],failure_code=failure_code(exc))
            raise


def activate_forward_recovery(adapter,backup_root,lock_path,*,verify_recovery,approval_check,uid=0):
    """Resume ONLY the exact held target, with separately approved fresh proof.

    The historic HOLD stays immutable even on success. A separate protected
    reconciliation must bind the successful receipt before ordinary releases
    can pass their existing prior-journal gate.
    """
    need(all(callable(x) for x in (adapter.review_held,adapter.relay_preflight,
         adapter.snapshot_current,adapter.resume_exact,adapter.smoke,adapter.commit,
         adapter.hold_after_mutation,verify_recovery,approval_check)),"Incomplete recovery adapter")
    with forward_recovery_lock(backup_root,lock_path,uid):
        d,report,consumed=forward_recovery_review(adapter,backup_root,uid)
        work=d/"forward-recovery"
        fd=offsite.dir_fd(work,uid,0o077)
        try:
            raw=capture_point.journal_bytes(fd,"state.json",uid)
        finally:
            os.close(fd)
        state=offsite.object_json(raw)
        need(isinstance(state,dict) and set(state)=={"format","phase","review","captured_at","proof","binding"}
             and type(state["format"]) is int and state["format"]==1
             and state["phase"]=="RECOVERY_PREPARED" and state["review"]==report,
             "Recovery not prepared or held target changed")
        sealed=work/"sealed";proof=state["proof"];stamp=state["captured_at"]
        data=forward_recovery_proof(sealed,stamp,report,proof,uid)
        binding=forward_recovery_binding(report,proof)
        need(state["binding"]==binding,"Recovery approval binding changed")
        approved=release_approval.receipt(approval_check(copy.deepcopy(binding)))
        need(approved["nonce"] not in consumed,"Recovery approval already consumed")
        # No resume or mutation if any gate fails before durable start intent.
        # The recheck directory is unique; never overwrite existing evidence.
        recheck=Path(tempfile.mkdtemp(prefix="recheck-activate-",dir=work))
        need(adapter.snapshot_current(recheck/"native",recheck.name)==data,
             "Current target data changed since independent restore")
        need(forward_recovery_review(adapter,backup_root,uid)[:2]==(d,report),
             "Held target changed after final capture")
        adapter.relay_preflight()
        need(verify_recovery(sealed,stamp)==proof,"Independent current recovery proof changed")
        need(forward_recovery_proof(sealed,stamp,report,proof,uid)==data,
             "Current recovery evidence changed")
        need(forward_recovery_review(adapter,backup_root,uid)[:2]==(d,report),
             "Held target changed before resume")
        need(release_approval.receipt(approval_check(copy.deepcopy(binding)))==approved,
             "Recovery approval changed before resume")
        fd=offsite.dir_fd(work,uid,0o077)
        try:
            need(capture_point.journal_bytes(fd,"state.json",uid)==raw,
                 "Recovery journal changed before resume")
        finally:
            os.close(fd)
        recover_once.fresh(proof["snapshot_id"],3600)
        def mark(phase,**extra):
            state.update(phase=phase,**extra)
            capture_point.durable_json(work/"state.json",state)
        # One-use approval and point of no safe retry precede Docker start.
        mark("START_INTENT",approval=approved)
        new=report["target_container"];target=report["target_revision"]
        try:
            adapter.resume_exact(new)
            mark("RESUME_SMOKE")
            adapter.smoke(new,target)
            mark("COMMIT_INTENT")
            adapter.commit(new)
            mark("POST_COMMIT_SMOKE")
            adapter.smoke(new,target)
            mark("RESUME_VERIFIED")
            return {"revision":target,"container":new,"snapshot_id":proof["snapshot_id"],
                    "technical_switch":"PASS","client_acceptance":"PENDING",
                    "original_hold_reconciliation_required":True}
        except BaseException as exc:
            try:
                mark("RESUME_HOLD",failed_phase=state["phase"],failure_code=failure_code(exc))
            finally:
                adapter.hold_after_mutation(new,"private-universe-next-"+d.name,
                                            "private-universe-old-"+d.name)
            raise


def server_binding(evidence, live, target, old_id, image):
    need(isinstance(evidence, dict) and set(evidence)=={
         "live","target","old_id","image","ci_sha256","artifact_sha256",
         "compatibility_sha256","deploy_authorized"}
         and (evidence["live"],evidence["target"],evidence["old_id"],evidence["image"])==
             (live,target,old_id,image)
         and all(release_approval.hex_digest(evidence[k]) for k in
                 ("ci_sha256","artifact_sha256","compatibility_sha256"))
         and evidence["deploy_authorized"] is False,
         "Exact reviewed server evidence required")
    return copy.deepcopy(evidence)


def locked_continuity_ui_release(adapter, backup_root, lock_path, *,
                                 live,target,old_id,expected_image,approve_target,
                                 attest_continuity,approval_check,schema_check,
                                 describe_only=False,uid=0):
    """Distinct opt-in continuity route. Original signed proof is never renewed."""
    need(callable(attest_continuity) and callable(approval_check)
         and callable(schema_check) and callable(adapter.continuity_successor)
         and type(describe_only) is bool,"Protected UI continuity required")
    root=None
    def recent(*,running,journal_not_before_ns,active=None):
        nonlocal root
        proof=attest_continuity(running=running,active=active)
        need(proof["kind"]=="compatible-ui-continuity-v1"
             and proof["live"]==live and proof["old_id"]==old_id
             and proof["journal_not_before_ns"]==journal_not_before_ns
             and proof["independent_restore_verified"] is True
             and proof["deploy_authorized"] is False,
             "UI continuity proof differs from current transaction")
        if running:
            root=copy.deepcopy(proof)
        else:
            need(proof==root,"UI continuity changed while quiesced")
        return proof
    def schema():
        old,new=(release_schema_probe.noop(report) for report in schema_check())
        need(old==new and root is not None
             and release_approval.digest(new)==root["schema_plan_sha256"],
             "Paired schema differs from audited UI continuity")
        return new
    return _locked_release(adapter,backup_root,lock_path,live=live,target=target,
        old_id=old_id,expected_image=expected_image,approve_target=approve_target,
        publish_and_verify=None,recent=recent,uid=uid,approval_check=approval_check,
        schema_check=schema,recent_compatible_ui=True,recent_host=True,
        describe_recent=describe_only,recent_continuity=True)


def _locked_release(adapter, backup_root, lock_path, *,
                    live, target, old_id, expected_image, approve_target,
                    publish_and_verify, recent, uid, approval_check=None, schema_check=None, server=None,
                    recent_compatible_ui=False, reviewed_ui=False, server_noop=False, server_forward=False,
                    recent_host=False, describe_recent=False, queued_server=None,
                    recent_continuity=False):
    """One explicitly supervised cutover; schema mutation is a distinct route.

    Adapter is reviewed local code, with exact source/image/CI attestation,
    compatible routes never mutate data or schema; the explicit server route
    uses a separately approved bounded migration operation. The default path keeps the old app stopped throughout
    fresh capture and proof; the explicit presentation tier rechecks an
    existing signed point instead. Once candidate startup is attempted,
    rollback stops candidate and reuses the unchanged schema; no old snapshot
    is imported over newer writes. A durable ambiguous phase blocks retries.
    """
    need(all(isinstance(x,str) and SHA.fullmatch(x) for x in (live,target))
         and live != target and isinstance(old_id,str) and DIGEST.fullmatch(old_id)
         and isinstance(expected_image,str) and expected_image.startswith("sha256:")
         and DIGEST.fullmatch(expected_image[7:]) and approve_target == target,
         "Exact target approval and identity required")
    need(not recent_host or recent is not None and callable(approval_check) and callable(schema_check),
         'Invalid protected host recent transaction')
    need(not describe_recent or recent_host or queued_server is not None,'Invalid recent approval description')
    need(type(recent_continuity) is bool and (not recent_continuity or
         recent_host and recent_compatible_ui and callable(adapter.continuity_successor)),
         "Distinct protected UI continuity transaction required")
    need(schema_check is None or callable(schema_check) and callable(approval_check),
         "Quiesced schema check requires protected approval")
    need(server is None or recent is None and schema_check is None and callable(approval_check),
         "Server release requires fresh recovery and exact protected approval")
    need(type(reviewed_ui) is bool and (not reviewed_ui or
         server is None and recent is None and callable(approval_check)
         and callable(schema_check) and callable(publish_and_verify)),
         "Reviewed UI requires its distinct protected fresh recovery policy")
    need(type(server_noop) is bool and (not server_noop or server is not None
         and server[1]==(0,0) and release_schema_probe.noop(server[0])==server[0]),
         "Distinct no-op server policy required")
    need(type(server_forward) is bool and (not server_forward or server_noop
         and callable(adapter.hold_after_mutation)), "Distinct forward-only policy required")
    need(queued_server is None or (server_noop and not server_forward
         and recent is None and publish_and_verify is None
         and server[2] is None and callable(approval_check)),
         "Distinct reversible queued server policy required")
    schema_validator=release_schema_probe.legacy_ui_report if reviewed_ui else release_schema_probe.noop
    rootfd = offsite.dir_fd(backup_root, uid, 0o077)
    lock = None
    try:
        lock = os.open(lock_path, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
        s = os.fstat(lock)
        need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode & 0o077,
             "Unprotected release lock")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Record the protected last completion boundary before creating our own
        # journal. Even a stale schema attestation cannot accept a capture
        # preceding an accepted/rolled-back release or unknown server mutation.
        journal_not_before_ns = 0
        consumed = set()
        for previous in sorted([*backup_root.glob("compatible-release-*"), *backup_root.glob("server-release-*")]):
            fd = offsite.dir_fd(previous, uid, 0o077)
            try:
                with offsite.open_at(fd,"state.json",offsite.MAX_META,uid,0o077) as f:
                    raw=f.read(offsite.MAX_META+1)
                    journal_not_before_ns=max(journal_not_before_ns,os.fstat(f.fileno()).st_mtime_ns)
                state,_,extra,completed_ns=effective_release_journal(previous,raw,uid)
                consumed.update(extra)
                journal_not_before_ns=max(journal_not_before_ns,completed_ns)
                need(state.get("phase") in
                     {"ACCEPTED","ROLLED_BACK"}, "Unreconciled prior release")
                if "approval" in state:
                    prior_approval = release_approval.receipt(state["approval"])
                    consumed.add(prior_approval["nonce"])
            finally:
                os.close(fd)
        # A previous interrupted capture can also leave the application
        # stopped. The adapter must attest the live state, and we must not
        # disregard its durable journal even if another actor started it.
        capture_point.check_prior_captures(backup_root, uid, incomplete_message="Unreconciled prior capture")
        if server is None:
            eligibility = adapter.preflight(live,target,old_id,expected_image)
            need(eligibility["live"] == live and eligibility["target"] == target
                 and eligibility["migration_allowed"] is False
                 and eligibility["deploy_authorized"] is False
                 and DIGEST.fullmatch(eligibility["unchanged_runtime_tree_sha256"]),
                 "Exact compatible-runtime eligibility required")
        else:
            expected_plan, expected_counts, verify_recovery = server
            eligibility = server_binding(adapter.server_preflight(live,target,old_id,expected_image),
                                         live,target,old_id,expected_image)
        need(("review_ui" in eligibility)==reviewed_ui,
             "Reviewed UI evidence cannot enter another release policy")
        recent_proof = None
        if recent is not None:
            paths=eligibility.get("paths")
            need(isinstance(paths,list) and all(isinstance(p,str) for p in paths),
                 "Exact compatible paths required")
            if recent_compatible_ui:
                # The trusted host preflight already compares the complete
                # server/build tree. Do not widen this to backend changes.
                need(callable(approval_check) and callable(schema_check)
                     and bool(set(paths)&ASSETS)
                     and all(p in ASSETS or p in PRIVATE_OPS or p==".gitignore"
                             or p.startswith(("docs/","test/")) for p in paths),
                     "Only reviewed unchanged-backend UI eligible")
            else:
                need(eligibility.get("risk")=="presentation"
                     and "public/style.css" in paths
                     and all(p=="public/style.css" or p.startswith(("docs/","test/"))
                             for p in paths),
                     "Only exact stylesheet-only presentation eligible")
            recent_proof = recent(running=True, journal_not_before_ns=journal_not_before_ns)
        # Bind the same verified signed recovery evidence, including the
        # protected journal/epoch boundary, to the one-time approval. The
        # fresh path retains its existing plan-only approval binding.
        prior_proof=None
        if queued_server is not None:
            prior,queue_root,queue_gid=queued_server
            prior_proof=prior(running=True,journal_not_before_ns=journal_not_before_ns)
        def approval_context():
            if server is not None:
                return {**copy.deepcopy(eligibility),  "policy":("server-fresh-forward-noop-v1" if server_forward else
                        "server-queued-compatible-noop-v1" if queued_server is not None else
                        "server-fresh-compatible-noop-v1" if server_noop else "server-fresh-ordered-migration-v1"),
                        "migration_plan":copy.deepcopy(expected_plan), "expected_counts":list(expected_counts),
                        **({"recent_recovery":copy.deepcopy(prior_proof)} if queued_server is not None else {})}
            return (eligibility if recent_proof is None else
                    {**eligibility, "recent_recovery": recent_proof,
                     **({"compatible_ui_noop":True} if recent_compatible_ui else {}),
                     **({"continuity_ui_noop":True} if recent_continuity else {})})
        if describe_recent:
            need((recent_host and recent_proof is not None or
                  queued_server is not None and prior_proof is not None)
                 and callable(approval_check),'Protected recent approval description required')
            return copy.deepcopy(approval_context())
        approved = None
        if approval_check is not None:
            need(callable(approval_check), "Trusted approval check required")
            approved = release_approval.receipt(approval_check(approval_context()))
            need(approved["nonce"] not in consumed, "Approval already consumed")
        work = Path(tempfile.mkdtemp(prefix="server-release-" if server is not None else "compatible-release-",dir=backup_root))
        offsite.sync_dir(backup_root)
        names = {"candidate":"private-universe-next-"+work.name,
                 "rollback":"private-universe-old-"+work.name}
        state = {"live":live,"target":target,"old_id":old_id,"new_id":None,
                 "image":expected_image,**names}
        def mark(phase, **extra):
            state.update(phase=phase,**extra)
            capture_point.durable_json(work/"state.json", state)
        if recent_proof is not None:
            state.update(recovery_mode=("recent-verified-continuity-ui" if recent_continuity else
                                        "recent-verified-compatible-ui" if recent_compatible_ui
                                        else "recent-verified-presentation"),
                         snapshot_id=recent_proof["snapshot_id"],
                         recovery_proof_sha256=hashlib.sha256(offsite.json_bytes(recent_proof)).hexdigest())
        if queued_server is not None:
            state.update(recovery_mode="local-verified-encrypted-queue",
                         recent_snapshot_id=prior_proof["snapshot_id"],
                         recent_recovery_sha256=release_approval.digest(prior_proof))
        if approved is not None:
            # Durable single-use consumption precedes every external mutation.
            state["approval"] = approved
        mark("PREPARED")
        new_id = None
        mutation_possible = False
        try:
            # Intent precedes creation: a crash can leave an orphan candidate.
            # Rollback must reconcile by exact generated name even if ID is lost.
            mark("CREATE_INTENT")
            new_id = adapter.create_candidate(names["candidate"])
            need(isinstance(new_id,str) and DIGEST.fullmatch(new_id)
                 and new_id != old_id,"Candidate identity invalid")
            mark("CANDIDATE_CREATED",new_id=new_id)
            adapter.validate_candidate(new_id,expected_image)
            adapter.attest_old(running=True)
            captured_at=offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ")
            mark("STOP_INTENT",**({"captured_at":captured_at} if recent_proof is None
                                  else {"stopped_at":captured_at}))
            adapter.stop_old()
            adapter.attest_old(running=False)
            mark("QUIESCED")
            schema_plan = None
            if server is not None:
                mark("SCHEMA_CHECK_INTENT")
                need(migration_intent.plan_report(adapter.schema_plan())==expected_plan,
                     "Exact approved schema plan changed")
                if server_noop:
                    mark("SERVER_SCHEMA_NOOP_VERIFIED",schema_plan_sha256=release_approval.digest(expected_plan))
                adapter.attest_old(running=False)
            if schema_check is not None:
                mark("SCHEMA_CHECK_INTENT")
                schema_plan = schema_validator(schema_check())
                if reviewed_ui:
                    mark("LEGACY_UI_SCHEMA_VERIFIED",legacy_schema_sha256=release_approval.digest(schema_plan))
                else:
                    mark("SCHEMA_NOOP_VERIFIED", schema_plan_sha256=release_approval.digest(schema_plan))
                adapter.attest_old(running=False)
            if recent_proof is None:
                data=adapter.snapshot(work/"native",work.name)
                adapter.attest_old(running=False)
                mark("NATIVE_CAPTURED")
                sealed=work/"sealed"
                sealed.mkdir(mode=0o700)
                digest=adapter.encrypt(work/"native",sealed/"recovery.cms")
                e={**data,"revision":live,"old_id":old_id,"encrypted_sha256":digest}
                offsite.evidence(offsite.json_bytes(e))
                capture_point.durable_json(sealed/"backup-evidence.json",e)
                mark("SEALED")
                expected_id="snap-"+captured_at.replace("-","").replace(":","")+"-"+digest[:12]
                if queued_server is not None:
                    queue_args=dict(captured_at=captured_at,expected_revision=live,
                                    expected_container=old_id,uid=uid)
                    mark("LOCAL_QUEUE_INTENT")
                    proof=release_evidence.local_capture_and_queue(
                        work/"native",sealed,queue_root,queue_gid,**queue_args)
                    need(proof["queue"]["snapshot_id"]==expected_id
                         and proof["queue"]["capture_evidence_sha256"]==release_approval.digest(e)
                         and proof["queue"]["delivery"]=="queued"
                         and proof["independent_restore_verified"] is False
                         and proof["deploy_authorized"] is False,
                         "Local queue proof mismatch")
                    recover_once.fresh(expected_id,900)
                    capture_point.durable_json(work/"local-queue-receipt.json",proof)
                    mark("LOCAL_QUEUE_VERIFIED",snapshot_id=expected_id,
                         local_queue_sha256=release_approval.digest(proof),
                         queue_delivery="queued",fresh_independent_restore_verified=False)
                else:
                    proof=publish_and_verify(sealed,captured_at)
                    need(proof["snapshot_id"]==expected_id and offsite.ID.fullmatch(expected_id)
                         and proof["old_id"]==old_id
                         and proof["capture_evidence_sha256"]==hashlib.sha256(
                            offsite.json_bytes(e)).hexdigest()
                         and proof["restore"]=={**{k:e[k] for k in offsite.BOUND},
                                                  "independent_restore":"operator-verified-pass"}
                         and proof["deploy_authorized"] is False,
                         "Independent proof mismatch")
                    recover_once.fresh(expected_id,3600)
                    mark("RECOVERY_VERIFIED",snapshot_id=expected_id)
                adapter.attest_old(running=False)
                # Recompare live quiesced data to the independently restored point.
                # A stopped app alone is not proof that no other DB/relay writer ran.
                mark("RECHECK_INTENT")
                check=adapter.snapshot(work/"recheck",work.name+"-recheck")
                need(check==data,"Quiesced live data changed after capture")
                if queued_server is not None:
                    restore_snapshot.verify_local_native(work/"recheck",e,uid=uid)
                adapter.attest_old(running=False)
            else:
                expected_id=recent_proof["snapshot_id"]
            adapter.validate_candidate(new_id,expected_image)
            mark("PRE_SWITCH_CHECK")
            adapter.pre_switch(live,target,old_id,expected_image)
            if recent_proof is not None:
                # No capture, encryption or remote restore wait in the outage.
                # Revalidate exact proof and schema epoch after source/image
                # revalidation and immediately before the switch.
                mark("RECENT_RECOVERY_RECHECK_INTENT")
                active=(work.name,offsite.json_bytes(state)) if recent_host else None
                need(recent(running=False, journal_not_before_ns=journal_not_before_ns,
                            active=active)==recent_proof, "Recent recovery or schema epoch changed")
                mark("RECOVERY_VERIFIED",snapshot_id=expected_id)
                adapter.attest_old(running=False)
            recover_once.fresh(expected_id,3600 if recent_proof is None else release_evidence.PRESENTATION_MAX_AGE)
            if schema_plan is not None:
                mark("SCHEMA_RECHECK_INTENT")
                need(schema_validator(schema_check()) == schema_plan,
                     "Schema plan changed before switch")
                adapter.attest_old(running=False)
            if approved is not None:
                need(release_approval.receipt(approval_check(approval_context())) == approved,
                     "Approval changed before switch")
            if server is not None:
                need(server_binding(adapter.server_evidence(),live,target,old_id,expected_image)==eligibility,
                     "Server compatibility or artifact evidence changed")
                if server_noop:
                    if queued_server is not None:
                        mark("RECENT_RECOVERY_RECHECK_INTENT")
                        active=(work.name,offsite.json_bytes(state))
                        need(prior(running=False,journal_not_before_ns=journal_not_before_ns,
                                   active=active)==prior_proof,"Recent server recovery changed")
                        need(release_evidence.verify_local_capture_queue(
                            work/"native",sealed,queue_root,**queue_args)==proof,
                             "Local queue proof changed")
                        fd=offsite.dir_fd(work,uid,0o077)
                        try:
                            need(capture_point.journal_bytes(fd,"local-queue-receipt.json",uid)
                                 ==offsite.json_bytes(proof),"Durable local queue receipt changed")
                        finally:
                            os.close(fd)
                        recover_once.fresh(expected_id,900)
                    else:
                        need(verify_recovery(sealed,captured_at)==proof,
                             "Independent no-op recovery proof changed")
                        recover_once.fresh(expected_id,3600)
                    need(release_schema_probe.noop(adapter.schema_plan())==expected_plan,
                         "Paired no-op schema changed before switch")
                    need(release_approval.receipt(approval_check(approval_context()))==approved,
                         "No-op approval changed before switch")
                    adapter.attest_old(running=False)
                    mark("SERVER_SCHEMA_NOOP_RECHECKED",migration_applied=0,migration_reconciled=0)
            if queued_server is not None:
                recover_once.fresh(expected_id,900)
                recover_once.fresh(prior_proof["snapshot_id"],release_evidence.PRESENTATION_MAX_AGE)
            if server is not None and not server_noop:
                # Re-enter the exact durable recovery phase before handing
                # the same journal to the mutation boundary.
                mark("RECOVERY_VERIFIED",snapshot_id=expected_id)
                mutation_possible = True
                result = migration_intent.execute(work, expected=expected_plan,
                    counts=expected_counts, approved=approved, recovery=proof,
                    verify_recovery=lambda:verify_recovery(sealed,captured_at),
                    recheck_approval=lambda:approval_check(approval_context()),
                    attest_quiesced=lambda:adapter.attest_old(running=False),
                    read_plan=adapter.schema_plan,
                    advance=lambda plan:adapter.advance_schema(plan, expected_counts, work, approved), uid=uid)
                # The helper owns the journal across mutation. Do not lose
                # its durable receipt when advancing the outer lifecycle.
                fd=offsite.dir_fd(work,uid,0o077)
                try:
                    with offsite.open_at(fd,"state.json",offsite.MAX_META,uid,0o077) as f:
                        observed=offsite.object_json(f.read(offsite.MAX_META+1))
                finally:
                    os.close(fd)
                need(observed.get("phase")=="MIGRATION_VERIFIED"
                     and observed.get("migration_receipt_sha256")==release_approval.digest(result)
                     and all(observed.get(k)==state[k] for k in
                             ("live","target","old_id","new_id","image","approval","snapshot_id")),
                     "Mutation journal identity changed")
                state.update(observed)
                need(server_binding(adapter.server_evidence(),live,target,old_id,expected_image)==eligibility,
                     "Server evidence changed after mutation")
                need(verify_recovery(sealed,captured_at)==proof,
                     "Independent recovery proof changed after mutation")
                recover_once.fresh(expected_id,3600)
                need(migration_intent.plan_report(adapter.schema_plan())==result["after"],
                     "Final schema changed before switch")
                need(release_approval.receipt(approval_check(approval_context()))==approved,
                     "Approval changed after migration")
                adapter.attest_old(running=False)
            if server_forward:
                # Persist the point of no safe return BEFORE calling Docker.
                # A crash/lost response leaves a nonterminal journal; no retry
                # or older-runtime restart is permitted even if start is unclear.
                mark("FORWARD_SWITCH_INTENT",old_runtime_resume_allowed=False)
                mutation_possible=True
            else:
                mark("SWITCH_INTENT")
            adapter.switch(new_id,names["rollback"])
            mark("CANDIDATE_STARTED")
            mark("CANDIDATE_SMOKE")
            adapter.smoke(new_id,target)
            mark("COMMIT_INTENT")
            adapter.commit(new_id)
            mark("POST_COMMIT_SMOKE")
            adapter.smoke(new_id,target)
            if recent_continuity:
                link=adapter.continuity_successor(new_id,recent_proof)
                need(isinstance(link,dict) and set(link)=={"from_runtime_sha256","to_runtime_sha256"}
                     and link["from_runtime_sha256"]==recent_proof["runtime_sha256"]
                     and release_approval.hex_digest(link["to_runtime_sha256"]),
                     "Accepted continuity link identity differs")
                mark("ACCEPTED",ui_continuity=link)
            else:
                mark("ACCEPTED")
            return {"revision":target,"container":new_id,"snapshot_id":expected_id,
                    "technical_switch":"PASS","client_acceptance":"PENDING",
                    **({"recovery_mode":"local-verified-encrypted-queue",
                        "recent_snapshot_id":prior_proof["snapshot_id"],"queue_delivery":"queued",
                        "fresh_independent_restore_verified":False} if queued_server is not None else {})}
        except BaseException as exc:
            if mutation_possible:
                # The helper may have committed even if its response or the
                # following journal update failed. Never call old-runtime
                # rollback after dispatch. Preserve the earlier durable intent.
                # Reload before annotating: the helper might have persisted
                # a more specific receipt/HOLD than the outer state.
                try:
                    fd=offsite.dir_fd(work,uid,0o077)
                    try:
                        with offsite.open_at(fd,"state.json",offsite.MAX_META,uid,0o077) as f:
                            latest=offsite.object_json(f.read(offsite.MAX_META+1))
                    finally:
                        os.close(fd)
                    need(all(latest.get(k)==state[k] for k in
                             ("live","target","old_id","new_id","image","approval")),
                         "Mutation journal identity changed")
                    state.update(latest)
                    mark("SERVER_FORWARD_HOLD" if server_forward else "SERVER_MUTATION_HOLD",
                         failed_phase=state["phase"],failure_code=failure_code(exc))
                finally:
                    adapter.hold_after_mutation(new_id,names["candidate"],names["rollback"])
                raise
            failed_phase=state["phase"]
            reason=failure_code(exc)
            if reason=="OPERATOR_HOLD" and failed_phase in {
                "STOP_INTENT","QUIESCED","NATIVE_CAPTURED","SEALED","RECHECK_INTENT","RECENT_RECOVERY_RECHECK_INTENT",
                "LOCAL_QUEUE_INTENT","LOCAL_QUEUE_VERIFIED"
            }:
                reason="PROOF_OR_CAPTURE_FAILED"
            # Do not attempt rollback if the first rollback fails; preserve
            # original and candidate, fail closed with durable reconciliation.
            # A journal write failure (e.g. disk exhaustion) must not prevent
            # restoring service. If journalling fails the earlier durable
            # phase remains nonterminal and blocks a later blind retry.
            try:
                mark("ROLLBACK_INTENT",failed_phase=failed_phase,failure_code=reason)
            finally:
                adapter.rollback(new_id,names["candidate"],names["rollback"])
                adapter.attest_old(running=True)
            mark("ROLLED_BACK")
            raise
    finally:
        if lock is not None:
            os.close(lock)
        os.close(rootfd)
