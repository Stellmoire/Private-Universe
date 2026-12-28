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


def verify_quiesced_capture(source, root, acks, signers, reader_uid, *,
                            captured_at, expected_revision, expected_container,
                            max_age=3600, uid=0):
    """Re-read the exact already published capture and signed ACK; never publish,
    wait for a new receipt, or change the original capture timestamp.
    Caller holds the release lock and independently attests quiescence.
    """
    need(type(max_age) is int and 1 <= max_age <= 3600,
         "Invalid quiesced capture freshness budget")
    raw,e = read_evidence(source, uid, 0o077)
    need(e["revision"] == expected_revision and e["old_id"] == expected_container,
         "Snapshot is not the reviewed live container/revision")
    captured = dt.datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    need(captured.strftime("%Y-%m-%dT%H:%M:%SZ") == captured_at, "Noncanonical capture timestamp")
    ident = "snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"+e["encrypted_sha256"][:12]
    recover_once.fresh(ident,max_age)
    published_raw,_ = read_evidence(root/ident,uid,0o027)
    need(published_raw == raw,"Published evidence changed")
    s=signers.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode & 0o022,
         "Untrusted signer file")
    ack=read_ack(acks,ident,reader_uid)
    need(ack is not None,"Independent restore ACK unavailable")
    result=offsite.verify_receipt(root,ident,ack,signers,max_age,uid)
    recover_once.fresh(ident,max_age)
    need(result["restore"] == {**{k:e[k] for k in offsite.BOUND},
                                "independent_restore":"operator-verified-pass"},
         "Independent proof does not match the reviewed capture")
    return {"snapshot_id":ident,"capture_evidence_sha256":hashlib.sha256(raw).hexdigest(),
            "old_id":e["old_id"],"verified_at":result["verified_at"],
            "restore":result["restore"],"deploy_authorized":False}


# The presentation tier uses a completed ordinary capture, never the
# pre-migration backup of a schema activation or a reconciled historic capture.
PRESENTATION_MAX_AGE = 86400


def verify_recent_capture(backup_root, capture_name, root, acks, signers, reader_uid,
                          *, expected_revision, expected_container, schema_not_before,
                          journal_not_before_ns, uid=0):
    """Read-only verifier for a separately trusted host adapter, under release lock.

    schema_not_before must be independently derived from the durable current
    schema/storage epoch. It is not a user-supplied freshness override. Until
    the host can attest that epoch, the presentation path is ineligible.
    """
    import re
    need(isinstance(capture_name, str) and re.fullmatch(r"offsite-capture-[a-zA-Z0-9_]{8}", capture_name),
         "Expected ordinary capture directory")
    need(type(reader_uid) is int and reader_uid > 0, "Dedicated reader required")
    need(type(journal_not_before_ns) is int and journal_not_before_ns >= 0,
         "Invalid protected release journal boundary")
    def timestamp(value):
        need(isinstance(value, str), "Missing trusted schema or capture timestamp")
        t = dt.datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
        need(t.strftime("%Y-%m-%dT%H:%M:%SZ") == value, "Invalid capture timestamp")
        return t
    epoch = timestamp(schema_not_before)
    parent = offsite.dir_fd(backup_root, uid, 0o077)
    try:
        # Open the selected directory relative to the already attested root.
        fd = os.open(capture_name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        try:
            st = os.fstat(fd)
            need(st.st_uid == uid and not st.st_mode & 0o077, "Unprotected capture")
            with offsite.open_at(fd, "state.json", offsite.MAX_META, uid, 0o077) as f:
                state_raw = f.read(offsite.MAX_META+1)
            state = offsite.object_json(state_raw)
            need(isinstance(state, dict) and set(state) ==
                 {"revision", "old_id", "phase", "captured_at", "snapshot_id"}
                 and state["phase"] == "VERIFIED"
                 and state["revision"] == expected_revision and state["old_id"] == expected_container,
                 "Expected verified capture for current live identity")
            captured = timestamp(state["captured_at"])
            # Strictly after epoch; same-second ordering is not provable.
            need(epoch < captured <= offsite.utc(), "Capture predates or cannot prove current schema epoch")
            need(int(captured.timestamp())*10**9 > journal_not_before_ns,
                 "Capture predates a previous release or schema mutation")
            ident = state["snapshot_id"]
            need(isinstance(ident, str) and offsite.ID.fullmatch(ident)
                 and ident.startswith("snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"),
                 "Capture journal snapshot mismatch")
            recover_once.fresh(ident, PRESENTATION_MAX_AGE)
            sealed_fd = os.open("sealed", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            try:
                st = os.fstat(sealed_fd)
                need(st.st_uid == uid and not st.st_mode & 0o077, "Unprotected capture evidence")
                with offsite.open_at(sealed_fd, "backup-evidence.json", offsite.MAX_META, uid, 0o077) as f:
                    eraw = f.read(offsite.MAX_META+1)
            finally:
                os.close(sealed_fd)
            e = offsite.evidence(eraw)
            need(e["revision"] == expected_revision and e["old_id"] == expected_container
                 and ident.endswith(e["encrypted_sha256"][:12]), "Capture evidence identity mismatch")
            export_fd = offsite.dir_fd(root, uid, 0o027)
            os.close(export_fd)
            published, _ = read_evidence(root/ident, uid, 0o027)
            need(published == eraw, "Published evidence drift")
            st = signers.lstat()
            need(stat.S_ISREG(st.st_mode) and st.st_uid == uid and not st.st_mode & 0o022,
                 "Untrusted signer file")
            raw = read_ack(acks, ident, reader_uid)
            need(raw is not None, "Independent signed restore missing")
            proof = offsite.verify_receipt(root, ident, raw, signers, PRESENTATION_MAX_AGE, uid)
            need(proof["restore"] == {**{k:e[k] for k in offsite.BOUND},
                                      "independent_restore":"operator-verified-pass"},
                 "Independent restore mismatch")
            # Bind the same protected and signed evidence at both transaction gates.
            with offsite.open_at(fd, "state.json", offsite.MAX_META, uid, 0o077) as f:
                need(f.read(offsite.MAX_META+1) == state_raw, "Capture journal changed")
            recover_once.fresh(ident, PRESENTATION_MAX_AGE)
            return {"snapshot_id":ident, "live":expected_revision, "old_id":expected_container,
                    "schema_not_before":schema_not_before, "captured_at":state["captured_at"],
                    "journal_not_before_ns":journal_not_before_ns,
                    "capture_evidence_sha256":hashlib.sha256(eraw).hexdigest(),
                    "signed_ack_sha256":hashlib.sha256(raw).hexdigest(),
                    "independent_restore_verified":True, "deploy_authorized":False}
        finally:
            os.close(fd)
    finally:
        os.close(parent)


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
