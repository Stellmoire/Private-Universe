"""Hosted-only dependency download cache; cached bytes are untrusted.

Only .deb files matching fresh APT metadata are copied into the system
archive directory. No cached indices, installed binaries, credentials, or
alternate mirrors. Run only on a disposable standard GitHub-hosted runner.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import shlex
import stat
import subprocess
import tempfile
from urllib.parse import unquote

ARCHIVES = Path("/var/cache/apt/archives")
MAX_TOTAL = 512 * 1024**2
MAX_FILES = 256
NAME = re.compile(r"([a-z0-9][a-z0-9+.-]*)_([A-Za-z0-9.+~:%-]+)_([a-z0-9]+)\.deb\Z")
VERSION = re.compile(r"[A-Za-z0-9.+~:-]+\Z")


def identity(path):
    match = NAME.fullmatch(path.name)
    if not match:
        return None
    package, version, arch = match.groups()
    version = unquote(version)
    return (package, version, arch) if VERSION.fullmatch(version) else None


def file_digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024**2), b""):
            h.update(chunk)
    return h.hexdigest()


def selected_plan(output):
    """Exact filenames and SHA256 from APT's own fresh selected download plan."""
    plan = {}
    for line in output.splitlines():
        if not line.startswith("'"):
            continue
        fields = shlex.split(line)
        if len(fields) != 4:
            raise ValueError("Unexpected APT archive record")
        _, name, size, digest = fields
        if (not NAME.fullmatch(name) or identity(Path(name)) is None or
                name in plan or not re.fullmatch(r"[1-9][0-9]{0,9}", size) or
                not re.fullmatch(r"SHA256:[a-f0-9]{64}", digest)):
            raise ValueError("Invalid selected archive identity")
        plan[name] = {"size": int(size), "sha256": digest[7:]}
    if len(plan) > MAX_FILES or sum(x["size"] for x in plan.values()) > MAX_TOTAL:
        raise ValueError("Selected archive plan exceeds bounds")
    return plan


def matches_selected(path, plan):
    entry = plan.get(path.name)
    try:
        info = path.lstat()
    except OSError:
        return False
    return (entry is not None and stat.S_ISREG(info.st_mode) and
            info.st_size == entry["size"] and file_digest(path) == entry["sha256"])


def plan_bytes(plan):
    return json.dumps(plan, sort_keys=True, separators=(",", ":")).encode()


def create_plan(root):
    # A separate empty archive directory makes APT report the complete
    # selected download set even if system archives happen to be present.
    # No sudo, download or installation occurs in this command.
    try:
        with tempfile.TemporaryDirectory(prefix="velour-apt-plan-", dir=root.parent) as empty:
            result = subprocess.run(
                ["apt-get", "-o", "Dir::Cache::archives="+empty,
                 "-o", "Acquire::ForceHash=SHA256", "--print-uris",
                 "--download-only", "--yes", "--no-install-recommends", "install", "ffmpeg"],
                capture_output=True, text=True, timeout=30, check=True,
                env={**os.environ, "LC_ALL": "C"})
        plan = selected_plan(result.stdout)
    except (ValueError, OSError, subprocess.SubprocessError):
        # Unsupported planning metadata must not become a cache trust path.
        # The ordinary signed APT acquisition still runs.
        plan = {}
    raw = plan_bytes(plan)
    (root.parent / "velour-apt-plan.json").write_bytes(raw)
    print(hashlib.sha256(raw).hexdigest())


def read_plan(root):
    raw = (root.parent / "velour-apt-plan.json").read_bytes()
    if len(raw) > 65536:
        raise ValueError("APT plan exceeds bounds")
    plan = json.loads(raw)
    if not isinstance(plan, dict) or len(plan) > MAX_FILES:
        raise ValueError("Invalid APT plan")
    for name, entry in plan.items():
        if (identity(Path(name)) is None or not NAME.fullmatch(name)
                or not isinstance(entry, dict) or set(entry) != {"size", "sha256"}
                or type(entry["size"]) is not int or not 0 < entry["size"] <= MAX_TOTAL
                or not isinstance(entry["sha256"], str)
                or not re.fullmatch(r"[a-f0-9]{64}", entry["sha256"])):
            raise ValueError("Invalid APT plan entry")
    if raw != plan_bytes(plan) or sum(x["size"] for x in plan.values()) > MAX_TOTAL:
        raise ValueError("Noncanonical or oversized APT plan")
    return plan


def cache_root():
    if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.geteuid() == 0:
        raise ValueError("Disposable hosted runner required")
    root = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    path = root / "velour-apt-debs"
    if path.is_symlink() or path.exists() and not path.is_dir():
        raise ValueError("Invalid cache directory")
    path.mkdir(mode=0o700, exist_ok=True)
    return path


def restore(root):
    plan = read_plan(root)
    count = size = 0
    for name in sorted(plan):
        src, dst = root / name, ARCHIVES / name
        if not matches_selected(src, plan) or dst.exists() or dst.is_symlink():
            continue
        subprocess.run(["sudo", "install", "-o", "root", "-g", "root",
                        "-m", "0644", "--", str(src), str(dst)], check=True, timeout=30)
        if not matches_selected(dst, plan):
            subprocess.run(["sudo", "rm", "--", str(dst)], check=True, timeout=10)
            raise ValueError("Cache copy verification failed")
        count += 1
        size += plan[name]["size"]
    print(f"APT_VERIFIED_CACHE_RESTORED={count} BYTES={size} EXPECTED={len(plan)}")


def collect(root):
    plan = read_plan(root)
    if not plan:
        raise ValueError("No exact selected download plan")
    with tempfile.TemporaryDirectory(prefix="velour-debs-", dir=root.parent) as temp:
        fresh = Path(temp) / "archives"
        fresh.mkdir(mode=0o700)
        for name in sorted(plan):
            src, dst = ARCHIVES / name, fresh / name
            if not matches_selected(src, plan):
                raise ValueError("Incomplete selected archive coverage")
            shutil.copyfile(src, dst)
            if not matches_selected(dst, plan):
                raise ValueError("Downloaded archive verification failed")
        shutil.rmtree(root)
        fresh.rename(root)
    print(f"APT_VERIFIED_CACHE_COLLECTED={len(plan)} BYTES={sum(x['size'] for x in plan.values())}")


def shell_binary(output):
    """Resolve the actual shell selected by the lockfile-pinned CLI dry run."""
    matches = re.findall(r"^.*\(playwright chromium-headless-shell v([0-9]+)\)\n"
                         r"  Install location:\s+([^\n]+)$", output, re.M)
    if len(matches) != 1:
        raise ValueError("Expected one pinned Chromium headless shell")
    revision, location = matches[0]
    root = Path(location.strip())
    if not root.is_absolute() or root.name != "chromium_headless_shell-" + revision:
        raise ValueError("Unexpected shell location")
    candidates = [root / "chrome-headless-shell-linux64" / "chrome-headless-shell",
                  root / "chrome-linux" / "headless_shell"]
    binaries = [p for p in candidates if p.is_file() and not p.is_symlink()
                and os.access(p, os.X_OK)]
    if len(binaries) != 1:
        raise ValueError("Expected one installed headless executable")
    return binaries[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["plan", "restore", "collect"])
    args = parser.parse_args()
    {"plan": create_plan, "restore": restore, "collect": collect}[args.mode](cache_root())


if __name__ == "__main__":
    main()
