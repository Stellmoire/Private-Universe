"""Conservative source-only release classification. Never grants deployment."""
import argparse
import json
import re
import subprocess

if __package__:
    from . import migration_intent, release_schema_probe
else:
    import migration_intent
    import release_schema_probe

SHA = re.compile(r"[0-9a-f]{40}\Z")
# JS/HTML can change ACL-facing behavior and are not proven presentation-only.
PRESENTATION = frozenset({"public/style.css"})
NONRUNTIME = ("docs/", "test/")
# Dockerfile/.dockerignore are build inputs, not database schema inputs.
# Keep the existing risk gate separate from the application delivery scope.
SOURCE_ONLY = ("docs/", "test/", "ops/", "scripts/", ".github/workflows/")
SOURCE_FILES = frozenset({"README.md", "AGENTS.md", "SECURITY.md", ".gitignore"})
BUILD = frozenset({"Dockerfile", ".dockerignore", "package.json", "package-lock.json"})
PUBLIC = frozenset({"public/app.js", "public/style.css", "public/index.html", "public/entry-art.js"})
SERVER = re.compile(r"server/[a-zA-Z0-9_.-]+\.mjs\Z")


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


def delivery_scope(paths):
    """What needs a new application artifact? Not a trust/approval decision."""
    runtime, tooling, unknown = [], [], []
    for path in sorted(set(paths)):
        if path in PUBLIC or path in BUILD or SERVER.fullmatch(path):
            runtime.append(path)
        elif path in SOURCE_FILES or path.startswith(SOURCE_ONLY):
            tooling.append(path)
        else:
            unknown.append(path)
    return {"runtime_paths": runtime, "source_only_paths": tooling,
            "unclassified_paths": unknown,
            "application": "hold" if unknown else ("changed" if runtime else "unchanged")}


def delivery_route(scope, *, old_observation=None, target_observation=None):
    """Decision support from trusted local read-only observations, never approval.

    Source scope alone never proves database compatibility. Do not call the
    migration executor for a no-op, or infer compatibility from a filename.
    The existing protected operator gates remain authoritative until the
    corresponding fast activation path is reviewed and installed.
    """
    base = {"application": scope["application"], "deploy_authorized": False,
            "write_authorized": False}
    if scope["application"] == "hold":
        return {**base, "route": "hold", "build": "hold", "migration": "unknown"}
    if scope["application"] == "unchanged":
        return {**base, "route": "source-only", "build": "none", "migration": "not-applicable"}
    if old_observation is None and target_observation is None:
        return {**base, "route": "schema-check", "build": "required", "migration": "check-required"}
    try:
        # Legacy deployments may lack a versioned catalog. Do not require
        # the old report to be no-op in order to recognize a real pending
        # migration in the target. Missing old evidence cannot prove fast path.
        target = migration_intent.plan_report(target_observation)
        if target["decision"] != "no-op":
            return {**base, "route": "migration-candidate", "build": "required",
                    "migration": "required"}
        old = release_schema_probe.noop(old_observation)
        release_schema_probe.noop(target)
        if old != target:
            raise ValueError("Different schema observations")
    except (ValueError, TypeError, KeyError, AttributeError):
        return {**base, "route": "hold", "build": "required", "migration": "unknown"}
    return {**base, "route": "compatible-candidate", "build": "required", "migration": "none"}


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
    scope = delivery_scope(paths)
    route = delivery_route(scope)
    # Retain legacy protected activation requirements for actual runtime
    # changes. This planner must not loosen an installed operator's gates.
    if route["route"] == "source-only":
        required = ["exact-target-green-ci", "source-review"]
    elif route["route"] == "hold":
        required = ["exact-target-green-ci", "classify-unrecognized-inputs"]
    else:
        required = ["exact-target-green-ci", "operator-approval", "immutable-image",
                    "runtime-rollback", "post-switch-smoke", "read-only-schema-check"] + (
                        ["recent-independent-restore"] if risk == "presentation" else
                        ["quiesced-native-and-relay-backup", "exact-independent-restore",
                         "migration-and-rollback-rehearsal"] if risk == "high" else [])
    return {"live": live, "target": target, "risk": risk, "paths": sorted(paths),
            "delivery_scope": scope, "delivery": route, "required": required,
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
