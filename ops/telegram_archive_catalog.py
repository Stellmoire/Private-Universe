"""Read-only, fail-closed catalog preflight for future recurring Telegram archives.

Never reads a bot token, sends messages, writes acceptance or enables a timer.
The seed record is a separately provisioned operator attestation of actual
Telegram retrieval and fresh independent restore; signatures alone establish
byte identity, not the transport used to obtain the bytes.
"""
import argparse
import base64
from contextlib import contextmanager
import datetime as dt
import fcntl
import os
from pathlib import Path
import pwd
import stat

from . import offsite, release_evidence, telegram_archive as ta
from . import telegram_archive_queue as queue

need = offsite.need
SEED_FORMAT = "velour-telegram-seed-acceptance-v1"
MAX_VERIFY_BYTES = 64 * 1024**3
MAX_VERIFY_STATES = 64


def read_private(directory, name, limit, uid, forbidden=0o077):
    fd = offsite.dir_fd(directory, uid, forbidden)
    try:
        with offsite.open_at(fd, name, limit, uid, forbidden) as f:
            return f.read(limit+1)
    finally:
        os.close(fd)


def names(root, uid, forbidden, allowed):
    fd = offsite.dir_fd(root, uid, forbidden)
    try:
        result = []
        with os.scandir(fd) as entries:
            for i, entry in enumerate(entries):
                need(i < queue.MAX_ITEMS + 16, "Catalog bound")
                if entry.name in allowed:
                    need(entry.is_file(follow_symlinks=False), "Unexpected catalog control")
                    continue
                need(offsite.ID.fullmatch(entry.name) and entry.is_dir(follow_symlinks=False),
                     "Unknown or unfinished catalog entry")
                result.append(entry.name)
                need(len(result) <= queue.MAX_ITEMS, "Catalog bound")
        return sorted(result)
    finally:
        os.close(fd)


def accepted_seed(raw, scope):
    need(isinstance(raw,bytes) and 0<len(raw)<=4*offsite.MAX_META,"Invalid seed acceptance bound")
    value = offsite.object_json(raw)
    need(isinstance(value, dict) and set(value) == {
        "format","id","scope","index_sha256","retrieval_proof","origin"}
        and value["format"] == SEED_FORMAT and value["scope"] == scope
        and value["origin"] == "operator-attested-telegram-retrieval"
        and isinstance(value["id"],str) and offsite.ID.fullmatch(value["id"])
        and isinstance(value["index_sha256"],str) and offsite.DIGEST.fullmatch(value["index_sha256"])
        and isinstance(value["retrieval_proof"],str)
        and len(value["retrieval_proof"]) <= 2*offsite.MAX_META,
        "Invalid protected seed acceptance")
    proof = base64.b64decode(value["retrieval_proof"], validate=True)
    need(0 < len(proof) <= offsite.MAX_META, "Invalid seed proof bound")
    return value, proof


def receipt_state(root, state_root, ident, scope, signers, uid, budget):
    folder = state_root/ident
    j = offsite.object_json(read_private(folder,"state.json",ta.MAX_INDEX,uid))
    need(isinstance(j,dict) and set(j)=={"id","scope","parts","phase","pending"}
         and j["id"]==ident and j["scope"]==scope and isinstance(j["phase"],str),
         "Invalid archive journal")
    if j["phase"]!="VERIFIED":
        return {"phase":j["phase"],"scope":scope},None,None
    need(j["pending"] is None,"Unreconciled pending send")
    r = offsite.object_json(read_private(folder,"receipt.json",offsite.MAX_META,uid))
    raw = read_private(folder,"index.json",ta.MAX_INDEX,uid)
    need(isinstance(r,dict) and set(r)=={"id","scope","index_sha256","index_ref",
            "remote_archive","telegram_restore"}
         and r["id"]==ident and r["scope"]==scope and r["index_sha256"]==ta.digest(raw)
         and r["remote_archive"]=="byte-verified"
         and r["telegram_restore"]=="pending-independent-restore",
         "Archive receipt mismatch")
    ref = ta.reference(r["index_ref"],len(raw))
    index,m,meta = ta.decode_index(raw,ident,scope)
    need(j["parts"]==index["parts"] and ref["message"] not in
         {p["ref"]["message"] for p in index["parts"]}, "Archive journal/index mismatch")
    need(ta.metadata(root,ident,uid)==meta[:2], "Source/index evidence mismatch")
    budget[0] -= m["archive_bytes"]
    need(budget[0]>=0,"Catalog verification byte budget")
    prior = offsite.verify_receipt(root,ident,meta[2],signers,uid=uid)
    return {"phase":"VERIFIED","scope":scope},r,prior


@contextmanager
def existing_lock(state_root,uid,*,exclusive=False):
    """Open the existing exact archive lock; never provision a new one."""
    fd=offsite.dir_fd(state_root,uid,0o077)
    lock=None
    try:
        lock=os.open(".telegram-archive.lock",os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=fd)
        s=os.fstat(lock)
        need(stat.S_ISREG(s.st_mode) and s.st_uid==uid and not s.st_mode&0o077,
             "Untrusted archive lock")
        fcntl.flock(lock,(fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH)|fcntl.LOCK_NB)
        yield
    finally:
        if lock is not None:
            os.close(lock)
        os.close(fd)


