"""Conservative compatible-runtime release evidence and transaction.

Only an operator-reviewed exact release with unchanged backend and
dependencies is eligible. No schema migration, data restoration, auto deploy
or remote executable selection. Trusted host adapter owns Docker and smoke
operations; this module owns lock, durable phases and failure ordering.
"""
import copy
import fcntl
import hashlib
import os
from pathlib import Path
import stat
import subprocess
import tempfile

if __package__:
    from . import capture_point, offsite, recover_once, release_gate, release_evidence, release_approval, release_schema_probe, migration_intent
else:
    import capture_point
    import offsite
    import recover_once
    import release_gate
    import release_evidence
    import release_approval
    import release_schema_probe
    import migration_intent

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
    "ops/README.md", "ops/capture_host.py", "ops/capture_point.py",
    "ops/offsite.py", "ops/recover_once.py", "ops/recovery_units.py",
    "ops/release_evidence.py", "ops/release_gate.py", "ops/restore_snapshot.py",
    "ops/compatible_release.py", "ops/compatible_host.py", "ops/release_approval.py",
    "ops/release_schema_probe.py",
    "ops/migration_intent.py", "ops/server_host.py",
    "ops/release_operator.py", "ops/server_rehearsal.py", "ops/rootless_rehearsal.py",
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


def compatible_plan(repo, live, target):
    """Additional narrow eligibility proof, not a replacement for release_gate."""
    plan = release_gate.plan(str(repo), live, target)
    changed = set(plan["paths"])
    need(live != target and bool(changed & ASSETS), "No compatible UI release")
    need(all(p in ASSETS or p in PRIVATE_OPS or p == ".gitignore"
             or p.startswith(("docs/", "test/")) for p in changed),
         "Runtime or unreviewed path changed")
    def tree(revision):
        raw = release_gate.git(str(repo), "ls-tree", "-r", "-z", revision, "--",
                               "server", "package.json", "package-lock.json",
                               "Dockerfile", ".dockerignore")
        need(raw, "Missing runtime tree")
        return raw
    old, new = tree(live), tree(target)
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
                                schema_check=None, compatible_ui=False):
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
    def recent(*, running, journal_not_before_ns):
        epoch = attest_schema_epoch(running=running)
        return release_evidence.verify_recent_capture(
            backup_root, capture_name, export, acks, signers, reader_uid,
            expected_revision=live, expected_container=old_id,
            schema_not_before=epoch, journal_not_before_ns=journal_not_before_ns, uid=uid)
    return _locked_release(adapter, backup_root, lock_path, live=live, target=target,
                           old_id=old_id, expected_image=expected_image,
                           approve_target=approve_target, publish_and_verify=None,
                           recent=recent, uid=uid, approval_check=approval_check,
                           schema_check=schema_check, recent_compatible_ui=compatible_ui)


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


def _locked_release(adapter, backup_root, lock_path, *,
                    live, target, old_id, expected_image, approve_target,
                    publish_and_verify, recent, uid, approval_check=None, schema_check=None, server=None,
                    recent_compatible_ui=False, reviewed_ui=False, server_noop=False, server_forward=False):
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
                    state=offsite.object_json(f.read(offsite.MAX_META+1))
                    journal_not_before_ns=max(journal_not_before_ns,os.fstat(f.fileno()).st_mtime_ns)
                need(isinstance(state,dict) and state.get("phase") in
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
        def approval_context():
            if server is not None:
                return {**copy.deepcopy(eligibility),  "policy":("server-fresh-forward-noop-v1" if server_forward else
                        "server-fresh-compatible-noop-v1" if server_noop else "server-fresh-ordered-migration-v1"),
                        "migration_plan":copy.deepcopy(expected_plan), "expected_counts":list(expected_counts)}
            return (eligibility if recent_proof is None else
                    {**eligibility, "recent_recovery": recent_proof,
                     **({"compatible_ui_noop":True} if recent_compatible_ui else {})})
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
            state.update(recovery_mode=("recent-verified-compatible-ui" if recent_compatible_ui
                                        else "recent-verified-presentation"),
                         snapshot_id=recent_proof["snapshot_id"],
                         recovery_proof_sha256=hashlib.sha256(offsite.json_bytes(recent_proof)).hexdigest())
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
                proof=publish_and_verify(sealed,captured_at)
                expected_id="snap-"+captured_at.replace("-","").replace(":","")+"-"+digest[:12]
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
                need(recent(running=False, journal_not_before_ns=journal_not_before_ns)==recent_proof, "Recent recovery or schema epoch changed")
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
                    need(verify_recovery(sealed,captured_at)==proof,
                         "Independent no-op recovery proof changed")
                    recover_once.fresh(expected_id,3600)
                    need(release_schema_probe.noop(adapter.schema_plan())==expected_plan,
                         "Paired no-op schema changed before switch")
                    need(release_approval.receipt(approval_check(approval_context()))==approved,
                         "No-op approval changed before switch")
                    adapter.attest_old(running=False)
                    mark("SERVER_SCHEMA_NOOP_RECHECKED",migration_applied=0,migration_reconciled=0)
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
            mark("ACCEPTED")
            return {"revision":target,"container":new_id,"snapshot_id":expected_id,
                    "technical_switch":"PASS","client_acceptance":"PENDING"}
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
                "STOP_INTENT","QUIESCED","NATIVE_CAPTURED","SEALED","RECHECK_INTENT","RECENT_RECOVERY_RECHECK_INTENT"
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
