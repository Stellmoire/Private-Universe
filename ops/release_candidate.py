"""Read-only current-main release handoff proposal.

Reuse the canonical parallel CI receipt verifier. A proposal is not an
operator attestation, a protected request, an image, or an approval. It
never writes host configuration or invokes any release operation.
"""
import argparse
import json
import subprocess
from urllib.parse import urlencode

if __package__:
    from ops import ci_hosted_shadow, ci_parallel_inspect, ci_provenance as c
else:
    import ci_hosted_shadow, ci_parallel_inspect, ci_provenance as c
if __package__:
    from ops import ci_shadow as s, release_gate
else:
    import ci_shadow as s, release_gate


def latest_push(target, get=s.api):
    c.require(isinstance(target,str) and c.SHA.fullmatch(target),"Exact main required")
    endpoint=f"actions/workflows/{c.WORKFLOW_ID}/runs?"+urlencode({
        "branch":"main","event":"push","head_sha":target,"per_page":100})
    listing=s.metadata(endpoint,get)
    runs=listing["workflow_runs"]
    c.require(type(listing["total_count"]) is int and
              0<listing["total_count"]==len(runs)<=100,"Missing or incomplete exact-main runs")
    ids=set();numbers=set()
    for run in runs:
        ident,number=s.positive(run["id"]),s.positive(run["run_number"])
        c.require(ident not in ids and number not in numbers
                  and run["head_sha"]==target and run["head_branch"]=="main"
                  and run["event"]=="push" and run["workflow_id"]==c.WORKFLOW_ID
                  and run["repository"]["id"]==c.REPO_ID
                  and run["repository"]["full_name"]==c.REPO
                  and run["head_repository"]["id"]==c.REPO_ID
                  and run["path"]==c.WORKFLOW,"Unexpected or ambiguous CI identity")
        ids.add(ident);numbers.add(number)
    newest=max(runs,key=lambda run:run["run_number"])
    c.require(newest["status"]=="completed" and newest["conclusion"]=="success",
              "Latest exact-main CI is not green")
    return newest


def run_identity(run):
    return {k:run[k] for k in ("id","run_number","run_attempt","head_sha","head_branch",
                                "event","workflow_id","path","status","conclusion",
                                "updated_at") if k in run}


def proposal(repo, live, get=s.api, main=s.current_main, acquire=ci_parallel_inspect.acquire):
    target=main(repo)
    plan=release_gate.plan(str(repo),live,target)
    run=latest_push(target,get)
    evidence=acquire(repo,run["id"],"push",get)
    c.require(run_identity(evidence["run"])==run_identity(run) and evidence["source"]["checkout"]==c.commit(repo,target)
              and evidence["report"]["decision"]=="parallel-receipts-verified"
              and evidence["report"]["deploy_authorized"] is False,
              "Exact current-attempt evidence mismatch")
    c.require(main(repo)==target and run_identity(latest_push(target,get))==run_identity(run)
              and release_gate.plan(str(repo),live,target)==plan,
              "Main, CI or source plan changed")
    return {"format":1,"kind":"unprivileged-release-proposal",
            "repository":c.REPO,"live_claim":live,"target":target,
            "ci_run":run["id"],"ci_attempt":run["run_attempt"],
            "ci_run_identity":run_identity(run),
            "checkout":evidence["source"]["checkout"],
            "ci_artifacts":evidence["report"]["artifacts"],
            "delivery":plan["delivery"],"delivery_scope":plan["delivery_scope"],
            "live_attestation_required":True,"protected_request_required":True,
            "immutable_artifact_required":plan["delivery_scope"]["application"]=="changed",
            "deploy_authorized":False,"write_authorized":False}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo",required=True)
    parser.add_argument("--live",required=True,help="Claimed live commit; not host attestation")
    args=parser.parse_args()
    try:
        repo=ci_hosted_shadow.verified_repository(args.repo)
        result=proposal(repo,args.live)
        print(json.dumps(result,sort_keys=True))
        return 0
    except (ValueError,TypeError,KeyError,AttributeError,OSError,
            subprocess.SubprocessError,c.zipfile.BadZipFile,RuntimeError):
        print(json.dumps({"decision":"hold","deploy_authorized":False,
                          "write_authorized":False},sort_keys=True))
        return 2


if __name__=="__main__":
    raise SystemExit(main())
