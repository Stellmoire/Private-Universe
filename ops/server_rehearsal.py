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
import tempfile
from types import SimpleNamespace

if __package__:
    from . import offsite, recover_once, restore_snapshot, release_approval, release_evidence
    from . import migration_intent, release_schema_probe, server_host
else:
    import offsite
    import recover_once
    import restore_snapshot
    import release_approval
    import release_evidence
    import migration_intent
    import release_schema_probe
    import server_host

need = offsite.need
MAX_BYTES = 10 * 1024**3
MAX_FILES = 200000
PORT = "56557"
PERSONAL_PROBE_IDS = ("9007199254740990", "9007199254740991")
PERSONAL_PROBE_KEYS = frozenset(hashlib.sha256(("velour-personal-v1:"+v).encode()).hexdigest()
                               for v in PERSONAL_PROBE_IDS)
PERSONAL_PROBE_KIND = "isolated-generated-identities-after-preservation"
# Fixed destinations owned by the shared exercise and its exact-image worker.
# Names alone do not authorize a mount outside the disposable work directory.
EXPORT_NAMES=frozenset({"prewrite","rejected-prewrite","postwrite","post-personal-acl",
                        "noop-prewrite","noop-personal-written","noop-old-readback",
                        "noop-target-readback","noop-editorial-readback"})
