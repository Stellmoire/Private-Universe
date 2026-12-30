"""Read-only diagnostic verification of the six-lane hosted CI topology.

Run reviewed local code with the existing GitHub CLI. Never authorizes reuse,
merge or deployment. The legacy same-tree comparator remains fail closed.
"""
import argparse
from datetime import datetime, timezone
import io
import json
import re
import subprocess
import zipfile

if __package__:
    from ops import ci_parallel as p, ci_provenance as c, ci_shadow as s, ci_hermetic_unit as h, ci_browser_inputs as b
else:
    import ci_parallel as p, ci_provenance as c, ci_shadow as s, ci_hermetic_unit as h, ci_browser_inputs as b

BASE = {"Set up job", "Complete job",
        "Run actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803"}
LANE_BASE = BASE | {"Record lane source identity", "Record lane receipt", "Upload lane receipt",
                    "Run actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38"}
NPM = "Run npm ci --ignore-scripts --no-audit --no-fund"
FFMPEG = "Install FFmpeg from Ubuntu packages"
PLAYWRIGHT = "Run npx --no-install playwright install --with-deps chromium"
REQUIRED = {
    "contracts": LANE_BASE | {NPM, "Run npm run check", "Run npm run check:public", "Run npm audit --audit-level=high"},
    "unit": LANE_BASE | {NPM, FFMPEG, "Run npm test"},
    "postgres": LANE_BASE | {NPM, FFMPEG, "Disposable PostgreSQL 18 integration and independent restore"},
    "browser-core": LANE_BASE | {NPM, FFMPEG, PLAYWRIGHT, "Run npm run test:browser:core"},
    "browser-extended": LANE_BASE | {NPM, FFMPEG, PLAYWRIGHT, "Run npm run test:browser:extended"},
    "container": LANE_BASE | {"Run bash scripts/check-relay-compose.sh", "Run bash scripts/smoke-container.sh"},
    "checks": BASE | {"Verify all required lane results"},
}
SHELL = "Install Chromium headless shell and dependencies"
REFRESH = "Refresh signed Ubuntu indexes"
RESTORE_CACHE = "Restore FFmpeg download cache"
SAVE_CACHE = "Save FFmpeg download cache"
MEDIA_LANES = {"unit", "postgres", "browser-core", "browser-extended"}
OPTIMIZED = {lane: (steps - ({PLAYWRIGHT} if lane.startswith("browser-") else set()))
             | ({SHELL} if lane.startswith("browser-") else set())
             | ({REFRESH, RESTORE_CACHE} if lane in MEDIA_LANES else set())
             | ({SAVE_CACHE} if lane == "unit" else set())
             for lane, steps in REQUIRED.items()}

BROWSER_PLAN = "Plan Chromium system package downloads"
BROWSER_RESTORE = "Restore Chromium system download cache"
BROWSER_SAVE = "Save Chromium system download cache"
BROWSER_CACHED = {lane: steps | ({BROWSER_PLAN, BROWSER_RESTORE}
                  if lane.startswith("browser-") else set())
                  | ({BROWSER_SAVE} if lane == "browser-core" else set())
                  for lane, steps in OPTIMIZED.items()}

HERMETIC_STEP = "Run hermetic unit source tests"
REMAINING_STEP = "Run remaining unit tests"
HERMETIC_UNIT = {lane: (steps - {"Run npm test"} | {HERMETIC_STEP, REMAINING_STEP}
                        if lane == "unit" else steps)
                 for lane, steps in BROWSER_CACHED.items()}

BROWSER_CONTENT = {lane: steps | ({b.STEP} if lane in b.LANES else set())
                   for lane, steps in HERMETIC_UNIT.items()}

SOURCE = {"repository", "repository_id", "run_id", "attempt", "event", "ref",
          "workflow_commit", "checkout", "workflow_sha256", "lock_sha256"}
ENV = {"RUNNER_OS", "RUNNER_ARCH", "ImageOS", "ImageVersion"}


