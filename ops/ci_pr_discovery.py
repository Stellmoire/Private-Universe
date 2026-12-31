"""Read-only discovery of a current main squash's exact PR CI candidate.

The result is only input to an independent provenance verifier. It never
authorizes omitting tests, merging, or deployment.
"""
import argparse
import json
import subprocess
import zipfile

if __package__:
    from ops import ci_provenance as c, ci_shadow as s, ci_parallel_inspect as inspector
else:
    import ci_provenance as c, ci_shadow as s, ci_parallel_inspect as inspector


def discover(repo, get=s.api, main=s.current_main):
    target = main(repo)
    c.require(isinstance(target, str) and c.SHA.fullmatch(target),
              "Invalid current target")
    obj = c.commit(repo, target)
    c.require(len(obj["parents"]) == 1, "Not a single-parent squash")
    base = obj["parents"][0]
    association_path = f"commits/{target}/pulls?per_page=100"
    associations = s.metadata(association_path, get)
    c.require(isinstance(associations, list) and len(associations) == 1,
              "Missing or ambiguous target PR association")
    candidate = associations[0]
    number = s.positive(candidate["number"])
    pr_path = f"pulls/{number}"
    pr = s.metadata(pr_path, get)
    def identity(value):
        return (value["number"], value["merge_commit_sha"], value["merged_at"],
                value["base"]["sha"], value["base"]["ref"],
                value["base"]["repo"]["id"], value["head"]["sha"],
                value["head"]["ref"], value["head"]["repo"]["id"])
    c.require(identity(candidate) == identity(pr) and pr["merged"] is True
              and pr["merged_at"] is not None
              and pr["merge_commit_sha"] == target
              and pr["base"]["sha"] == base and pr["base"]["ref"] == "main"
              and pr["base"]["repo"]["id"] == c.REPO_ID
              and pr["head"]["repo"]["id"] == c.REPO_ID,
              "Not the current same-repository merged PR")
    head = pr["head"]["sha"]
    c.require(isinstance(head, str) and c.SHA.fullmatch(head) and head != target,
              "Invalid PR head")
    runs_path = f"actions/runs?event=pull_request&head_sha={head}&per_page=100"
    listing = s.metadata(runs_path, get)
    runs = listing["workflow_runs"]
    c.require(isinstance(runs, list) and type(listing["total_count"]) is int
              and listing["total_count"] == len(runs) <= 100,
              "Incomplete CI run listing")
    matching = [run for run in runs if run["workflow_id"] == c.WORKFLOW_ID]
    c.require(len(matching) == 1, "Missing or ambiguous CI candidate")
    selected = matching[0]
    run_id = s.positive(selected["id"])
    run_path = f"actions/runs/{run_id}"
    run = s.metadata(run_path, get)
    def run_identity(value):
        return (value["id"], value["run_attempt"], value["workflow_id"],
                value["path"], value["event"], value["head_sha"],
                value["head_branch"], value["repository"]["id"],
                value["head_repository"]["id"], value["status"],
                value["conclusion"], value["updated_at"])
    c.require(run_identity(selected) == run_identity(run)
              and run["id"] == run_id and s.positive(run["run_attempt"])
              and run["workflow_id"] == c.WORKFLOW_ID
              and run["path"] == c.WORKFLOW
              and run["event"] == "pull_request"
              and run["head_sha"] == head and run["head_branch"] == pr["head"]["ref"]
              and run["repository"]["id"] == c.REPO_ID
              and run["head_repository"]["id"] == c.REPO_ID
              and run["status"] == "completed" and run["conclusion"] == "success",
              "CI candidate not exact and successful")
    # Discovery cannot claim proof if a concurrent run/merge changes the inputs.
    c.require(s.metadata(association_path, get) == associations
              and identity(s.metadata(pr_path, get)) == identity(pr)
              and s.metadata(runs_path, get) == listing
              and run_identity(s.metadata(run_path, get)) == run_identity(run)
              and main(repo) == target, "Discovery changed")
    return {"decision": "parallel-pr-candidate-discovered",
            "target": target, "base": base, "head": head, "pr": number,
            "pr_run": run_id, "attempt": run["run_attempt"],
            "artifact_integrity_verified": False,
            "immutable_runtime_inputs_verified": False,
            "skip_authorized": False, "deploy_authorized": False}



def auto_preflight(repo, get=s.api, main=s.current_main, *, now=None):
    """Discover and independently verify the same fresh candidate, no skip."""
    candidate = discover(repo, get, main)
    options = {} if now is None else {"now": now}
    proof = inspector.source_preflight(
        repo, candidate["pr"], candidate["pr_run"], get, main, **options)
    c.require(proof["decision"] == "parallel-pr-source-verified"
              and proof["target"] == candidate["target"]
              and proof["pr"]["run_id"] == candidate["pr_run"]
              and proof["pr"]["attempt"] == candidate["attempt"]
              and proof["pr"]["checkout"]["parents"] == [candidate["base"], candidate["head"]]
              and proof["skip_authorized"] is False
              and proof["deploy_authorized"] is False
              and proof["immutable_runtime_inputs_verified"] is False,
              "Discovery and source proof differ")
    c.require(discover(repo, get, main) == candidate,
              "Candidate changed after source verification")
    # Freshness is checked again after discovery, including time spent
    # acquiring metadata. The independent proof supplies the completion time.
    inspector.check_preflight_age(proof["completed_at"], proof["merged_at"],
                                  **options)
    return {**proof, "decision": "parallel-auto-source-verified",
            "candidate": candidate, "artifact_integrity_verified": True,
            "skip_authorized": False, "deploy_authorized": False}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--auto-preflight", action="store_true")
    args = parser.parse_args()
    try:
        repo = s.verified_repository(args.repo)
        result = auto_preflight(repo) if args.auto_preflight else discover(repo)
    except (ValueError, KeyError, TypeError, AttributeError, OSError,
            subprocess.SubprocessError, RuntimeError, IndexError, zipfile.BadZipFile):
        result = {"decision": "full-check", "reason": "missing or ambiguous CI candidate",
                  "artifact_integrity_verified": False,
                  "immutable_runtime_inputs_verified": False,
                  "skip_authorized": False, "deploy_authorized": False}
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
