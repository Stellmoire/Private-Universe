"""Conservative source-only release classification. Never grants deployment."""
import argparse
import json
import re
import subprocess

SHA = re.compile(r"[0-9a-f]{40}\Z")
# JS/HTML can change ACL-facing behavior and are not proven presentation-only.
PRESENTATION = frozenset({"public/style.css"})
NONRUNTIME = ("docs/", "test/")


def git(repo, *args):
    return subprocess.check_output(["git", "-C", repo, *args], stderr=subprocess.DEVNULL)


def classify(paths):
    runtime = sorted({p for p in paths if not p.startswith(NONRUNTIME)})
    if not runtime:
        return "no-runtime-change"
    if set(runtime) <= PRESENTATION:
        return "presentation"
    # Unknown, server, dependencies, auth, migrations, CI and deploy changes
    # never acquire a lower risk automatically.
    return "high"


def plan(repo, live, target):
    if not SHA.fullmatch(live) or not SHA.fullmatch(target):
        raise ValueError("Exact commit SHAs required")
    if git(repo, "rev-parse", "origin/main").decode().strip() != target:
        raise ValueError("Target is not the fetched main")
    for sha in (live, target):
        if git(repo, "rev-parse", sha + "^{commit}").decode().strip() != sha:
            raise ValueError("Commit identity mismatch")
    git(repo, "merge-base", "--is-ancestor", live, target)
    paths = [p.decode("utf-8", "strict") for p in
             git(repo, "diff", "--no-renames", "--name-only", "-z", live, target).split(b"\0") if p]
    risk = classify(paths)
    return {"live": live, "target": target, "risk": risk, "paths": sorted(paths),
            "required": ["exact-target-green-ci", "operator-approval", "immutable-image",
                         "runtime-rollback", "post-switch-smoke"] + (
                            ["recent-independent-restore"] if risk == "presentation" else
                            ["quiesced-native-and-relay-backup", "exact-independent-restore",
                             "migration-and-rollback-rehearsal"] if risk == "high" else []),
            "deploy_authorized": False}


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--repo", required=True)
    p.add_argument("--live", required=True)
    p.add_argument("--target", required=True)
    a = p.parse_args()
    try:
        print(json.dumps(plan(a.repo, a.live, a.target), sort_keys=True))
    except (ValueError, subprocess.SubprocessError, OSError):
        p.exit(2, "HOLD: release provenance or classification failed\n")
