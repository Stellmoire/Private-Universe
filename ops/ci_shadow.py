"""Read-only acquisition of GitHub CI evidence, for operator shadow measurement.

Run reviewed local code with the existing authorized GitHub CLI. No dispatch,
write, token export, permissions change or skip/deploy decision.
"""
import argparse
import json
import subprocess
from pathlib import Path
if __package__:
    from ops import ci_provenance as c
else:
    import ci_provenance as c

PREFIX = "repos/" + c.REPO + "/"
REMOTE = "https://github.com/" + c.REPO + ".git"


def positive(value):
    if type(value) is not int or not 0 < value < 2**63:
        raise ValueError("Invalid numeric identity")
    return value


def api(endpoint):
    # All endpoints are built locally from validated integer identities.
    # No caller-supplied URLs, credentials or arbitrary CLI arguments.
    raw = subprocess.check_output(
        ["gh", "api", "--hostname", "github.com", "--method", "GET", PREFIX + endpoint],
        stderr=subprocess.DEVNULL, timeout=30)
    c.require(0 < len(raw) <= c.LIMIT, "Missing or oversized response")
    return raw


def metadata(endpoint, get=api):
    return c.decode(get(endpoint))


def acquire(run_id, event, get=api):
    run_id = positive(run_id)
    path = f"actions/runs/{run_id}"
    run = metadata(path, get)
    c.require(run["id"] == run_id, "Run identity changed")
    attempt = positive(run["run_attempt"])
    jobs = metadata(f"{path}/attempts/{attempt}/jobs?per_page=100", get)
    c.checked_run(run, jobs, event)
    artifacts = metadata(f"{path}/artifacts?per_page=100", get)
    values = artifacts["artifacts"]
    c.require(type(artifacts["total_count"]) is int and
              artifacts["total_count"] == len(values) <= 100,
              "Incomplete artifact listing")
    name = f"ci-provenance-{run_id}-{attempt}"
    matches = [a for a in values if a["name"] == name]
    c.require(len(matches) == 1, "Missing or duplicate attempt receipt")
    artifact_id = positive(matches[0]["id"])
    artifact_path = f"actions/artifacts/{artifact_id}"
    artifact = metadata(artifact_path, get)
    c.require(artifact == matches[0], "Artifact listing and identity mismatch")
    size = artifact["size_in_bytes"]
    c.require(type(size) is int and 0 < size <= c.LIMIT,
              "Invalid artifact size")
    archive = get(artifact_path + "/zip")
    c.require(len(archive) == size, "Archive size mismatch")
    c.receipt_from_archive(archive, artifact, run)
    # A rerun after metadata acquisition must not silently reuse the old
    # successful attempt. Read the current run again after downloading.
    after = metadata(path, get)
    fields = ("id", "run_attempt", "head_sha", "event", "workflow_id",
              "status", "conclusion", "updated_at")
    c.require(all(after[k] == run[k] for k in fields),
              "Run changed during acquisition")
    return {"run": run, "jobs": jobs, "artifact": artifact, "archive": archive}


def verified_repository(repo):
    repo = Path(repo).resolve(strict=True)
    c.require(c.git(repo, "remote", "get-url", "origin").decode().strip() == REMOTE,
              "Unexpected repository origin")
    return repo


def current_main(repo):
    # Fixed public remote; read only. No fetching arbitrary receipt refs or
    # checking out/executing untrusted code. Missing objects => full-check.
    output = c.git(repo, "ls-remote", "--exit-code", REMOTE, "refs/heads/main").decode().split()
    c.require(len(output) == 2 and output[1] == "refs/heads/main"
              and c.SHA.fullmatch(output[0]), "Invalid remote main")
    c.require(c.git(repo, "rev-parse", "origin/main").decode().strip() == output[0],
              "Fetch current reviewed main before shadow comparison")
    return output[0]


def inspect_run(repo, run_id, event, get=api):
    evidence = acquire(run_id, event, get)
    receipt = c.checked_receipt(repo, evidence, event)
    return {
        "decision": "receipt-verified", "skip_authorized": False,
        "deploy_authorized": False, "run_id": run_id,
        "attempt": evidence["run"]["run_attempt"],
        "artifact_id": evidence["artifact"]["id"],
        "archive_sha256": c.sha(evidence["archive"]),
        "checkout": receipt["source"]["checkout"],
        "job_seconds": c.job_seconds(evidence),
    }


def shadow(repo, number, pr_run, push_run, get=api, main=current_main):
    target = main(repo)
    merged_pr = metadata(f"pulls/{positive(number)}", get)
    c.require(merged_pr["number"] == number, "PR identity mismatch")
    pr = acquire(pr_run, "pull_request", get)
    push = acquire(push_run, "push", get)
    c.require(main(repo) == target, "Main advanced during measurement")
    result = c.compare(repo, pr, push, merged_pr)
    # Timing is measured even on rejected shadow candidates. It is not
    # savings until a separately approved reduced CI run actually occurs.
    result["observed_pr_job_seconds"] = c.job_seconds(pr)
    result["observed_push_job_seconds"] = c.job_seconds(push)
    result["measured_savings_seconds"] = 0
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    sub = parser.add_subparsers(dest="mode", required=True)
    p = sub.add_parser("inspect")
    p.add_argument("--run", type=int, required=True)
    p.add_argument("--event", choices=["pull_request", "push"], required=True)
    p = sub.add_parser("pair")
    p.add_argument("--pr", type=int, required=True)
    p.add_argument("--pr-run", type=int, required=True)
    p.add_argument("--push-run", type=int, required=True)
    args = parser.parse_args()
    try:
        repo = verified_repository(args.repo)
        result = (inspect_run(repo, args.run, args.event) if args.mode == "inspect"
                  else shadow(repo, args.pr, args.pr_run, args.push_run))
    except (ValueError, KeyError, TypeError, AttributeError, OSError,
            subprocess.SubprocessError, c.zipfile.BadZipFile, RuntimeError):
        result = {"decision": "full-check", "skip_authorized": False,
                  "deploy_authorized": False, "reason": "missing or nonmatching evidence",
                  "measured_savings_seconds": 0}
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
