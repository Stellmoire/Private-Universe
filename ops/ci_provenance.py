"""Small full-CI receipt and conservative offline shadow comparison. Never a deploy gate."""
import argparse
from datetime import datetime
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile

REPO = "Stellmoire/Private-Universe"
REPO_ID = 1506122186
WORKFLOW_ID = 462971785
WORKFLOW = ".github/workflows/ci.yml"
RECEIPT = "velour-ci-receipt.json"
LIMIT = 262144
SHA = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")
CORE_STEPS = {
    "Set up job", "Complete job",
    "Run actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803",
    "Run actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38",
    "Run npm ci --ignore-scripts --no-audit --no-fund",
    "Run npm run check", "Run npm run check:public",
    "Install FFmpeg from Ubuntu packages", "Run npm test",
    "Disposable PostgreSQL 18 integration and independent restore",
    "Run npm audit --audit-level=high",
    "Run npx --no-install playwright install --with-deps chromium",
    "Run npm run test:browser", "Run bash scripts/check-relay-compose.sh",
    "Run bash scripts/smoke-container.sh", "Record CI source identity",
    "Record full CI receipt", "Upload CI provenance receipt",
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def command(*args, cwd=None):
    return subprocess.check_output(args, cwd=cwd, timeout=30, stderr=subprocess.PIPE)


def git(repo, *args):
    return command("git", "--no-replace-objects", *args, cwd=repo)


def commit(repo, revision):
    require(isinstance(revision, str) and SHA.fullmatch(revision), "invalid commit")
    require(git(repo, "cat-file", "-t", revision).strip() == b"commit", "not a commit object")
    raw = git(repo, "cat-file", "-p", revision).split(b"\n\n", 1)[0].splitlines()
    trees = [x[5:].decode("ascii") for x in raw if x.startswith(b"tree ")]
    parents = [x[7:].decode("ascii") for x in raw if x.startswith(b"parent ")]
    require(len(trees) == 1 and SHA.fullmatch(trees[0])
            and all(SHA.fullmatch(p) for p in parents), "invalid commit object")
    return {"commit": revision, "tree": trees[0], "parents": parents}


def blob_digest(repo, revision, path):
    return sha(git(repo, "show", revision + ":" + path))


def source(repo, env, *, expected_job="checks"):
    require(env["GITHUB_REPOSITORY"] == REPO and int(env["GITHUB_REPOSITORY_ID"]) == REPO_ID
            and env["GITHUB_JOB"] == expected_job and env["RUNNER_ENVIRONMENT"] == "github-hosted",
            "unexpected CI identity")
    revision = git(repo, "rev-parse", "HEAD").decode().strip()
    require(revision == env["GITHUB_SHA"], "checkout SHA mismatch")
    require(not git(repo, "status", "--porcelain", "--untracked-files=normal").strip(),
            "dirty checkout")
    event = env["GITHUB_EVENT_NAME"]
    ref = env["GITHUB_REF"]
    require((event == "push" and ref == "refs/heads/main") or
            (event == "pull_request" and re.fullmatch(r"refs/pull/[1-9][0-9]*/merge", ref)),
            "unexpected CI event")
    require(env["GITHUB_WORKFLOW_REF"] == REPO + "/" + WORKFLOW + "@" + ref,
            "unexpected workflow reference")
    checkout = commit(repo, revision)
    require(SHA.fullmatch(env["GITHUB_WORKFLOW_SHA"]), "invalid workflow SHA")
    return {"repository": REPO, "repository_id": REPO_ID,
            "run_id": int(env["GITHUB_RUN_ID"]), "attempt": int(env["GITHUB_RUN_ATTEMPT"]),
            "event": event, "ref": ref, "workflow_commit": env["GITHUB_WORKFLOW_SHA"],
            "checkout": checkout, "workflow_sha256": blob_digest(repo, revision, WORKFLOW),
            "lock_sha256": blob_digest(repo, revision, "package-lock.json")}


def headless_browser_digest(repo):
    if __package__:
        from ops import ci_downloads
    else:
        import ci_downloads
    output = command("npx", "--no-install", "playwright", "install", "--dry-run",
                     "--only-shell", "chromium", cwd=repo).decode("utf-8")
    return ci_downloads.file_digest(ci_downloads.shell_binary(output))


def toolchain(repo, env, *, measurements=None):
    # Digests only; never archive environment variables, paths, logs or credentials.
    fields = ("RUNNER_OS", "RUNNER_ARCH", "ImageOS", "ImageVersion")
    require(all(env.get(k) for k in fields), "runner image identity missing")
    result = {k: env[k] for k in fields}
    for key, args in {
        "node": ("node", "--version"), "npm": ("npm", "--version"),
        "python": ("python3", "--version"), "ffmpeg": ("ffmpeg", "-version"),
        "docker": ("docker", "version", "--format", "{{.Server.Version}}"),
        "packages": ("dpkg-query", "-W", "-f", "${Package}=${Version}\\n"),
        "browser": ("node", "--input-type=module", "-e",
                    "import {chromium} from 'playwright'; import {createHash} from 'node:crypto';"
                    "import {createReadStream} from 'node:fs'; const h=createHash('sha256');"
                    "for await(const b of createReadStream(chromium.executablePath()))h.update(b);"
                    "console.log(h.digest('hex'))"),
    }.items():
        if measurements is not None and key not in measurements:
            continue
        if key == "browser" and measurements is not None:
            # Parallel topology executes the default headless shell, not the
            # full browser returned by chromium.executablePath(). Keep legacy
            # schema-1 observation semantics separate.
            result[key] = headless_browser_digest(repo)
            continue
        raw = command(*args, cwd=repo)
        require(bool(raw.strip()), "empty toolchain measurement")
        result[key] = sha(raw)
    return result


def dump(path, value):
    with open(path, "x", encoding="utf-8") as f:
        json.dump(value, f, sort_keys=True, separators=(",", ":"))
        f.write("\n")


def decode(raw):
    require(len(raw) <= LIMIT, "oversized evidence")
    def unique(pairs):
        result = {}
        for k, v in pairs:
            require(k not in result, "duplicate JSON key")
            result[k] = v
        return result
    return json.loads(raw, object_pairs_hook=unique)


def receipt_from_archive(raw, artifact, run):
    require(isinstance(raw, bytes) and 0 < len(raw) <= LIMIT, "invalid archive size")
    require(type(artifact["id"]) is int and artifact["id"] > 0
            and artifact["expired"] is False
            and artifact["name"] == f'ci-provenance-{run["id"]}-{run["run_attempt"]}'
            and artifact["digest"] == "sha256:" + sha(raw), "artifact identity or digest mismatch")
    binding = artifact["workflow_run"]
    require(binding["id"] == run["id"] and binding["repository_id"] == REPO_ID
            and binding["head_repository_id"] == REPO_ID
            and binding["head_sha"] == run["head_sha"], "artifact run binding mismatch")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        members = archive.infolist()
        require(len(members) == 1 and members[0].filename == RECEIPT
                and 0 < members[0].file_size <= LIMIT and not members[0].flag_bits & 1
                and not members[0].is_dir(), "unexpected archive entries")
        return decode(archive.read(members[0]))


def checked_run(run, jobs, event):
    require(run["repository"]["id"] == REPO_ID and run["repository"]["full_name"] == REPO
            and run["head_repository"]["id"] == REPO_ID
            and run["workflow_id"] == WORKFLOW_ID and run["path"] == WORKFLOW
            and run["event"] == event and run["status"] == "completed"
            and run["conclusion"] == "success", "untrusted or incomplete CI run")
    require(type(run["id"]) is int and run["id"] > 0
            and type(run["run_attempt"]) is int and run["run_attempt"] > 0,
            "invalid run identity")
    require(jobs["total_count"] == 1 and len(jobs["jobs"]) == 1, "unexpected CI jobs")
    job = jobs["jobs"][0]
    require(job["name"] == "checks" and job["run_id"] == run["id"]
            and job["run_attempt"] == run["run_attempt"]
            and job["status"] == "completed" and job["conclusion"] == "success",
            "wrong CI job or attempt")
    steps = job["steps"]
    names = [s["name"] for s in steps]
    require(len(names) == len(set(names)) and CORE_STEPS <= set(names)
            and all(s["status"] == "completed" and s["conclusion"] == "success" for s in steps),
            "missing or unsuccessful full CI steps")


def checked_receipt(repo, evidence, event):
    run = evidence["run"]
    checked_run(run, evidence["jobs"], event)
    receipt = receipt_from_archive(evidence["archive"], evidence["artifact"], run)
    s = receipt["source"]
    require(set(receipt) == {"schema", "kind", "source", "toolchain"}
            and type(receipt["schema"]) is int and receipt["schema"] == 1
            and receipt["kind"] == "full-ci-observation"
            and s["repository"] == REPO and s["repository_id"] == REPO_ID
            and s["event"] == event and s["run_id"] == run["id"]
            and s["attempt"] == run["run_attempt"], "receipt identity mismatch")
    require(set(s) == {"repository", "repository_id", "run_id", "attempt", "event", "ref",
                       "workflow_commit", "checkout", "workflow_sha256", "lock_sha256"},
            "unexpected receipt source fields")
    c = s["checkout"]
    require(commit(repo, c["commit"]) == c, "checkout object mismatch")
    require(s["workflow_sha256"] == blob_digest(repo, c["commit"], WORKFLOW)
            and s["lock_sha256"] == blob_digest(repo, c["commit"], "package-lock.json"),
            "source fingerprint mismatch")
    require(blob_digest(repo, s["workflow_commit"], WORKFLOW) == s["workflow_sha256"],
            "workflow commit mismatch")
    t = receipt["toolchain"]
    require(set(t) == {"RUNNER_OS", "RUNNER_ARCH", "ImageOS", "ImageVersion", "node",
                       "npm", "python", "ffmpeg", "docker", "packages", "browser"}
            and all(isinstance(v, str) and 0 < len(v) <= 128 for v in t.values())
            and all(DIGEST.fullmatch(t[k]) for k in
                    ("node", "npm", "python", "ffmpeg", "docker", "packages", "browser")),
            "invalid toolchain fingerprint")
    return receipt


def job_seconds(evidence):
    try:
        job = evidence["jobs"]["jobs"][0]
        start, end = (datetime.fromisoformat(job[k].replace("Z", "+00:00"))
                      for k in ("started_at", "completed_at"))
        require(start.tzinfo is not None and end.tzinfo is not None, "missing timezone")
        seconds = int((end-start).total_seconds())
        return seconds if 0 < seconds <= 86400 else None
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def compare(repo, pr, push, merged_pr):
    """Shadow only. Caller must acquire authentic API metadata and archive bytes independently."""
    result = {"decision": "full-check", "skip_authorized": False, "deploy_authorized": False}
    try:
        a = checked_receipt(repo, pr, "pull_request")
        b = checked_receipt(repo, push, "push")
        ap, bp = a["source"], b["source"]
        head, base = merged_pr["head"]["sha"], merged_pr["base"]["sha"]
        target = merged_pr["merge_commit_sha"]
        number = merged_pr["number"]
        require(type(number) is int and number > 0 and merged_pr["merged"] is True
                and merged_pr["base"]["ref"] == "main"
                and merged_pr["base"]["repo"]["id"] == REPO_ID
                and merged_pr["head"]["repo"]["id"] == REPO_ID,
                "not a merged same-repository PR")
        require(pr["run"]["head_sha"] == head and push["run"]["head_sha"] == target
                and push["run"]["head_branch"] == "main"
                and ap["ref"] == f"refs/pull/{number}/merge" and bp["ref"] == "refs/heads/main"
                and ap["checkout"]["parents"] == [base, head]
                and bp["checkout"]["parents"] == [base] and bp["checkout"]["commit"] == target,
                "wrong PR or squash parent relationship")
        require(any(x["number"] == number and x["base"]["sha"] == base and x["head"]["sha"] == head
                    for x in pr["run"]["pull_requests"]), "run has no exact PR association")
        require(git(repo, "rev-parse", "origin/main").decode().strip() == target,
                "target not current fetched main")
        require(ap["checkout"]["tree"] == bp["checkout"]["tree"], "tested tree differs")
        paths = [p.decode("utf-8") for p in git(repo, "diff", "--no-renames", "--name-only",
                                                "-z", base, target).split(b"\0") if p]
        require(bool(paths) and all(p == "public/style.css" or p.startswith("docs/") for p in paths),
                "not initial presentation-only scope")
        require(ap["workflow_sha256"] == bp["workflow_sha256"] ==
                blob_digest(repo, base, WORKFLOW)
                and ap["lock_sha256"] == bp["lock_sha256"] ==
                blob_digest(repo, base, "package-lock.json"), "policy or dependency drift")
        require(a["toolchain"] == b["toolchain"], "observed toolchain drift")
        result.update(decision="same-tree-shadow-candidate", reason="exact observed source and toolchain",
                      target=target, tested_tree=ap["checkout"]["tree"],
                      pr_run=pr["run"]["id"], push_run=push["run"]["id"],
                      observed_pr_job_seconds=job_seconds(pr),
                      observed_push_job_seconds=job_seconds(push))
    except (ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.SubprocessError,
            zipfile.BadZipFile, RuntimeError):
        # Never echo untrusted archive or metadata fields in CI logs.
        result["reason"] = "missing or nonmatching evidence"
    return result


def bounded(path):
    with Path(path).open("rb") as f:
        raw = f.read(LIMIT+1)
    require(len(raw) <= LIMIT, "oversized evidence")
    return raw


def read_evidence(root):
    root = Path(root)
    return {**{k: decode(bounded(root/(k+".json"))) for k in ("run", "jobs", "artifact")},
            "archive": bounded(root/"receipt.zip")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    p = sub.add_parser("begin")
    p.add_argument("start")
    p = sub.add_parser("finish")
    p.add_argument("start")
    p.add_argument("receipt")
    p = sub.add_parser("compare")
    p.add_argument("--repo", required=True)
    p.add_argument("--pr-evidence", required=True)
    p.add_argument("--push-evidence", required=True)
    p.add_argument("--merged-pr", required=True)
    args = parser.parse_args()
    if args.mode == "begin":
        dump(args.start, source(".", os.environ))
    elif args.mode == "finish":
        before = decode(bounded(args.start))
        after = source(".", os.environ)
        require(before == after, "CI source changed")
        dump(args.receipt, {"schema": 1, "kind": "full-ci-observation",
                            "source": after, "toolchain": toolchain(".", os.environ)})
    else:
        try:
            result = compare(args.repo, read_evidence(args.pr_evidence),
                             read_evidence(args.push_evidence),
                             decode(bounded(args.merged_pr)))
        except (OSError, ValueError, TypeError, KeyError):
            result = {"decision": "full-check", "skip_authorized": False,
                      "deploy_authorized": False, "reason": "missing or invalid evidence"}
        print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        sys.exit("CI provenance observation unavailable; existing checks unchanged")