def checked_jobs(run, jobs, event):
    c.require(event in ("push", "pull_request") and run["event"] == event
              and run["repository"]["id"] == c.REPO_ID
              and run["repository"]["full_name"] == c.REPO
              and run["head_repository"]["id"] == c.REPO_ID
              and run["workflow_id"] == c.WORKFLOW_ID and run["path"] == c.WORKFLOW
              and run["status"] == "completed" and run["conclusion"] == "success",
              "Wrong run or incomplete CI")
    values = jobs["jobs"]
    c.require(set(REQUIRED) == set(p.LANES) | {"checks"}
              and jobs["total_count"] == len(values) == len(REQUIRED)
              and {j["name"] for j in values} == set(REQUIRED), "Unexpected CI lanes")
    c.require(len({s.positive(j["id"]) for j in values}) == len(values), "Duplicate jobs")
    optimized = any(t["name"] in {SHELL, REFRESH, RESTORE_CACHE, SAVE_CACHE}
                    for j in values for t in j["steps"])
    browser_cached = any(t["name"] in {BROWSER_PLAN, BROWSER_RESTORE, BROWSER_SAVE}
                         for j in values for t in j["steps"])
    hermetic = any(t["name"] in {HERMETIC_STEP, REMAINING_STEP}
                   for j in values for t in j["steps"])
    browser_content = any(t["name"] == b.STEP for j in values for t in j["steps"])
    required = (BROWSER_CONTENT if browser_content else HERMETIC_UNIT if hermetic
                else BROWSER_CACHED if browser_cached else OPTIMIZED if optimized else REQUIRED)
    for j in values:
        c.require(j["run_id"] == run["id"] and j["run_attempt"] == run["run_attempt"]
                  and j["status"] == "completed" and j["conclusion"] == "success",
                  "Unsuccessful or stale lane")
        names = [t["name"] for t in j["steps"]]
        c.require(len(names) == len(set(names)) and required[j["name"]] <= set(names)
                  and (not optimized or PLAYWRIGHT not in names)
                  and (not hermetic or "Run npm test" not in names)
                  and all(t["status"] == "completed" and
                          (t["conclusion"] == "success" or
                           optimized and j["name"] == "unit" and
                           t["name"] == SAVE_CACHE and t["conclusion"] == "skipped" or
                           browser_cached and j["name"] == "browser-core" and
                           t["name"] == BROWSER_SAVE and t["conclusion"] == "skipped")
                          for t in j["steps"]), "Missing or unsuccessful lane steps")
    return values


