"""One bounded unattended recovery pass; no production writes or shell access.

The operator provisions a trusted exact-revision source checkout, its reviewed
dependencies, local PG18 and Node22 binaries, and separate read/signing keys.
A missing/mismatched source is a HOLD, never a request to execute remote code.
"""
import argparse
import datetime as dt
import fcntl
import io
import os
import re
import stat
from pathlib import Path
import subprocess
import signal
import sys

if __package__:
    from . import offsite, restore_snapshot
else:
    import offsite
    import restore_snapshot

MAX_LIST = 256 * 1024


def latest(fetch):
    out = io.BytesIO()
    fetch("list", MAX_LIST, out)
    ids = offsite.object_json(out.getvalue())
    offsite.need(isinstance(ids, list) and 0 < len(ids) <= 4096
                 and all(isinstance(s, str) and offsite.ID.fullmatch(s) for s in ids)
                 and len(set(ids)) == len(ids), "Invalid or empty snapshot list")
    return max(ids)


def fresh(ident, max_age):
    offsite.need(offsite.ID.fullmatch(ident) and 0 < max_age <= 7*86400,
                 "Invalid recovery policy")
    created = dt.datetime.strptime(ident[5:21], "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
    offsite.need(0 <= (offsite.utc()-created).total_seconds() <= max_age,
                 "Snapshot outside freshness window")


def trusted_sources(path, *, uid=0):
    """Read an explicitly installed bounded allowlist, not snapshot-controlled paths."""
    offsite.need(path.is_absolute() and ".." not in path.parts, "Absolute source map required")
    for parent in path.parents:
        st = parent.lstat()
        offsite.need(stat.S_ISDIR(st.st_mode) and st.st_uid == uid and not st.st_mode & 0o022,
                     "Untrusted source map ancestor")
    fd = offsite.dir_fd(path.parent, uid, 0o022)
    try:
        with offsite.open_at(fd, path.name, offsite.MAX_META, uid, 0o022) as f:
            raw = f.read(offsite.MAX_META+1)
        offsite.need(len(raw) <= offsite.MAX_META, "Oversized source map")
        mapping = offsite.object_json(raw)
    finally:
        os.close(fd)
    offsite.need(isinstance(mapping, dict) and 1 <= len(mapping) <= 16,
                 "Invalid source map size")
    result = {}
    for revision, name in mapping.items():
        offsite.need(re.fullmatch(r"[a-f0-9]{40}", revision)
                     and isinstance(name, str) and re.fullmatch(r"/[A-Za-z0-9_./-]+", name),
                     "Invalid source map entry")
        root = Path(name)
        offsite.need(str(root) == name and len(root.parts) >= 3 and ".." not in root.parts,
                     "Noncanonical source path")
        offsite.need(root not in result.values(), "Duplicate trusted source")
        result[revision] = root
    return result


def reviewed_source(source, revision, root, work_root=None):
    if isinstance(source, dict):
        offsite.need(revision in source, "Trusted recovery source not provisioned for snapshot")
        source = source[revision]
    offsite.need(isinstance(source, Path) and source.is_absolute()
                 and source.is_dir() and source.resolve(strict=True) == source,
                 "Missing or noncanonical trusted recovery source")
    for state in (root, work_root):
        if state is not None:
            state = state.resolve(strict=True)
            offsite.need(source != state and source not in state.parents and state not in source.parents,
                         "Trusted source overlaps writable recovery state")
    def git(*args):
        return subprocess.check_output(["git", "-C", str(source), *args],
                                       stderr=subprocess.DEVNULL, timeout=10)
    offsite.need(git("rev-parse", "HEAD").decode().strip() == revision,
                 "Trusted recovery source not provisioned for snapshot")
    offsite.need(git("status", "--porcelain", "--untracked-files=all", "--",
                     "server", "package.json", "package-lock.json") == b"",
                 "Trusted recovery source changed")
    return source


def recovery_source(source, revision, root, work_root=None):
    """Ordinary recovery may reuse a registered checkout with identical inputs.

    The exact map remains authoritative. Never fetch, modify, or execute a
    snapshot-selected checkout. Missing local history or changed restore code
    requires an explicitly reviewed source as before.
    """
    if not isinstance(source,dict) or revision in source:
        return reviewed_source(source,revision,root,work_root),None
    # Stable preference order; bounded by the existing protected map limit.
    for approved,path in sorted(source.items()):
        try:
            path=reviewed_source(path,approved,root,work_root)
            restore_snapshot.source_equivalence(path,approved,revision)
        except (ValueError,OSError,subprocess.SubprocessError):
            continue
        return path,approved
    raise ValueError("Trusted recovery source not provisioned for snapshot")


def recover(root, fetch, send, source, signing_key, *, max_age=86400, ident=None,
            restore=restore_snapshot.restore, pull=offsite.pull, **restore_options):
    fd = offsite.dir_fd(root, os.getuid(), 0o077)
    lock = None
    try:
        lock = os.open(".recovery.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600, dir_fd=fd)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        ident = ident or latest(fetch)
        fresh(ident, max_age)
        snapshot = pull(root, ident, fetch)
        sfd = offsite.dir_fd(snapshot, os.getuid(), 0o077)
        try:
            with offsite.open_at(sfd, "backup-evidence.json", offsite.MAX_META, os.getuid(), 0o077) as f:
                e = offsite.evidence(f.read())
        finally:
            os.close(sfd)
        source,reviewed = recovery_source(source, e["revision"], root, restore_options.get("work_root"))
        receipt = snapshot/"restore-receipt.json"
        if not receipt.exists() and not receipt.is_symlink():
            restore(snapshot=snapshot, source=source, **restore_options,
                    **({"reviewed_revision":reviewed} if reviewed is not None else {}))
        fresh(ident, max_age)
        offsite.send_receipt(root, ident, receipt, signing_key, send)
        return ident
    finally:
        if lock is not None:
            os.close(lock)
        os.close(fd)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("root", "work-root", "pg-bin", "pg-share", "node",
                 "key", "cert", "known-hosts", "identity", "signing-key"):
        p.add_argument("--"+name, type=Path, required=True)
    sources = p.add_mutually_exclusive_group(required=True)
    sources.add_argument("--source", type=Path)
    sources.add_argument("--source-map", type=Path)
    p.add_argument("--pg-lib", type=Path)
    p.add_argument("--host", required=True)
    p.add_argument("--user", required=True)
    p.add_argument("--id")
    p.add_argument("--max-age", type=int, default=86400)
    a = p.parse_args()
    os.umask(0o077)
    def interrupted(*_):
        raise RuntimeError("Recovery interrupted")
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, interrupted)
    try:
        offsite.need(os.geteuid() != 0, "Dedicated recovery user required")
        fetch = lambda req, cap, out: offsite.ssh_fetch(a.host, a.user, a.known_hosts, a.identity, req, cap, out)
        send = lambda req, cap, out, raw: offsite.ssh_fetch(a.host, a.user, a.known_hosts, a.identity, req, cap, out, payload=raw)
        source = trusted_sources(a.source_map) if a.source_map else a.source
        ident = recover(a.root, fetch, send, source, a.signing_key,
                        max_age=a.max_age, ident=a.id, work_root=a.work_root,
                        pg_bin=a.pg_bin, pg_share=a.pg_share, node=a.node,
                        key=a.key, cert=a.cert, pg_lib=a.pg_lib)
        print("OFFSITE_RECOVERY_ACK_PASS", ident)
    except (ValueError, OSError, subprocess.SubprocessError, RuntimeError, TypeError, KeyError):
        print("OFFSITE_RECOVERY_HOLD", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
