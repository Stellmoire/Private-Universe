"""Hosted read-only shadow observation; never authorizes reuse."""
import json
import os
import re
import subprocess
import zipfile

from pathlib import Path

if __package__:
    from ops import ci_pr_discovery as discovery, ci_parallel_inspect as inspector
else:
    import ci_pr_discovery as discovery, ci_parallel_inspect as inspector
if __package__:
    from ops import ci_provenance as c, ci_shadow as s
else:
    import ci_provenance as c, ci_shadow as s


def verified_repository(repo):
    repo = Path(repo).resolve(strict=True)
    # Pinned checkout may use the HTTPS URL without a .git suffix.
    origin = c.git(repo, "remote", "get-url", "origin").decode().strip()
    c.require(origin in (s.REMOTE, s.REMOTE.removesuffix(".git")),
              "Unexpected repository origin")
    return repo


def one_invocation_archive_reads(get):
    """Reuse only bounded archive bytes; never cache API metadata."""
    archives = {}

    def read(endpoint):
        if not re.fullmatch(r"actions/artifacts/[1-9][0-9]*/zip", endpoint):
            return get(endpoint)
        if endpoint not in archives:
            c.require(len(archives) < 6, "Unexpected extra archive download")
            raw = get(endpoint)
            c.require(isinstance(raw, bytes) and 0 < len(raw) <= c.LIMIT,
                      "Invalid archive bytes")
            archives[endpoint] = raw
        return archives[endpoint]

    return read


def observe(repo, env, get=s.api, main=s.current_main, fetch=None, *, now=None):
    c.require(env["GITHUB_EVENT_NAME"] == "push"
              and env["GITHUB_REF"] == "refs/heads/main"
              and env["GITHUB_REPOSITORY"] == c.REPO
              and int(env["GITHUB_REPOSITORY_ID"]) == c.REPO_ID
              and env["GITHUB_JOB"] == "verify-source"
              and env["RUNNER_ENVIRONMENT"] == "github-hosted",
              "Wrong hosted verifier identity")
    target = main(repo)
    c.require(env["GITHUB_SHA"] == target
              and c.git(repo, "rev-parse", "HEAD").decode().strip() == target,
              "Wrong hosted checkout")
    candidate = discovery.discover(repo, get, main)
    c.require(candidate["target"] == target, "Target changed")
    # GitHub removes refs/pull/N/merge after squash. Obtain the exact
    # tested object identity only from an integrity-checked prior archive.
    # Restrict to the known public remote, exact hex object, expected
    # two parents and target tree. Never checkout or execute that object.
    number = s.positive(candidate["pr"])
    target_tree = c.commit(repo, target)["tree"]
    def ensure_object(obj):
        c.require(set(obj) == {"commit", "tree", "parents"}
                  and isinstance(obj["commit"], str) and c.SHA.fullmatch(obj["commit"])
                  and obj["tree"] == target_tree
                  and obj["parents"] == [candidate["base"], candidate["head"]],
                  "Unexpected tested merge object")
        try:
            actual = c.commit(repo, obj["commit"])
        except subprocess.CalledProcessError:
            if fetch is None:
                c.git(repo, "fetch", "--no-tags", "--no-recurse-submodules",
                      s.REMOTE, obj["commit"])
            else:
                fetch(repo, obj["commit"])
            actual = c.commit(repo, obj["commit"])
        c.require(actual == obj, "Fetched object mismatch")
    # Keep mutable metadata reads live. Only archive bytes are shared across
    # the two independent validation passes within this invocation.
    get = one_invocation_archive_reads(get)
    evidence = inspector.acquire(repo, candidate["pr_run"], "pull_request",
                                 get, ensure_object=ensure_object)
    c.require(evidence["report"]["attempt"] == candidate["attempt"]
              and evidence["source"]["ref"] == f"refs/pull/{number}/merge"
              and evidence["source"]["checkout"]["parents"] == [candidate["base"], candidate["head"]]
              and evidence["source"]["checkout"]["tree"] == c.commit(repo,target)["tree"]
              and discovery.discover(repo,get,main) == candidate,
              "Previous source evidence mismatch")
    result = {"decision": "full-check", "artifact_integrity_verified": True,
              "verified_archives": len(evidence["report"]["artifacts"]),
              "target": target, "pr": number, "pr_run": candidate["pr_run"],
              "skip_authorized": False, "deploy_authorized": False,
              "immutable_runtime_inputs_verified": False}
    hermetic = evidence["report"].get("hermetic_unit")
    if hermetic is not None:
        result.update(hermetic_unit_execution_verified=True,
                      hermetic_test_count=hermetic["test_count"],
                      hermetic_image_id=hermetic["image_id"])
    distributions = evidence["report"].get("browser_distributions")
    if distributions is not None:
        result["browser_distribution_observations_verified"] = sorted(distributions)
        if all(proof.get("schema") == 2 for proof in distributions.values()):
            result["browser_native_startup_observations_verified"] = sorted(distributions)
            result["browser_native_startup_observed_status"] = {
                lane: proof["native_runtime"]["status"] for lane, proof in sorted(distributions.items())}
            result["browser_native_startup_observed_differences"] = {
                lane: proof["native_runtime"]["differences"] for lane, proof in sorted(distributions.items())}
            # Receipt integrity is not agreement or immutable execution evidence.
    try:
        # Code changes cannot qualify for the fixed Markdown-only preflight.
        # Avoid a redundant second acquisition, preserving the first proof.
        inspector.markdown_scope(repo, candidate["base"], target)
        options = {} if now is None else {"now": now}
        proof = discovery.auto_preflight(repo, get, main, **options)
        c.require(proof["candidate"] == candidate, "Candidate changed")
        result["decision"] = proof["decision"]
    except (ValueError, KeyError, TypeError, AttributeError, OSError,
            subprocess.SubprocessError, RuntimeError, IndexError, zipfile.BadZipFile):
        pass
    return result


def main():
    try:
        result = observe(verified_repository("."), os.environ)
    except (ValueError, KeyError, TypeError, AttributeError, OSError,
            subprocess.SubprocessError, RuntimeError, IndexError, zipfile.BadZipFile):
        result = {"decision": "full-check", "artifact_integrity_verified": False,
                  "skip_authorized": False, "deploy_authorized": False,
                  "immutable_runtime_inputs_verified": False}
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
