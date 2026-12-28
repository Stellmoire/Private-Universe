"""Independent, unsigned migration rehearsal over an already verified native handoff.

This worker has no archive decrypt, key, remote transport, signing or release
capability. It creates a new local cluster, never accepts a database endpoint,
and leaves private evidence for independent operator review. Source-runtime
evidence is deliberately NOT the signed server-release compatibility envelope.
"""
import argparse
import base64
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import gzip
import tempfile
from types import SimpleNamespace

if __package__:
    from . import offsite, recover_once, restore_snapshot, release_approval
    from . import migration_intent, release_schema_probe, server_host
else:
    import offsite
    import recover_once
    import restore_snapshot
    import release_approval
    import migration_intent
    import release_schema_probe
    import server_host

need = offsite.need
MAX_BYTES = 10 * 1024**3
MAX_FILES = 200000
MAX_LAYER = 512 * 1024**2
PORT = "56557"
RUNTIME_PROGRAM = """import pg from 'pg';
import {privatePostgresConfig} from './server/postgres-connection.mjs';
import {inspectPostgresRuntime,openPostgresRuntime} from './server/postgres-runtime.mjs';
import {openOptionalPrivateAIForServer} from './server/private-ai-startup.mjs';
import {createApp} from './server/app.mjs';
import {request} from 'node:http';
import {once} from 'node:events';
import {newSession,sessionHash,rolePolicy} from './server/auth.mjs';
const pool=new pg.Pool({...privatePostgresConfig(process.env,{requirePassword:true}),max:1});
let layout;
try{layout=await inspectPostgresRuntime(pool,process.env.PGUSER,{requirePersonalLedger:true,allowLegacyWallpaperPairs:true});}
catch(e){if(e.message==='Unexpected workspace table layout'){console.log(JSON.stringify({layoutRejected:true}));process.exitCode=3;}else throw e;}
finally{await pool.end();}
if(!process.exitCode){
 const runtime=await openPostgresRuntime({env:process.env,dataDir:process.env.DATA_DIR});
 try{
  if(!await runtime.healthCheck())throw Error('Isolated runtime unhealthy');
  if(await openOptionalPrivateAIForServer({env:{VELOUR_AI_MODE:'off'}},()=>{throw Error('Unexpected AI dependency assembly')})!==null)throw Error('AI not off');
  // Inject only ephemeral test sessions, not actual login credentials or
  // stored session rows. Every canonical domain read uses the real repo.
  const author='111111',reader='222222',authorToken=newSession(),readerToken=newSession();
  const identities=new Map([[sessionHash(authorToken),author],[sessionHash(readerToken),reader]]);
  const roles=rolePolicy(author,[reader]);let readerActive=true;
  const store={...runtime,session:async hash=>identities.get(hash),
    createSession:()=>{throw Error('Rehearsal cannot write sessions');},
    revoke:()=>{throw Error('Rehearsal cannot write sessions');},
    personalFor:()=>{throw Error('No personal identity provisioned for this probe');}};
  const path=process.env.DATA_DIR+'/acl.sock';
  const app=createApp({store,botId:'12345678',roleFor:id=>id===reader&&!readerActive?null:roles(id),
    origin:'http://localhost',healthCheck:runtime.healthCheck,
    verifyData:()=>{throw Error('No rehearsal login');}});
  app.listen(path);await once(app,'listening');
  let checked=0;
  try{
   const get=(url,token,method='GET',decode=false)=>new Promise((resolve,reject)=>{
    const headers=token?{cookie:'__Host-pu='+token}:{};
    if(method==='POST')Object.assign(headers,{origin:'http://localhost','content-type':'application/json','content-length':'2'});
    const req=request({socketPath:path,path:url,method,headers,timeout:5000},res=>{
     let size=0;const chunks=[];
     res.on('data',chunk=>{
      size+=chunk.length;
      if(size>4*1024*1024){req.destroy(Error('Rehearsal response exceeds bound'));return;}
      if(decode)chunks.push(chunk);
     });
     res.on('end',()=>{try{resolve({status:res.statusCode,body:decode?JSON.parse(Buffer.concat(chunks).toString('utf8')):null});}
      catch(e){reject(e);}});
     res.on('error',reject);
    });req.on('timeout',()=>req.destroy(Error('Rehearsal request timeout')));req.on('error',reject);
    req.end(method==='POST'?'{}':undefined);
   });
   const status=async(url,token,method)=> (await get(url,token,method)).status;
   if(await status('/healthz')!==200||await status('/api/phones')!==401||
      await status('/api/personal/phones')!==401||
      await status('/api/phones',newSession())!==401)throw Error('Rehearsal anonymous ACL failed');
   const a=await get('/api/phones',authorToken,'GET',true),b=await get('/api/phones',readerToken,'GET',true);
   if(a.status!==200||b.status!==200||!Array.isArray(a.body.items)||!Array.isArray(b.body.items)||
      await status('/api/phones',readerToken,'POST')!==403)throw Error('Rehearsal canonical role gate failed');
   // Inspect only bounded canonical listings. No private content is emitted.
   const phones=a.body.items.slice(0,128);
   for(const phone of phones){
    const albums=await runtime.albums(phone.id,'author');
    const restricted=albums.find(album=>Number(album.restricted)===1);
    if(!restricted)continue;
    const url='/api/phones/'+phone.id+'/albums';
    const aa=await get(url,authorToken,'GET',true),bb=await get(url,readerToken,'GET',true);
    if(aa.status!==200||bb.status!==200||
       !aa.body.items.some(x=>x.id===restricted.id)||
       bb.body.items.some(x=>Number(x.restricted)!==0||x.id===restricted.id)||
       await status('/api/albums/'+restricted.id+'/photos',authorToken)!==200||
       await status('/api/albums/'+restricted.id+'/photos',readerToken)!==404)
      throw Error('Rehearsal restricted album ACL failed');
    checked++;break;
   }
   readerActive=false;
   if(await status('/api/phones',readerToken)!==401||await status('/api/phones',authorToken)!==200)
     throw Error('Rehearsal current-role revocation failed');
  }finally{app.closeAllConnections();await new Promise(r=>app.close(r));}
  console.log(JSON.stringify({layout,health:true,aiOff:true,anonymousDenied:true,
    canonicalRoleGate:true,currentRoleRevocation:true,restrictedAlbumChecked:checked===1}));
 }finally{await runtime.close();}
}"""


