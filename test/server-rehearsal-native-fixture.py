"""Developer-only end-to-end worker acceptance, entirely generated neutral data.

Requires the reviewed old and target public checkouts and provisioned PG18/
Node22. Never point at a real recovery directory or a production database.
No installed signer, source map, service, archive, or Docker grant is used.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from ops import offsite, restore_snapshot, server_rehearsal as r, recover_once


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("old-source","target-source","pg-bin","pg-share","node","work-parent"):
        parser.add_argument("--"+name,type=Path,required=True)
    parser.add_argument("--pg-lib",type=Path)
    args=parser.parse_args()
    os.umask(0o077)
    assert os.getuid()!=0
    assert all(p.is_absolute() for p in (args.old_source,args.target_source,args.pg_bin,
                                         args.pg_share,args.node,args.work_parent))
    def git(source,*a):
        return subprocess.check_output(["git","-C",str(source),*a],timeout=10).decode().strip()
    old,target=(git(p,"rev-parse","HEAD") for p in (args.old_source,args.target_source))
    assert old!=target
    for p in (args.old_source,args.target_source):
        assert not git(p,"status","--porcelain","--untracked-files=all","--","server","package.json","package-lock.json")
    assert (args.old_source/"package-lock.json").read_bytes()==(args.target_source/"package-lock.json").read_bytes()
    root=Path(tempfile.mkdtemp(prefix="sr-fixture-",dir=args.work_parent))
    print("SYNTHETIC_REHEARSAL_TEST_ROOT",root,flush=True)
    source_root=root/"vu-restore-fixture-Neutral";source_root.mkdir(mode=0o700)
    pgroot=root/"vu-pg.Source";pgroot.mkdir(mode=0o700)
    data,sock=(pgroot/n for n in ("data","socket"))
    for p in (data,sock):p.mkdir(mode=0o700)
    assert len(os.fsencode(sock))<85
    env={"PATH":"/usr/bin:/bin","HOME":str(root),"LANG":"C.UTF-8"}
    pgenv={**env,**({"LD_LIBRARY_PATH":str(args.pg_lib)} if args.pg_lib else {})}
    log=root/"source-fixture.log"
    def run(a,*,cwd=None,environment=env,input=None,capture=False,timeout=1800):
        with log.open("ab") as out:
            p=subprocess.run([str(x) for x in a],cwd=cwd,env=environment,input=input,
                stdout=subprocess.PIPE if capture else out,stderr=out,check=True,timeout=timeout)
        return p.stdout.strip() if capture else None
    def pg(name,*a,**kw):
        return run([args.pg_bin/name,*a],environment=pgenv,**kw)
    assert pg("postgres","--version",capture=True).startswith(b"postgres (PostgreSQL) 18.")
    assert run([args.node,"--version"],capture=True)==b"v22.22.1"
    pg("initdb","-D",data,"-L",args.pg_share,"-U","postgres",
       "--auth-local=trust","--auth-host=reject","--no-instructions")
    started=False
    try:
        pg("pg_ctl","-D",data,"-l",pgroot/"pg.log","-o",
            "-c listen_addresses='' -c unix_socket_directories="+str(sock)+" -c port=5432",
            "-w","start",timeout=90)
        started=True
        pg("createdb","-h",sock,"-p","5432","-U","postgres","velour")
        local={**env,"PGHOST":str(sock),"PGPORT":"5432","PGDATABASE":"velour","PGUSER":"postgres"}
        run([args.node,"scripts/prepare-postgres-fixture.mjs"],cwd=args.old_source,environment=local)
        run([args.node,"--test","test/postgres-import.test.mjs"],cwd=args.old_source,
            environment={**local,"PGUSER":"velour_fixture","VELOUR_PG_FIXTURE":"disposable",
                "VELOUR_SERIAL_RESTORE_PHASE":"source","VELOUR_SERIAL_RESTORE_ROOT":str(source_root)})
    finally:
        if started or (data/"postmaster.pid").exists():
            pg("pg_ctl","-D",data,"-m","fast","-w","stop",timeout=90)
    assert not (data/"postmaster.pid").exists()
    source=restore_snapshot.one_bundle(source_root/"source")
    handoff=root/"handoff";handoff.mkdir(mode=0o700)
    native=handoff/"native";native.mkdir(mode=0o700)
    bundle=native/source.name;shutil.copytree(source,bundle)
    relay=native/"relay.sqlite";db=sqlite3.connect(relay)
    try:db.execute("CREATE TABLE fixture(id INTEGER PRIMARY KEY)");db.execute("INSERT INTO fixture VALUES(1)");db.commit()
    finally:db.close()
    m=json.loads((bundle/"manifest.json").read_bytes());assert m["format"]==2
    # Deliberately fake archive identity and fixture-only signing key. The
    # worker exercises detached verification without reading any ciphertext.
    e={"revision":old,"old_id":"b"*64,"encrypted_sha256":"a"*64,
       "native_tree_sha256":restore_snapshot.tree(bundle),"relay_logical_sha256":restore_snapshot.relay_hash(relay),
       "totals":m["totals"],"workspaces":len(m["workspaces"])}
    eraw=offsite.json_bytes(e);(handoff/"backup-evidence.json").write_bytes(eraw)
    created=offsite.utc();now=created.strftime("%Y-%m-%dT%H:%M:%SZ")
    ident="snap-"+created.strftime("%Y%m%dT%H%M%SZ")+"-"+"a"*12
    raw=offsite.json_bytes({"id":ident,"archive_bytes":1,"archive_sha256":"a"*64,
                          "evidence_sha256":hashlib.sha256(eraw).hexdigest()})
    (handoff/"manifest.json").write_bytes(raw)
    key=root/"fixture-signing"
    run(["ssh-keygen","-q","-t","ed25519","-N","","-f",key],timeout=10)
    signers=root/"fixture-public-signers";signers.write_text("velour-recovery "+key.with_suffix(".pub").read_text())
    payload=offsite.json_bytes({"id":ident,"manifest_sha256":hashlib.sha256(raw).hexdigest(),
        "verified_at":now,"restore":{**{k:e[k] for k in offsite.BOUND},"independent_restore":"operator-verified-pass"}})
    sig=run(["ssh-keygen","-Y","sign","-f",key,"-n","velour-offsite-v1"],input=payload,capture=True,timeout=10)
    (handoff/"signed-restore.json").write_bytes(offsite.json_bytes({
        "payload":base64.b64encode(payload).decode(),"signature":base64.b64encode(sig).decode()}))
    work=root/"work";work.mkdir(mode=0o700)
    source_map=root/"fixture-map";source_map.write_bytes(offsite.json_bytes({old:str(args.old_source),target:str(args.target_source)}))
    # Substitute only synthetic trust paths in this test process. Production
    # CLI always uses root-owned protected map/public-key validation.
    def fixture_signers(path,uid=0):
        assert path==signers and path.parent==root
    with patch.object(r,"public_signers",side_effect=fixture_signers), \
         patch.object(recover_once,"trusted_sources",return_value={old:args.old_source,target:args.target_source}):
        result=r.rehearse(handoff=handoff,signers=signers,source_map=source_map,target=target,
            work_root=work,pg_bin=args.pg_bin,pg_share=args.pg_share,node=args.node,pg_lib=args.pg_lib)
    report=json.loads(result.read_bytes())
    assert report["kind"]=="unsigned-native-source-rehearsal" and report["deploy_authorized"] is False
    assert report["exact_image_runtime_evidence"] is None and report["exact_image_independent_acceptance"] is False
    out=report["results"]
    assert out["applied"]>0 and out["tables"]>0 and out["anonymous_acl_denial"] and out["relay_preserved"]
    assert out["canonical_role_gate"] and out["current_role_revocation"] and out["restricted_album_acl"]=="pass"
    assert out["personal_workspace_http_acl"]=="pass" and out["personal_workspace_probe"]==r.PERSONAL_PROBE_KIND
    assert not list(work.glob("*/pg/postmaster.pid"))
    print("FULL_NEUTRAL_NATIVE_REHEARSAL_PASS",json.dumps({k:v for k,v in out.items() if k not in ("before","after")},sort_keys=True),flush=True)
    print("NO_REAL_ARCHIVE_NO_REAL_SIGNER_NO_DEPLOY",flush=True)


if __name__=="__main__":
    main()