def plan(root,state_root,signers,seed_raw,scope,read_proof,*,uid=None,
         now=None,max_age=queue.MAX_AGE,verify_bytes=MAX_VERIFY_BYTES):
    """Plan one candidate using protected local files; return no send authority."""
    uid=os.getuid() if uid is None else uid
    with existing_lock(state_root,uid):
        return _plan_locked(root,state_root,signers,seed_raw,scope,read_proof,
                 uid=uid,now=now,max_age=max_age,verify_bytes=verify_bytes)


def _plan_locked(root,state_root,signers,seed_raw,scope,read_proof,*,uid,
                 now=None,max_age=queue.MAX_AGE,verify_bytes=MAX_VERIFY_BYTES):
    """Caller owns the existing archive lock."""
    now = offsite.utc() if now is None else now
    need(ta.scope_valid(scope) and type(verify_bytes) is int
         and 0<verify_bytes<=MAX_VERIFY_BYTES,"Invalid catalog policy")
    need(root.resolve()!=state_root.resolve() and root.resolve() not in state_root.resolve().parents
         and state_root.resolve() not in root.resolve().parents,"Overlapping catalogs")
    seed, new_proof = accepted_seed(seed_raw,scope)
    snapshots = names(root,uid,0o027,{".publish.lock",".recovery.lock"})
    state_names = names(state_root,uid,0o077,{".telegram-archive.lock"})
    need(len(state_names)<=MAX_VERIFY_STATES and set(state_names)<=set(snapshots),
         "Catalog verification count or source retention boundary")
    states = {}
    budget = [verify_bytes]
    for ident in state_names:
        state,receipt,prior = receipt_state(root,state_root,ident,scope,signers,uid,budget)
        states[ident]=state
        if ident==seed["id"]:
            need(receipt is not None and receipt["index_sha256"]==seed["index_sha256"],
                 "Seed index mismatch")
            m = offsite.manifest(ta.metadata(root,ident,uid)[0],ident)
            budget[0]-=m["archive_bytes"]
            need(budget[0]>=0,"Catalog verification byte budget")
            fresh=offsite.verify_receipt(root,ident,new_proof,signers,uid=uid)
            # Replaying the original pre-upload proof is not a new drill.
            need(fresh["verified_at"]>prior["verified_at"],"Replayed or nonfresh seed proof")
    result = queue.select_next(snapshots,states,[],accepted_seed=seed["id"],
                               scope=scope,now=now,max_age=max_age)
    if result["reason"]!="INDEPENDENT_PROOF_PENDING":
        return result
    ident=result["id"]
    proof=read_proof(ident)
    if proof is None:
        return result
    m=offsite.manifest(ta.metadata(root,ident,uid)[0],ident)
    budget[0]-=m["archive_bytes"]
    need(budget[0]>=0,"Catalog verification byte budget")
    offsite.verify_receipt(root,ident,proof,signers,uid=uid)
    return queue.select_next(snapshots,states,[ident],accepted_seed=seed["id"],
                             scope=scope,now=now,max_age=max_age)


def settings(raw,*,extra_paths=()):
    c=offsite.object_json(raw)
    paths=("source_root","state_root","signers","seed_acceptance","proof_root",*extra_paths)
    need(isinstance(c,dict) and set(c)=={*paths,"proof_mode","proof_user","scope"}
         and c["proof_mode"] in ("ack","local") and ta.scope_valid(c["scope"]),
         "Invalid catalog configuration")
    for key in paths:
        need(isinstance(c[key],str),"Invalid path")
        p=Path(c[key])
        need(p.is_absolute() and str(p)==c[key] and ".." not in p.parts,"Noncanonical path")
        c[key]=p
    return c


def proof_reader(c,uid):
    reader=pwd.getpwnam(c["proof_user"])
    def proof(ident):
        if c["proof_mode"]=="ack":
            need(reader.pw_uid!=0,"Dedicated ACK reader required")
            return release_evidence.read_ack(c["proof_root"],ident,reader.pw_uid)
        need(reader.pw_uid==uid and c["proof_root"]==c["source_root"],
             "Local proof identity mismatch")
        try:
            return read_private(c["source_root"]/ident,"signed-restore.json",offsite.MAX_META,uid)
        except FileNotFoundError:
            return None
    return proof


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config",type=Path,required=True)
    a=parser.parse_args()
    try:
        c=settings(ta.protected_input(a.config,16384))
        ta.protected_input(c["signers"],16384,0o022)
        seed=ta.protected_input(c["seed_acceptance"],4*offsite.MAX_META)
        r=plan(c["source_root"],c["state_root"],c["signers"],seed,c["scope"],
               proof_reader(c,os.getuid()))
        print(offsite.json_bytes({**r,"send_authorized":False}).decode(),end="")
        return 2 if r["status"]=="HOLD" else 0
    except Exception:
        print("TELEGRAM_CATALOG_HOLD; no changes")
        return 2


if __name__=="__main__":
    raise SystemExit(main())
