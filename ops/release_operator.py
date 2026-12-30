"""Stage/audit a reviewed release operator; fixed local activation only.

The installed bootstrap and trust file are root-controlled trust anchors.
This tool does not install itself, fetch source, or issue approvals.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

SHA = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")
LAUNCHER = Path("/opt/velour/bin/release-operator.py")
VERSIONS = Path("/opt/velour/release-operators")
TRUST = Path("/etc/velour/release-operator.json")
REQUEST = Path("/etc/velour/release-request.json")
APPROVAL = Path("/etc/velour/release-approval.json")
SERVER_REQUEST = Path("/etc/velour/server-release-request.json")
SERVER_APPROVAL = Path("/etc/velour/server-release-approval.json")
FORWARD_CAPTURE = Path("/etc/velour/server-forward-capture.json")
FORWARD_APPROVAL = Path("/etc/velour/server-forward-recovery-approval.json")
FORWARD_RECONCILE = Path("/etc/velour/server-forward-reconcile-approval.json")
ORIGINAL_CI = Path("/etc/velour/server-original-ci.json")
NEXT_CI = Path("/etc/velour/server-next-ci.json")
RECONCILE = Path("/etc/velour/server-reconcile-image.json")
MODES = ("describe", "activate", "server-describe", "server-activate", "delivery-plan", "server-reuse", "server-prepare", "server-prepare-auto", "server-refresh-capture", "server-reconcile-prepared", "server-describe-forward-hold", "server-prepare-forward-recovery", "server-activate-forward-recovery", "server-describe-forward-reconciliation", "server-reconcile-forward-recovery", "server-deliver-main")
MODULES = frozenset({
    "capture_host.py", "capture_point.py", "compatible_host.py",
    "compatible_release.py", "migration_intent.py", "offsite.py", "recover_once.py",
    "release_approval.py", "release_evidence.py", "release_gate.py",
    "release_schema_probe.py", "restore_snapshot.py", "server_host.py",
    "release_ci_host.py", "release_candidate.py", "ci_provenance.py", "ci_shadow.py",
    "ci_parallel.py", "ci_parallel_inspect.py", "ci_hermetic_unit.py",
    "ci_browser_inputs.py", "ci_browser_runtime.py", "ci_downloads.py",
    "ci_hosted_shadow.py", "ci_pr_discovery.py",
})
MANIFEST = "manifest.json"
MAX_FILE = 512 * 1024
MAX_META = 16384
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8",
       "LC_ALL": "C.UTF-8", "GIT_CONFIG_NOSYSTEM": "1",
       "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_NO_REPLACE_OBJECTS": "1"}


def need(ok, message):
    if not ok:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode()


def decode(raw):
    def pairs(items):
        result = {}
        for k, v in items:
            need(k not in result, "Duplicate metadata field")
            result[k] = v
        return result
    return json.loads(raw, object_pairs_hook=pairs)


def valid_hash(value, pattern):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def git(repo, *args):
    return subprocess.check_output(["git", "--no-replace-objects", "-C", str(repo), *args],
                                   stderr=subprocess.DEVNULL, timeout=30)


def reviewed_blob(repo, revision, path):
    raw = git(repo, "ls-tree", "-z", revision, "--", path)
    match = re.fullmatch(rb"100644 blob ([0-9a-f]{40})\t" + re.escape(path.encode()) + rb"\0", raw)
    need(match is not None, "Not a regular reviewed source blob")
    oid = match[1].decode()
    size = int(git(repo, "cat-file", "-s", oid))
    need(0 < size <= MAX_FILE, "Operator source exceeds bound")
    data = git(repo, "cat-file", "blob", oid)
    need(len(data) == size and hashlib.sha1(b"blob " + str(size).encode() + b"\0" + data).hexdigest() == oid,
         "Source blob mismatch")
    return data


def stage(repo, revision, output):
    need(valid_hash(revision, SHA) and git(repo, "rev-parse", revision + "^{commit}").decode().strip() == revision,
         "Exact commit required")
    files = {name: reviewed_blob(repo, revision, "ops/" + name) for name in sorted(MODULES)}
    bootstrap = reviewed_blob(repo, revision, "ops/release_operator.py")
    tree = git(repo, "rev-parse", revision + "^{tree}").decode().strip()
    need(valid_hash(tree, SHA), "Wrong source tree")
    manifest = {"format": 1, "revision": revision, "tree": tree,
                "launcher_sha256": digest(bootstrap),
                "files": {name: digest(raw) for name, raw in files.items()}}
    # New staging directory only. Never replace an installed version.
    output.mkdir(mode=0o700)
    for name, raw in {**files, MANIFEST: canonical(manifest)}.items():
        with (output / name).open("xb") as file:
            file.write(raw)
        (output / name).chmod(0o444)
    return {"revision": revision, "tree": tree, "manifest_sha256": digest(canonical(manifest)),
            "launcher_sha256": digest(bootstrap), "files": len(files), "installed": False,
            "deploy_authorized": False}


def protected_directory(path, uid):
    info = path.lstat()
    need(stat.S_ISDIR(info.st_mode) and info.st_uid == uid and not info.st_mode & 0o022,
         "Untrusted operator directory")


def protected_ancestors(path, uid):
    need(path.is_absolute() and ".." not in path.parts, "Absolute operator path required")
    for parent in path.parents:
        protected_directory(parent, uid)


def protected_file(path, uid, limit, forbidden_mode):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as file:
        before = os.fstat(file.fileno())
        need(stat.S_ISREG(before.st_mode) and before.st_uid == uid and before.st_nlink == 1
             and not before.st_mode & forbidden_mode and 0 < before.st_size <= limit,
             "Unprotected operator file")
        raw = file.read(limit + 1)
        after = os.fstat(file.fileno())
        current = path.lstat()
        def identity(info):
            return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_nlink,
                    info.st_size, info.st_mtime_ns, info.st_ctime_ns)
        need(len(raw) == before.st_size and identity(before) == identity(after) == identity(current),
             "Operator file changed during verification")
        return raw


def trust_value(value):
    need(isinstance(value, dict) and set(value) == {"format", "revision", "manifest_sha256"}
         and type(value["format"]) is int and value["format"] == 1
         and valid_hash(value["revision"], SHA) and valid_hash(value["manifest_sha256"], DIGEST),
         "Invalid protected operator trust")
    return value


def verify_bundle(directory, trust, *, uid=0):
    trust_value(trust)
    protected_directory(directory, uid)
    need({p.name for p in directory.iterdir()} == MODULES | {MANIFEST},
         "Unexpected operator bundle inventory")
    raw = protected_file(directory / MANIFEST, uid, MAX_META, 0o222)
    need(digest(raw) == trust["manifest_sha256"], "Unapproved operator manifest")
    value = decode(raw)
    need(isinstance(value, dict) and set(value) == {"format", "revision", "tree", "launcher_sha256", "files"}
         and type(value["format"]) is int and value["format"] == 1
         and value["revision"] == trust["revision"] and valid_hash(value["tree"], SHA)
         and valid_hash(value["launcher_sha256"], DIGEST)
         and isinstance(value["files"], dict) and set(value["files"]) == MODULES
         and raw == canonical(value), "Invalid operator manifest")
    for name, expected in value["files"].items():
        need(valid_hash(expected, DIGEST) and digest(protected_file(directory / name, uid, MAX_FILE, 0o222)) == expected,
             "Operator module digest mismatch")
    need({p.name for p in directory.iterdir()} == MODULES | {MANIFEST},
         "Operator bundle inventory changed")
    return value


def installed():
    need(os.geteuid() == 0 and Path(__file__) == LAUNCHER, "Use only installed root-owned bootstrap")
    for path in (LAUNCHER, TRUST, VERSIONS):
        protected_ancestors(path, 0)
    trust = trust_value(decode(protected_file(TRUST, 0, MAX_META, 0o077)))
    directory = VERSIONS / trust["revision"]
    protected_ancestors(directory, 0)
    value = verify_bundle(directory, trust)
    need(digest(protected_file(LAUNCHER, 0, MAX_FILE, 0o222)) == value["launcher_sha256"],
         "Installed bootstrap differs from approved source")
    return directory, trust, value


def invocation(directory, mode):
    need(mode in MODES, "Unknown operator mode")
    # Distinct fixed protected paths; never route a compatible approval to
    # a schema-changing executable, and no caller-supplied command or target.
    server=mode.startswith("server-")
    command = ["/usr/bin/python3", "-B", "-E", "-s", "-S",
               str(directory / ("server_host.py" if server else "compatible_host.py")),
               "--config", str(SERVER_REQUEST if server else REQUEST)]
    if mode=="delivery-plan":
        return command+["--describe-delivery"]
    if mode=="server-reuse":
        return command+["--describe-reuse",str(ORIGINAL_CI)]
    if mode=="server-prepare":
        return command+["--prepare-next",str(NEXT_CI)]
    if mode=="server-deliver-main":
        return command+["--deliver-main",str(SERVER_APPROVAL)]
    if mode=="server-prepare-auto":
        return command+["--prepare-auto"]
    if mode=="server-refresh-capture":
        return command+["--refresh-capture"]
    if mode=="server-prepare-forward-recovery":
        return command+["--prepare-forward-recovery",str(FORWARD_CAPTURE)]
    if mode=="server-activate-forward-recovery":
        return command+["--activate-forward-recovery",str(FORWARD_APPROVAL),
                        "--forward-capture-permit",str(FORWARD_CAPTURE)]
    if mode=="server-describe-forward-reconciliation":
        return command+["--describe-forward-reconciliation"]
    if mode=="server-reconcile-forward-recovery":
        return command+["--reconcile-forward-recovery",str(FORWARD_RECONCILE)]
    if mode=="server-describe-forward-hold":
        return command+["--describe-forward-hold"]
    if mode=="server-reconcile-prepared":
        return command+["--reconcile-prepared",str(RECONCILE),"--reconcile-ci",str(NEXT_CI)]
    return command + (["--describe-approval"] if mode.endswith("describe")
                      else ["--approval-file", str(SERVER_APPROVAL if server else APPROVAL)])


def local_operator(mode):
    directory, trust, value = installed()
    if mode == "audit":
        print(json.dumps({"revision": value["revision"], "tree": value["tree"],
                          "manifest_sha256": trust["manifest_sha256"], "files": len(MODULES),
                          "operator_bundle_verified": True, "deploy_authorized": False}, sort_keys=True))
        return 0
    need(mode in MODES,"Unknown operator mode")
    server=mode.startswith("server-")
    request,approval=(SERVER_REQUEST,SERVER_APPROVAL) if server else (REQUEST,APPROVAL)
    protected_ancestors(request, 0)
    protected_file(request, 0, MAX_META, 0o077)
    if mode=="server-deliver-main":
        protected_ancestors(SERVER_APPROVAL,0)
        if SERVER_APPROVAL.exists() or SERVER_APPROVAL.is_symlink():
            protected_file(SERVER_APPROVAL,0,MAX_META,0o077)
    if mode.endswith("activate"):
        protected_ancestors(approval, 0)
        protected_file(approval, 0, MAX_META, 0o077)
    if mode in ("server-prepare-forward-recovery","server-activate-forward-recovery"):
        protected_ancestors(FORWARD_CAPTURE,0)
        protected_file(FORWARD_CAPTURE,0,MAX_META,0o077)
    if mode=="server-activate-forward-recovery":
        protected_ancestors(FORWARD_APPROVAL,0)
        protected_file(FORWARD_APPROVAL,0,MAX_META,0o077)
    if mode=="server-reconcile-forward-recovery":
        protected_ancestors(FORWARD_RECONCILE,0)
        protected_file(FORWARD_RECONCILE,0,MAX_META,0o077)
    if mode=="server-reuse":
        protected_ancestors(ORIGINAL_CI,0)
        protected_file(ORIGINAL_CI,0,MAX_META,0o077)
    if mode in ("server-prepare","server-reconcile-prepared"):
        protected_ancestors(NEXT_CI,0)
        protected_file(NEXT_CI,0,MAX_META,0o077)
    if mode=="server-reconcile-prepared":
        protected_ancestors(RECONCILE,0)
        protected_file(RECONCILE,0,MAX_META,0o077)
    # Recheck protected source immediately before dispatch. The existing
    # adapter independently validates and consumes the protected approval
    # under its own release lock. No second deployment implementation.
    need(installed() == (directory, trust, value), "Operator trust changed")
    return subprocess.run(invocation(directory, mode), cwd=directory, env=dict(ENV),
                          stdin=subprocess.DEVNULL, check=False).returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    build = modes.add_parser("stage")
    build.add_argument("--repo", type=Path, required=True)
    build.add_argument("--revision", required=True)
    build.add_argument("--output", type=Path, required=True)
    for mode in ("audit", *MODES):
        modes.add_parser(mode)
    args = parser.parse_args()
    try:
        if args.mode == "stage":
            print(json.dumps(stage(args.repo, args.revision, args.output), sort_keys=True))
            return 0
        return local_operator(args.mode)
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
        print("RELEASE_OPERATOR_HOLD", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
