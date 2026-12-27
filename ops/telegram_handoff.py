"""Separate ciphertext-only Telegram retrieval handoff, not a live SSH service.

The caller supplies an independently approved export root, exact scope and
snapshot/index pin. No credential provisioning, SSH policy edits, token access,
restore execution, or automatic activation. Authentication of the transport
and actual Telegram retrieval provenance remain operator responsibilities.
"""
import fcntl
import os
from pathlib import Path
import shutil
import stat
import tempfile

from . import offsite, telegram_archive as ta, telegram_archive_catalog as catalog

need=offsite.need
FILES={"manifest.json":offsite.MAX_META,
       "backup-evidence.json":offsite.MAX_META,
       "prior-signed-restore.json":offsite.MAX_META,
       "index.json":ta.MAX_INDEX,"receipt.json":offsite.MAX_META,
       "recovery.cms":offsite.MAX_ARCHIVE}


def pin(ident,index_sha,scope):
    need(isinstance(ident,str) and offsite.ID.fullmatch(ident)
         and isinstance(index_sha,str) and offsite.DIGEST.fullmatch(index_sha)
         and ta.scope_valid(scope),"Invalid handoff pin")


def distinct(*roots):
    paths=[p.resolve() for p in roots]
    need(all(a!=b and a not in b.parents and b not in a.parents
             for i,a in enumerate(paths) for b in paths[i+1:]),
         "Overlapping handoff roots")


def read(root,name,uid,forbidden):
    fd=offsite.dir_fd(root,uid,forbidden)
    try:
        with offsite.open_at(fd,name,FILES[name],uid,forbidden) as f:
            return f.read(FILES[name]+1)
    finally:
        os.close(fd)


def validate(root,ident,index_sha,scope,signers,*,uid,forbidden=0o077):
    """Validate exact index, all parts and original independent proof.

    Does not assert a new restore or infer Telegram provenance from a digest.
    """
    pin(ident,index_sha,scope)
    d=root/ident
    fd=offsite.dir_fd(d,uid,forbidden)
    try:
        raw=read(d,"index.json",uid,forbidden)
        need(ta.digest(raw)==index_sha,"Pinned index mismatch")
        idx,m,meta=ta.decode_index(raw,ident,scope)
        r=offsite.object_json(read(d,"receipt.json",uid,forbidden))
        need(isinstance(r,dict) and set(r)=={"id","scope","index_sha256","index_ref",
            "remote_archive","telegram_restore"} and r["id"]==ident and r["scope"]==scope
            and r["index_sha256"]==index_sha and r["remote_archive"]=="byte-verified"
            and r["telegram_restore"]=="pending-independent-restore","Receipt mismatch")
        ref=ta.reference(r["index_ref"],len(raw))
        need(ref["message"] not in {p["ref"]["message"] for p in idx["parts"]},
             "Index message collision")
        need(meta==[read(d,n,uid,forbidden) for n in
            ("manifest.json","backup-evidence.json","prior-signed-restore.json")],
            "Retrieval metadata mismatch")
        with offsite.open_at(fd,"recovery.cms",offsite.MAX_ARCHIVE,uid,forbidden) as f:
            offsite.envelope_header(f)
            need(os.fstat(f.fileno()).st_size==m["archive_bytes"],"Ciphertext size")
            for part in idx["parts"]:
                b=f.read(part["ref"]["size"])
                need(len(b)==part["ref"]["size"] and ta.digest(b)==part["sha256"],
                     "Ciphertext part mismatch")
            need(not f.read(1),"Unexpected ciphertext tail")
        offsite.verify_receipt(root,ident,meta[2],signers,uid=uid)
        return m
    finally:
        os.close(fd)