def checked_receipt(repo, lane, run, artifact, raw, *, ensure_object=None):
    c.require(artifact["name"] == f'ci-lane-{lane}-{run["id"]}-{run["run_attempt"]}'
              and artifact["expired"] is False
              and artifact["workflow_run"]["id"] == run["id"]
              and artifact["workflow_run"]["repository_id"] == c.REPO_ID
              and artifact["workflow_run"]["head_repository_id"] == c.REPO_ID
              and artifact["workflow_run"]["head_sha"] == run["head_sha"]
              and 0 < len(raw) == artifact["size_in_bytes"] <= c.LIMIT
              and artifact["digest"] == "sha256:" + c.sha(raw), "Wrong artifact binding")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        members = z.infolist()
        c.require(len(members) == 1 and members[0].filename == "velour-lane-receipt.json"
                  and 0 < members[0].file_size <= c.LIMIT
                  and not members[0].flag_bits & 1 and not members[0].is_dir(),
                  "Unexpected archive entries")
        r = c.decode(z.read(members[0]))
    x, t = r["source"], r["toolchain"]
    hermetic = r["schema"] == 3 and lane == "unit"
    browser_content = r["schema"] == 3 and lane in b.LANES
    fields = ({"schema", "lane", "source", "toolchain"}
              | ({"hermetic"} if hermetic else set())
              | ({"browser_distribution"} if browser_content else set()))
    c.require(set(r) == fields
              and type(r["schema"]) is int and (r["schema"] == 2 or hermetic or browser_content) and r["lane"] == lane
              and set(x) == SOURCE and x["repository"] == c.REPO
              and x["repository_id"] == c.REPO_ID and x["run_id"] == run["id"]
              and x["attempt"] == run["run_attempt"] and x["event"] == run["event"],
              "Wrong receipt identity")
    obj = x["checkout"]
    if ensure_object is not None:
        ensure_object(obj)
    c.require(c.commit(repo, obj["commit"]) == obj
              and x["workflow_commit"] == obj["commit"]
              and x["workflow_sha256"] == c.blob_digest(repo, obj["commit"], c.WORKFLOW)
              and x["lock_sha256"] == c.blob_digest(repo, obj["commit"], "package-lock.json"),
              "Source fingerprint mismatch")
    if run["event"] == "push":
        c.require(x["ref"] == "refs/heads/main" and run["head_branch"] == "main"
                  and obj["commit"] == run["head_sha"], "Wrong main source")
    else:
        # Diagnostic only: this is not independent PR association proof.
        c.require(re.fullmatch(r"refs/pull/[1-9][0-9]*/merge", x["ref"])
                  and len(obj["parents"]) == 2 and obj["parents"][1] == run["head_sha"],
                  "Wrong tested merge source")
    c.require(set(t) == set(p.LANES[lane]) | ENV
              and all(isinstance(v, str) and 0 < len(v) <= 128 for v in t.values())
              and all(c.DIGEST.fullmatch(t[k]) for k in p.LANES[lane]), "Invalid toolchain")
    if hermetic:
        h.verify_receipt(repo, x, r["hermetic"])
    if browser_content:
        b.verify(repo, x, r["browser_distribution"], t["browser"])
    if lane in b.LANES:
        workflow = c.git(repo, "show", obj["commit"] + ":" + c.WORKFLOW)
        c.require(browser_content == (b.STEP.encode() in workflow),
                  "Browser receipt and source policy differ")
    return r


def acquire(repo, run_id, event, get=s.api, *, ensure_object=None):
    run_id = s.positive(run_id)
    path = f"actions/runs/{run_id}"
    run = s.metadata(path, get)
    c.require(run["id"] == run_id, "Run identity changed")
    attempt = s.positive(run["run_attempt"])
    jobs = checked_jobs(run, s.metadata(f"{path}/attempts/{attempt}/jobs?per_page=100", get), event)
    listing = s.metadata(f"{path}/artifacts?per_page=100", get)
    listed = listing["artifacts"]
    names = {f"ci-lane-{lane}-{run_id}-{attempt}": lane for lane in p.LANES}
    c.require(listing["total_count"] == len(listed) <= 100
              and len({s.positive(a["id"]) for a in listed}) == len(listed)
              and len({a["name"] for a in listed}) == len(listed),
              "Incomplete or ambiguous artifact listing")
    # GitHub keeps artifacts from earlier attempts of a rerun. They must
    # never satisfy a required receipt for the current attempt.
    values = []
    for a in listed:
        if a["name"] in names:
            values.append(a)
            continue
        prior = re.fullmatch(rf"ci-lane-(.+)-{run_id}-([1-9][0-9]*)", a["name"])
        c.require(prior is not None and prior[1] in p.LANES
                  and int(prior[2]) < attempt, "Unexpected attempt artifact")
    c.require(len(values) == len(names) and {a["name"] for a in values} == set(names),
              "Missing current-attempt receipts")
    source = None
    artifacts = {}
    toolchains = {}
    hermetic_proof = None
    browser_proofs = {}
    unit_job = next(j for j in jobs if j["name"] == "unit")
    hermetic_required = any(t["name"] == HERMETIC_STEP for t in unit_job["steps"])
    for a in values:
        lane = names[a["name"]]
        ap = f'actions/artifacts/{a["id"]}'
        c.require(s.metadata(ap, get) == a and 0 < a["size_in_bytes"] <= c.LIMIT,
                  "Artifact metadata mismatch")
        receipt = checked_receipt(repo, lane, run, a, get(ap + "/zip"), ensure_object=ensure_object)
        x = receipt["source"]
        if lane == "unit":
            c.require(("hermetic" in receipt) == hermetic_required,
                      "Unit receipt and executed topology differ")
            hermetic_proof = receipt.get("hermetic")
        if lane in b.LANES:
            job = next(j for j in jobs if j["name"] == lane)
            c.require(("browser_distribution" in receipt) ==
                      any(t["name"] == b.STEP for t in job["steps"]),
                      "Browser receipt and executed topology differ")
            if "browser_distribution" in receipt:
                browser_proofs[lane] = receipt["browser_distribution"]
        toolchains[lane] = receipt["toolchain"]
        c.require(source is None or x == source, "Lane source divergence")
        source = x
        artifacts[lane] = {"id": a["id"], "sha256": a["digest"][7:]}
    after = s.metadata(path, get)
    c.require(after == run, "Run changed during acquisition")
    def time(value):
        t = datetime.fromisoformat(value.replace("Z", "+00:00"))
        c.require(t.tzinfo is not None, "Missing timezone")
        return t
    start = time(run["created_at"])
    times = {}
    for j in jobs:
        elapsed = (time(j["completed_at"]) - time(j["started_at"])).total_seconds()
        c.require(0 <= elapsed <= 86400 and time(j["started_at"]) >= start, "Invalid timing")
        times[j["name"]] = int(elapsed)
    wall = int((max(time(j["completed_at"]) for j in jobs) - start).total_seconds())
    c.require(0 < wall <= 86400, "Invalid wall time")
    report = {"decision": "parallel-receipts-verified", "skip_authorized": False, "deploy_authorized": False,
            "run_id": run_id, "attempt": attempt, "checkout": source["checkout"],
            "artifacts": artifacts, "wall_seconds": wall, "runner_seconds": sum(times.values()),
            "lane_seconds": times}
    if hermetic_proof is not None:
        report["hermetic_unit"] = hermetic_proof
    if browser_proofs:
        c.require(set(browser_proofs) == b.LANES, "Incomplete browser distribution evidence")
        report["browser_distributions"] = browser_proofs
    return {"run": run, "source": source, "toolchains": toolchains, "report": report,
            "completed_at": max(time(j["completed_at"]) for j in jobs)}


