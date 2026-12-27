"""Capture-only orchestration for a separately reviewed, trusted host adapter.

No periodic downtime or deployment authorization. The host adapter must hold
the real deployment lock, attest exact runtime configuration, and use only
the existing approved offline native + relay snapshot procedure.
"""
import datetime as dt
import fcntl
import os
from pathlib import Path
import re
import stat
import tempfile

if __package__:
    from . import offsite
else:
    import offsite

need = offsite.need
SHA = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")


def durable_json(path, value):
    """Private atomic state, including fsync of the containing directory."""
    fd, name = tempfile.mkstemp(prefix=".state-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            os.fchmod(f.fileno(), 0o600)
            f.write(offsite.json_bytes(value))
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, path)
        offsite.sync_dir(path.parent)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def capture(adapter, backup_root, lock_path, *, expected_revision,
            expected_container, publish, wait, uid=0):
    """Resume the identical old container before encryption/offsite waiting.

    Adapter methods are trusted local code, not commands supplied by the
    network. Attest running/stopped state and exact live identity/config at
    every boundary. A durable per-capture state survives hard termination.
    No unreviewed automatic recovery of an ambiguous stopped application.
    """
    need(isinstance(expected_revision, str) and SHA.fullmatch(expected_revision)
         and isinstance(expected_container, str) and DIGEST.fullmatch(expected_container),
         "Exact live identity required")
    rootfd = offsite.dir_fd(backup_root, uid, 0o077)
    lock = None
    try:
        lock = os.open(lock_path, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
        s = os.fstat(lock)
        need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode & 0o077,
             "Unprotected release lock")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for previous in backup_root.glob("offsite-capture-*"):
            need(not previous.is_symlink() and previous.is_dir(), "Untrusted prior capture")
            fd = offsite.dir_fd(previous, uid, 0o077)
            try:
                with offsite.open_at(fd, "state.json", offsite.MAX_META, uid, 0o077) as f:
                    old = offsite.object_json(f.read(offsite.MAX_META+1))
                need(isinstance(old, dict) and old.get("phase") in
                     {"RESUMED", "SEALED", "PUBLISHED", "VERIFIED", "FAILED_RESUMED"},
                     "Prior incomplete capture; operator reconciliation required")
            finally:
                os.close(fd)
        adapter.attest(expected_revision, expected_container, running=True)
        work = Path(tempfile.mkdtemp(prefix="offsite-capture-", dir=backup_root))
        os.chmod(work, 0o700)
        offsite.sync_dir(backup_root)
        identity = {"revision": expected_revision, "old_id": expected_container}
        state = {**identity, "phase": "PREPARED"}
        def mark(phase, **extra):
            state.update(phase=phase, **extra)
            durable_json(work/"state.json", state)
        mark("PREPARED")
        # Earliest conservative original capture time, not encryption/publication.
        captured_at = offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ")
        mark("STOP_INTENT", captured_at=captured_at)
        try:
            adapter.stop()
            adapter.attest(expected_revision, expected_container, running=False)
            mark("QUIESCED")
            data = adapter.snapshot(work/"native", work.name)
            adapter.attest(expected_revision, expected_container, running=False)
            mark("NATIVE_CAPTURED")
        finally:
            # Even a failed/partially successful stop must attempt an idempotent
            # resume of this exact container, never a different named app.
            # If resume fails the durable STOP_INTENT/QUIESCED/CAPTURED state
            # stays fail-closed and prevents subsequent captures.
            adapter.resume()
            adapter.attest(expected_revision, expected_container, running=True)
            mark("RESUMED")
        try:
            sealed = work/"sealed"
            sealed.mkdir(mode=0o700)
            digest = adapter.encrypt(work/"native", sealed/"recovery.cms")
            e = {**data, **identity, "encrypted_sha256": digest}
            raw = offsite.json_bytes(e)
            offsite.evidence(raw)
            durable_json(sealed/"backup-evidence.json", e)
            mark("SEALED")
            adapter.attest(expected_revision, expected_container, running=True)
            ident = publish(sealed, captured_at)
            stamp = dt.datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%SZ")
            expected_id = "snap-"+stamp.strftime("%Y%m%dT%H%M%SZ")+"-"+digest[:12]
            need(ident == expected_id and offsite.ID.fullmatch(ident), "Invalid published identity")
            mark("PUBLISHED", snapshot_id=ident)
            proof = wait(ident)
            need(proof["id"] == ident and proof["restore"] == {**{k:e[k] for k in offsite.BOUND},
                                      "independent_restore":"operator-verified-pass"},
                 "Mismatched recovery proof")
            adapter.attest(expected_revision, expected_container, running=True)
            mark("VERIFIED")
            return {**identity, "snapshot_id":ident, "captured_at":captured_at,
                    "restore":proof["restore"], "deploy_authorized":False}
        except BaseException:
            mark("FAILED_RESUMED")
            raise
    finally:
        if lock is not None:
            os.close(lock)
        os.close(rootfd)
