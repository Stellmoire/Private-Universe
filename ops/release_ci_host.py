"""Fixed protected read-only GitHub CI acquisition. Not a deployment grant."""
from pathlib import Path
import re
import subprocess

if __package__:
    from . import capture_host, ci_provenance as c, ci_shadow as s, release_candidate, release_approval, offsite
else:
    import capture_host
    import ci_provenance as c
    import ci_shadow as s
    import release_candidate
    import release_approval
    import offsite

TOKEN=Path("/etc/velour/github-actions-read.token")
GH="/usr/bin/gh"
# All endpoints are fixed CI verifier endpoints; never accept arbitrary URL,
# path, method, CLI args or credential from the release requester.
ENDPOINT=re.compile(rf"(?:actions/workflows/{c.WORKFLOW_ID}/runs\?branch=main&event=push&head_sha=[a-f0-9]{{40}}&per_page=100|actions/runs/[1-9][0-9]*(?:/attempts/[1-9][0-9]*/jobs\?per_page=100|/artifacts\?per_page=100)?|actions/artifacts/[1-9][0-9]*(?:/zip)?)\Z")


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