def private_directory(path, uid):
    need(path.is_absolute() and path.resolve(strict=True)==path,"Canonical private directory required")
    fd=offsite.dir_fd(path,uid,0o077)
    os.close(fd)


def private_bytes(path, uid, limit=offsite.MAX_META):
    fd=offsite.dir_fd(path.parent,uid,0o077)
    try:
        with offsite.open_at(fd,path.name,limit,uid,0o077) as f:
            return f.read(limit+1)
    finally:
        os.close(fd)


def private_tree(root, uid):
    private_directory(root,uid)
    total=0
    for i,p in enumerate(root.rglob("*"),1):
        s=p.lstat()
        need(i<=MAX_FILES and s.st_uid==uid and not s.st_mode&0o077
             and (stat.S_ISDIR(s.st_mode) or stat.S_ISREG(s.st_mode) and s.st_nlink==1),
             "Unprotected native handoff entry")
        if stat.S_ISREG(s.st_mode):
            total+=s.st_size
            need(total<=MAX_BYTES,"Native handoff capacity exceeded")
    return total


def public_signers(path, uid=0):
    need(path.is_absolute() and path.resolve(strict=True)==path,"Canonical public signer path required")
    for p in path.parents:
        s=p.lstat()
        need(stat.S_ISDIR(s.st_mode) and s.st_uid==uid and not s.st_mode&0o022,
             "Untrusted public signer ancestor")
    s=path.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid==uid and not s.st_mode&0o022
         and 0<s.st_size<=offsite.MAX_META,"Untrusted public signer file")


