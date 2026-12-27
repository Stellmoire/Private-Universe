"""Archive independently verified encrypted Velour snapshots to a pinned Telegram topic.

No database access, application stop, topic creation, token transfer, or deletion.
A send with an unknown outcome is never automatically repeated.
"""
import argparse
import base64
from contextlib import contextmanager
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import pwd
import re
import secrets
import shutil
import stat
import tempfile
import time

from . import capture_point, offsite, release_evidence

need = offsite.need
PART_BYTES = 19 * 1024**2  # Below the cloud getFile limit as well as sendDocument.
MAX_INDEX = 2 * 1024**2
FORMAT = "velour-telegram-archive-v1"
OPERATION_SECONDS = 7200
FILE_ID = re.compile(r"[A-Za-z0-9_-]{1,1024}\Z")
FILE_PATH = re.compile(r"[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*\Z")


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def positive(n):
    return type(n) is int and 0 < n < 2**53


def scope_valid(scope):
    return (isinstance(scope, dict) and set(scope) == {"bot", "chat", "thread"}
            and positive(scope["bot"]) and type(scope["chat"]) is int
            and -2**53 < scope["chat"] < 0 and positive(scope["thread"])
            and scope["thread"] != 1)


def reference(ref, size):
    need(isinstance(ref, dict) and set(ref) == {"message", "file_id", "size"}
         and positive(ref["message"]) and type(ref["size"]) is int
         and ref["size"] == size and isinstance(ref["file_id"], str)
         and FILE_ID.fullmatch(ref["file_id"]), "Invalid Telegram receipt")
    return ref