def inspect(repo, run_id, event, get=s.api):
    return acquire(repo, run_id, event, get)["report"]


def bind_pr_source(repo, number, pr_run, get, main):
    """Independently acquire the full successful PR and exact current squash."""
    number, pr_run = map(s.positive, (number, pr_run))
    target = main(repo)
    path = f"pulls/{number}"
    pr = s.metadata(path, get)
    c.require(pr["number"] == number and pr["merged"] is True
              and pr["base"]["ref"] == "main" and pr["base"]["repo"]["id"] == c.REPO_ID
              and pr["head"]["repo"]["id"] == c.REPO_ID
              and pr["merge_commit_sha"] == target, "Not current same-repository merged PR")
    a = acquire(repo, pr_run, "pull_request", get)
    ap = a["source"]
    base, head = pr["base"]["sha"], pr["head"]["sha"]
    obj = c.commit(repo, target)
    c.require(ap["ref"] == f"refs/pull/{number}/merge"
              and a["run"]["head_sha"] == head
              and ap["checkout"]["parents"] == [base, head]
              and obj["parents"] == [base] and ap["checkout"]["tree"] == obj["tree"],
              "Wrong exact PR/squash relationship")
    associations = a["run"]["pull_requests"]
    c.require(isinstance(associations, list), "Invalid PR associations")
    associated_path = None
    if not associations:
        # GitHub sometimes returns no run-level PR associations after squash.
        # Independently query the exact head's associated PRs; reject ambiguous,
        # missing or paginated results. No fallback on conflicting run metadata.
        c.require(c.SHA.fullmatch(head) and a["run"]["head_branch"] == pr["head"]["ref"],
                  "Wrong associated head branch")
        associated_path = f"commits/{head}/pulls?per_page=100"
        associations = s.metadata(associated_path, get)
        c.require(isinstance(associations, list) and len(associations) == 1
                  and associations[0]["merged_at"] is not None
                  and associations[0]["merge_commit_sha"] == target
                  and associations[0]["base"]["repo"]["id"] == c.REPO_ID
                  and associations[0]["head"]["repo"]["id"] == c.REPO_ID
                  and associations[0]["base"]["ref"] == "main"
                  and associations[0]["head"]["ref"] == pr["head"]["ref"],
                  "Missing unambiguous commit-associated PR")
    c.require(len(associations) == 1 and associations[0]["number"] == number
              and associations[0]["base"]["sha"] == base
              and associations[0]["head"]["sha"] == head, "Missing exact PR association")
    c.require(ap["workflow_sha256"] == c.blob_digest(repo, target, c.WORKFLOW) ==
              c.blob_digest(repo, base, c.WORKFLOW)
              and ap["lock_sha256"] == c.blob_digest(repo, target, "package-lock.json") ==
              c.blob_digest(repo, base, "package-lock.json"), "Workflow or lock drift")
    return {"target": target, "base": base, "object": obj, "pr": pr, "path": path,
            "evidence": a, "associated_path": associated_path, "associations": associations}


