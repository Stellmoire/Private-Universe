"""Hosted-only dependency download cache; cached bytes are untrusted.

Only .deb files matching fresh APT metadata are copied into the system
archive directory. No cached indices, installed binaries, credentials, or
alternate mirrors. Run only on a disposable standard GitHub-hosted runner.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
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


def matches(path, metadata):
    key = identity(path)
    try:
        info = path.lstat()
    except OSError:
        return False
    if key is None or not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= MAX_TOTAL:
        return False
    records = []
    for paragraph in metadata.strip().split("\n\n"):
        fields = {}
        for line in paragraph.splitlines():
            if line.startswith((" ", "\t")) or ": " not in line:
                continue
            field, value = line.split(": ", 1)
            if field in fields:
                return False
            fields[field] = value
        if tuple(fields.get(k) for k in ("Package", "Version", "Architecture")) == key:
            records.append(fields)
    # Reject ambiguous metadata rather than choose a convenient hash.
    expected = {(r.get("Size"), r.get("SHA256")) for r in records if r.get("SHA256")}
    return (len(expected) == 1 and
            expected == {(str(info.st_size), file_digest(path))})


def archive_metadata(paths):
    names = sorted({key[0] for path in paths if (key := identity(path)) is not None})
    if not names:
        return ""
    # One APT query for the entire bounded archive set, not a process per
    # package. An unavailable or stale package just causes a cold download.
    try:
        result = subprocess.run(["apt-cache", "show", "--no-all-versions", *names],
                                capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        return ""
    return result.stdout if result.returncode == 0 else ""


def archives(root):
    paths = [p for p in sorted(root.glob("*.deb"))[:MAX_FILES]
             if identity(p) is not None and not p.is_symlink() and p.is_file()]
    metadata = archive_metadata(paths)
    total = 0
    for path in paths:
        if not matches(path, metadata):
            continue
        size = path.stat().st_size
        if total + size > MAX_TOTAL:
            continue
        total += size
        yield path, metadata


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
    count = 0
    for src, metadata in archives(root):
        dst = ARCHIVES / src.name
        # The trusted system directory is root-owned; verify after copy too.
        if dst.exists() or dst.is_symlink():
            continue
        subprocess.run(["sudo", "install", "-o", "root", "-g", "root",
                        "-m", "0644", "--", str(src), str(dst)], check=True, timeout=30)
        if not matches(dst, metadata):
            subprocess.run(["sudo", "rm", "--", str(dst)], check=True, timeout=10)
            raise ValueError("Cache copy verification failed")
        count += 1
    print(f"APT_VERIFIED_CACHE_RESTORED={count}")


def collect(root):
    # Rebuild a clean cache of archive bytes only; no restored symlinks or
    # miscellaneous entries can survive to the next saved cache.
    with tempfile.TemporaryDirectory(prefix="velour-debs-", dir=root.parent) as temp:
        fresh = Path(temp) / "archives"
        fresh.mkdir(mode=0o700)
        count = 0
        for src, metadata in archives(ARCHIVES):
            dst = fresh / src.name
            shutil.copyfile(src, dst)
            if not matches(dst, metadata):
                raise ValueError("Downloaded archive verification failed")
            count += 1
        shutil.rmtree(root)
        fresh.rename(root)
    print(f"APT_VERIFIED_CACHE_COLLECTED={count}")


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
    parser.add_argument("mode", choices=["restore", "collect"])
    args = parser.parse_args()
    globals()[args.mode](cache_root())


if __name__ == "__main__":
    main()