RUNTIME_PROGRAM = """import pg from 'pg';
import {privatePostgresConfig} from './server/postgres-connection.mjs';
import {inspectPostgresRuntime,openPostgresRuntime} from './server/postgres-runtime.mjs';
import {openOptionalPrivateAIForServer} from './server/private-ai-startup.mjs';
import {createApp} from './server/app.mjs';
import {request} from 'node:http';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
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
  const personalProbe=process.argv[1]==='personal-acl'||process.argv[1]==='personal-readback';
  const readback=process.argv[1]==='personal-readback';
  const editorial=['editorial-fixture-write','editorial-fixture-legacy','editorial-fixture-readback'].includes(process.argv[1])?process.argv[1]:null;
  // Reserved generated IDs above Telegram's 52-bit range, never real login.
  const [author,reader]=personalProbe?['9007199254740990','9007199254740991']:['111111','222222'];
  const authorToken=newSession(),readerToken=newSession();
  const scopeFor=id=>createHash('sha256').update('velour-personal-v1:'+id).digest('hex');
  if(personalProbe){
   const existing=await runtime.registeredPersonalWorkspaces();
   if(readback?![scopeFor(author),scopeFor(reader)].every(k=>existing.some(x=>x.key===k)):
     existing.length>30||existing.some(x=>[scopeFor(author),scopeFor(reader)].includes(x.key)))
    throw Error('Personal probe requires two unused isolated workspace slots');
  }
  const identities=new Map([[sessionHash(authorToken),author],[sessionHash(readerToken),reader]]);
  const roles=rolePolicy(author,[reader]);let readerActive=true;
  const store={...runtime,session:async hash=>identities.get(hash),
    createSession:()=>{throw Error('Rehearsal cannot write sessions');},
    revoke:()=>{throw Error('Rehearsal cannot write sessions');},
    ...(personalProbe?{}:{personalFor:()=>{throw Error('No personal identity provisioned for this probe');}})};
  const path=process.env.DATA_DIR+'/acl.sock';
  const app=createApp({store,botId:'12345678',roleFor:id=>id===reader&&!readerActive?null:roles(id),
    origin:'http://localhost',healthCheck:runtime.healthCheck,
    verifyData:()=>{throw Error('No rehearsal login');}});
  app.listen(path);await once(app,'listening');
  let checked=0;
  try{
   const get=(url,token,method='GET',decode=false,body={})=>new Promise((resolve,reject)=>{
    const headers=token?{cookie:'__Host-pu='+token}:{};
    const payload=method==='POST'?JSON.stringify(body):undefined;
    if(method==='POST')Object.assign(headers,{origin:'http://localhost','content-type':'application/json','content-length':String(Buffer.byteLength(payload))});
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
    req.end(payload);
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
   if(personalProbe){
    const read=async(url,token)=>{
     const r=await get(url,token,'GET',true);
     if(r.status!==200)throw Error('Personal probe read failed');
     return r.body;
    };
    const create=async(token,name)=>{
     const r=await get('/api/personal/phones',token,'POST',true,{name,kind:'character'});
     if(r.status!==201||!Number.isSafeInteger(r.body.id)||r.body.id<=0)throw Error('Personal probe create failed');
     return r.body.id;
    };
    const ac=await read('/api/personal/context',authorToken),bc=await read('/api/personal/context',readerToken);
    if(ac.scope!==scopeFor(author)||bc.scope!==scopeFor(reader)||ac.scope===bc.scope||
       await status('/api/personal/context')!==401)throw Error('Personal probe scope binding failed');
    let first,second,third;
    if(readback){
     const x=(await read('/api/personal/phones',authorToken)).items,y=(await read('/api/personal/phones',readerToken)).items;
     if(JSON.stringify(x.map(p=>p.name))!==JSON.stringify(['Neutral ACL one','Neutral ACL two'])||
        JSON.stringify(y.map(p=>p.name))!==JSON.stringify(['Neutral ACL three']))throw Error('Old runtime cannot read target-created data');
     [first,second]=x.map(p=>p.id);third=y[0].id;
    }else{
     if((await read('/api/personal/phones',authorToken)).items.length!==0||
        (await read('/api/personal/phones',readerToken)).items.length!==0)throw Error('Nonempty fixture workspace');
     first=await create(authorToken,'Neutral ACL one');second=await create(authorToken,'Neutral ACL two');
     if(first===second||(await read('/api/personal/phones',readerToken)).items.length!==0)
      throw Error('Personal probe leaked owner phones');
     third=await create(readerToken,'Neutral ACL three');
    }
    const ids=async token=>(await read('/api/personal/phones',token)).items.map(x=>x.id);
    if(JSON.stringify(await ids(authorToken))!==JSON.stringify([first,second])||
       JSON.stringify(await ids(readerToken))!==JSON.stringify([third])||
       (await read('/api/personal/context?workspace='+ac.scope,readerToken)).scope!==bc.scope||
       await status('/api/personal/phones/'+second+'/albums',authorToken)!==200||
       await status('/api/personal/phones/'+second+'/albums',readerToken)!==404)
      throw Error('Personal probe cross-workspace ACL failed');
   }
   if(editorial){
    // This opt-in witness is only for the pre-seeded generated fixture.
    // Refuse to edit arbitrary canonical content, even on the detached copy.
    const fixtures=a.body.items.filter(p=>p.name==='Neutral release editorial fixture');
    if(fixtures.length!==1)throw Error('Missing unique neutral editorial fixture');
    const phone=fixtures[0].id,albums=await runtime.albums(phone,'author');
    const open=albums.find(x=>x.name==='Neutral shared illustration'&&Number(x.restricted)===0);
    const closed=albums.find(x=>x.name==='Neutral restricted illustration'&&Number(x.restricted)===1);
    if(albums.length!==2||!open?.cover_id||!closed?.cover_id||open.cover_id===closed.cover_id)
      throw Error('Invalid neutral editorial albums');
    const fields={
      biography:'## Neutral chapter\\n\\nNeutral biography.\\n\\n[[photo:'+open.cover_id+']]\\nShared fixture caption\\n\\n[[photo:'+closed.cover_id+']]\\nRestricted fixture caption',
      relationships:'## Neutral group\\n\\nFixture person — Fixture role\\n[[portrait:'+open.cover_id+']]'
    };
    const url='/api/phones/'+phone+'/dossier';
    const read=async token=>{
      const r=await get(url,token,'GET',true);
      if(r.status!==200)throw Error('Editorial fixture read failed');
      return r.body;
    };
    const authorMatches=async()=>{
      const d=(await read(authorToken)).dossier;
      return d&&d.published&&Object.keys(d.fields).length===2&&
        d.fields.biography===fields.biography&&d.fields.relationships===fields.relationships;
    };
    if(!await authorMatches())throw Error('Neutral editorial fixture content differs');
    if(editorial==='editorial-fixture-write'){
      if((await get(url,readerToken,'POST',true,{fields,published:true})).status!==403||
         (await get(url,authorToken,'POST',true,{fields,published:false})).status!==200||
         (await read(readerToken)).dossier!==null||
         (await get(url,authorToken,'POST',true,{fields,published:true})).status!==200)
        throw Error('Neutral editorial publication failed');
    }
    const visible=await read(readerToken);
    const text=visible.dossier?.fields?.biography||'';
    const leaks=text.includes('Restricted fixture caption')&&text.includes('[[photo:'+closed.cover_id+']]');
    if(!await authorMatches()||!text.includes('Shared fixture caption')||await status(url)!==401||
       await status('/api/albums/'+closed.id+'/photos/'+closed.cover_id+'/thumbnail',readerToken)!==404)
      throw Error('Neutral editorial access contract failed');
    if(editorial==='editorial-fixture-legacy'){
      if(!leaks)throw Error('Expected legacy incompatibility not observed');
    }else if(JSON.stringify(visible).includes('Restricted fixture caption')||
       text.includes('[[photo:'+closed.cover_id+']]')||
       JSON.stringify(visible.dossierMedia)!==JSON.stringify([{id:open.cover_id,album_id:open.id}])){
      throw Error('Neutral editorial reader redaction failed');
    }
   }
   readerActive=false;
   if(await status('/api/phones',readerToken)!==401||await status('/api/phones',authorToken)!==200||
      (personalProbe&&(await status('/api/personal/phones',readerToken)!==401||
                       await status('/api/personal/phones',authorToken)!==200)))
     throw Error('Rehearsal current-role revocation failed');
  }finally{app.closeAllConnections();await new Promise(r=>app.close(r));}
  console.log(JSON.stringify({layout,health:true,aiOff:true,anonymousDenied:true,
    canonicalRoleGate:true,currentRoleRevocation:true,restrictedAlbumChecked:checked===1,
    personalWorkspaceChecked:personalProbe,...(readback?{personalReadback:true}:{}),...(editorial?{neutralEditorial:editorial}:{})}));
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


def verify_layer(archive,base_info,image_info,delta):
    return release_evidence.verify_image_overlay(archive,base_info,image_info,delta)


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
        if "--memory=1536m" in flags or "--cpus=1" in flags:
            need("--memory=1536m" in flags and "--cpus=1" in flags
                 and cfg.get("Memory")==1536*1024**2 and cfg.get("NanoCpus")==10**9,
                 "Worker resource limits changed")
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


def image_inputs(repo,plan,artifact_path,ci_path,*,original_ci=None):
    """Validate host-protected input identities before entering a user namespace."""
    raw=public_metadata(ci_path)
    ci=offsite.object_json(raw)
    need(isinstance(ci,dict) and set(ci)=={"repository","revision","run_id","event","status","conclusion"}
         and ci["repository"]==server_host.ch.REPO and ci["revision"]==plan["target"]
         and type(ci["run_id"]) is int and ci["run_id"]>0 and ci["event"]=="push"
         and ci["status"]=="completed" and ci["conclusion"]=="success","Exact protected CI required")
    reuse=None
    current_ci_sha=hashlib.sha256(raw).hexdigest()
    artifact=offsite.object_json(public_metadata(artifact_path))
    source,old,new=server_host.source_plan(repo,plan["live"],plan["target"])
    need(source==plan,"Current source plan changed")
    if original_ci is not None:
        need(isinstance(artifact,dict) and isinstance(artifact.get("target"),str)
             and artifact["target"]!=plan["target"],"Distinct exact build required")
        built=artifact["target"]
        proof=server_host.release_gate.prepared_content(str(repo),built,plan["target"])
        need(proof["runtime_equivalent"] is True and server_host.runtime_hashes(repo,built)==new,
             "Prepared application inputs changed")
        raw=public_metadata(original_ci)
        ci=offsite.object_json(raw)
        need(isinstance(ci,dict) and set(ci)=={"repository","revision","run_id","event","status","conclusion"}
             and ci["repository"]==server_host.ch.REPO and ci["revision"]==built
             and type(ci["run_id"]) is int and ci["run_id"]>0 and ci["event"]=="push"
             and ci["status"]=="completed" and ci["conclusion"]=="success",
             "Original exact build CI required")
        reuse={"current_main":plan["target"],"current_ci_sha256":current_ci_sha,
               "inputs_sha256":proof["target_inputs_sha256"]}
        plan={**plan,"target":built,
              "source_tree":server_host.ch.git(repo,"rev-parse",built+"^{tree}").decode().strip()}
    need(isinstance(artifact,dict) and set(artifact)=={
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
    return {"artifact":artifact,"old":old,"new":new,"ci_sha256":hashlib.sha256(raw).hexdigest(),
            **({"prepared_reuse":reuse} if reuse is not None else {})}


def verify_images(repo,plan,artifact_path,ci_path,work):
    """Conventional host-UID route; retain the protected file checks."""
    return verify_prepared_images(plan,image_inputs(repo,plan,artifact_path,ci_path),work)


def verify_prepared_images(plan,inputs,work):
    """Execute exact-image checks over already validated input bytes."""
    need(os.getuid()==1000 and os.getgid()==1000,"Exact images require reviewed node UID/GID")
    need(isinstance(inputs,dict) and set(inputs)=={"artifact","old","new","ci_sha256"},
         "Invalid prepared image inputs")
    artifact,old,new,ci_sha=(inputs[k] for k in ("artifact","old","new","ci_sha256"))
    need(artifact["ci_sha256"]==ci_sha and artifact["assets"]=={p:new[p] for p in server_host.ch.ASSETS}
         and all(artifact[k]==plan[k] for k in ("live","target","source_tree",
             "old_runtime_sha256","target_runtime_sha256","runtime_delta_sha256"))
         and release_approval.digest(old)==plan["old_runtime_sha256"]
         and release_approval.digest(new)==plan["target_runtime_sha256"]
         and set(old)<=set(new)
         and release_approval.digest(sorted(p for p in new if old.get(p)!=new[p]))==plan["runtime_delta_sha256"]
         and all(isinstance(p,str) and re.fullmatch(r"[a-zA-Z0-9_./-]+",p)
                 and all(x not in ("",".","..") for x in p.split("/"))
                 and (p.startswith(("server/","public/")) or p in ("package.json","package-lock.json"))
                 and release_approval.hex_digest(h) for p,h in new.items())
         and all(release_approval.hex_digest(h) for h in old.values()),
         "Prepared image identities changed")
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
            need(((key is None and name in ("phone_wallpaper_pairs","ai_access_policy_versions","ai_shared_turn_schema_epoch")) or
                  (key is not None and name=="ai_shared_turn_evidence"))
                 and yt[name]["rows"]==0 and (y/"tables"/(name+".jsonl")).stat().st_size==0,
                 "Unexpected new populated table")
        need(xm["sequences"]==ym["sequences"],"Sequence state changed")
        xx,yy=({p.name:offsite.sha(p) for p in (d/"media").iterdir()} for d in (x,y))
        need(xx==yy,"Media inventory or bytes changed")
        objects+=len(xx)
    return {"tables":count,"media_objects":objects,"sequences_preserved":True}


def verify_personal_probe_preservation(before, after):
    """The two generated spaces may change; every prior scope must be byte-identical."""
    for p in (before,after):private_tree(p,os.getuid())
    a,b=(offsite.object_json((p/"manifest.json").read_bytes()) for p in (before,after))
    need(a["format"]==b["format"]==3 and a["canonical"]==b["canonical"],
         "Personal probe changed canonical export")
    aa,bb=({w["key"]:w for w in m["workspaces"]} for m in (a,b))
    need(len(aa)==len(a["workspaces"]) and len(bb)==len(b["workspaces"])
         and not set(aa)&PERSONAL_PROBE_KEYS and set(bb)==set(aa)|PERSONAL_PROBE_KEYS
         and all(aa[k]==bb[k] for k in aa),"Personal probe changed existing workspace inventory")
    for p,m in ((before,aa),(after,bb)):
        need(set(x.name for x in (p/"personal").iterdir())==set(m),
             "Personal probe export inventory mismatch")
    for rel in (Path("canonical"),*(Path("personal")/k for k in aa)):
        need(restore_snapshot.tree(before/rel)==restore_snapshot.tree(after/rel),
             "Personal probe changed prior scope bytes")
    need(all(bb[k]["mediaCount"]==bb[k]["mediaBytes"]==0 for k in PERSONAL_PROBE_KEYS)
         and all(a["totals"][k]==b["totals"][k] for k in ("mediaCount","mediaBytes"))
         and b["totals"]["metadataRows"]==a["totals"]["metadataRows"]+
             sum(bb[k]["metadataRows"] for k in PERSONAL_PROBE_KEYS),
         "Personal probe changed existing export totals")
    h1,h2=(offsite.object_json((p/"migration-history.json").read_bytes()) for p in (before,after))
    need(h1["ledger"]==h2["ledger"] and h1["attestation"]["schemaContractSha256"]==
         h2["attestation"]["schemaContractSha256"],"Personal probe changed migration history")


def exercise(*, old, target, run_node, bundle, media, relay, evidence, work, neutral_editorial_fixture=False):
    """Fixed commands, driven by observed state. Caller owns the fresh cluster."""
    def run(src,*args,extra=None,expect=0):
        return run_node(src,args,extra or {},expect)
    def export(src,name):
        need(name in EXPORT_NAMES,"Unexpected exercise export destination")
        dest=work/name;dest.mkdir(mode=0o700)
        run(src,"server/postgres-backup.mjs",extra={"BACKUP_DIR":str(dest),
            "VELOUR_MEDIA_ROOT":str(media),"VELOUR_BACKUP_CONFIRM":"velour-offline-maintenance"})
        return restore_snapshot.one_bundle(dest)
    def observed(src=target):
        return migration_intent.plan_report(offsite.object_json(run(src,
            "server/postgres-migration-plan-cli.mjs","--check")))
    def runtime(src,expect=0,personal=False,readback=False,editorial=None):
        mode=("personal-readback" if readback else "personal-acl") if personal else editorial
        result=offsite.object_json(run(src,"--input-type=module","-e",RUNTIME_PROGRAM,
            *(["--",mode] if mode else []),
            extra={"NODE_ENV":"production","VELOUR_DB_BACKEND":"postgresql",
             "VELOUR_CUTOVER_CONFIRM":"verified-dedicated-cutover","VELOUR_MEDIA_ROOT":str(media),
             "DATA_DIR":str(work/"sqlite-unused"),"PERSONAL_MEDIA_AUTOSYNC":"1",
             "VELOUR_AI_MODE":"off"},expect=expect))
        if expect==3:need(result=={"layoutRejected":True},"Old runtime did not reject incompatible layout")
        else:need(result.get("health") is True and result.get("aiOff") is True
                  and result.get("anonymousDenied") is True
                  and result.get("canonicalRoleGate") is True and result.get("currentRoleRevocation") is True
                  and type(result.get("restrictedAlbumChecked")) is bool
                  and result.get("personalWorkspaceChecked") is personal,"Runtime check failed")
        if readback:need(result.get("personalReadback") is True,"Missing old-runtime readback")
        need(result.get("neutralEditorial")==editorial,"Unexpected neutral editorial witness")
        return result
    run(old,"server/postgres-import.mjs",extra={"MIGRATION_BUNDLE_ROOT":str(bundle),
        "MIGRATION_MEDIA_ROOT":str(media),"MIGRATION_IMPORT_CONFIRM":"empty-dedicated-velour"})
    initial=export(old,"prewrite")
    restore_snapshot.verify_tree(initial,evidence)
    restore_snapshot.verify_media(bundle,media)
    need(restore_snapshot.relay_hash(relay)==evidence["relay_logical_sha256"],"Relay changed")
    old_runtime=runtime(old)
    before=observed()
    catalog=offsite.object_json(run(target,"--input-type=module","-e",server_host.CATALOG_PROGRAM))
    if before["decision"]=="no-op":
        need(release_schema_probe.noop(observed(old))==release_schema_probe.noop(before),
             "Old and target prewrite observations differ")
        report={"expected_plan":before,"expected_counts":[0,0],"target_schema_sha256":before["schemaContractSha256"]}
        server_host.validate_catalog(catalog,report)
        server_host.validate_catalog(offsite.object_json(run(old,"--input-type=module","-e",server_host.CATALOG_PROGRAM)),report)
        new_runtime=runtime(target)
        need(new_runtime["layout"]["workspaces"]==old_runtime["layout"]["workspaces"],
             "No-op runtime workspace count changed")
        postwrite=export(target,"noop-prewrite")
        preserved=compare_exports(bundle,postwrite)
        need(restore_snapshot.tree(initial)==restore_snapshot.tree(postwrite),
             "No-op runtime changed native export before generated writes")
        need(observed()==observed(old)==before,"No-op schema changed before generated writes")
        runtime(target,personal=True)
        generated=export(target,"noop-personal-written")
        verify_personal_probe_preservation(postwrite,generated)
        # Re-open the unchanged old image, do not restore or mutate the database.
        runtime(old,personal=True,readback=True)
        after=observed()
        need(release_schema_probe.noop(observed(old))==release_schema_probe.noop(after)
             and after["schemaContractSha256"]==before["schemaContractSha256"],
             "No-op postwrite schema or runtime observations differ")
        need(restore_snapshot.tree(generated)==restore_snapshot.tree(export(old,"noop-old-readback")),
             "Old runtime altered target-written data")
        runtime(target,personal=True,readback=True)
        need(restore_snapshot.tree(generated)==restore_snapshot.tree(export(target,"noop-target-readback")),
             "Target runtime altered generated data on readback")
        editorial={}
        if neutral_editorial_fixture:
            runtime(target,editorial="editorial-fixture-write")
            runtime(old,editorial="editorial-fixture-legacy")
            runtime(target,editorial="editorial-fixture-readback")
            need(restore_snapshot.tree(generated)==restore_snapshot.tree(export(target,"noop-editorial-readback")),
                 "Neutral editorial witness changed final native bytes")
            need(observed()==observed(old)==after,"Neutral editorial witness changed schema observation")
            editorial={"neutral_editorial_postwrite_probe":"target-publish-legacy-exposure-target-reopen",
                       "neutral_editorial_native_parity":True}
        restore_snapshot.verify_media(bundle,media)
        need(restore_snapshot.relay_hash(relay)==evidence["relay_logical_sha256"],"Relay changed")
        return {"before":before,"after":after,"applied":0,"reconciled":0,**editorial,
            "old_runtime_prewrite":True,"paired_noop_schema":True,"target_runtime_postwrite":True,
            "old_runtime_postwrite_readback":True,"generated_write_readback_preserved":True,
            "relay_preserved":True,"ai_off":True,"anonymous_acl_denial":True,
            "canonical_role_gate":True,"current_role_revocation":True,
            "restricted_album_acl":("pass" if old_runtime["restrictedAlbumChecked"] and
                                  new_runtime["restrictedAlbumChecked"] else "not-observed"),
            "personal_workspace_http_acl":"pass","personal_workspace_probe":PERSONAL_PROBE_KIND,
            "release_specific_postwrite_authorization_verified":False,**preserved}
    need(not neutral_editorial_fixture,"Neutral editorial witness requires paired no-op")
    need(before["decision"] in ("pending","reconciliation-required"),"Known migration or paired no-op required")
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
    postwrite=export(target,"postwrite")
    preserved=compare_exports(bundle,postwrite)
    # Only now permit generated personal workspace writes in the disposable DB.
    runtime(target,personal=True)
    verify_personal_probe_preservation(postwrite,export(target,"post-personal-acl"))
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
        "personal_workspace_http_acl":"pass","personal_workspace_probe":PERSONAL_PROBE_KIND,**preserved}


def prepare_rehearsal(*,handoff,signers,source_map,target,work_root,pg_bin,pg_share,node,pg_lib=None,
             image_artifact=None,ci_attestation=None,native_root=None,neutral_editorial_fixture=False,
             original_ci=None):
    """Host-side validation of protected metadata, source and native handoff."""
    uid=os.getuid();need(uid!=0,"Dedicated non-root recovery operator required")
    need(type(neutral_editorial_fixture) is bool,"Invalid neutral editorial witness mode")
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
    need(original_ci is None or image_artifact is not None,"Original CI requires exact images")
    inputs=image_inputs(new,plan,image_artifact,ci_attestation,original_ci=original_ci) if image_artifact is not None else None
    reuse=None
    if original_ci is not None:
        # Keep the actual build revision/tree in the execution receipt, just
        # as release_inputs does on the release host. Bind current CI bytes
        # separately in the host-side preparation/revalidation.
        reuse=inputs.pop("prepared_reuse")
        need(reuse["current_main"]==target,"Prepared current-main identity changed")
        plan={**plan,**{k:inputs["artifact"][k] for k in ("target","source_tree")}}
    return {"evidence":e,"snapshot_id":ident,"bundle":bundle,"total":total,"old":old,
            "new":new,"plan":plan,"image_inputs":inputs,"neutral_editorial_fixture":neutral_editorial_fixture,
            "prepared_reuse":reuse}


def rehearse(*,handoff,signers,source_map,target,work_root,pg_bin,pg_share,node,pg_lib=None,
             image_artifact=None,ci_attestation=None,native_root=None,neutral_editorial_fixture=False,
             original_ci=None):
    """Conventional protected host route; no alternate metadata trust policy."""
    args=dict(handoff=handoff,signers=signers,source_map=source_map,target=target,
              work_root=work_root,pg_bin=pg_bin,pg_share=pg_share,node=node,pg_lib=pg_lib,
              image_artifact=image_artifact,ci_attestation=ci_attestation,native_root=native_root,
              neutral_editorial_fixture=neutral_editorial_fixture,original_ci=original_ci)
    prepared=prepare_rehearsal(**args)
    def revalidate():
        need(prepare_rehearsal(**args)==prepared,"Original protected rehearsal inputs changed")
    return execute_rehearsal(prepared,work_root,pg_bin,pg_share,node,pg_lib,revalidate)


def check_prepared_workspace(prepared,work_root):
    """Read-only validation of the prepared copy and disposable workspace."""
    uid=os.getuid()
    need(uid!=0,"Dedicated non-root recovery operator required")
    e,bundle,total=(prepared[k] for k in ("evidence","bundle","total"))
    private_directory(work_root,uid)
    need(re.fullmatch(r"/[A-Za-z0-9_./-]+",str(work_root)),"Unsafe rehearsal socket path")
    need(shutil.disk_usage(work_root).free>max(20*1024**3,5*total),"Insufficient rehearsal space")
    need(private_tree(bundle.parent,uid)==total and restore_snapshot.one_bundle(bundle.parent)==bundle,
         "Prepared native inventory changed")
    restore_snapshot.verify_tree(bundle,e)
    need(restore_snapshot.relay_hash(bundle.parent/"relay.sqlite")==e["relay_logical_sha256"],
         "Prepared relay changed")


# Only the disposable PostgreSQL connection and fixed exercise inputs cross
# the image boundary. In particular the host executable search path is not
# valid inside the immutable Node image.
IMAGE_CONNECTION_ENV=frozenset({"PGHOST","PGPORT","PGDATABASE","PGUSER","PGPASSWORD_FILE"})
IMAGE_EXERCISE_ENV=frozenset({
    "MIGRATION_BUNDLE_ROOT","MIGRATION_MEDIA_ROOT","MIGRATION_IMPORT_CONFIRM",
    "BACKUP_DIR","VELOUR_MEDIA_ROOT","VELOUR_BACKUP_CONFIRM","NODE_ENV",
    "VELOUR_DB_BACKEND","VELOUR_CUTOVER_CONFIRM","DATA_DIR",
    "PERSONAL_MEDIA_AUTOSYNC","VELOUR_AI_MODE",
})


def image_worker_mounts(work,sock,password,copied,media,extra):
    """Fixed mounts for the detached rehearsal, including the final ACL export."""
    mounts={sock:True,password:True}
    allowed={"MIGRATION_BUNDLE_ROOT":copied,"MIGRATION_MEDIA_ROOT":media,
             "VELOUR_MEDIA_ROOT":media,"DATA_DIR":work/"sqlite-unused"}
    for key in (*allowed,"BACKUP_DIR"):
        if key not in extra:continue
        path=Path(extra[key])
        need(path.resolve(strict=True)==path and work in path.parents
             and (path==allowed[key] if key in allowed else path.parent==work
                  and path.name in EXPORT_NAMES),
             "Unexpected disposable mount")
        mounts[path]=key in ("MIGRATION_BUNDLE_ROOT","VELOUR_MEDIA_ROOT")
    return mounts


def image_worker_environment(local,extra):
    need(IMAGE_CONNECTION_ENV<=local.keys() and extra.keys()<=IMAGE_EXERCISE_ENV,
         "Unexpected image worker environment")
    return {**{k:local[k] for k in sorted(IMAGE_CONNECTION_ENV)},
            **extra,"HOME":"/tmp","LANG":"C.UTF-8"}


def execute_rehearsal(prepared,work_root,pg_bin,pg_share,node,pg_lib,revalidate):
    """Shared isolated execution. Caller has validated the original host trust boundary."""
    check_prepared_workspace(prepared,work_root)
    uid=os.getuid()
    e,ident,bundle,old,new,plan,inputs=(prepared[k] for k in
        ("evidence","snapshot_id","bundle","old","new","plan","image_inputs"))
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
    if inputs is not None:
        artifact,image_evidence=verify_prepared_images(plan,inputs,work)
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
        mounts=image_worker_mounts(work,sock,password,copied,media,extra)
        for path,readonly in mounts.items():
            cmd+=["--mount",f"type=bind,src={path},dst={path}"+(",readonly" if readonly else "")]
        for k,v in image_worker_environment(local,extra).items():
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
                         evidence=e,work=work,neutral_editorial_fixture=prepared.get("neutral_editorial_fixture",False))
    finally:
        if started or (data/"postmaster.pid").exists():
            pg("pg_ctl","-D",data,"-m","fast","-w","stop",timeout=90)
    need(not (data/"postmaster.pid").exists() and not (sock/(".s.PGSQL."+PORT)).exists(),
         "Rehearsal cluster did not stop")
    revalidate()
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
    keys=REQUEST_PATHS|OPTIONAL_PATHS|{"format","target"}
    need(isinstance(value,dict) and keys<=set(value)<=keys|{"neutral_editorial_fixture","original_ci"}
         and type(value.get("neutral_editorial_fixture",False)) is bool
         and type(value["format"]) is int and value["format"]==1
         and isinstance(value["target"],str) and re.fullmatch(r"[a-f0-9]{40}",value["target"]),
         "Invalid protected rehearsal request")
    result={"target":value["target"],"neutral_editorial_fixture":value.get("neutral_editorial_fixture",False)}
    for key in REQUEST_PATHS|OPTIONAL_PATHS|{"original_ci"}:
        path=value.get(key)
        if path is None and key in OPTIONAL_PATHS|{"original_ci"}:
            result[key]=None
        else:
            need(isinstance(path,str) and re.fullmatch(r"/[A-Za-z0-9_./-]+",path),
                 "Canonical rehearsal request path required")
            p=Path(path)
            need(str(p)==path and ".." not in p.parts,"Canonical rehearsal request path required")
            result[key]=p
    need((result["image_artifact"] is None)==(result["ci_attestation"] is None),
         "Exact image and CI inputs must be paired")
    need(result["original_ci"] is None or result["image_artifact"] is not None,
         "Original CI requires exact images")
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