def recheck_pr_source(repo, proof, get, main):
    run = proof["evidence"]["run"]
    c.require(s.metadata(f'actions/runs/{run["id"]}', get) == run,
              "Run changed during pair measurement")
    if proof["associated_path"] is not None:
        c.require(s.metadata(proof["associated_path"], get) == proof["associations"],
                  "Commit association changed during measurement")
    c.require(s.metadata(proof["path"], get) == proof["pr"] and main(repo) == proof["target"],
              "PR or main changed during measurement")


def pair(repo, number, pr_run, push_run, get=s.api, main=s.current_main):
    """Shadow measurement only, never permission to omit a job."""
    c.require(s.positive(pr_run) != s.positive(push_run), "Distinct runs required")
    proof = bind_pr_source(repo, number, pr_run, get, main)
    a = proof["evidence"]
    target, base = proof["target"], proof["base"]
    ap = a["source"]
    b = acquire(repo, push_run, "push", get)
    bp = b["source"]
    c.require(bp["ref"] == "refs/heads/main" and b["run"]["head_sha"] == target
              and bp["checkout"] == proof["object"], "Wrong exact main source")
    c.require(ap["workflow_sha256"] == bp["workflow_sha256"]
              and ap["lock_sha256"] == bp["lock_sha256"], "Workflow or lock drift")
    paths = [path.decode("utf-8") for path in c.git(
        repo, "diff", "--no-renames", "--name-only", "-z", base, target).split(b"\0") if path]
    c.require(bool(paths) and all(path == "public/style.css" or path.startswith("docs/")
                                  for path in paths), "Outside initial shadow scope")
    # Report only field names, never untrusted values or raw host metadata.
    # This is observed equality after both runs, not permission to reuse.
    differences = {lane: sorted(key for key in a["toolchains"][lane]
                                if a["toolchains"][lane][key] != b["toolchains"][lane][key])
                   for lane in p.LANES}
    a_browser = a["report"].get("browser_distributions", {})
    b_browser = b["report"].get("browser_distributions", {})
    for lane in ("browser-core", "browser-extended"):
        if a_browser.get(lane) != b_browser.get(lane):
            differences[lane] = sorted(differences[lane] + ["browser_distribution"])
        if any(proof.get("schema") == 2 and proof["native_runtime"]["status"] != "match"
               for proof in (a_browser.get(lane, {}), b_browser.get(lane, {}))):
            differences[lane] = sorted(differences[lane] + ["browser_native_runtime_drift"])
    # Revalidate both attempts and PR identity after the second acquisition.
    run = b["run"]
    c.require(s.metadata(f'actions/runs/{run["id"]}', get) == run,
              "Run changed during pair measurement")
    recheck_pr_source(repo, proof, get, main)
    drift = any(differences.values())
    return {"decision": "full-check" if drift else "parallel-same-tree-shadow-candidate",
            "reason": "observed lane toolchain drift" if drift else "matching observed inputs",
            "skip_authorized": False, "deploy_authorized": False,
            "measured_savings_seconds": 0, "target": target,
            "tested_tree": ap["checkout"]["tree"], "pr": a["report"], "push": b["report"],
            "lane_observations": {lane: {"observed_equal": not fields, "differing_fields": fields}
                                  for lane, fields in differences.items()}}



