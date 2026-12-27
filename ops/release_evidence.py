"""Bounded publish-and-verify handoff for a trusted offline release operator.

Does not capture, stop, start, migrate, or authorize deployment. Caller must hold
the real release lock and keep writers quiesced until it consumes this proof.
"""
import argparse
import datetime as dt
import hashlib
import os
from pathlib import Path
import pwd
import stat
import subprocess
import time

if __package__:
    from . import offsite, recover_once
else:
    import offsite
    import recover_once

need = offsite.need


def read_evidence(root, uid, forbidden):
    fd = offsite.dir_fd(root, uid, forbidden)
    try:
        with offsite.open_at(fd, "backup-evidence.json", offsite.MAX_META,
                             uid, forbidden) as f:
            raw = f.read(offsite.MAX_META + 1)
        return raw, offsite.evidence(raw)
    finally:
        os.close(fd)


def read_ack(acks, ident, reader_uid):
    """Read the reader-owned, untrusted directory without following links/FIFOs."""
    need(offsite.ID.fullmatch(ident), "Invalid snapshot identifier")
    fd = offsite.dir_fd(acks, reader_uid, 0o077)
    try:
        try:
            f = offsite.open_at(fd, ident+".json", offsite.MAX_META, reader_uid, 0o077)
        except FileNotFoundError:
            return None
        with f:
            raw = f.read(offsite.MAX_META+1)
        need(0 < len(raw) <= offsite.MAX_META, "Invalid ACK bytes")
        return raw
    finally:
        os.close(fd)


def wait_verified(root, acks, ident, signers, reader_uid, *, max_age,
                  wait_seconds, uid=0):
    need(type(wait_seconds) is int and 1 <= wait_seconds <= 900,
         "Invalid release wait budget")
    need(type(max_age) is int and 1 <= max_age <= 3600,
         "Invalid quiesced capture freshness budget")
    s = signers.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode & 0o022,
         "Untrusted signer file")
    deadline = time.monotonic() + wait_seconds
    while True:
        recover_once.fresh(ident, max_age)
        need(time.monotonic() < deadline, "Independent restore ACK timed out")
        raw = read_ack(acks, ident, reader_uid)
        if raw is not None:
            result = offsite.verify_receipt(root, ident, raw, signers, max_age, uid)
            # Do not silently accept evidence that aged out while hashing the archive.
            recover_once.fresh(ident, max_age)
            need(time.monotonic() <= deadline, "Independent proof exceeded wait budget")
            return result
        time.sleep(min(2, max(0, deadline-time.monotonic())))


def publish_and_wait(source, root, acks, signers, reader_uid, reader_gid,
                     *, captured_at, expected_revision, expected_container,
                     max_age=900, wait_seconds=300, uid=0):
    need(type(max_age) is int and 1 <= max_age <= 3600,
         "Invalid quiesced capture freshness budget")
    need(type(wait_seconds) is int and 1 <= wait_seconds <= 900,
         "Invalid release wait budget")
    raw, e = read_evidence(source, uid, 0o077)
    need(e["revision"] == expected_revision and e["old_id"] == expected_container,
         "Snapshot is not the reviewed live container/revision")
    captured = dt.datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    ident = "snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"+e["encrypted_sha256"][:12]
    recover_once.fresh(ident, max_age)
    need(offsite.publish(source, root, reader_gid, captured_at=captured_at, uid=uid) == ident,
         "Published snapshot identity changed")
    published_raw, _ = read_evidence(root/ident, uid, 0o027)
    need(published_raw == raw, "Capture evidence changed during publication")
    result = wait_verified(root, acks, ident, signers, reader_uid,
                           max_age=max_age, wait_seconds=wait_seconds, uid=uid)
    need(result["restore"] == {**{k: e[k] for k in offsite.BOUND},
                               "independent_restore": "operator-verified-pass"},
         "Independent proof does not match the reviewed capture")
    return {"snapshot_id": ident, "capture_evidence_sha256": hashlib.sha256(raw).hexdigest(),
            "old_id": e["old_id"], "verified_at": result["verified_at"],
            "restore": result["restore"], "deploy_authorized": False}


def protected_ancestors(path):
    need(path.is_absolute() and ".." not in path.parts, "Absolute operator paths required")
    for p in path.parents:
        s = p.lstat()
        need(stat.S_ISDIR(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022,
             "Untrusted operator path ancestor")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "root", "acks", "signers"):
        p.add_argument("--"+name, type=Path, required=True)
    for name in ("reader", "captured-at", "expected-revision", "expected-container"):
        p.add_argument("--"+name, required=True)
    p.add_argument("--max-age", type=int, default=900)
    p.add_argument("--wait-seconds", type=int, default=300)
    a = p.parse_args()
    os.umask(0o077)
    try:
        need(os.geteuid() == 0, "Trusted root release operator required")
        for path in (a.source, a.root, a.acks, a.signers):
            protected_ancestors(path)
        reader = pwd.getpwnam(a.reader)
        need(reader.pw_uid != 0, "Dedicated reader required")
        result = publish_and_wait(a.source, a.root, a.acks, a.signers,
                                  reader.pw_uid, reader.pw_gid,
                                  captured_at=a.captured_at,
                                  expected_revision=a.expected_revision,
                                  expected_container=a.expected_container,
                                  max_age=a.max_age, wait_seconds=a.wait_seconds)
        print(offsite.json_bytes(result).decode().strip())
    except (ValueError, OSError, subprocess.SubprocessError, RuntimeError, TypeError, KeyError):
        p.exit(2, "RELEASE_RECOVERY_HOLD\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
