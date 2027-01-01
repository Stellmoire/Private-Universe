"""Fixed protected read-only GitHub CI acquisition. Not a deployment grant."""
from pathlib import Path
import re
import subprocess

if __package__:
    from . import capture_host, capture_point, ci_provenance as c, ci_shadow as s, release_candidate, release_approval, offsite, release_gate
else:
    import capture_host
    import capture_point
    import release_gate
    import ci_provenance as c
    import ci_shadow as s
    import release_candidate
    import release_approval
    import offsite

TOKEN=Path("/etc/velour/github-actions-read.token")
GH="/usr/bin/gh"
# All endpoints are fixed CI verifier endpoints; never accept arbitrary URL,
# path, method, CLI args or credential from the release requester.
ENDPOINT=re.compile(rf"(?:actions/workflows/{c.WORKFLOW_ID}/runs\?branch=main&event=push&head_sha=[a-f0-9]{{40}}&per_page=100|actions/runs/[1-9][0-9]*(?:/attempts/[1-9][0-9]*/jobs\?per_page=100|/artifacts\?per_page=100)?|actions/artifacts/[1-9][0-9]*(?:/zip)?|issues/326/comments\?per_page=100&since=[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}T[0-9]{{2}}:[0-9]{{2}}:[0-9]{{2}}Z|issues/comments/[1-9][0-9]{{0,18}})\Z")


def protected_get(token_path=TOKEN):
    raw=capture_host.protected_bytes(token_path,512)
    token=raw.decode("ascii").strip()
    c.require(re.fullmatch(r"[A-Za-z0-9_]{20,255}",token) is not None,"Invalid protected Actions credential")
    env={"PATH":"/usr/bin:/bin","LANG":"C.UTF-8","GH_TOKEN":token,
         "GH_PROMPT_DISABLED":"1","GH_CONFIG_DIR":"/etc/velour",
         "GH_NO_UPDATE_NOTIFIER":"1","GH_NO_EXTENSION_UPDATE_NOTIFIER":"1"}
    def get(endpoint):
        c.require(isinstance(endpoint,str) and ENDPOINT.fullmatch(endpoint) is not None,
                  "Unexpected CI read endpoint")
        result=subprocess.run([GH,"api","--hostname","github.com","--method","GET",s.PREFIX+endpoint],
            env=env,stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,stdout=subprocess.PIPE,
            timeout=30,check=True)
        c.require(0<len(result.stdout)<=c.LIMIT,"Missing or oversized CI evidence")
        return result.stdout
    return get


def observe(repo, live, *, get=None):
    """Verify exact main even when no application switch is necessary."""
    proof=release_candidate.proposal(repo,live,get=protected_get() if get is None else get)
    c.require(proof["kind"]=="unprivileged-release-proposal" and proof["live_claim"]==live
              and proof["repository"]==c.REPO and proof["deploy_authorized"] is False
              and proof["write_authorized"] is False
              and proof["delivery_scope"]["application"] in {"changed","unchanged","hold"},
              "No verified current-main observation")
    receipt={"repository":c.REPO,"revision":proof["target"],"run_id":proof["ci_run"],
             "event":"push","status":"completed","conclusion":"success"}
    return receipt,proof


def acquire(repo, live, *, get=None):
    """Reuse the reviewed canonical verifier, never execute target code."""
    receipt,proof=observe(repo,live,get=get)
    c.require(proof["delivery_scope"]["application"]=="changed",
              "No verified application candidate")
    return receipt,proof

def verify_current(config, live, *, get=None):
    """The protected proof binds the exact attempt to the request/approval.
    Revalidate mutable GitHub run identity at every release gate. Never reuse
    a bare green run ID after a rerun or current-main change.
    """
    proof=offsite.object_json(capture_host.protected_bytes(config["ci_proof"],16384))
    c.require(release_approval.digest(proof)==config["ci_proof_sha256"]
              and proof["kind"]=="unprivileged-release-proposal"
              and proof["repository"]==c.REPO and proof["live_claim"]==live
              and proof["target"]==config["target"] and proof["ci_run"]==config["ci_run"]
              and proof["ci_attempt"]==config["ci_attempt"]
              and proof["deploy_authorized"] is False and proof["write_authorized"] is False,
              "Protected CI proof changed")
    get=protected_get() if get is None else get
    run=release_candidate.latest_push(config["target"],get)
    c.require(run["id"]==config["ci_run"] and run["run_attempt"]==config["ci_attempt"]
              and release_candidate.run_identity(run)==proof["ci_run_identity"],
              "CI run or attempt superseded")
    return proof


