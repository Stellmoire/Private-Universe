"""Offline recovery transport: immutable ciphertext and signed restore evidence.

No application or database privileges. Install only on authorized private hosts.
The public repository and CI must never see real backup content or keys.
"""
import argparse
import base64
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import stat
import subprocess
import sys
import tempfile
import time

MAX_ARCHIVE = 16 * 1024**3
MAX_META = 8192
RESERVE = 10 * 1024**3
ID = re.compile(r"snap-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}\Z")
DIGEST = re.compile(r"[a-f0-9]{64}\Z")
FILES = {"manifest.json": MAX_META, "backup-evidence.json": MAX_META,
         "recovery.cms": MAX_ARCHIVE}
BOUND = ("revision", "encrypted_sha256", "native_tree_sha256", "relay_logical_sha256")


def need(ok, message):
    if not ok:
        raise ValueError(message)


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def object_json(raw):
    def pairs(items):
        d = {}
        for k, v in items:
            need(k not in d, "Duplicate JSON key")
            d[k] = v
        return d
    return json.loads(raw, object_pairs_hook=pairs)


def evidence(raw):
    need(len(raw) <= MAX_META, "Oversized evidence")
    e = object_json(raw)
    need(isinstance(e, dict) and set(e) == {*BOUND, "old_id", "totals", "workspaces"},
         "Invalid evidence fields")
    need(isinstance(e["revision"], str) and re.fullmatch("[a-f0-9]{40}", e["revision"]), "Invalid revision")
    for k in ("old_id", *BOUND[1:]):
        need(isinstance(e[k], str) and DIGEST.fullmatch(e[k]), "Invalid digest")
    need(type(e["workspaces"]) is int and 0 <= e["workspaces"] <= 1000, "Invalid workspace count")
    t = e["totals"]
    need(isinstance(t, dict) and set(t) == {"mediaCount", "mediaBytes", "metadataRows"}
         and all(type(v) is int and 0 <= v <= 10**12 for v in t.values()), "Invalid totals")
    return e


def manifest(raw, ident):
    need(ID.fullmatch(ident) and len(raw) <= MAX_META, "Invalid manifest request")
    m = object_json(raw)
    need(isinstance(m, dict) and set(m) == {"id", "archive_bytes", "archive_sha256", "evidence_sha256"}
         and m["id"] == ident, "Manifest identity mismatch")
    need(type(m["archive_bytes"]) is int and 0 < m["archive_bytes"] <= MAX_ARCHIVE, "Archive size out of bounds")
    for k in ("archive_sha256", "evidence_sha256"):
        need(isinstance(m[k], str) and DIGEST.fullmatch(m[k]), "Invalid manifest digest")
    need(ident.endswith(m["archive_sha256"][:12]), "Snapshot ID digest mismatch")
    return m


def utc():
    return dt.datetime.now(dt.timezone.utc)


def json_bytes(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()


def dir_fd(path, uid, forbidden):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    s = os.fstat(fd)
    if s.st_uid != uid or s.st_mode & forbidden:
        os.close(fd)
        raise ValueError("Unprotected directory")
    return fd


def open_at(fd, name, limit, uid, forbidden):
    f = os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), "rb")
    s = os.fstat(f.fileno())
    if not (stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode & forbidden
            and 0 < s.st_size <= limit):
        f.close()
        raise ValueError("Unprotected or oversized file")
    return f


def envelope_header(f):
    # DER ContentInfo must identify CMS EnvelopedData. This is only a format
    # guard; a real independent decrypt + restore is mandatory.
    head = f.read(32)
    f.seek(0)
    need(len(head) >= 13 and head[0] == 0x30, "Not a CMS envelope")
    offset = 2 if head[1] < 128 else 2 + (head[1] & 127)
    need(2 <= offset <= 10 and head[offset:offset+11] == bytes.fromhex("06092a864886f70d010703"),
         "Not CMS EnvelopedData")