# Fixed conservative operator policy; no caller-adjustable age or path whitelist.
PREFLIGHT_MAX_AGE_SECONDS = 1800


def markdown_scope(repo, base, target):
    raw = c.git(repo, "diff", "--raw", "--no-renames", "--no-abbrev", "-z", base, target)
    fields = raw.split(b"\0")
    c.require(fields[-1] == b"" and len(fields) > 1 and len(fields) % 2 == 1,
              "Missing or malformed documentation diff")
    for record, path in zip(fields[0:-1:2], fields[1:-1:2]):
        parts = record.decode("ascii").split()
        c.require(len(parts) == 5 and parts[0] in (":000000", ":100644")
                  and parts[1] == "100644" and parts[4] in ("A", "M"),
                  "Not a regular Markdown addition or modification")
        name = path.decode("utf-8")
        c.require(re.fullmatch(r"docs/(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+\.md", name)
                  and all(part not in (".", "..") for part in name.split("/")),
                  "Outside preflight Markdown scope")


def check_preflight_age(completed_at, merged_at, *, now=lambda: datetime.now(timezone.utc)):
    completed = datetime.fromisoformat(completed_at.replace("Z", "+00:00"))
    merged = datetime.fromisoformat(merged_at.replace("Z", "+00:00"))
    current = now()
    c.require(completed.tzinfo is not None and current.tzinfo is not None
              and merged.tzinfo is not None and completed <= merged <= current
              and 0 <= (current-completed).total_seconds() <= PREFLIGHT_MAX_AGE_SECONDS,
              "Stale, future or post-merge PR evidence")


def source_preflight(repo, number, pr_run, get=s.api, main=s.current_main,
                     now=lambda: datetime.now(timezone.utc)):
    """Prove current exact PR source before main tests, not immutable runtime inputs."""
    proof = bind_pr_source(repo, number, pr_run, get, main)
    a = proof["evidence"]
    markdown_scope(repo, proof["base"], proof["target"])
    merged_at = proof["pr"]["merged_at"]
    completed_at = a["completed_at"].isoformat()
    check_preflight_age(completed_at, merged_at, now=now)
    recheck_pr_source(repo, proof, get, main)
    check_preflight_age(completed_at, merged_at, now=now)
    return {"decision": "parallel-pr-source-verified", "skip_authorized": False,
            "deploy_authorized": False, "measured_savings_seconds": 0,
            "target": proof["target"], "tested_tree": proof["object"]["tree"],
            "pr": a["report"], "immutable_runtime_inputs_verified": False,
            "completed_at": completed_at, "merged_at": merged_at}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--run", type=int)
    parser.add_argument("--event", choices=["push", "pull_request"])
    parser.add_argument("--pr", type=int)
    parser.add_argument("--pr-run", type=int)
    parser.add_argument("--push-run", type=int)
    parser.add_argument("--source-preflight", action="store_true")
    args = parser.parse_args()
    try:
        repo = s.verified_repository(args.repo)
        if args.pr is not None:
            c.require(args.run is None and args.event is None, "Mixed modes")
            if args.source_preflight:
                c.require(args.push_run is None, "Mixed modes")
                result = source_preflight(repo, args.pr, args.pr_run)
            else:
                result = pair(repo, args.pr, args.pr_run, args.push_run)
        else:
            c.require(args.pr_run is None and args.push_run is None
                      and not args.source_preflight, "Mixed modes")
            result = inspect(repo, args.run, args.event)
    except (ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.SubprocessError,
            zipfile.BadZipFile, RuntimeError, IndexError):
        result = {"decision": "full-check", "skip_authorized": False, "deploy_authorized": False,
                  "reason": "missing or nonmatching parallel evidence", "measured_savings_seconds": 0}
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