def verify_handoff(root, signers, *, native_root=None, uid=None, signer_uid=0, now=None):
    """Check a detached ordinary restore ACK and native bytes, without ciphertext.

    An operator must provision the handoff via the existing accepted restore
    boundary. This verifies its identity; it cannot itself produce an ACK.
    """
    uid=os.getuid() if uid is None else uid
    private_directory(root,uid)
    public_signers(signers,signer_uid)
    if native_root is None:
        need(set(p.name for p in root.iterdir())=={"manifest.json","backup-evidence.json",
             "signed-restore.json","native"},"Unexpected native handoff files")
    else:
        # The existing recovery service retains a stopped work directory.
        # Read only detached metadata and its already recovered raw tree.
        # Never inspect/open the encrypted archive or its keys.
        need(offsite.ID.fullmatch(root.name) and native_root.name=="raw"
             and re.fullmatch(r"r-[A-Za-z0-9_]+",native_root.parent.name),
             "Expected existing independently restored native handoff")
        private_directory(native_root.parent,uid)
        need(not (native_root.parent/"pg/postmaster.pid").exists(),
             "Existing restore has not stopped")
    eraw=private_bytes(root/"backup-evidence.json",uid)
    e=offsite.evidence(eraw)
    mraw=private_bytes(root/"manifest.json",uid)
    ident=offsite.object_json(mraw)["id"]
    m=offsite.manifest(mraw,ident)
    need(native_root is None or root.name==ident,"Snapshot metadata identity mismatch")
    need(m["evidence_sha256"]==hashlib.sha256(eraw).hexdigest()
         and m["archive_sha256"]==e["encrypted_sha256"],"Native handoff evidence mismatch")
    envelope=offsite.object_json(private_bytes(root/"signed-restore.json",uid))
    need(isinstance(envelope,dict) and set(envelope)=={"payload","signature"},"Invalid restore envelope")
    payload,sig=(base64.b64decode(envelope[k],validate=True) for k in ("payload","signature"))
    need(0<len(payload)<=4096 and 0<len(sig)<=2048,"Invalid detached restore signature")
    with tempfile.TemporaryDirectory(prefix="velour-handoff-signature-") as tmp:
        path=Path(tmp)/"signature";path.write_bytes(sig)
        check=subprocess.run(["ssh-keygen","-Y","verify","-f",str(signers),"-I","velour-recovery",
            "-n","velour-offsite-v1","-s",str(path)],input=payload,
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=10)
        need(check.returncode==0,"Invalid independent restore signature")
    r=offsite.object_json(payload)
    need(isinstance(r,dict) and set(r)=={"id","manifest_sha256","verified_at","restore"}
         and r["id"]==ident and r["manifest_sha256"]==hashlib.sha256(mraw).hexdigest()
         and r["restore"]=={**{k:e[k] for k in offsite.BOUND},
                             "independent_restore":"operator-verified-pass"},
         "Detached restore identity mismatch")
    when=release_approval.timestamp(r["verified_at"])
    created=dt.datetime.strptime(ident[5:21],"%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
    now=offsite.utc() if now is None else now
    need(created<=when<=now and 0<=(now-created).total_seconds()<=86400,
         "Native handoff expired")
    native=root/"native" if native_root is None else native_root
    total=private_tree(native,uid)
    bundle=restore_snapshot.one_bundle(native)
    need(set(p.name for p in native.iterdir())=={bundle.name,"relay.sqlite"},
         "Unexpected native handoff inventory")
    restore_snapshot.verify_tree(bundle,e)
    need(restore_snapshot.relay_hash(native/"relay.sqlite")==e["relay_logical_sha256"],
         "Native handoff relay mismatch")
    return e,ident,bundle,total


def public_metadata(path):
    # Non-secret attestations may be readable by the dedicated recovery UID,
    # but must be root-owned and non-writable through every ancestor.
    public_signers(path)
    fd=offsite.dir_fd(path.parent,0,0o022)
    try:
        with offsite.open_at(fd,path.name,offsite.MAX_META,0,0o022) as f:
            return f.read(offsite.MAX_META+1)
    finally:
        os.close(fd)


def verify_layer(archive, base_info, image_info, delta):
    """Check actual saved layer bytes, not just the image label or file list."""
    need(len(delta)>0 and all(p.startswith("app/") for p in delta),"Invalid overlay paths")
    with tarfile.open(archive,mode="r:") as outer:
        members={}
        for i,member in enumerate(outer,1):
            need(i<=4096 and member.name not in members,"Ambiguous image archive inventory")
            members[member.name]=member
        def entry(name,limit):
            member=members.get(name)
            need(member is not None and member.isfile() and 0<member.size<=limit,
                 "Unexpected image archive entry")
            return outer.extractfile(member)
        def descriptor(value,types):
            need(isinstance(value,dict) and value.get("mediaType") in types
                 and isinstance(value.get("digest"),str) and value["digest"].startswith("sha256:")
                 and release_approval.hex_digest(value["digest"][7:])
                 and type(value.get("size")) is int and 0<value["size"]<=MAX_BYTES,
                 "Invalid OCI descriptor")
            return "blobs/sha256/"+value["digest"][7:]
        def checked_blob(value,types,limit):
            name=descriptor(value,types)
            with entry(name,limit) as f:
                raw=f.read()
            need(len(raw)==value["size"] and
                 "sha256:"+hashlib.sha256(raw).hexdigest()==value["digest"],
                 "OCI metadata digest mismatch")
            return name,raw
        with entry("manifest.json",65536) as f:
            manifest=offsite.object_json(f.read())
        need(isinstance(manifest,list) and len(manifest)==1,"Expected one saved image")
        item=manifest[0]
        need(isinstance(item,dict) and isinstance(item.get("Config"),str)
             and isinstance(item.get("Layers"),list) and len(item["Layers"])>0
             and all(isinstance(x,str) for x in item["Layers"]),
             "Invalid saved image inventory")
        ident=image_info["Id"]
        need(isinstance(ident,str) and ident.startswith("sha256:")
             and release_approval.hex_digest(ident[7:]),"Invalid immutable image ID")
        desc=image_info.get("Descriptor")
        if desc is not None:
            # Docker's containerd store uses the selected manifest digest as
            # the image ID. Bind the actual saved OCI manifest to that ID,
            # then follow its content-addressed config and layer descriptors.
            manifest_types=("application/vnd.oci.image.manifest.v1+json",
                            "application/vnd.docker.distribution.manifest.v2+json")
            descriptor(desc,manifest_types)
            need(desc["digest"]==ident,"OCI image descriptor identity mismatch")
            with entry("index.json",65536) as f:
                index=offsite.object_json(f.read())
            need(index.get("schemaVersion")==2 and isinstance(index.get("manifests"),list)
                 and len(index["manifests"])==1,"Expected one OCI image descriptor")
            selected=index["manifests"][0]
            need(all(selected.get(k)==desc[k] for k in ("digest","mediaType","size")),
                 "OCI index does not select inspected image")
            _,mraw=checked_blob(selected,manifest_types,1024**2)
            doc=offsite.object_json(mraw)
            need(doc.get("schemaVersion")==2 and
                 doc.get("mediaType",desc["mediaType"])==desc["mediaType"],
                 "Unexpected OCI manifest format")
            config_name,raw=checked_blob(doc["config"],
                ("application/vnd.oci.image.config.v1+json",
                 "application/vnd.docker.container.image.v1+json"),1024**2)
            need(item["Config"]==config_name,"Legacy config mapping disagrees with OCI")
            layer_types=("application/vnd.oci.image.layer.v1.tar",
                "application/vnd.oci.image.layer.v1.tar+gzip",
                "application/vnd.docker.image.rootfs.diff.tar",
                "application/vnd.docker.image.rootfs.diff.tar.gzip")
            descriptors=doc["layers"]
            need(isinstance(descriptors,list) and
                 len(descriptors)==len(item["Layers"]) and
                 sum(d["size"] for d in descriptors)<=MAX_BYTES,
                 "OCI layer inventory mismatch")
            for layer,name in zip(descriptors,item["Layers"]):
                need(descriptor(layer,layer_types)==name,"OCI layer mapping mismatch")
                with entry(name,MAX_BYTES) as f:
                    need(members[name].size==layer["size"] and
                         "sha256:"+hashlib.file_digest(f,"sha256").hexdigest()==layer["digest"],
                         "OCI layer digest mismatch")
            config=offsite.object_json(raw)
            need(config.get("config")==image_info["Config"] and
                 config.get("architecture")==image_info["Architecture"] and
                 config.get("os")==image_info["Os"],"OCI config inspection mismatch")
        else:
            # Traditional Docker store: image ID is the config content hash.
            with entry(item["Config"],1024**2) as f:
                raw=f.read()
            need("sha256:"+hashlib.sha256(raw).hexdigest()==ident,
                 "Saved image config digest mismatch")
            config=offsite.object_json(raw)
        layers=config["rootfs"]["diff_ids"]
        need(layers==image_info["RootFS"]["Layers"]
             and layers[:-1]==base_info["RootFS"]["Layers"]
             and len(item["Layers"])==len(layers),"Saved layer ancestry changed")
        with entry(item["Layers"][-1],MAX_LAYER) as blob, tempfile.TemporaryFile() as plain:
            magic=blob.read(2);blob.seek(0)
            stream=gzip.GzipFile(fileobj=blob) if magic==b"\x1f\x8b" else blob
            total=0;h=hashlib.sha256()
            for chunk in iter(lambda:stream.read(1024**2),b""):
                total+=len(chunk)
                need(total<=MAX_LAYER,"Expanded overlay exceeds bound")
                h.update(chunk);plain.write(chunk)
            need("sha256:"+h.hexdigest()==layers[-1],"Overlay diff ID mismatch")
            plain.seek(0);seen={};dirs={str(p) for name in delta for p in Path(name).parents}
            with tarfile.open(fileobj=plain,mode="r:") as top:
                for i,member in enumerate(top,1):
                    name=member.name.removeprefix("./").rstrip("/")
                    need(i<=2048 and name and not name.startswith("/")
                         and ".." not in Path(name).parts,"Unsafe overlay path")
                    need(member.uid==0 and member.gid==0,"Overlay ownership changed")
                    if member.isdir():
                        need(name in dirs and member.mode==0o755,"Unexpected overlay directory")
                        continue
                    need(member.isfile() and name in delta and name not in seen
                         and member.mode==0o644 and member.size<=server_host.BLOB_LIMIT,
                         "Unexpected overlay file or special entry")
                    with top.extractfile(member) as f:
                        seen[name]=hashlib.file_digest(f,"sha256").hexdigest()
            need(seen==delta,"Overlay file bytes or inventory changed")
    return layers[-1]


DOCKER=("/usr/bin/docker","--host","unix:///var/run/docker.sock")
WORKER_LABEL="velour.rehearsal.worker"


def managed_docker_worker(invoke, work, args, *, timeout=60, expect=0):
    """Bounded create/start/inspect/remove. Never remove by name alone.

    Retain intent before dispatch, and fail closed on ambiguous create, start
    or cleanup. SIGKILL/host loss cannot guarantee cleanup; the retained
    journal is a reconciliation input, not authorization to retry.
    """
    args=list(args)
    need(args.count("--entrypoint")==1,"Fixed worker entrypoint required")
    i=args.index("--entrypoint")
    need(i+2<len(args),"Worker image missing")
    image=args[i+2]
    need(image.startswith("sha256:") and release_approval.hex_digest(image[7:]),
         "Immutable worker image required")
    args=[x for x in args[:i] if x!="--rm"]+args[i:]
    i=args.index("--entrypoint")
    flags=args[:i]
    need("--network=none" in flags and "--read-only" in flags and
         "--cap-drop=ALL" in flags and "--security-opt=no-new-privileges" in flags
         or "--network" in flags and flags[flags.index("--network")+1]=="none"
         and "--read-only" in flags and "--cap-drop" in flags
         and flags[flags.index("--cap-drop")+1]=="ALL" and "--security-opt" in flags
         and flags[flags.index("--security-opt")+1]=="no-new-privileges",
         "Worker isolation flags missing")
    for flag in ("--pull=never","--no-healthcheck","--user=node"):
        if flag not in flags:args.insert(0,flag)
    token=secrets.token_hex(16)
    name="velour-rehearsal-"+token
    journal=work/(name+".json")
    state={"format":1,"name":name,"token":token,"image":image,"id":None,
           "phase":"CREATE_INTENT","deploy_authorized":False}
    def record(phase):
        state["phase"]=phase
        with tempfile.NamedTemporaryFile(dir=work,prefix=".worker-",delete=False) as f:
            tmp=Path(f.name);f.write(offsite.json_bytes(state));f.flush();os.fsync(f.fileno())
        os.replace(tmp,journal);offsite.sync_dir(work)
    def call(*cmd,budget=30,ok=True):
        result=invoke(list(cmd),budget)
        need(not ok or result.returncode==0,"Local Docker command failed")
        need(len(result.stdout)<=65536,"Docker worker output exceeds bound")
        return result
    def list_ids():
        result=call("ps","-a","--no-trunc","--filter","name=^/"+name+"$",
                    "--format","{{.ID}} {{.Names}}")
        lines=result.stdout.decode().splitlines()
        need(len(lines)<=1,"Worker name collision")
        if not lines:return None
        row=lines[0].split()
        need(len(row)==2 and row[1]==name and release_approval.hex_digest(row[0]),
             "Unexpected worker identity")
        return row[0]
    def inspect(ident):
        raw=offsite.object_json(call("container","inspect",ident).stdout)
        need(isinstance(raw,list) and len(raw)==1,"Worker inspection unavailable")
        info=raw[0]
        need(info["Id"]==ident and info["Name"]=="/"+name and info["Image"]==image
             and info["Config"]["Labels"].get(WORKER_LABEL)==token,"Worker identity mismatch")
        return info
    def isolated(info):
        cfg=info["HostConfig"]
        need(cfg["NetworkMode"]=="none" and cfg["ReadonlyRootfs"] is True
             and cfg["Privileged"] is False and cfg["RestartPolicy"]["Name"]=="no"
             and cfg.get("PortBindings") in (None,{}) and cfg.get("PidMode")!="host"
             and cfg.get("IpcMode")!="host" and cfg.get("Devices") in (None,[])
             and "ALL" in (cfg.get("CapDrop") or [])
             and "no-new-privileges" in (cfg.get("SecurityOpt") or [])
             and info["Config"]["User"]=="node","Worker isolation changed")
        expected={}
        for j,flag in enumerate(flags):
            if flag=="--mount":
                fields=flags[j+1].split(",")
                values=dict(x.split("=",1) for x in fields if "=" in x)
                need(values.get("type")=="bind" and values["src"]==values["dst"],
                     "Unexpected worker mount")
                path=Path(values["src"])
                need(work in path.parents and path.resolve(strict=True)==path,
                     "Worker mount escaped disposable workspace")
                expected[str(path)]="readonly" not in fields
        actual={}
        for m in info.get("Mounts",[]):
            if m["Type"]=="tmpfs":
                need(m["Destination"]=="/tmp","Unexpected temporary mount")
                continue
            need(m["Type"]=="bind" and m["Source"]==m["Destination"]
                 and m["Destination"] not in actual,"Unexpected worker mount")
            actual[m["Destination"]]=m["RW"]
        need(actual==expected,"Worker mounts changed")
    record("CREATE_INTENT")
    created=False;finished=False
    try:
        ident=call("create","--name",name,"--label",WORKER_LABEL+"="+token,
                   "--restart=no",*args,budget=30).stdout.decode().strip()
        need(release_approval.hex_digest(ident),"Invalid created worker ID")
        state["id"]=ident;record("CREATED")
        info=inspect(ident);isolated(info)
        need(info["State"]["Status"]=="created" and info["State"]["Running"] is False,
             "Unexpected initial worker state")
        created=True
        record("START_INTENT")
        result=call("start","-a",ident,budget=timeout,ok=False)
        final=inspect(ident)
        need(final["State"]["Status"]=="exited" and final["State"]["Running"] is False
             and final["State"]["ExitCode"]==expect and result.returncode==expect,
             "Worker exit status mismatch")
        finished=True;record("EXIT_VERIFIED")
        return result.stdout.strip()
    finally:
        try:
            ident=list_ids()
            if ident is not None:
                # The ID/label/image/name must all be proven, including on an
                # interrupted create. Never operate on a colliding container.
                if state["id"] is not None:
                    need(state["id"]==ident,"Worker identity changed")
                inspect(ident)
                state["id"]=ident;record("REMOVE_INTENT")
                call("rm","-f",ident,budget=30)
                need(list_ids() is None,"Worker still present after cleanup")
            elif state["id"] is not None:
                # A non-auto-remove worker should still be present until
                # this transaction removes it. External disappearance is HOLD.
                need(False,"Worker disappeared before cleanup")
            # An ambiguous create could still finish after this observation;
            # it was never started. Retain HOLD even if no ID is visible.
            record("CLEANED" if created and finished else "HOLD_RECONCILE")
        except BaseException:
            record("HOLD_CLEANUP")
            raise


def verify_images(repo,plan,artifact_path,ci_path,work):
    """Optional exact immutable-image route with existing Docker authority only."""
    need(os.getuid()==1000 and os.getgid()==1000,"Exact images require reviewed node UID/GID")
    raw=public_metadata(ci_path)
    ci=offsite.object_json(raw)
    need(isinstance(ci,dict) and set(ci)=={"repository","revision","run_id","event","status","conclusion"}
         and ci["repository"]==server_host.ch.REPO and ci["revision"]==plan["target"]
         and type(ci["run_id"]) is int and ci["run_id"]>0 and ci["event"]=="push"
         and ci["status"]=="completed" and ci["conclusion"]=="success","Exact protected CI required")
    artifact=offsite.object_json(public_metadata(artifact_path))
    source,old,new=server_host.source_plan(repo,plan["live"],plan["target"])
    need(source==plan and isinstance(artifact,dict) and set(artifact)=={
        "live","target","base_image","image","source_tree","old_runtime_sha256",
        "target_runtime_sha256","runtime_delta_sha256","ci_sha256","assets"},
        "Invalid image artifact")
    need(all(artifact[k]==plan[k] for k in ("live","target","source_tree",
        "old_runtime_sha256","target_runtime_sha256","runtime_delta_sha256"))
        and artifact["ci_sha256"]==hashlib.sha256(raw).hexdigest()
        and artifact["assets"]=={p:new[p] for p in server_host.ch.ASSETS},"Artifact source/CI mismatch")
    for key in ("base_image","image"):
        need(isinstance(artifact[key],str) and artifact[key].startswith("sha256:")
             and release_approval.hex_digest(artifact[key][7:]),"Immutable image identity required")
    denv={"HOME":str(work),"PATH":"/usr/bin:/bin","LANG":"C.UTF-8"}
    def invoke(args,timeout):
        return subprocess.run([*DOCKER,*args],env=denv,stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,timeout=timeout)
    def command(*args,timeout=60):
        need(args[0]=="docker","Fixed local Docker command required")
        if args[1]=="run":
            return managed_docker_worker(invoke,work,args[2:],timeout=timeout).decode()
        need(args[1:3]==("image","inspect"),"Unexpected image inspection command")
        result=invoke(args[1:],timeout)
        need(result.returncode==0,"Image inspection failed")
        return result.stdout.decode()
    m=SimpleNamespace(run=command)
    server_host.validate_images(m,artifact["base_image"],artifact,old,new)
    base_info=server_host.ch.image_inspect(m,artifact["base_image"])
    image_info=server_host.ch.image_inspect(m,artifact["image"])
    need(base_info["Config"]["Labels"]["org.opencontainers.image.revision"]==plan["live"],
         "Base image revision mismatch")
    delta={"app/"+p:h for p,h in new.items() if old.get(p)!=h}
    with tempfile.TemporaryDirectory(prefix="image-layer-",dir=work) as d:
        archive=Path(d)/"image.tar"
        subprocess.run([*DOCKER,"image","save","-o",str(archive),artifact["image"]],env=denv,
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=180)
        layer=verify_layer(archive,base_info,image_info,delta)
    return artifact,{"base_image":artifact["base_image"],"image":artifact["image"],
        "artifact_sha256":release_approval.digest(artifact),"ci_sha256":artifact["ci_sha256"],
        "overlay_diff_id":layer,"overlay_files":len(delta)}


def compare_exports(before,after):
    """Require preservation of every existing exported row, media byte and sequence."""
    for p in (before,after):private_tree(p,os.getuid())
    a,b=(offsite.object_json((p/"manifest.json").read_bytes()) for p in (before,after))
    keys={"format","canonical","workspaces","totals"}
    need(a["format"] in (2,3) and b["format"]==3 and a["totals"]==b["totals"]
         and set(a)==(keys|{"migrationHistory"} if a["format"]==3 else keys)
         and set(b)==keys|{"migrationHistory"},"Native export totals or format changed")
    def descriptor(path,value):
        need(isinstance(value,dict) and set(value)=={"bytes","sha256"}
             and type(value["bytes"]) is int and value["bytes"]==path.stat().st_size
             and offsite.sha(path)==value["sha256"],"Native manifest digest mismatch")
    descriptor(after/"migration-history.json",b["migrationHistory"])
    if a["format"]==3:descriptor(before/"migration-history.json",a["migrationHistory"])
    for root,manifest in ((before,a),(after,b)):
        expected={"canonical","personal","manifest.json"}
        if manifest["format"]==3:expected.add("migration-history.json")
        need(set(p.name for p in root.iterdir())==expected,"Unexpected export entry")
        need(set(p.name for p in (root/"personal").iterdir())==
             {w["key"] for w in manifest["workspaces"]},"Workspace export inventory mismatch")
    def scopes(m):return {None:m["canonical"],**{w["key"]:w for w in m["workspaces"]}}
    aa,bb=scopes(a),scopes(b)
    need(set(aa)==set(bb) and len(aa)==len(a["workspaces"])+1==len(b["workspaces"])+1,
         "Workspace inventory changed")
    count=objects=0
    for key in aa:
        need({k:v for k,v in aa[key].items() if k!="manifest"}==
             {k:v for k,v in bb[key].items() if k!="manifest"},"Workspace totals changed")
        need(key is None or isinstance(key,str) and offsite.DIGEST.fullmatch(key),
             "Invalid workspace export key")
        rel=Path("canonical") if key is None else Path("personal")/key
        x,y=before/rel,after/rel
        descriptor(x/"manifest.json",aa[key]["manifest"])
        descriptor(y/"manifest.json",bb[key]["manifest"])
        for d in (x,y):
            need(set(p.name for p in d.iterdir())=={"manifest.json","tables","media"},
                 "Unexpected workspace export entry")
        xm,ym=(offsite.object_json((p/"manifest.json").read_bytes()) for p in (x,y))
        need({k:v for k,v in xm.items() if k not in ("tables","sequences")}==
             {k:v for k,v in ym.items() if k not in ("tables","sequences")},"Scope metadata changed")
        xt,yt=({t["name"]:t for t in m["tables"]} for m in (xm,ym))
        need(len(xt)==len(xm["tables"]) and len(yt)==len(ym["tables"])
             and set(xt)<=set(yt),"Table inventory changed")
        for d,tablemap in ((x,xt),(y,yt)):
            need(set(p.name for p in (d/"tables").iterdir())==
                 {name+".jsonl" for name in tablemap},"Unexpected table file")
        for name,t in xt.items():
            need(re.fullmatch(r"[a-z][a-z0-9_]*",name) and t==yt[name]
                 and offsite.sha(x/"tables"/(name+".jsonl"))==t["sha256"]
                 and offsite.sha(y/"tables"/(name+".jsonl"))==t["sha256"],
                 "Existing table bytes changed")
            count+=1
        for name in set(yt)-set(xt):
            need(key is None and name in ("phone_wallpaper_pairs","ai_access_policy_versions")
                 and yt[name]["rows"]==0 and (y/"tables"/(name+".jsonl")).stat().st_size==0,
                 "Unexpected new populated table")
        need(xm["sequences"]==ym["sequences"],"Sequence state changed")
        xx,yy=({p.name:offsite.sha(p) for p in (d/"media").iterdir()} for d in (x,y))
        need(xx==yy,"Media inventory or bytes changed")
        objects+=len(xx)
    return {"tables":count,"media_objects":objects,"sequences_preserved":True}


def exercise(*, old, target, run_node, bundle, media, relay, evidence, work):
    """Fixed commands, driven by observed state. Caller owns the fresh cluster."""
    def run(src,*args,extra=None,expect=0):
        return run_node(src,args,extra or {},expect)
    def export(src,name):
        dest=work/name;dest.mkdir(mode=0o700)
        run(src,"server/postgres-backup.mjs",extra={"BACKUP_DIR":str(dest),
            "VELOUR_MEDIA_ROOT":str(media),"VELOUR_BACKUP_CONFIRM":"velour-offline-maintenance"})
        return restore_snapshot.one_bundle(dest)
    def observed():
        return migration_intent.plan_report(offsite.object_json(run(target,
            "server/postgres-migration-plan-cli.mjs","--check")))
    def runtime(src,expect=0):
        result=offsite.object_json(run(src,"--input-type=module","-e",RUNTIME_PROGRAM,
            extra={"NODE_ENV":"production","VELOUR_DB_BACKEND":"postgresql",
             "VELOUR_CUTOVER_CONFIRM":"verified-dedicated-cutover","VELOUR_MEDIA_ROOT":str(media),
             "DATA_DIR":str(work/"sqlite-unused"),"PERSONAL_MEDIA_AUTOSYNC":"1",
             "VELOUR_AI_MODE":"off"},expect=expect))
        if expect==3:need(result=={"layoutRejected":True},"Old runtime did not reject incompatible layout")
        else:need(result.get("health") is True and result.get("aiOff") is True
                  and result.get("anonymousDenied") is True
                  and result.get("canonicalRoleGate") is True and result.get("currentRoleRevocation") is True
                  and type(result.get("restrictedAlbumChecked")) is bool,"Runtime check failed")
        return result
    run(old,"server/postgres-import.mjs",extra={"MIGRATION_BUNDLE_ROOT":str(bundle),
        "MIGRATION_MEDIA_ROOT":str(media),"MIGRATION_IMPORT_CONFIRM":"empty-dedicated-velour"})
    initial=export(old,"prewrite")
    restore_snapshot.verify_tree(initial,evidence)
    restore_snapshot.verify_media(bundle,media)
    need(restore_snapshot.relay_hash(relay)==evidence["relay_logical_sha256"],"Relay changed")
    old_runtime=runtime(old)
    before=observed()
    need(before["decision"] in ("pending","reconciliation-required"),"Nonempty known migration required")
    catalog=offsite.object_json(run(target,"--input-type=module","-e",server_host.CATALOG_PROGRAM))
    idx=[i for i,m in enumerate(catalog) if m["after"]==before["schemaContractSha256"]]
    need(len(idx)==1,"Unknown initial schema")
    counts=[len(catalog)-idx[0]-1,idx[0]+1 if before["decision"]=="reconciliation-required" else 0]
    server_host.validate_catalog(catalog,{"expected_plan":before,"expected_counts":counts,
                                          "target_schema_sha256":catalog[-1]["after"]})
    def advance(plan,n,expect=0):
        return run(target,"--input-type=module","-e",release_schema_probe.ADVANCE_PROGRAM,
                   json.dumps({"expectedPlan":plan,"expectedCounts":n}),expect=expect)
    advance({**before,"expectedStateSha256":"0"*64},counts,expect=2)
    advance(before,[counts[0]+1,counts[1]],expect=2)
    need(observed()==before and runtime(old)==old_runtime,"Rejected migration changed old runtime")
    restore_snapshot.verify_tree(export(old,"rejected-prewrite"),evidence)
    receipt=offsite.object_json(advance(before,counts))
    after=observed()
    migration_intent.validate_receipt(receipt,before,after,tuple(counts))
    need(after["schemaContractSha256"]==catalog[-1]["after"],"Unexpected final catalog")
    advance(before,counts,expect=2)
    need(observed()==after,"Stale migration replay changed schema")
    new_runtime=runtime(target)
    need(new_runtime["layout"]["workspaces"]==old_runtime["layout"]["workspaces"],
         "Runtime workspace count changed")
    runtime(old,expect=3)
    preserved=compare_exports(bundle,export(target,"postwrite"))
    restore_snapshot.verify_media(bundle,media)
    need(restore_snapshot.relay_hash(relay)==evidence["relay_logical_sha256"],"Relay changed")
    return {"before":before,"after":after,"applied":receipt["applied"],
        "reconciled":receipt["reconciled"],"old_runtime_prewrite":True,
        "rejected_plan_preserved_data":True,"target_runtime_postwrite":True,
        "old_runtime_layout_rejected":True,"stale_replay_rejected":True,
        "relay_preserved":True,"ai_off":True,"anonymous_acl_denial":True,
        "canonical_role_gate":True,"current_role_revocation":True,
        "restricted_album_acl":("pass" if old_runtime["restrictedAlbumChecked"] and
                              new_runtime["restrictedAlbumChecked"] else "not-observed"),
        "personal_workspace_http_acl":"not-observed",**preserved}


def rehearse(*,handoff,signers,source_map,target,work_root,pg_bin,pg_share,node,pg_lib=None,
             image_artifact=None,ci_attestation=None,native_root=None):
    """Never start an existing cluster; no network or key paths are accepted."""
    uid=os.getuid();need(uid!=0,"Dedicated non-root recovery operator required")
    private_directory(work_root,uid)
    need(re.fullmatch(r"/[A-Za-z0-9_./-]+",str(work_root)),"Unsafe rehearsal socket path")
    need((image_artifact is None)==(ci_attestation is None),"Image artifact and CI must be paired")
    e,ident,bundle,total=verify_handoff(handoff,signers,native_root=native_root,uid=uid)
    mapping=recover_once.trusted_sources(source_map)
    need(target!=e["revision"] and target in mapping,"Target not reviewed")
    old=recover_once.reviewed_source(mapping,e["revision"],handoff,work_root)
    new=recover_once.reviewed_source(mapping,target,handoff,work_root)
    plan,_,_=server_host.source_plan(new,e["revision"],target)
    need((old/"package-lock.json").read_bytes()==(new/"package-lock.json").read_bytes(),
         "Dependency lock changed")
    need(all(p.is_absolute() for p in (pg_bin,pg_share,node)) and
         (pg_lib is None or pg_lib.is_absolute()),"Explicit reviewed tool paths required")
    need(shutil.disk_usage(work_root).free>max(20*1024**3,5*total),"Insufficient rehearsal space")
    for original in (handoff,bundle.parent):
        need(not (original==work_root or original in work_root.parents or work_root in original.parents),
             "Handoff overlaps writable rehearsal state")
        for src in (old,new):
            need(not (original==src or original in src.parents or src in original.parents),
                 "Handoff overlaps reviewed source")
    work=Path(tempfile.mkdtemp(prefix="sr-",dir=work_root))
    data,sock,media=(work/name for name in ("pg","s","media"))
    for p in (data,sock,media,work/"sqlite-unused"):p.mkdir(mode=0o700)
    need(len(os.fsencode(sock))<85,"Socket path too long")
    native=work/"native";shutil.copytree(bundle.parent,native,symlinks=True)
    private_tree(native,uid)
    copied=restore_snapshot.one_bundle(native)
    restore_snapshot.verify_tree(copied,e)
    relay=native/"relay.sqlite"
    need(restore_snapshot.relay_hash(relay)==e["relay_logical_sha256"],"Copied relay changed")
    image_evidence=None
    if image_artifact is not None:
        artifact,image_evidence=verify_images(new,plan,image_artifact,ci_attestation,work)
    password=work/"password";password.write_text(secrets.token_hex(32)+"\n")
    password.chmod(0o600)
    env={"HOME":str(work),"PATH":"/usr/bin:/bin","LANG":"C.UTF-8"}
    pgenv={**env,**({"LD_LIBRARY_PATH":str(pg_lib)} if pg_lib else {})}
    log=work/"rehearsal.log"
    def run(args,environ=env,cwd=None,expect=0,input=None,timeout=1800):
        with log.open("ab") as out:
            result=subprocess.run([str(x) for x in args],env=environ,cwd=cwd,input=input,
                stdout=subprocess.PIPE,stderr=out,timeout=timeout)
        need(result.returncode==expect and len(result.stdout)<=65536,"Isolated rehearsal command failed")
        return result.stdout.strip()
    def pg(name,*args,**kw):return run([pg_bin/name,*args],pgenv,**kw)
    need(pg("postgres","--version").startswith(b"postgres (PostgreSQL) 18.")
         and run([node,"--version"])==b"v22.22.1","Reviewed PG18/Node22 required")
    pg("initdb","-D",data,"-L",pg_share,"-U","restore_admin",
       "--auth-local=trust","--auth-host=reject","--no-instructions")
    started=False
    def sql(statement,user="restore_admin",db="postgres"):
        return pg("psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h",sock,"-p",PORT,
                  "-U",user,"-d",db,input=statement.encode())
    local={**env,"PGHOST":str(sock),"PGPORT":PORT,"PGDATABASE":"velour",
           "PGUSER":"velour_restore","PGPASSWORD_FILE":str(password)}
    def node_run(src,args,extra,expect):
        if image_evidence is None:
            return run([node,*args],{**local,**extra},cwd=src,expect=expect)
        # Exact preprovisioned images; the only bind is this fresh disposable
        # workspace. Never forward the host environment or Docker socket.
        image=artifact["base_image"] if src==old else artifact["image"]
        need(src in (old,new),"Unexpected runtime source")
        cmd=["--pull=never","--network=none","--read-only","--memory=1536m","--cpus=1","--cap-drop=ALL",
            "--security-opt=no-new-privileges","--no-healthcheck","--user=node","--workdir=/app",
            "--tmpfs","/tmp:rw,nosuid,nodev,size=512m"]
        mounts={sock:True,password:True}
        for key in ("MIGRATION_BUNDLE_ROOT","MIGRATION_MEDIA_ROOT","VELOUR_MEDIA_ROOT","DATA_DIR","BACKUP_DIR"):
            if key not in extra:continue
            path=Path(extra[key])
            allowed={"MIGRATION_BUNDLE_ROOT":copied,"MIGRATION_MEDIA_ROOT":media,
                     "VELOUR_MEDIA_ROOT":media,"DATA_DIR":work/"sqlite-unused"}
            need(path.resolve(strict=True)==path and work in path.parents
                 and (path==allowed[key] if key in allowed else path.parent==work
                      and path.name in ("prewrite","rejected-prewrite","postwrite")),
                 "Unexpected disposable mount")
            mounts[path]=key in ("MIGRATION_BUNDLE_ROOT","VELOUR_MEDIA_ROOT")
        for path,readonly in mounts.items():
            cmd+=["--mount",f"type=bind,src={path},dst={path}"+(",readonly" if readonly else "")]
        for k,v in {**local,**extra,"HOME":"/tmp"}.items():
            cmd+=["--env",k+"="+v]
        def invoke(argv,timeout):
            with log.open("ab") as out:
                return subprocess.run([*DOCKER,*argv],env=env,stdout=subprocess.PIPE,
                    stderr=out,timeout=timeout)
        return managed_docker_worker(invoke,work,[*cmd,"--entrypoint","node",image,*args],
                                     timeout=1800,expect=expect)
    try:
        pg("pg_ctl","-D",data,"-l",work/"pg.log","-o",
           "-c listen_addresses='' -c unix_socket_directories="+str(sock)+" -c port="+PORT,
           "-w","start",timeout=90)
        started=True
        need((sock/(".s.PGSQL."+PORT)).is_socket() and sql("SHOW listen_addresses;")==b"",
             "Unexpected isolated listener")
        sql("CREATE ROLE velour_restore LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;")
        sql("CREATE DATABASE velour OWNER velour_restore;")
        need(sql("SELECT current_database()||':'||current_user||':'||coalesce(inet_server_addr()::text,'local');",
                 "velour_restore","velour")==b"velour:velour_restore:local","Wrong rehearsal connection")
        results=exercise(old=old,target=new,run_node=node_run,bundle=copied,media=media,relay=relay,
                         evidence=e,work=work)
    finally:
        if started or (data/"postmaster.pid").exists():
            pg("pg_ctl","-D",data,"-m","fast","-w","stop",timeout=90)
    need(not (data/"postmaster.pid").exists() and not (sock/(".s.PGSQL."+PORT)).exists(),
         "Rehearsal cluster did not stop")
    need(verify_handoff(handoff,signers,native_root=native_root,uid=uid)[:3]==(e,ident,bundle),
         "Original handoff changed")
    result={"format":1,"kind":"unsigned-native-source-rehearsal",
        "snapshot_id":ident,"source_plan":plan,"old_id":e["old_id"],
        "verified_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
        "results":results,"exact_image_runtime_evidence":image_evidence,
        "exact_image_independent_acceptance":False,
        "release_host_hold_and_acl_acceptance":False,"deploy_authorized":False}
    path=work/"unsigned-rehearsal.json"
    with path.open("xb") as f:
        f.write(offsite.json_bytes(result));f.flush();os.fsync(f.fileno())
    offsite.sync_dir(work)
    return path


REQUEST_PATHS=frozenset({"handoff","signers","source_map","work_root","pg_bin","pg_share","node"})
OPTIONAL_PATHS=frozenset({"pg_lib","image_artifact","ci_attestation","native_root"})


def request(raw):
    value=offsite.object_json(raw)
    need(isinstance(value,dict) and set(value)==REQUEST_PATHS|OPTIONAL_PATHS|{"format","target"}
         and type(value["format"]) is int and value["format"]==1
         and isinstance(value["target"],str) and re.fullmatch(r"[a-f0-9]{40}",value["target"]),
         "Invalid protected rehearsal request")
    result={"target":value["target"]}
    for key in REQUEST_PATHS|OPTIONAL_PATHS:
        path=value[key]
        if path is None and key in OPTIONAL_PATHS:
            result[key]=None
        else:
            need(isinstance(path,str) and re.fullmatch(r"/[A-Za-z0-9_./-]+",path),
                 "Canonical rehearsal request path required")
            p=Path(path)
            need(str(p)==path and ".." not in p.parts,"Canonical rehearsal request path required")
            result[key]=p
    need((result["image_artifact"] is None)==(result["ci_attestation"] is None),
         "Exact image and CI inputs must be paired")
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--request",type=Path,required=True,
        help="Root-owned, non-secret reviewed request JSON; no arbitrary commands")
    args=parser.parse_args()
    os.umask(0o077)
    def interrupted(*_):raise RuntimeError("Rehearsal interrupted")
    for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):signal.signal(sig,interrupted)
    try:
        need(os.getuid()!=0,"Dedicated non-root recovery operator required")
        path=rehearse(**request(public_metadata(args.request)))
        print("UNSIGNED_NATIVE_REHEARSAL_PASS",offsite.sha(path))
        print("INDEPENDENT_REVIEW_REQUIRED; NO_DEPLOY_AUTHORIZATION")
        return 0
    except (ValueError,OSError,RuntimeError,subprocess.SubprocessError,KeyError,TypeError):
        print("NATIVE_REHEARSAL_HOLD; inspect private evidence",file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