def publish(download_root,state_root,export,ident,index_sha,scope,signers,
            reader_gid,*,uid=0,reserve=offsite.RESERVE):
    """Publish only a separate trusted retrieval tree and verified journal.

    Exact directory is new, immutable by protocol and never replaces an
    ordinary offsite export. The reader group is supplied by the operator.
    """
    pin(ident,index_sha,scope)
    distinct(download_root,state_root,export)
    fd=offsite.dir_fd(export,uid,0o027)
    lock=None
    temp=None
    try:
        need(os.fstat(fd).st_gid==reader_gid,"Export group mismatch")
        lock=os.open(".handoff.lock",os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK,
                     0o600,dir_fd=fd)
        s=os.fstat(lock)
        need(stat.S_ISREG(s.st_mode) and s.st_uid==uid and not s.st_mode&0o077,
             "Untrusted handoff lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        dest=export/ident
        need(not dest.exists() and not dest.is_symlink(),"Existing handoff")
        with catalog.existing_lock(state_root,uid):
            status,r,_=catalog.receipt_state(download_root,state_root,ident,scope,
                                             signers,uid,[offsite.MAX_ARCHIVE])
            need(status["phase"]=="VERIFIED" and r["index_sha256"]==index_sha,
                 "Archive journal not accepted")
            m=offsite.manifest(read(download_root/ident,"manifest.json",uid,0o077),ident)
            need(shutil.disk_usage(export).free>m["archive_bytes"]+reserve,"Export reserve")
            temp=Path(tempfile.mkdtemp(prefix=".handoff-",dir=export))
            staged=temp/ident
            staged.mkdir(mode=0o700)
            for name in FILES:
                root=(state_root if name in ("index.json","receipt.json") else download_root)/ident
                sfd=offsite.dir_fd(root,uid,0o077)
                try:
                    with offsite.open_at(sfd,name,FILES[name],uid,0o077) as f:
                        offsite.copy_file(f,staged/name,0o640,reader_gid,FILES[name])
                finally:
                    os.close(sfd)
            os.chown(staged,uid,reader_gid)
            os.chmod(staged,0o750)
            validate(temp,ident,index_sha,scope,signers,uid=uid,forbidden=0o027)
            offsite.sync_dir(staged)
            need(not dest.exists() and not dest.is_symlink(),"Concurrent handoff")
            staged.rename(dest)
            offsite.sync_dir(export)
        return dest
    finally:
        if temp is not None and temp.exists():
            shutil.rmtree(temp)
        if lock is not None: os.close(lock)
        os.close(fd)


def serve(export,request,out,*,ident,index_sha,scope,uid=0):
    """Exact preconfigured pin and six names only; never accepts a path.

    Intended for a separately reviewed authenticated read-only endpoint.
    No listing, arbitrary snapshot selection, ACK mutation or fallback.
    """
    pin(ident,index_sha,scope)
    need(isinstance(request,str) and len(request)<=256,"Request bound")
    parts=request.split(" ")
    need(len(parts)==4 and parts[:3]==["telegram-get",ident,index_sha]
         and parts[3] in FILES,"Unapproved handoff request")
    rootfd=offsite.dir_fd(export,uid,0o027)
    try:
        d=export/ident
        fd=offsite.dir_fd(d,uid,0o027)
        try:
            raw=read(d,"index.json",uid,0o027)
            need(ta.digest(raw)==index_sha,"Export pin changed")
            ta.decode_index(raw,ident,scope)
            with offsite.open_at(fd,parts[3],FILES[parts[3]],uid,0o027) as f:
                shutil.copyfileobj(f,out,1024*1024)
        finally:
            os.close(fd)
    finally:
        os.close(rootfd)


def pull(root,ident,index_sha,scope,signers,fetch,*,uid=None,reserve=offsite.RESERVE):
    """Receive through an already authenticated bounded transport callback.

    No restore runs here. A fresh owner-private destination is published only
    after full validation; original signed proof remains explicitly prior.
    """
    uid=os.getuid() if uid is None else uid
    pin(ident,index_sha,scope)
    fd=offsite.dir_fd(root,uid,0o077)
    temp=None
    lock=None
    try:
        lock=os.open(".handoff-pull.lock",os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK,
                     0o600,dir_fd=fd)
        s=os.fstat(lock)
        need(stat.S_ISREG(s.st_mode) and s.st_uid==uid and not s.st_mode&0o077,
             "Untrusted pull lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        dest=root/ident
        need(not dest.exists() and not dest.is_symlink(),"Existing retrieval")
        temp=Path(tempfile.mkdtemp(prefix=".receive-",dir=root))
        staged=temp/ident
        staged.mkdir(mode=0o700)
        def request(name,limit):
            with (staged/name).open("xb") as f:
                os.fchmod(f.fileno(),0o600)
                fetch("telegram-get "+ident+" "+index_sha+" "+name,limit,f)
                f.flush();os.fsync(f.fileno())
                need(0<f.tell()<=limit,"Received file bound")
        request("index.json",ta.MAX_INDEX)
        raw=read(staged,"index.json",uid,0o077)
        need(ta.digest(raw)==index_sha,"Unexpected index")
        _,m,_=ta.decode_index(raw,ident,scope)
        need(shutil.disk_usage(root).free>m["archive_bytes"]+reserve,"Receive reserve")
        for name in FILES:
            if name!="index.json":
                request(name,m["archive_bytes"] if name=="recovery.cms" else FILES[name])
        validate(temp,ident,index_sha,scope,signers,uid=uid)
        offsite.sync_dir(staged)
        need(not dest.exists() and not dest.is_symlink(),"Concurrent retrieval")
        staged.rename(dest)
        offsite.sync_dir(root)
        return dest
    finally:
        if temp is not None and temp.exists():
            shutil.rmtree(temp)
        if lock is not None: os.close(lock)
        os.close(fd)