class CloudTelegram:
    """Fixed HTTPS origin, exact bot/chat/topic, no redirects or automatic send retry."""

    def __init__(self, token, scope, connection=http.client.HTTPSConnection):
        need(scope_valid(scope) and isinstance(token, str)
             and re.fullmatch(r"[1-9][0-9]{0,15}:[A-Za-z0-9_-]{20,128}", token)
             and int(token.split(":")[0]) == scope["bot"], "Invalid Telegram identity")
        self._token, self.scope, self._connection = token, dict(scope), connection
        self._next_send = 0

    def _request(self, method, path, body, headers, limit, exact=None):
        deadline = time.monotonic() + 120
        conn = None
        try:
            conn = self._connection("api.telegram.org", timeout=30)
            conn.request(method, path, body=body, headers=headers)
            r = conn.getresponse()
            need(r.status == 200 and time.monotonic() < deadline, "Telegram request failed")
            out = bytearray()
            while True:
                need(time.monotonic() < deadline, "Telegram deadline")
                block = r.read1(min(65536, limit + 1 - len(out)))
                if not block:
                    break
                out.extend(block)
                need(len(out) <= limit, "Telegram response exceeds limit")
            need(exact is None or len(out) == exact, "Telegram size mismatch")
            return bytes(out)
        except Exception:
            # Never include API URLs, credentials, response bodies or arbitrary
            # transport exceptions in diagnostics or journal output.
            raise ValueError("TELEGRAM_REQUEST_HOLD") from None
        finally:
            if conn is not None:
                try:
                    conn.close()
                except OSError:
                    pass

    def _api(self, name, data, content_type="application/json"):
        raw = self._request("POST", "/bot"+self._token+"/"+name, data,
                            {"Content-Type": content_type}, 64*1024)
        obj = offsite.object_json(raw)
        need(isinstance(obj, dict) and obj.get("ok") is True
             and isinstance(obj.get("result"), dict), "Telegram API HOLD")
        return obj["result"]

    def verify_identity(self):
        me = self._api("getMe", b"{}")
        need(me.get("is_bot") is True and me.get("id") == self.scope["bot"],
             "Telegram bot mismatch")
        chat = self._api("getChat", offsite.json_bytes({"chat_id": self.scope["chat"]}))
        need(chat.get("id") == self.scope["chat"] and chat.get("type") == "supergroup"
             and chat.get("is_forum") is True and not chat.get("username")
             and not chat.get("active_usernames"), "Private forum required")

    def send(self, name, raw, caption):
        need(isinstance(raw, bytes) and 0 < len(raw) <= PART_BYTES
             and re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", name)
             and isinstance(caption, str) and len(caption) <= 512,
             "Invalid archive document")
        # Serialize sends, respect group rate bounds. An explicit rejection
        # and a lost response both HOLD; no guessed retry or cleanup.
        time.sleep(max(0, self._next_send-time.monotonic()))
        self._next_send = time.monotonic() + 3.2
        boundary = secrets.token_hex(24)
        fields = {"chat_id": str(self.scope["chat"]), "message_thread_id": str(self.scope["thread"]),
                  "caption": caption, "disable_notification": "true"}
        body = b"".join((f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n').encode()
                        for k, v in fields.items())
        body += (f'--{boundary}\r\nContent-Disposition: form-data; name="document"; filename="{name}"\r\n'
                 'Content-Type: application/octet-stream\r\n\r\n').encode()
        body += raw + f"\r\n--{boundary}--\r\n".encode()
        m = self._api("sendDocument", body, "multipart/form-data; boundary="+boundary)
        doc = m.get("document")
        need(m.get("chat", {}).get("id") == self.scope["chat"]
             and m.get("message_thread_id") == self.scope["thread"]
             and isinstance(doc, dict) and doc.get("file_name") == name,
             "Telegram destination or document mismatch")
        return reference({"message": m.get("message_id"), "file_id": doc.get("file_id"),
                          "size": doc.get("file_size")}, len(raw))

    def download(self, ref):
        size = ref.get("size")
        need(type(size) is int and 0 < size <= PART_BYTES, "Invalid download bound")
        reference(ref, size)
        r = self._api("getFile", offsite.json_bytes({"file_id": ref["file_id"]}))
        path = r.get("file_path")
        need(r.get("file_size") == size and isinstance(path, str) and len(path) <= 512
             and FILE_PATH.fullmatch(path) and not any(p in (".", "..") for p in path.split("/")),
             "Unsafe Telegram file metadata")
        return self._request("GET", "/file/bot"+self._token+"/"+path, None, {},
                             size, exact=size)


def metadata(root, ident, uid):
    fd = offsite.dir_fd(root/ident, uid, 0o027)
    try:
        values = []
        for name in ("manifest.json", "backup-evidence.json"):
            with offsite.open_at(fd, name, offsite.MAX_META, uid, 0o027) as f:
                values.append(f.read(offsite.MAX_META+1))
        return values
    finally:
        os.close(fd)


def decode_index(raw, ident, scope):
    need(len(raw) <= MAX_INDEX and offsite.ID.fullmatch(ident), "Invalid index bound")
    index = offsite.object_json(raw)
    need(isinstance(index, dict) and set(index) == {"format","id","scope","manifest","evidence","proof","parts"}
         and index["format"] == FORMAT and index["id"] == ident
         and scope_valid(index["scope"]) and index["scope"] == scope,
         "Archive index identity mismatch")
    meta = []
    for k in ("manifest", "evidence", "proof"):
        need(isinstance(index[k], str) and len(index[k]) <= 2*offsite.MAX_META, "Index metadata bound")
        data = base64.b64decode(index[k], validate=True)
        need(0 < len(data) <= offsite.MAX_META, "Index metadata size")
        meta.append(data)
    m, e = offsite.manifest(meta[0], ident), offsite.evidence(meta[1])
    need(digest(meta[1]) == m["evidence_sha256"] and e["encrypted_sha256"] == m["archive_sha256"],
         "Archive evidence mismatch")
    parts = index["parts"]
    count = (m["archive_bytes"] + PART_BYTES-1)//PART_BYTES
    need(isinstance(parts, list) and len(parts) == count, "Missing or extra parts")
    messages = set()
    for i, p in enumerate(parts):
        size = min(PART_BYTES, m["archive_bytes"]-i*PART_BYTES)
        need(isinstance(p, dict) and set(p) == {"number","sha256","ref"}
             and type(p["number"]) is int and p["number"] == i+1
             and isinstance(p["sha256"], str) and offsite.DIGEST.fullmatch(p["sha256"]),
             "Invalid part descriptor")
        ref = reference(p["ref"], size)
        # Identical ciphertext chunks may legitimately deduplicate file IDs.
        # Message IDs must still be distinct for each sent document.
        need(ref["message"] not in messages, "Duplicate message receipt")
        messages.add(ref["message"])
    return index, m, meta


@contextmanager
def lock_root(root, uid):
    fd = offsite.dir_fd(root, uid, 0o077)
    lock = None
    try:
        lock = os.open(".telegram-archive.lock", os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK,
                       0o600, dir_fd=fd)
        s = os.fstat(lock)
        need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode&0o077,
             "Untrusted archive lock")
        fcntl.flock(lock, fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield
    finally:
        if lock is not None:
            os.close(lock)
        os.close(fd)


def archive(root, state_root, ident, proof, signers, transport, *, uid=None):
    """Send only a previously independently restored CMS; verify each remote part."""
    uid = os.getuid() if uid is None else uid
    need(offsite.ID.fullmatch(ident) and scope_valid(transport.scope), "Invalid archive identity")
    need(root.resolve() != state_root.resolve() and root.resolve() not in state_root.resolve().parents
         and state_root.resolve() not in root.resolve().parents, "Overlapping archive state")
    with lock_root(state_root, uid):
        return _archive_locked(root,state_root,ident,proof,signers,transport,uid=uid)


def _archive_locked(root,state_root,ident,proof,signers,transport,*,uid):
    """Internal shared implementation; caller holds exclusive archive lock."""
    need(offsite.ID.fullmatch(ident) and scope_valid(transport.scope), "Invalid archive identity")
    need(root.resolve()!=state_root.resolve() and root.resolve() not in state_root.resolve().parents
         and state_root.resolve() not in root.resolve().parents, "Overlapping archive state")
    # This verifies the actual ciphertext digest and trusted signature.
    offsite.verify_receipt(root, ident, proof, signers, uid=uid)
    mraw, eraw = metadata(root, ident, uid)
    m = offsite.manifest(mraw, ident)
    transport.verify_identity()
    state = state_root/ident
    state.mkdir(mode=0o700)  # Existing or ambiguous state is never retried automatically.
    offsite.sync_dir(state_root)
    deadline = time.monotonic() + OPERATION_SECONDS
    parts = []
    journal = {"id":ident, "scope":dict(transport.scope), "parts":parts}
    def mark(phase, **extra):
        journal.update(phase=phase, **extra)
        capture_point.durable_json(state/"state.json", journal)
    mark("PREPARED")
    fd = offsite.dir_fd(root/ident, uid, 0o027)
    try:
        with offsite.open_at(fd, "recovery.cms", offsite.MAX_ARCHIVE, uid, 0o027) as f:
            offsite.envelope_header(f)
            need(os.fstat(f.fileno()).st_size == m["archive_bytes"], "Archive size changed")
            h = hashlib.sha256()
            count = (m["archive_bytes"]+PART_BYTES-1)//PART_BYTES
            for i in range(1, count+1):
                need(time.monotonic() < deadline, "Archive operation deadline")
                raw = f.read(min(PART_BYTES, m["archive_bytes"]-(i-1)*PART_BYTES))
                need(len(raw) == min(PART_BYTES, m["archive_bytes"]-(i-1)*PART_BYTES),
                     "Archive read changed")
                h.update(raw)
                sha = digest(raw)
                mark("SEND_INTENT", pending={"number":i,"sha256":sha,"size":len(raw)})
                ref = reference(transport.send(f"{ident}.cms.part-{i:04d}", raw,
                    f"#velour_backup {ident} part {i}/{count} sha256={sha}"), len(raw))
                # Persist the accepted reference before requesting getFile.
                mark("PART_ACCEPTED", pending={"number":i,"sha256":sha,"ref":ref})
                need(digest(transport.download(ref)) == sha, "Telegram part digest mismatch")
                parts.append({"number":i,"sha256":sha,"ref":ref})
                mark("PART_VERIFIED", pending=None)
            need(not f.read(1) and h.hexdigest() == m["archive_sha256"],
                 "Source archive changed")
    finally:
        os.close(fd)
    need(time.monotonic() < deadline, "Archive operation deadline")
    offsite.verify_receipt(root, ident, proof, signers, uid=uid)
    need(metadata(root, ident, uid) == [mraw, eraw], "Source metadata changed")
    index = {"format":FORMAT, "id":ident, "scope":dict(transport.scope),
             **{k:base64.b64encode(v).decode() for k,v in
                zip(("manifest","evidence","proof"), (mraw,eraw,proof))}, "parts":parts}
    raw = offsite.json_bytes(index)
    decode_index(raw, ident, transport.scope)
    with (state/"index.json").open("xb") as f:
        os.fchmod(f.fileno(),0o600); f.write(raw); f.flush(); os.fsync(f.fileno())
    offsite.sync_dir(state)
    sha = digest(raw)
    mark("INDEX_SEND_INTENT", pending={"sha256":sha,"size":len(raw)})
    ref = reference(transport.send(f"{ident}.index.json", raw,
                    f"#velour_backup {ident} INDEX sha256={sha}"), len(raw))
    mark("INDEX_ACCEPTED", pending={"sha256":sha,"ref":ref})
    need(transport.download(ref) == raw, "Telegram index mismatch")
    receipt = {"id":ident, "scope":dict(transport.scope), "index_sha256":sha,
               "index_ref":ref, "remote_archive":"byte-verified",
               "telegram_restore":"pending-independent-restore"}
    capture_point.durable_json(state/"receipt.json", receipt)
    mark("VERIFIED", pending=None)
    return receipt


def retrieve(download_root, ident, raw, expected_sha, signers, transport, *, uid=None,
             reserve=offsite.RESERVE):
    """Reconstruct exact original files in new private storage, never the live DB."""
    uid = os.getuid() if uid is None else uid
    need(isinstance(expected_sha, str) and offsite.DIGEST.fullmatch(expected_sha)
         and digest(raw) == expected_sha, "Untrusted index bytes")
    index, m, meta = decode_index(raw, ident, transport.scope)
    with lock_root(download_root, uid):
        dest = download_root/ident
        need(not dest.exists() and not dest.is_symlink(), "Existing recovery destination")
        need(shutil.disk_usage(download_root).free >= m["archive_bytes"]+reserve, "Insufficient reserve")
        transport.verify_identity()
        deadline = time.monotonic() + OPERATION_SECONDS
        work = Path(tempfile.mkdtemp(prefix=".telegram-retrieve-", dir=download_root))
        for name, data in zip(("manifest.json","backup-evidence.json","prior-signed-restore.json"), meta):
            with (work/name).open("xb") as f:
                os.fchmod(f.fileno(),0o600); f.write(data); f.flush(); os.fsync(f.fileno())
        with (work/"recovery.cms").open("xb") as f:
            os.fchmod(f.fileno(),0o600)
            h = hashlib.sha256()
            for p in index["parts"]:
                need(time.monotonic() < deadline, "Retrieve operation deadline")
                data = transport.download(p["ref"])
                need(len(data) == p["ref"]["size"] and digest(data) == p["sha256"],
                     "Downloaded part mismatch")
                f.write(data); h.update(data)
            need(f.tell() == m["archive_bytes"] and h.hexdigest() == m["archive_sha256"],
                 "Reconstructed archive mismatch")
            f.flush(); os.fsync(f.fileno())
        with (work/"recovery.cms").open("rb") as f:
            offsite.envelope_header(f)
        # verify_receipt requires exact snapshot basename. Keep incomplete
        # work private under an intermediate directory until verification.
        check = work/ident
        check.mkdir(mode=0o700)
        for name in ("manifest.json","backup-evidence.json","prior-signed-restore.json","recovery.cms"):
            os.rename(work/name,check/name)
        offsite.sync_dir(check); offsite.sync_dir(work)
        need(time.monotonic() < deadline, "Retrieve operation deadline")
        offsite.verify_receipt(work, ident, meta[2], signers, uid=uid)
        need(not dest.exists() and not dest.is_symlink(), "Recovery destination appeared")
        os.rename(check,dest)
        offsite.sync_dir(download_root)
        work.rmdir()
        return dest


def protected_input(path, limit, forbidden=0o027):
    release_evidence.protected_ancestors(path)
    fd = offsite.dir_fd(path.parent, 0, 0o022)
    try:
        with offsite.open_at(fd, path.name, limit, 0, forbidden) as f:
            return f.read(limit+1)
    finally:
        os.close(fd)


def config(path):
    c = offsite.object_json(protected_input(path, 16384))
    paths = ("source_root","state_root","download_root","signers","token_file","proof_root")
    need(isinstance(c, dict) and set(c) == {*paths,"proof_user","proof_mode","scope"}
         and scope_valid(c["scope"]) and c["proof_mode"] in ("ack","local")
         and isinstance(c["proof_user"], str), "Invalid Telegram archive configuration")
    for k in paths:
        need(isinstance(c[k],str), "Invalid operator path")
        p = Path(c[k])
        need(p.is_absolute() and str(p)==c[k] and ".." not in p.parts, "Canonical path required")
        c[k] = p
    # Signer identity and token are independent of any snapshot metadata.
    protected_input(c["signers"],16384,0o022)
    return c


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--id", required=True)
    parser.add_argument("--confirm-id")
    parser.add_argument("--index", type=Path)
    parser.add_argument("--index-sha256")
    a = parser.parse_args()
    os.umask(0o077)
    try:
        need(offsite.ID.fullmatch(a.id) and a.confirm_id == a.id, "Exact operation approval required")
        c = config(a.config)
        token = protected_input(c["token_file"],256).decode("ascii").strip()
        transport = CloudTelegram(token,c["scope"])
        if a.index is not None:
            need(a.index_sha256 is not None, "Pinned index SHA required")
            fd = offsite.dir_fd(a.index.parent,os.getuid(),0o077)
            try:
                with offsite.open_at(fd,a.index.name,MAX_INDEX,os.getuid(),0o077) as f:
                    raw = f.read(MAX_INDEX+1)
            finally:
                os.close(fd)
            retrieve(c["download_root"],a.id,raw,a.index_sha256,c["signers"],transport)
            print("TELEGRAM_BYTES_RETRIEVED; INDEPENDENT_RESTORE_PENDING",a.id)
        else:
            need(a.index_sha256 is None, "Index mode mismatch")
            if c["proof_mode"] == "ack":
                reader = pwd.getpwnam(c["proof_user"])
                need(reader.pw_uid != 0, "Dedicated reader required")
                proof = release_evidence.read_ack(c["proof_root"],a.id,reader.pw_uid)
                need(proof is not None, "Missing signed ACK")
            else:
                need(c["proof_root"] == c["source_root"] and
                     pwd.getpwnam(c["proof_user"]).pw_uid == os.getuid(), "Local proof identity mismatch")
                fd = offsite.dir_fd(c["source_root"]/a.id,os.getuid(),0o077)
                try:
                    with offsite.open_at(fd,"signed-restore.json",offsite.MAX_META,os.getuid(),0o077) as f:
                        proof = f.read(offsite.MAX_META+1)
                finally:
                    os.close(fd)
            archive(c["source_root"],c["state_root"],a.id,proof,c["signers"],transport)
            print("TELEGRAM_ARCHIVE_BYTES_VERIFIED; INDEPENDENT_RESTORE_PENDING",a.id)
        return 0
    except Exception:
        print("TELEGRAM_ARCHIVE_HOLD; inspect private journal; no automatic retry")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