# Cache is usable only inside a versioned installed bundle. A new reviewed
# operator revision always reacquires evidence, even for the same source.
OPERATOR_REVISION=Path(__file__).resolve().parent.name
NOOP_KIND="delivery-noop-observation"


def noop_proof(proof):
    c.require(isinstance(proof,dict) and proof.get("format")==1
              and proof.get("kind")=="unprivileged-release-proposal"
              and proof.get("repository")==c.REPO
              and all(isinstance(proof.get(k),str) and c.SHA.fullmatch(proof[k])
                      for k in ("live_claim","target"))
              and proof.get("deploy_authorized") is False
              and proof.get("write_authorized") is False
              and proof.get("immutable_artifact_required") is False
              and proof.get("live_attestation_required") is True
              and proof.get("protected_request_required") is True
              and proof.get("delivery_scope",{}).get("application")=="unchanged",
              "Invalid non-authorizing no-op proof")
    return proof


def read_noop(path, *, uid=0):
    raw=capture_host.protected_bytes(path,16384,uid=uid)
    record=offsite.object_json(raw)
    c.require(isinstance(record,dict) and set(record)=={"format","kind","operator_revision","proof"}
              and type(record["format"]) is int and record["format"]==1
              and record["kind"]==NOOP_KIND
              and isinstance(record["operator_revision"],str) and c.SHA.fullmatch(record["operator_revision"])
              and offsite.json_bytes(record)==raw,"Invalid protected no-op observation")
    noop_proof(record["proof"])
    return record,raw


def reuse_noop(repo,live,path,*,get=None,uid=0):
    """Reuse a completed observation only for a no-switch decision.

    Caller owns the existing release lock. This record is never an image,
    approval, candidate proof or substitute for verify_current on activation.
    """
    if not c.SHA.fullmatch(OPERATOR_REVISION) or not (path.exists() or path.is_symlink()):
        return None
    record,raw=read_noop(path,uid=uid)
    proof=record["proof"]
    if record["operator_revision"]!=OPERATOR_REVISION or proof["live_claim"]!=live:
        return None
    target=s.current_main(repo)
    if proof["target"]!=target:
        return None
    plan=release_gate.plan(str(repo),live,target)
    c.require(plan["delivery_scope"]["application"]=="unchanged"
              and proof["delivery_scope"]==plan["delivery_scope"]
              and proof["delivery"]==plan["delivery"]
              and proof["checkout"]==c.commit(repo,target),
              "Cached no-op source differs from exact current plan")
    get=protected_get() if get is None else get
    run=release_candidate.latest_push(target,get)
    if (run["id"]!=proof["ci_run"] or run["run_attempt"]!=proof["ci_attempt"]
            or release_candidate.run_identity(run)!=proof["ci_run_identity"]):
        return None
    c.require(s.current_main(repo)==target
              and release_gate.plan(str(repo),live,target)==plan
              and read_noop(path,uid=uid)==(record,raw),
              "No-op observation changed during revalidation")
    receipt={"repository":c.REPO,"revision":target,"run_id":run["id"],
             "event":"push","status":"completed","conclusion":"success"}
    return receipt,proof


def record_noop(path,proof,*,uid=0):
    """Publish only after a complete canonical observation and live preflight."""
    if not c.SHA.fullmatch(OPERATOR_REVISION):
        return
    noop_proof(proof)
    # The fixed cache is beside the protected server request. Check the
    # parent even on first publication; never replace an untrusted file.
    capture_host.release_evidence.protected_ancestors(path)
    fd=offsite.dir_fd(path.parent,uid,0o022)
    try:
        if path.exists() or path.is_symlink():
            read_noop(path,uid=uid)
        value={"format":1,"kind":NOOP_KIND,"operator_revision":OPERATOR_REVISION,"proof":proof}
        c.require(len(offsite.json_bytes(value))<=16384,"No-op observation exceeds bound")
        capture_point.durable_json(path,value)
        c.require(read_noop(path,uid=uid)[0]==value,"No-op observation publication changed")
    finally:
        import os
        os.close(fd)
