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
        revision = subprocess.check_output(["git", "-C", str(source), "rev-parse", "HEAD"],
                                           stderr=subprocess.DEVNULL, timeout=10).decode().strip()
        offsite.need(revision == e["revision"], "Trusted recovery source not provisioned for snapshot")
        receipt = snapshot/"restore-receipt.json"
        if not receipt.exists() and not receipt.is_symlink():
            restore(snapshot=snapshot, source=source, **restore_options)
        fresh(ident, max_age)
        offsite.send_receipt(root, ident, receipt, signing_key, send)
        return ident
    finally:
        if lock is not None:
            os.close(lock)
        os.close(fd)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("root", "work-root", "source", "pg-bin", "pg-share", "node",
                 "key", "cert", "known-hosts", "identity", "signing-key"):
        p.add_argument("--"+name, type=Path, required=True)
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
        ident = recover(a.root, fetch, send, a.source, a.signing_key,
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
