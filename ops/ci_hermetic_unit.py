"""Digest-pinned, dependency-free unit subset; execution evidence only.

The same files are still covered by local npm test. Hosted CI partitions
them into this offline container and the remaining ordinary unit files.
No receipt from this module authorizes reuse or deployment.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import tempfile

if __package__:
    from ops import ci_provenance as c
else:
    import ci_provenance as c

IMAGE = "node:22.22.1-bookworm-slim@sha256:4f77a690f2f8946ab16fe1e791a3ac0667ae1c3575c3e4d0d4589e9ed5bfaf3d"
PLATFORM = "linux/amd64"
NODE = "v22.22.1"
TESTS = tuple("test/" + n + ".test.mjs" for n in (
    "character-core", "context-compiler", "dialogue-engine",
    "interlocutor-core", "lore-engine", "memory-engine", "model-gateway"))
MODULES = tuple("server/" + n + ".mjs" for n in (
    "character-core", "context-compiler", "dialogue-engine",
    "interlocutor-core", "lore-engine", "memory-engine", "model-gateway",
    "prompt-cache"))
FILES = tuple(sorted((*TESTS, *MODULES, "package.json")))
MIN_CASES = 43
FLAGS = ("--pull", "never", "--platform", PLATFORM, "--network", "none",
         "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
         "--user", "1000:1000", "--pids-limit", "128", "--memory", "512m",
         "--cpus", "1", "--hostname", "velour-ci",
         "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=32m,mode=1777",
         "--workdir", "/src", "--env", "TZ=UTC", "--env", "LANG=C.UTF-8",
         "--env", "HOME=/tmp", "--env", "NODE_ENV=test", "--env", "CI=true",
         "--env", "NODE_OPTIONS=", "--entrypoint", "/usr/local/bin/node")
ARGS = ("--test", "--test-concurrency=1", "--test-reporter=tap", *TESTS)
POLICY = "ops/ci_hermetic_unit.py"
HOST_KEYS = {"kernel", "machine", "docker", "runner_os", "runner_arch",
             "image_os", "image_version"}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def input_files(repo, revision):
    """Read only fixed regular Git blobs, never host files or node_modules."""
    c.require(c.SHA.fullmatch(revision), "Invalid input revision")
    result = {}
    for path in FILES:
        line = c.git(repo, "ls-tree", revision, "--", path).decode().rstrip("\n")
        match = re.fullmatch(r"100644 blob ([0-9a-f]{40})\t" + re.escape(path), line)
        c.require(match is not None, "Missing or nonregular hermetic input: " + path)
        data = c.git(repo, "cat-file", "blob", match[1])
        c.require(len(data) <= 2 * 1024**2
                  and hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest() == match[1],
                  "Invalid hermetic input blob")
        result[path] = data
    return result


def descriptor(repo, revision, files=None):
    if files is None:
        files = input_files(repo, revision)
    c.require(set(files) == set(FILES), "Unexpected hermetic input files")
    return {"schema": 1, "source_tree": c.commit(repo, revision)["tree"],
            "files_sha256": c.sha(canonical({path: c.sha(data) for path, data in files.items()})),
            "policy_sha256": c.blob_digest(repo, revision, POLICY),
            "workflow_sha256": c.blob_digest(repo, revision, c.WORKFLOW),
            "image": IMAGE, "platform": PLATFORM, "node_version": NODE,
            "test_files": list(TESTS),
            "command_sha256": c.sha(canonical({"flags": FLAGS, "mount": "/src:readonly", "args": ARGS}))}


def partition(files):
    c.require(isinstance(files, list) and len(files) == len(set(files))
              and all(re.fullmatch(r"test/[A-Za-z0-9_.-]+\.test\.mjs", f) for f in files)
              and set(TESTS) <= set(files), "Incomplete unit test inventory")
    remaining = sorted(set(files) - set(TESTS))
    c.require(bool(remaining), "Missing ordinary unit files")
    return remaining


def image_id(raw):
    values = c.decode(raw)
    c.require(isinstance(values, list) and len(values) == 1, "Unexpected image inspection")
    image = values[0]
    ident = image["Id"]
    digest = IMAGE.split("@")[1]
    c.require(isinstance(ident, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", ident)
              and image["Os"] == "linux" and image["Architecture"] == "amd64"
              and any(v in ("node@" + digest, "docker.io/library/node@" + digest)
                      for v in image["RepoDigests"]), "Wrong immutable runtime image")
    return ident


def docker_command(root, ident, args):
    c.require(re.fullmatch(r"sha256:[0-9a-f]{64}", ident) and "," not in str(root),
              "Invalid container input")
    return ["docker", "run", "--rm", *FLAGS,
            "--mount", f"type=bind,source={root},target=/src,readonly", ident, *args]


def count_cases(output):
    counts = {}
    for key in ("tests", "pass", "fail", "cancelled", "skipped", "todo"):
        values = re.findall(r"^# " + key + r" ([0-9]+)$", output, re.M)
        c.require(len(values) == 1, "Missing or ambiguous TAP summary")
        counts[key] = int(values[0])
    c.require(counts["tests"] >= MIN_CASES and counts["pass"] == counts["tests"]
              and not any(counts[k] for k in ("fail", "cancelled", "skipped", "todo")),
              "Incomplete hermetic test execution")
    return counts["tests"]


def host(env, hosted):
    result = {"kernel": platform.release(), "machine": platform.machine(),
              "docker": c.command("docker", "version", "--format", "{{.Server.Version}}").decode().strip(),
              "runner_os": env.get("RUNNER_OS", "local"),
              "runner_arch": env.get("RUNNER_ARCH", "local"),
              "image_os": env.get("ImageOS", "local"),
              "image_version": env.get("ImageVersion", "local")}
    if hosted:
        c.require(result["runner_os"] == "Linux" and result["runner_arch"] == "X64"
                  and result["machine"] == "x86_64"
                  and result["image_os"] != "local" and result["image_version"] != "local",
                  "Unsupported hosted runtime")
    return result


def verify_receipt(repo, source, proof):
    c.require(isinstance(proof, dict), "Missing hermetic execution receipt")
    static = descriptor(repo, source["checkout"]["commit"])
    c.require(set(proof) == set(static) | {"execution", "image_id", "test_count", "host"}
              and all(proof[k] == v for k, v in static.items())
              and proof["execution"] == "executed"
              and re.fullmatch(r"sha256:[0-9a-f]{64}", proof["image_id"])
              and type(proof["test_count"]) is int and proof["test_count"] >= MIN_CASES,
              "Wrong hermetic execution identity")
    h = proof["host"]
    c.require(isinstance(h, dict) and set(h) == HOST_KEYS
              and all(isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9_.+:-]{1,128}", v)
                      for v in h.values())
              and h["runner_os"] == "Linux" and h["runner_arch"] == "X64"
              and h["machine"] == "x86_64"
              and h["image_os"] != "local" and h["image_version"] != "local",
              "Invalid hermetic hosted compatibility evidence")
    return True


def execute(repo, env, hosted):
    revision = c.git(repo, "rev-parse", "HEAD").decode().strip()
    if hosted:
        c.require(env["GITHUB_JOB"] == "unit", "Wrong hermetic job")
        source = c.source(repo, env, expected_job="unit")
        c.require(source["checkout"]["commit"] == revision, "Source moved")
    files = input_files(repo, revision)
    static = descriptor(repo, revision, files)
    compatibility = host(env, hosted)
    subprocess.run(["docker", "pull", "--platform", PLATFORM, "--quiet", IMAGE],
                   check=True, timeout=120)
    ident = image_id(c.command("docker", "image", "inspect", IMAGE))
    with tempfile.TemporaryDirectory(prefix="velour-hermetic-unit-") as directory:
        root = Path(directory)
        root.chmod(0o755)
        for path, data in files.items():
            dest = root / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.parent.chmod(0o755)
            dest.write_bytes(data)
            dest.chmod(0o444)
        version = subprocess.check_output(docker_command(root, ident, ("--version",)),
                                          timeout=30, text=True).strip()
        c.require(version == NODE, "Unexpected Node version")
        result = subprocess.run(docker_command(root, ident, ARGS), capture_output=True,
                                text=True, timeout=180)
        print(result.stdout, end="")
        if result.stderr:
            print(result.stderr, end="")
        result.check_returncode()
        cases = count_cases(result.stdout)
    c.require(c.git(repo, "rev-parse", "HEAD").decode().strip() == revision,
              "Source moved during hermetic execution")
    proof = {**static, "execution": "executed", "image_id": ident,
             "test_count": cases, "host": compatibility}
    if hosted:
        c.require(c.source(repo, env, expected_job="unit") == source, "Source changed")
        verify_receipt(repo, source, proof)
        c.dump(Path(env["RUNNER_TEMP"]) / "velour-hermetic-unit.json", proof)
    print("HERMETIC_UNIT_EXECUTED", json.dumps(proof, sort_keys=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["execute", "remaining", "probe"])
    args = parser.parse_args()
    if args.mode == "remaining":
        repo = Path(".")
        files = sorted(p.as_posix() for p in repo.glob("test/*.test.mjs") if p.is_file())
        tracked = c.git(repo, "ls-files", "-z", "--", "test/*.test.mjs").decode().split("\0")
        c.require(set(files) == {p for p in tracked if p and p.count("/") == 1},
                  "Unit inventory differs from tracked source")
        subprocess.run(["node", "--test", *partition(files)], check=True)
    else:
        execute(".", os.environ, args.mode == "execute")


if __name__ == "__main__":
    main()
