"""One bounded offline browser execution trial. Never grants CI reuse."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import urlsplit

from ops import ci_provenance as c, ci_hermetic_unit as h

POLICY = "ops/ci_browser_trial.py"
DOCKERFILE = "ops/ci_browser_trial.Dockerfile"
WORKFLOW = ".github/workflows/ci-browser-runtime-trial.yml"
ROOTS = ("server", "public", "test", "package.json", "package-lock.json")
BROWSER_IMAGE = "mcr.microsoft.com/playwright@sha256:6e4815b5ff11cda4a541946976a4d75be8ad3aa034198628327e1e251067d79e"
NODE_IMAGE = h.IMAGE
MAX_FILES = 1000
MAX_BYTES = 32 * 1024**2
ARGS = ("--test", "--test-name-pattern=Cross-device.*chromium",
        "--test-reporter=tap", "test/responsive.e2e.mjs")
FLAGS = ("--pull", "never", "--platform", "linux/amd64", "--network", "none",
         "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
         "--user", "1000:1000", "--pids-limit", "512", "--memory", "3g", "--cpus", "2",
         "--shm-size", "256m", "--hostname", "velour-ci",
         "--tmpfs", "/tmp:rw,nosuid,nodev,size=512m,mode=1777",
         "--workdir", "/src", "--env", "TZ=UTC", "--env", "LANG=C.UTF-8",
         "--env", "HOME=/tmp", "--env", "CI=true", "--env", "NODE_ENV=test",
         "--env", "NODE_OPTIONS=", "--env", "VELOUR_ASYNC_FIXTURE=1",
         "--entrypoint", "/opt/velour-node/bin/node")


def lock_policy(raw):
    lock = c.decode(raw)
    c.require(lock.get("lockfileVersion") == 3 and isinstance(lock.get("packages"), dict)
              and "" in lock["packages"] and 1 < len(lock["packages"]) <= 500,
              "Unexpected npm lockfile")
    for path, entry in lock["packages"].items():
        if not path:
            continue
        c.require(path.startswith("node_modules/") and ".." not in path.split("/")
                  and not entry.get("link"), "Unsupported npm dependency")
        url = urlsplit(entry.get("resolved", ""))
        c.require(url.scheme == "https" and url.netloc == "registry.npmjs.org"
                  and url.path.endswith(".tgz") and not url.query and not url.fragment
                  and re.fullmatch(r"sha512-[A-Za-z0-9+/]{86}==", entry.get("integrity", "")),
                  "Unpinned npm dependency")
    return len(lock["packages"]) - 1


def input_records(repo, revision):
    c.require(c.SHA.fullmatch(revision), "Invalid revision")
    raw = c.git(repo, "ls-tree", "-r", "-l", "-z", revision, "--", *ROOTS)
    result = {}
    total = 0
    for line in raw.split(b"\0"):
        if not line:
            continue
        header, name = line.split(b"\t", 1)
        mode, kind, oid, size = header.decode("ascii").split()
        path = name.decode("ascii")
        c.require(mode in ("100644", "100755") and kind == "blob" and c.SHA.fullmatch(oid)
                  and re.fullmatch(r"[A-Za-z0-9_./-]+", path)
                  and all(p not in ("", ".", "..", "node_modules", ".git") for p in path.split("/"))
                  and (path in ROOTS[3:] or path.split("/")[0] in ROOTS[:3])
                  and path not in result, "Invalid source object")
        count = int(size)
        total += count
        c.require(0 <= count <= MAX_BYTES and total <= MAX_BYTES and len(result) < MAX_FILES,
                  "Source trial exceeds bounds")
        data = c.git(repo, "cat-file", "blob", oid)
        c.require(len(data) == count and hashlib.sha1(b"blob " + str(count).encode() + b"\0" + data).hexdigest() == oid,
                  "Source blob mismatch")
        result[path] = (mode, data)
    c.require(set(ROOTS[3:]) <= set(result) and "test/responsive.e2e.mjs" in result
              and "server/app.mjs" in result, "Incomplete browser inputs")
    return result


def prepare(repo, revision, root):
    files = input_records(repo, revision)
    dependencies = lock_policy(files["package-lock.json"][1])
    dockerfile = c.git(repo, "show", revision + ":" + DOCKERFILE)
    c.require(dockerfile.decode().splitlines()[:2] ==
              ["FROM " + NODE_IMAGE + " AS node22", "FROM " + BROWSER_IMAGE],
              "Wrong pinned runtime inputs")
    for path, (mode, data) in files.items():
        dest = root / "source" / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        dest.chmod(0o755 if mode == "100755" else 0o644)
    (root / "Dockerfile").write_bytes(dockerfile)
    identity = {path: [mode, c.sha(data)] for path, (mode, data) in files.items()}
    return {"schema": 1, "checkout": c.commit(repo, revision),
            "inputs_sha256": c.sha(h.canonical(identity)),
            "input_files": len(files), "locked_dependencies": dependencies,
            "lock_sha256": c.sha(files["package-lock.json"][1]),
            "dockerfile_sha256": c.sha(dockerfile),
            "policy_sha256": c.blob_digest(repo, revision, POLICY),
            "workflow_sha256": c.blob_digest(repo, revision, WORKFLOW),
            "node_image": NODE_IMAGE, "browser_image": BROWSER_IMAGE,
            "command_sha256": c.sha(h.canonical({"flags": FLAGS, "args": ARGS})),
            "skip_authorized": False, "deploy_authorized": False}


def container_command(ident, args):
    c.require(re.fullmatch(r"sha256:[0-9a-f]{64}", ident), "Wrong trial image ID")
    return ["docker", "run", "--rm", *FLAGS, ident, *args]


def count_cases(output):
    for name, expected in (("tests", 8), ("pass", 8), ("fail", 0),
                           ("cancelled", 0), ("skipped", 0), ("todo", 0)):
        values = re.findall(r"^# " + name + r" ([0-9]+)$", output, re.M)
        c.require(values == [str(expected)], "Incomplete responsive trial: " + name)
    return 8


def hosted_identity(env, revision):
    c.require(env["GITHUB_REPOSITORY"] == c.REPO and int(env["GITHUB_REPOSITORY_ID"]) == c.REPO_ID
              and env["GITHUB_JOB"] == "responsive-runtime-trial"
              and env["RUNNER_ENVIRONMENT"] == "github-hosted"
              and env["GITHUB_EVENT_NAME"] == "pull_request"
              and re.fullmatch(r"refs/pull/[1-9][0-9]*/merge", env["GITHUB_REF"])
              and env["GITHUB_WORKFLOW_REF"] == c.REPO + "/" + WORKFLOW + "@" + env["GITHUB_REF"]
              and env["GITHUB_SHA"] == revision, "Unexpected hosted trial identity")
    run, attempt = int(env["GITHUB_RUN_ID"]), int(env["GITHUB_RUN_ATTEMPT"])
    c.require(run > 0 and attempt > 0, "Invalid hosted run")
    return {"run": run, "attempt": attempt, "ref": env["GITHUB_REF"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    revision = c.git(".", "rev-parse", "HEAD").decode().strip()
    if not args.prepare_only:
        identity = hosted_identity(os.environ, revision)
        c.require(not c.git(".", "status", "--porcelain").strip(), "Dirty trial checkout")
    with tempfile.TemporaryDirectory(prefix="velour-browser-runtime-trial-") as directory:
        root = Path(directory)
        proof = prepare(".", revision, root)
        if args.prepare_only:
            print("BROWSER_TRIAL_INPUTS", json.dumps(proof, sort_keys=True))
            return
        tag = "velour-ci-browser-trial:" + revision + "-" + str(identity["run"])
        started = time.monotonic()
        try:
            subprocess.run(["docker", "build", "--no-cache", "--pull", "--platform",
                            "linux/amd64", "--tag", tag, str(root)], check=True, timeout=480)
            build_seconds = round(time.monotonic() - started, 3)
            image, = c.decode(c.command("docker", "image", "inspect", tag))
            ident = image["Id"]
            c.require(image["Os"] == "linux" and image["Architecture"] == "amd64",
                      "Unexpected built image platform")
            version = subprocess.check_output(container_command(ident, ("--version",)),
                                              text=True, timeout=30).strip()
            c.require(version == h.NODE, "Wrong executed Node version")
            started = time.monotonic()
            result = subprocess.run(container_command(ident, ARGS), capture_output=True,
                                    text=True, timeout=180)
            print(result.stdout, end="")
            if result.stderr:
                print(result.stderr, end="")
            result.check_returncode()
            proof.update(identity, image_id=ident, test_count=count_cases(result.stdout),
                         host=h.host(os.environ, True), build_seconds=build_seconds,
                         execution_seconds=round(time.monotonic() - started, 3),
                         execution="offline-trial", immutable_runtime_inputs_verified=False)
            c.require(c.git(".", "rev-parse", "HEAD").decode().strip() == revision,
                      "Trial source moved")
            c.dump(Path(os.environ["RUNNER_TEMP"]) / "velour-browser-runtime-trial.json", proof)
            print("BROWSER_RUNTIME_TRIAL_PASS", json.dumps(proof, sort_keys=True))
        finally:
            subprocess.run(["docker", "image", "rm", tag], check=False,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)


if __name__ == "__main__":
    main()