def sync_dir(p):
    fd = os.open(p, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def copy_file(source, dest, mode, gid=None, limit=MAX_ARCHIVE):
    h = hashlib.sha256()
    n = 0
    with dest.open("xb") as out:
        os.fchmod(out.fileno(), mode)
        if gid is not None:
            os.fchown(out.fileno(), -1, gid)
        while block := source.read(1024 * 1024):
            n += len(block)
            need(n <= limit, "Transfer exceeds bound")
            out.write(block)
            h.update(block)
        out.flush()
        os.fsync(out.fileno())
    return n, h.hexdigest()


def publish(source, root, reader_gid, *, captured_at, uid=0):
    """Publish a snapshot with its original trusted capture time, not transfer time."""
    captured = dt.datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    need(captured.strftime("%Y-%m-%dT%H:%M:%SZ") == captured_at and captured <= utc(),
         "Invalid trusted capture time")
    sfd = dir_fd(source, uid, 0o077)
    rfd = dir_fd(root, uid, 0o027)
    try:
        need(os.fstat(rfd).st_gid == reader_gid, "Export group mismatch")
        with open_at(sfd, "backup-evidence.json", MAX_META, uid, 0o077) as f:
            raw = f.read(MAX_META + 1)
        e = evidence(raw)
        with open_at(sfd, "recovery.cms", MAX_ARCHIVE, uid, 0o077) as f:
            envelope_header(f)
            size = os.fstat(f.fileno()).st_size
            need(hashlib.file_digest(f, "sha256").hexdigest() == e["encrypted_sha256"], "Source ciphertext mismatch")
            f.seek(0)
            need(shutil.disk_usage(root).free > size + RESERVE, "Export reserve unavailable")
            ident = "snap-" + captured.strftime("%Y%m%dT%H%M%SZ") + "-" + e["encrypted_sha256"][:12]
            # Serializes immutable publication (including same-second collisions).
            lock = os.open(".publish.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600, dir_fd=rfd)
            try:
                fcntl.flock(lock, fcntl.LOCK_EX)
                for existing in sorted(root.glob("snap-*-" + e["encrypted_sha256"][:12])):
                    if not ID.fullmatch(existing.name):
                        continue
                    dfd = dir_fd(existing, uid, 0o027)
                    try:
                        with open_at(dfd, "manifest.json", MAX_META, uid, 0o027) as inp:
                            m = manifest(inp.read(), existing.name)
                        with open_at(dfd, "backup-evidence.json", MAX_META, uid, 0o027) as inp:
                            existing_evidence = inp.read()
                        with open_at(dfd, "recovery.cms", MAX_ARCHIVE, uid, 0o027) as inp:
                            actual = hashlib.file_digest(inp, "sha256").hexdigest()
                        if m["archive_sha256"] == e["encrypted_sha256"]:
                            need(existing.name == ident and existing_evidence == raw and actual == e["encrypted_sha256"]
                                 and m["archive_bytes"] == size
                                 and m["evidence_sha256"] == hashlib.sha256(raw).hexdigest(),
                                 "Conflicting publication identity or capture time")
                            return existing.name
                    finally:
                        os.close(dfd)
                temp = Path(tempfile.mkdtemp(prefix=".pending-", dir=root))
                try:
                    n, digest = copy_file(f, temp/"recovery.cms", 0o640, reader_gid)
                    need(n == size and digest == e["encrypted_sha256"], "Ciphertext mismatch")
                    from io import BytesIO
                    copy_file(BytesIO(raw), temp/"backup-evidence.json", 0o640, reader_gid, MAX_META)
                    m = {"id": ident, "archive_bytes": n, "archive_sha256": digest,
                         "evidence_sha256": hashlib.sha256(raw).hexdigest()}
                    copy_file(BytesIO(json_bytes(m)), temp/"manifest.json", 0o640, reader_gid, MAX_META)
                    os.chown(temp, uid, reader_gid)
                    os.chmod(temp, 0o750)
                    sync_dir(temp)
                    need(not (root/ident).exists() and not (root/ident).is_symlink(), "Snapshot already exists")
                    temp.rename(root/ident)
                    sync_dir(root)
                    return ident
                finally:
                    if temp.exists():
                        shutil.rmtree(temp)
            finally:
                os.close(lock)
    finally:
        os.close(sfd)
        os.close(rfd)


def serve(root, request, out, uid=0):
    """Forced SSH command: exact grammar; no shell, paths or mutation."""
    args = request.split(" ")
    need(len(request) <= 256, "Invalid request")
    fd = dir_fd(root, uid, 0o027)
    try:
        if args == ["list"]:
            names = []
            for n in os.listdir(fd):
                if not ID.fullmatch(n):
                    continue
                dfd = dir_fd(root/n, uid, 0o027)
                try:
                    with open_at(dfd, "manifest.json", MAX_META, uid, 0o027) as f:
                        manifest(f.read(), n)
                    names.append(n)
                finally:
                    os.close(dfd)
            need(len(names) <= 4096, "List bound exceeded")
            out.write(json_bytes(sorted(names)))
        elif len(args) == 3 and args[0] == "get" and ID.fullmatch(args[1]) and args[2] in FILES:
            dfd = dir_fd(root/args[1], uid, 0o027)
            try:
                with open_at(dfd, args[2], FILES[args[2]], uid, 0o027) as f:
                    shutil.copyfileobj(f, out, 1024 * 1024)
            finally:
                os.close(dfd)
        else:
            raise ValueError("Invalid request")
    finally:
        os.close(fd)


def ssh_fetch(host, user, known_hosts, identity, request, limit, out, timeout=1800, payload=None):
    need(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}", host)
         and re.fullmatch(r"[a-z_][a-z0-9_-]{0,31}", user), "Invalid SSH target")
    # Configuration supplied by the recovery operator, never by the remote request.
    for p in (known_hosts, identity):
        need(p.is_absolute() and p.is_file() and not p.is_symlink()
             and p.stat().st_uid == os.getuid() and not p.stat().st_mode & 0o077,
             "Unprotected SSH configuration")
    cmd = ["ssh", "-F", "/dev/null", "-T", "-o", "BatchMode=yes",
           "-o", "StrictHostKeyChecking=yes", "-o", "GlobalKnownHostsFile=/dev/null",
           "-o", "UserKnownHostsFile=" + str(known_hosts), "-o", "IdentitiesOnly=yes",
           "-o", "IdentityAgent=none", "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes",
           "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no",
           "-o", "ConnectTimeout=10", "-i", str(identity), "-l", user, host, request]
    deadline = time.monotonic() + timeout
    with tempfile.TemporaryFile() as inp:
        if payload is not None:
            need(len(payload) <= MAX_META, "Oversized acknowledgement")
            inp.write(payload)
            inp.seek(0)
        _ssh_stream(cmd, inp, limit, out, deadline)


def _ssh_stream(cmd, inp, limit, out, deadline):
    with subprocess.Popen(cmd, stdin=inp, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as p:
        try:
            n = 0
            with selectors.DefaultSelector() as sel:
                sel.register(p.stdout, selectors.EVENT_READ)
                while True:
                    remain = deadline - time.monotonic()
                    need(remain > 0 and sel.select(remain), "SSH transfer timeout")
                    block = os.read(p.stdout.fileno(), min(1024*1024, limit-n+1))
                    if not block:
                        break
                    n += len(block)
                    need(n <= limit, "SSH transfer exceeds bound")
                    out.write(block)
            need(p.wait(timeout=max(0.1, deadline-time.monotonic())) == 0, "SSH transfer failed")
        finally:
            if p.poll() is None:
                p.kill()
                p.wait()


def pull(root, ident, fetch, reserve=RESERVE):
    """Fetch only immutable objects, verify before atomic import; no restore claim."""
    from io import BytesIO
    need(ID.fullmatch(ident), "Invalid snapshot identifier")
    fd = dir_fd(root, os.getuid(), 0o077)
    try:
        a = BytesIO()
        fetch("get "+ident+" manifest.json", MAX_META, a)
        mraw = a.getvalue()
        m = manifest(mraw, ident)
        a = BytesIO()
        fetch("get "+ident+" backup-evidence.json", MAX_META, a)
        eraw = a.getvalue()
        e = evidence(eraw)
        need(hashlib.sha256(eraw).hexdigest() == m["evidence_sha256"]
             and e["encrypted_sha256"] == m["archive_sha256"], "Evidence mismatch")
        dest = root/ident
        if dest.exists() or dest.is_symlink():
            dfd = dir_fd(dest, os.getuid(), 0o077)
            try:
                for name, raw in (("manifest.json", mraw), ("backup-evidence.json", eraw)):
                    with open_at(dfd, name, MAX_META, os.getuid(), 0o077) as f:
                        need(f.read() == raw, "Existing metadata mismatch")
                with open_at(dfd, "recovery.cms", MAX_ARCHIVE, os.getuid(), 0o077) as f:
                    need(os.fstat(f.fileno()).st_size == m["archive_bytes"]
                         and hashlib.file_digest(f, "sha256").hexdigest() == m["archive_sha256"], "Existing archive mismatch")
                return dest
            finally:
                os.close(dfd)
        need(shutil.disk_usage(root).free > m["archive_bytes"] + reserve, "Recovery reserve unavailable")
        temp = Path(tempfile.mkdtemp(prefix=".pull-", dir=root))
        try:
            with (temp/"recovery.cms").open("xb") as f:
                os.fchmod(f.fileno(), 0o600)
                fetch("get "+ident+" recovery.cms", m["archive_bytes"], f)
                f.flush()
                os.fsync(f.fileno())
            p = temp/"recovery.cms"
            need(p.stat().st_size == m["archive_bytes"] and sha(p) == m["archive_sha256"], "Archive mismatch")
            with p.open("rb") as f:
                envelope_header(f)
            for name, raw in (("manifest.json", mraw), ("backup-evidence.json", eraw)):
                copy_file(BytesIO(raw), temp/name, 0o600, limit=MAX_META)
            sync_dir(temp)
            # Unique, locked import; do not overwrite even an empty directory.
            lock = os.open(".pull.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600, dir_fd=fd)
            try:
                fcntl.flock(lock, fcntl.LOCK_EX)
                need(not dest.exists() and not dest.is_symlink(), "Concurrent import; retry verification")
                temp.rename(dest)
                sync_dir(root)
            finally:
                os.close(lock)
            return dest
        finally:
            if temp.exists():
                shutil.rmtree(temp)
    finally:
        os.close(fd)


def verified_export(root, ident, uid=0):
    """Read and verify immutable queued ciphertext, not restoration evidence."""
    need(isinstance(ident,str) and ID.fullmatch(ident), "Invalid export identity")
    rfd = dir_fd(root, uid, 0o027)
    try:
        dfd = os.open(ident, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=rfd)
    finally:
        os.close(rfd)
    try:
        st = os.fstat(dfd)
        need(st.st_uid == uid and not st.st_mode & 0o027, "Unprotected directory")
        with open_at(dfd, "manifest.json", MAX_META, uid, 0o027) as f:
            mraw = f.read()
        with open_at(dfd, "backup-evidence.json", MAX_META, uid, 0o027) as f:
            eraw = f.read()
        m = manifest(mraw, ident)
        with open_at(dfd, "recovery.cms", MAX_ARCHIVE, uid, 0o027) as f:
            need(os.fstat(f.fileno()).st_size == m["archive_bytes"]
                 and hashlib.file_digest(f, "sha256").hexdigest() == m["archive_sha256"],
                 "Published archive mismatch")
            f.seek(0)
            envelope_header(f)
    finally:
        os.close(dfd)
    e = evidence(eraw)
    need(hashlib.sha256(eraw).hexdigest() == m["evidence_sha256"]
         and e["encrypted_sha256"] == m["archive_sha256"], "Published evidence mismatch")
    return mraw, eraw, m, e


def verify_receipt(root, ident, raw, signers, max_age=None, uid=0):
    """Verify independent signed restore result; never generate a PASS locally."""
    need(ID.fullmatch(ident) and len(raw) <= MAX_META, "Invalid receipt")
    mraw, _, m, e = verified_export(root, ident, uid)
    obj = object_json(raw)
    need(isinstance(obj, dict) and set(obj) == {"payload", "signature"}, "Invalid receipt envelope")
    data, sig = (base64.b64decode(obj[k], validate=True) for k in ("payload", "signature"))
    need(0 < len(data) <= 4096 and 0 < len(sig) <= 2048, "Receipt size out of bounds")
    with tempfile.TemporaryDirectory(prefix="velour-receipt-") as tmp:
        p = Path(tmp)/"signature"
        p.write_bytes(sig)
        check = subprocess.run(["ssh-keygen", "-Y", "verify", "-f", str(signers),
                                "-I", "velour-recovery", "-n", "velour-offsite-v1", "-s", str(p)],
                               input=data, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        need(check.returncode == 0, "Invalid restore signature")
    r = object_json(data)
    need(isinstance(r, dict) and set(r) == {"id", "manifest_sha256", "verified_at", "restore"}
         and r["id"] == ident and r["manifest_sha256"] == hashlib.sha256(mraw).hexdigest(),
         "Receipt identity mismatch")
    need(r["restore"] == {**{k: e[k] for k in BOUND}, "independent_restore": "operator-verified-pass"},
         "Receipt evidence mismatch")
    created = dt.datetime.strptime(ident[5:21], "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
    when = dt.datetime.strptime(r["verified_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    now = utc()
    need(created <= when <= now + dt.timedelta(minutes=5), "Receipt timestamp mismatch")
    if max_age is not None:
        need(0 <= (now-created).total_seconds() <= max_age, "Recovery point expired")
    return r



def acknowledge(root, ack_root, ident, raw, signers, max_age, uid=0):
    """The restricted reader can write only one independently signed proof."""
    verify_receipt(root, ident, raw, signers, max_age, uid)
    fd = dir_fd(ack_root, os.getuid(), 0o077)
    try:
        name = ident + ".json"
        # Link an fsynced private temporary file, with no overwrite.
        with tempfile.NamedTemporaryFile(prefix=".proof-", dir=ack_root) as f:
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
            try:
                os.link(f.name, ack_root/name, follow_symlinks=False)
                os.fsync(fd)
            except FileExistsError:
                with open_at(fd, name, MAX_META, os.getuid(), 0o077) as existing:
                    need(existing.read() == raw, "Conflicting restore proof")
    finally:
        os.close(fd)


def signed_restore(root, ident, receipt_path, signing_key):
    """Wrap a receipt emitted by a separately accepted independent restore.

    This does NOT run the restore and is not authority to manufacture a receipt.
    The signing key and receipt-producing runner are separate operator trust.
    """
    fd = dir_fd(root/ident, os.getuid(), 0o077)
    try:
        with open_at(fd, "manifest.json", MAX_META, os.getuid(), 0o077) as f:
            mraw = f.read()
        with open_at(fd, "backup-evidence.json", MAX_META, os.getuid(), 0o077) as f:
            eraw = f.read()
        m, e = manifest(mraw, ident), evidence(eraw)
        with open_at(fd, "recovery.cms", MAX_ARCHIVE, os.getuid(), 0o077) as f:
            need(os.fstat(f.fileno()).st_size == m["archive_bytes"]
                 and hashlib.file_digest(f, "sha256").hexdigest() == m["archive_sha256"],
                 "Recovered archive mismatch")
        need(hashlib.sha256(eraw).hexdigest() == m["evidence_sha256"]
             and e["encrypted_sha256"] == m["archive_sha256"], "Recovered evidence mismatch")
    finally:
        os.close(fd)
    fd = dir_fd(receipt_path.parent, os.getuid(), 0o077)
    try:
        with open_at(fd, receipt_path.name, MAX_META, os.getuid(), 0o077) as f:
            r = object_json(f.read())
    finally:
        os.close(fd)
    need(r == {**{k: e[k] for k in BOUND}, "independent_restore": "operator-verified-pass"},
         "Restore receipt does not match recovered archive")
    key = signing_key.lstat()
    need(stat.S_ISREG(key.st_mode) and key.st_uid == os.getuid() and not key.st_mode & 0o077,
         "Unprotected signing key")
    data = json_bytes({"id": ident, "manifest_sha256": hashlib.sha256(mraw).hexdigest(),
                       "verified_at": utc().strftime("%Y-%m-%dT%H:%M:%SZ"), "restore": r})
    sig = subprocess.check_output(["ssh-keygen", "-Y", "sign", "-f", str(signing_key),
                                  "-n", "velour-offsite-v1"], input=data,
                                  stderr=subprocess.DEVNULL, timeout=10)
    need(0 < len(sig) <= 2048, "Unexpected receipt signature size")
    return json_bytes({"payload": base64.b64encode(data).decode(),
                       "signature": base64.b64encode(sig).decode()})


def send_receipt(root, ident, receipt_path, signing_key, send):
    """Persist the exact signed envelope before sending; retry never re-signs."""
    from io import BytesIO
    need(ID.fullmatch(ident), "Invalid snapshot identifier")
    fd = dir_fd(root/ident, os.getuid(), 0o077)
    try:
        envelope = root/ident/"signed-restore.json"
        if envelope.exists() or envelope.is_symlink():
            with open_at(fd, envelope.name, MAX_META, os.getuid(), 0o077) as f:
                raw = f.read()
        else:
            raw = signed_restore(root, ident, receipt_path, signing_key)
            with tempfile.NamedTemporaryFile(prefix=".signed-", dir=envelope.parent) as f:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())
                try:
                    os.link(f.name, envelope, follow_symlinks=False)
                    os.fsync(fd)
                except FileExistsError:
                    with open_at(fd, envelope.name, MAX_META, os.getuid(), 0o077) as existing:
                        raw = existing.read()
        out = BytesIO()
        send("ack "+ident, MAX_META, out, raw)
        need(out.getvalue() == b"ACK_ACCEPTED\n", "Restore acknowledgement not confirmed")
    finally:
        os.close(fd)


def bounded_ack_input(stream, timeout=15):
    """Read only a small receipt and require EOF within a bounded interval."""
    data = bytearray()
    deadline = time.monotonic() + timeout
    with selectors.PollSelector() as sel:
        sel.register(stream, selectors.EVENT_READ)
        while True:
            left = deadline - time.monotonic()
            need(left > 0 and sel.select(left), "ACK input timeout")
            chunk = os.read(stream.fileno(), MAX_META + 1 - len(data))
            if not chunk:
                return bytes(data)
            data.extend(chunk)
            need(len(data) <= MAX_META, "Oversized ACK")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="action", required=True)
    for name in ("publish", "serve", "pull", "verify-receipt", "send-receipt"):
        q = sub.add_parser(name)
        q.add_argument("--root", type=Path, required=True)
        if name == "publish":
            q.add_argument("--source", type=Path, required=True)
            q.add_argument("--reader-gid", type=int, required=True)
            q.add_argument("--captured-at", required=True, help="Trusted original UTC capture time, not publication time")
        elif name == "serve":
            q.add_argument("--acks", type=Path)
            q.add_argument("--signers", type=Path)
            q.add_argument("--max-age", type=int, default=86400)
        elif name in ("pull", "send-receipt"):
            q.add_argument("--id", required=True)
            q.add_argument("--host", required=True)
            q.add_argument("--user", required=True)
            q.add_argument("--known-hosts", type=Path, required=True)
            q.add_argument("--identity", type=Path, required=True)
            if name == "send-receipt":
                q.add_argument("--receipt", type=Path, required=True)
                q.add_argument("--signing-key", type=Path, required=True)
        elif name == "verify-receipt":
            q.add_argument("--id", required=True)
            q.add_argument("--signers", type=Path, required=True)
            q.add_argument("--max-age", type=int, required=True)
    a = p.parse_args()
    try:
        if a.action == "publish":
            need(os.geteuid() == 0, "Root backup operator required")
            print("OFFSITE_PUBLISHED", publish(a.source, a.root, a.reader_gid, captured_at=a.captured_at))
        elif a.action == "serve":
            request = os.environ.get("SSH_ORIGINAL_COMMAND", "")
            parts = request.split(" ")
            if len(parts) == 2 and parts[0] == "ack":
                need(a.acks is not None and a.signers is not None and a.max_age > 0, "ACK disabled")
                s = a.signers.lstat()
                need(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022, "Untrusted signer file")
                acknowledge(a.root, a.acks, parts[1], bounded_ack_input(sys.stdin.buffer), a.signers, a.max_age)
                print("ACK_ACCEPTED")
            else:
                serve(a.root, request, sys.stdout.buffer)
        elif a.action == "pull":
            pull(a.root, a.id, lambda req, cap, out: ssh_fetch(a.host, a.user, a.known_hosts, a.identity, req, cap, out))
            print("CIPHERTEXT_TRANSFER_PASS; INDEPENDENT_RESTORE_REQUIRED")
        elif a.action == "send-receipt":
            send_receipt(a.root, a.id, a.receipt, a.signing_key,
                         lambda req, cap, out, raw: ssh_fetch(a.host, a.user, a.known_hosts,
                                                              a.identity, req, cap, out, payload=raw))
            print("OFFSITE_ACK_PASS")
        else:
            need(os.geteuid() == 0 and a.max_age > 0, "Root verifier and positive freshness required")
            s = a.signers.lstat()
            need(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022, "Untrusted signer file")
            verify_receipt(a.root, a.id, sys.stdin.buffer.read(MAX_META+1), a.signers, a.max_age)
            print("INDEPENDENT_RESTORE_RECEIPT_PASS")
    except (ValueError, OSError, subprocess.SubprocessError, TypeError, KeyError):
        print("OFFSITE_HOLD", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    os.umask(0o077)
    raise SystemExit(main())
