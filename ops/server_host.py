"""Protected server-release evidence adapter. No installation or approval issuance.

Only the separately reviewed high-risk route can use this adapter. An exact
signed rehearsal is mandatory, in addition to the fresh independently
restored recovery point acquired by the enclosing release transaction.
"""
import base64
import copy
import datetime as dt
import fcntl
import shutil
import hashlib
import argparse
import json
import os
from pathlib import Path
import re
import stat
import signal
import sys
import subprocess
import tempfile

if __package__:
    from . import compatible_host as ch, capture_host, capture_point, compatible_release as cr, offsite, release_gate, release_approval, release_evidence, migration_intent, release_schema_probe
else:
    import compatible_host as ch
    import capture_host
    import capture_point
    import compatible_release as cr
    import offsite
    import release_gate
    import release_approval
    import release_evidence
    import migration_intent
    import release_schema_probe

need=offsite.need
PATHS=(*ch.PATHS,"rehearsal")
FIELDS=ch.FIELDS|{"rehearsal"}
RUNTIME=("server","public","package.json","package-lock.json")
FILES_LIMIT=512
BLOB_LIMIT=8*1024**2
REHEARSAL_MAX_AGE=86400
SERVER_POLICY="server-fresh-ordered-migration-v1"
REHEARSAL_NAMESPACE="velour-server-rehearsal-v1"
NOOP_NAMESPACE="velour-server-noop-rehearsal-v1"
NOOP_POLICY="server-fresh-compatible-noop-v1"
QUEUED_POLICY="server-queued-compatible-noop-v1"
NOOP_CHECKS=frozenset({"exact-images","isolated-restore","old-runtime-baseline",
    "paired-noop-schema","target-runtime","prewrite-rollback","postwrite-rollback",
    "postwrite-authorization","native-media-and-relay-integrity","authorization-and-ai-off"})


FORWARD_NOOP_POLICY="server-fresh-forward-noop-v1"
FORWARD_NOOP_NAMESPACE="velour-server-forward-noop-rehearsal-v1"
FORWARD_NOOP_CHECKS=frozenset({"exact-images","isolated-restore","old-runtime-baseline",
    "paired-noop-schema","target-runtime","prewrite-rollback","old-postwrite-incompatible",
    "forward-hold","target-postwrite-authorization","target-postwrite-restart",
    "native-media-and-relay-integrity","authorization-and-ai-off"})


def rehearsal_policy(report):
    if report["expected_plan"]["decision"]!="no-op":
        return SERVER_POLICY
    return (FORWARD_NOOP_POLICY if report.get("checks")=={k:"PASS" for k in FORWARD_NOOP_CHECKS}
            else NOOP_POLICY)

CATALOG_PROGRAM="""import {verifyMigrationCatalog} from './server/postgres-migration-catalog.mjs';
console.log(JSON.stringify(verifyMigrationCatalog().map(({id,checksum,kind,scope,before,after})=>
  ({id,checksum,kind,scope,before,after}))))"""

CHECKS=frozenset({"exact-images","isolated-restore","old-runtime-baseline",
    "ordered-migration","target-runtime","prewrite-rollback","postwrite-hold",
    "native-media-and-relay-integrity","authorization-and-ai-off"})


def queued_scope(value):
    need(isinstance(value,dict) and set(value)=={
         "live","target","source_tree","runtime_delta_sha256","classification"}
         and all(isinstance(value[k],str) and cr.SHA.fullmatch(value[k])
                 for k in ("live","target","source_tree"))
         and value["live"]!=value["target"]
         and release_approval.hex_digest(value["runtime_delta_sha256"])
         and value["classification"]=="compatible-no-schema-storage-identity-auth-topology-change",
         "Exact reviewed queued server scope required")
    return value


def release_policy(c,report,artifact):
    policy=rehearsal_policy(report)
    if "recent" not in c:
        return policy
    need(policy==NOOP_POLICY and report["checks"]=={k:"PASS" for k in NOOP_CHECKS}
         and report["expected_counts"]==[0,0]
         and release_schema_probe.noop(report["expected_plan"])==report["expected_plan"],
         "Queued server requires signed reversible no-op compatibility")
    scope=queued_scope(c["recent"]["scope"])
    need(all(scope[k]==artifact[k] for k in
             ("live","target","source_tree","runtime_delta_sha256")),
         "Queued server review differs from exact artifact")
    return QUEUED_POLICY


def config(path):
    value=offsite.object_json(capture_host.protected_bytes(path,16384))
    auto={"ci_proof","ci_proof_sha256","ci_attempt"}
    need(isinstance(value,dict) and set(value)-{"recent"} in
         (FIELDS,FIELDS|{"original_ci"},FIELDS|auto),
         "Invalid server release configuration")
    if "recent" in value:
        recent=value["recent"]
        need(isinstance(recent,dict) and set(recent)=={"anchor","capture_name","scope"},
             "Invalid queued server configuration")
        ch.recent_config({k:recent[k] for k in ("anchor","capture_name")})
        queued_scope(recent["scope"])
        need(recent["scope"]["target"]==value["target"],"Queued review target differs from request")
    if auto<=set(value):
        need(type(value["ci_attempt"]) is int and value["ci_attempt"]>0
             and release_approval.hex_digest(value["ci_proof_sha256"]),"Invalid CI attempt binding")
    for k in (*PATHS, *(("original_ci",) if "original_ci" in value else ()),
              *(("ci_proof",) if "ci_proof" in value else ())):
        need(isinstance(value[k],str),"Invalid protected server path")
        p=Path(value[k])
        need(p.is_absolute() and str(p)==value[k] and ".." not in p.parts,
             "Canonical server path required")
        release_evidence.protected_ancestors(p)
        value[k]=p
    need(isinstance(value["target"],str) and cr.SHA.fullmatch(value["target"])
         and type(value["ci_run"]) is int and value["ci_run"]>0
         and release_approval.hex_digest(value["proxy_sha256"]),"Exact target CI and proxy required")
    ch.protected_dir(value["repo"])
    ch.protected_dir(value["repo"]/".git")
    ch.protected_dir(value["artifact"].parent)
    return value


def runtime_hashes(repo,revision):
    raw=ch.git(repo,"ls-tree","-r","-z",revision,"--",*RUNTIME)
    result={}
    for line in raw.split(b"\0"):
        if not line:continue
        match=re.fullmatch(rb"100644 blob ([0-9a-f]{40})\t([a-zA-Z0-9_./-]+)",line)
        need(match is not None,"Unexpected runtime file type or path")
        oid,path=match[1].decode(),match[2].decode()
        need(path in RUNTIME[2:] or path.startswith(("server/","public/")),
             "Unexpected runtime path")
        need(path not in result and all(x not in ("",".","..") for x in path.split("/")),
             "Ambiguous runtime path")
        size=int(ch.git(repo,"cat-file","-s",oid))
        need(0<size<=BLOB_LIMIT,"Runtime blob exceeds bound")
        data=ch.git(repo,"cat-file","blob",oid)
        need(len(data)==size and hashlib.sha1(b"blob "+str(size).encode()+b"\0"+data).hexdigest()==oid,
             "Runtime blob mismatch")
        result[path]=hashlib.sha256(data).hexdigest()
    need(0<len(result)<=FILES_LIMIT and set(ch.ASSETS)|set(RUNTIME[2:])<=set(result),
         "Missing runtime files")
    return result


def source_plan(repo,live,target):
    plan=release_gate.plan(str(repo),live,target)
    need(live!=target and plan["risk"]=="high","High-risk source release required")
    need(plan["delivery"]["application"]=="changed","No classified application release required")
    need(not ch.git(repo,"diff","--name-only",live,target,"--","Dockerfile",".dockerignore","package-lock.json"),
         "Build or dependency changes require a separate release route")
    before,after=(offsite.object_json(ch.git(repo,"show",r+":package.json")) for r in (live,target))
    for value in (before,after):
        need(isinstance(value,dict) and isinstance(value.pop("scripts",None),dict),"Invalid package contract")
    need(before==after,"Package metadata or dependency changes")
    old,new=(runtime_hashes(repo,r) for r in (live,target))
    need(set(old)<=set(new),"Runtime file removal requires separate image build")
    delta=sorted(p for p in new if old.get(p)!=new[p])
    need(any(p.startswith("server/") for p in delta),"Server runtime change required")
    return {"live":live,"target":target,"risk":"high",
            "source_tree":ch.git(repo,"rev-parse",target+"^{tree}").decode().strip(),
            "old_runtime_sha256":release_approval.digest(old),
            "target_runtime_sha256":release_approval.digest(new),
            "runtime_delta_sha256":release_approval.digest(delta),
            "deploy_authorized":False},old,new


def ci_and_source(c,live):
    raw=capture_host.protected_bytes(c["ci_attestation"],16384)
    need(offsite.object_json(raw)=={"repository":ch.REPO,"revision":c["target"],
        "run_id":c["ci_run"],"event":"push","status":"completed","conclusion":"success"},
        "Protected exact-main CI attestation mismatch")
    ch.remote_main(c)
    if "ci_proof" in c:
        if __package__:
            from . import release_ci_host
        else:
            import release_ci_host
        release_ci_host.verify_current(c,live)
    plan,old,new=source_plan(c["repo"],live,c["target"])
    return plan,old,new,hashlib.sha256(raw).hexdigest()


def prepared_inputs(c, old, original_ci):
    """Verify both source identities without relabeling or transferring proof."""

    current,old_hashes,new_hashes,current_ci_sha=ci_and_source(c,old["expected_revision"])
    artifact=offsite.object_json(capture_host.protected_bytes(c["artifact"],16384))
    need(isinstance(artifact,dict) and isinstance(artifact.get("target"),str)
         and cr.SHA.fullmatch(artifact["target"]),"Exact prepared source required")
    built=artifact["target"]
    need(built!=current["target"],"Use normal preflight for exact-current image")
    proof=release_gate.prepared_content(str(c["repo"]),built,current["target"])
    need(proof["runtime_equivalent"] is True,"Prepared application inputs changed")
    raw=capture_host.protected_bytes(original_ci,16384)
    ci=offsite.object_json(raw)
    need(isinstance(ci,dict) and set(ci)=={"repository","revision","run_id","event","status","conclusion"}
         and ci["repository"]==ch.REPO and ci["revision"]==built
         and type(ci["run_id"]) is int and ci["run_id"]>0
         and ci["event"]=="push" and ci["status"]=="completed" and ci["conclusion"]=="success",
         "Original exact build CI attestation mismatch")
    original_sha=hashlib.sha256(raw).hexdigest()
    original_plan={**current,"target":built,
        "source_tree":ch.git(c["repo"],"rev-parse",built+"^{tree}").decode().strip()}
    # Independently recompute the original source inventory. A valid artifact
    # cannot borrow the newer main's tree, receipt or image label.
    need(runtime_hashes(c["repo"],built)==new_hashes,"Original runtime bytes changed")
    accepted=load_artifact({**c,"target":built},old["expected_image"],original_plan,original_sha)
    need(accepted==artifact,"Prepared artifact changed")
    evidence={"format":1,"kind":"verified-prepared-artifact-reuse-candidate",
        "live":current["live"],"old_id":old["expected_container"],
        "current_main":current["target"],"current_main_ci_sha256":current_ci_sha,
        "current_main_ci_run":c["ci_run"],
        "build_revision":built,"build_ci_sha256":original_sha,"build_ci_run":ci["run_id"],
        "image":artifact["image"],"base_image":artifact["base_image"],
        "artifact_sha256":release_approval.digest(artifact),
        "inputs_sha256":proof["target_inputs_sha256"],
        "independent_rehearsal_transferred":False,"deploy_authorized":False}
    return original_plan,old_hashes,new_hashes,artifact,evidence


def verify_prepared_reuse(c, adapter, original_ci):
    """Read-only reuse preflight; never issue approval."""
    old=adapter.c
    inputs=prepared_inputs(c,old,original_ci)
    _,old_hashes,new_hashes,artifact,evidence=inputs
    adapter.preflight()
    validate_images(adapter.m,old["expected_image"],artifact,old_hashes,new_hashes)
    ch.proxy(adapter.m,c)
    need(prepared_inputs(c,old,original_ci)==inputs,"Reuse inputs changed during verification")
    adapter.preflight()
    return evidence


def release_inputs(c,old):
    if "original_ci" in c:
        plan,before,after,artifact,proof=prepared_inputs(c,old,c["original_ci"])
        return plan,before,after,proof["current_main_ci_sha256"],artifact,proof
    plan,before,after,ci_sha=ci_and_source(c,old["expected_revision"])
    artifact=load_artifact(c,old["expected_image"],plan,ci_sha)
    return plan,before,after,ci_sha,artifact,None


def load_artifact(c,base,plan,ci_sha):
    value=offsite.object_json(capture_host.protected_bytes(c["artifact"],16384))
    keys={"live","target","base_image","image","source_tree","old_runtime_sha256",
          "target_runtime_sha256","runtime_delta_sha256","ci_sha256","assets"}
    need(isinstance(value,dict) and set(value)==keys and value["base_image"]==base
         and value["ci_sha256"]==ci_sha and isinstance(value["image"],str)
         and value["image"].startswith("sha256:") and release_approval.hex_digest(value["image"][7:])
         and value["image"]!=base and all(value[k]==plan[k] for k in
             ("live","target","source_tree","old_runtime_sha256","target_runtime_sha256","runtime_delta_sha256")),
         "Protected server image attestation mismatch")
    hashes={p:hashlib.sha256(raw).hexdigest() for p,raw in ch.assets(c["repo"],c["target"]).items()}
    need(value["assets"]==hashes,"Server artifact assets changed")
    return value


def verify_runtime_image(m,image,hashes):
    prefix=("docker","run","--rm","--pull=never","--network=none","--read-only",
            "--cap-drop=ALL","--security-opt=no-new-privileges","--no-healthcheck","--user=node")
    # Inventory all copied runtime files, including untracked/injected files.
    inventory=m.run(*prefix,"--entrypoint","find",image,"/app/server","/app/public","-type","f","-print",timeout=60)
    files=inventory.splitlines()
    need(len(files)==len(set(files)) and set(files)=={"/app/"+p for p in hashes if p.startswith(("server/","public/"))},
         "Runtime image inventory mismatch")
    special=m.run(*prefix,"--entrypoint","find",image,"/app/server","/app/public","!","-type","f","!","-type","d","-print",timeout=60)
    need(not special.strip(),"Unexpected runtime special file")
    special=m.run(*prefix,"--entrypoint","find",image,"/app/package.json","/app/package-lock.json",
        "!","-type","f","-print",timeout=60)
    need(not special.strip(),"Unexpected package file type")
    paths=sorted(hashes)
    for i in range(0,len(paths),64):
        group=paths[i:i+64]
        raw=m.run(*prefix,"--entrypoint","sha256sum",image,*("/app/"+p for p in group),timeout=60)
        rows=[line.split(None,1) for line in raw.splitlines()]
        need(all(len(row)==2 for row in rows) and len(rows)==len(group)
             and {p:h for h,p in rows}=={"/app/"+p:hashes[p] for p in group},
             "Runtime image bytes mismatch")


def validate_images(m,base,artifact,old,new):
    # Existing immutable single-layer/config check, plus every runtime file in
    # BOTH images. The separate signed exact-images rehearsal must attest
    # that the overlay adds no files outside the reviewed runtime delta.
    ch.validate_image(m,base,artifact["image"],artifact["target"],artifact["assets"])
    verify_runtime_image(m,base,old)
    verify_runtime_image(m,artifact["image"],new)


def write_overlay_context(repo,target,before,after,work,base_tag):
    """Only exact changed Git runtime blobs, one COPY layer, no executable build."""
    need(re.fullmatch(r"velour-server-base:[a-f0-9]{64}",base_tag)
         and cr.SHA.fullmatch(target),"Invalid fixed image identity")
    need(set(before)<=set(after),"Removal requires separate build policy")
    delta={p:h for p,h in after.items() if before.get(p)!=h}
    need(delta and any(p.startswith("server/") for p in delta),"Server delta required")
    root=work/"runtime"
    root.mkdir(mode=0o755)
    root.chmod(0o755)
    for name,digest in sorted(delta.items()):
        need((name in ("package.json","package-lock.json") or
              re.fullmatch(r"(?:server|public)/[a-zA-Z0-9_.-]+",name))
             and all(part not in ("",".","..") for part in name.split("/"))
             and release_approval.hex_digest(digest),"Unexpected overlay path")
        raw=ch.git(repo,"show",target+":"+name)
        need(0<len(raw)<=BLOB_LIMIT and hashlib.sha256(raw).hexdigest()==digest,
             "Changed Git runtime blob")
        p=root/name
        p.parent.mkdir(parents=True,exist_ok=True)
        for directory in p.parents:
            if directory==root:break
            directory.chmod(0o755)
        with p.open("xb") as f:f.write(raw)
        p.chmod(0o644)
    (work/"Dockerfile").write_text("FROM "+base_tag+"\nCOPY --chown=0:0 runtime/ /app/\n"+
                                  "LABEL org.opencontainers.image.revision="+target+"\n")
    return {"app/"+p:h for p,h in delta.items()}


def build_server_image(c,adapter):
    """Caller owns the exclusive release lock. No production stop or activation."""
    old=adapter.c;m=adapter.m
    adapter.preflight()
    ch.proxy(m,c)
    plan,before,after,ci_sha=ci_and_source(c,old["expected_revision"])
    need(not c["artifact"].exists() and not c["artifact"].is_symlink(),
         "Existing server artifact; reconcile, do not overwrite")
    need(shutil.disk_usage(c["artifact"].parent).free>20*1024**3,
         "Insufficient build reserve")
    base=old["expected_image"]
    verify_runtime_image(m,base,before)
    base_tag="velour-server-base:"+base[7:]
    target_tag="velour-server:"+c["target"]
    tag_id=lambda tag:m.run("docker","image","ls","--no-trunc","--format","{{.ID}}",tag)
    existing=tag_id(base_tag)
    need(existing in ("",base),"Base alias occupied")
    if not existing:m.run("docker","image","tag",base,base_tag)
    need(ch.image_inspect(m,base_tag)["Id"]==base,"Base alias changed")
    need(not tag_id(target_tag),"Target tag exists; reconcile")
    with tempfile.TemporaryDirectory(prefix="server-image-",dir=c["artifact"].parent) as folder:
        work=Path(folder)
        delta=write_overlay_context(c["repo"],c["target"],before,after,work,base_tag)
        m.run("docker","build","--network=none","--pull=false","--no-cache",
              "--provenance=false","--sbom=false","--iidfile",str(work/"image-id"),"--tag",target_tag,str(work),timeout=600)
        build_iid=(work/"image-id").read_text().strip()
        ident=ch.image_inspect(m,target_tag)["Id"]
        need(isinstance(build_iid,str) and build_iid.startswith("sha256:")
             and release_approval.hex_digest(build_iid[7:])
             and isinstance(ident,str) and ident.startswith("sha256:")
             and release_approval.hex_digest(ident[7:])
             and ch.image_inspect(m,base_tag)["Id"]==base,"Build identity changed")
        artifact={**{k:plan[k] for k in ("live","target","source_tree","old_runtime_sha256",
                    "target_runtime_sha256","runtime_delta_sha256")},
                  "base_image":base,"image":ident,"ci_sha256":ci_sha,
                  "assets":{p:after[p] for p in ch.ASSETS}}
        validate_images(m,base,artifact,before,after)
        archive=work/"image.tar"
        m.run("docker","image","save","-o",str(archive),ident,timeout=180)
        old_info,new_info=ch.image_inspect(m,base),ch.image_inspect(m,ident)
        need(old_info["Id"]==base and new_info["Id"]==ident,"Image identity changed")
        release_evidence.verify_image_overlay(archive,old_info,new_info,delta,build_iid=build_iid)
        need(ch.image_inspect(m,target_tag)["Id"]==ident
             and ch.image_inspect(m,base_tag)["Id"]==base,"Build alias changed")
        need(ci_and_source(c,old["expected_revision"])==(plan,before,after,ci_sha),
             "Server source or CI changed during build")
        adapter.preflight()
        need(not c["artifact"].exists() and not c["artifact"].is_symlink(),"Artifact path occupied")
        capture_point.durable_json(c["artifact"],artifact)
    return artifact


def accepted_successor(old,adapter,*,uid=0):
    """Derive successor only from the latest terminal accepted release.

    Caller owns the existing release lock. No arbitrary live adoption: the
    retained predecessor, exact journal and current healthy container must
    form one verified transition with unchanged private runtime settings.
    """
    m=adapter.m
    current=m.inspect(m.NAME)
    rows=[]
    for folder in sorted([*old["backup_root"].glob("compatible-release-*"),
                          *old["backup_root"].glob("server-release-*")]):
        path=folder/"state.json"
        raw=capture_host.protected_bytes(path,offsite.MAX_META)
        state,evidence,_,completed_ns=cr.effective_release_journal(folder,raw,uid)
        need(state.get("phase") in ("ACCEPTED","ROLLED_BACK"),"Unreconciled prior release")
        rows.append((max(path.stat().st_mtime_ns,completed_ns),path,raw,evidence,state))
    if current["Id"]==old["expected_container"]:
        adapter.preflight()
        return old,None
    need(rows,"No accepted release journal")
    latest=max(row[0] for row in rows)
    matches=[row for row in rows if row[0]==latest]
    need(len(matches)==1,"Ambiguous latest release journal")
    _,path,raw,evidence,state=matches[0]
    need(state["phase"]=="ACCEPTED" and state["old_id"]==old["expected_container"]
         and state["live"]==old["expected_revision"] and state["new_id"]==current["Id"]
         and isinstance(state["target"],str) and cr.SHA.fullmatch(state["target"])
         and state["target"]!=state["live"] and isinstance(state["image"],str)
         and state["image"].startswith("sha256:") and cr.DIGEST.fullmatch(state["image"][7:])
         and state["image"]!=old["expected_image"]
         and isinstance(state["new_id"],str) and cr.DIGEST.fullmatch(state["new_id"])
         and isinstance(state.get("snapshot_id"),str) and offsite.ID.fullmatch(state["snapshot_id"]),
         "Accepted journal does not bind exact successor")
    release_approval.receipt(state["approval"])
    prior=m.inspect(old["expected_container"])
    need(prior["Id"]==old["expected_container"] and prior["Image"]==old["expected_image"]
         and m.rev(prior)==old["expected_revision"] and not prior["State"]["Running"]
         and not prior["State"].get("Restarting") and prior["State"]["ExitCode"]==0
         and prior["HostConfig"]["RestartPolicy"]=={"Name":"no","MaximumRetryCount":0}
         and prior["Name"]=="/"+state["rollback"]
         and current["Name"]=="/"+m.NAME and current["State"]["Running"] is True
         and not current["State"].get("Restarting") and m.running_apps()=={current["Id"]},
         "Retained predecessor or successor identity changed")
    original=copy.deepcopy(prior)
    original["HostConfig"]["RestartPolicy"]={"Name":"unless-stopped","MaximumRetryCount":0}
    need(capture_host.runtime_sha(original)==old["runtime_sha256"],
         "Original private runtime configuration changed")
    ch.matching_config(m,original,current,state["target"],state["image"],"unless-stopped")
    need(m.rev(current)==state["target"] and current["Image"]==state["image"],
         "Successor revision or image mismatch")
    next_config={**old,"expected_revision":state["target"],"expected_container":state["new_id"],
                 "expected_image":state["image"],"runtime_sha256":capture_host.runtime_sha(current)}
    if "forward_reconciled_runtime_sha256" in state:
        need(next_config["runtime_sha256"]==state["forward_reconciled_runtime_sha256"],
             "Reconciled successor runtime changed")
    successor=capture_host.ReviewedAdapter(next_config,m,adapter.guard)
    successor.preflight()
    need(successor.identity()["Id"]==state["new_id"] and
         capture_host.protected_bytes(path,offsite.MAX_META)==raw
         and cr.effective_release_journal(path.parent,raw,uid)[1]==evidence,
         "Accepted successor evidence changed")
    receipt={"format":1,"kind":"accepted-capture-successor",
             "journal_sha256":hashlib.sha256(evidence).hexdigest(),
             "old_revision":old["expected_revision"],"old_id":old["expected_container"],
             "revision":state["target"],"container":state["new_id"],"image":state["image"],
             "runtime_sha256":next_config["runtime_sha256"],"deploy_authorized":False}
    return next_config,receipt


def refresh_capture_locked(path,old,adapter,*,uid=0):
    next_config,receipt=accepted_successor(old,adapter,uid=uid)
    need(capture_host.load_config(path)==old,"Capture configuration changed")
    if receipt is None:return old,adapter,None
    # Journal-bound immutable receipt before atomically advancing capture config.
    receipt_path=old["backup_root"]/("capture-successor-"+receipt["container"]+".json")
    if receipt_path.exists() or receipt_path.is_symlink():
        need(offsite.object_json(capture_host.protected_bytes(receipt_path,16384))==receipt,
             "Conflicting successor receipt")
    else:
        capture_point.durable_json(receipt_path,receipt)
    successor=capture_host.ReviewedAdapter(next_config,adapter.m,adapter.guard)
    successor.preflight()
    need(capture_host.load_config(path)==old,"Capture configuration changed before publication")
    capture_point.durable_json(path,{k:str(v) if isinstance(v,Path) else v for k,v in next_config.items()})
    return next_config,successor,receipt


def refresh_accepted_capture(config_path,*,uid=0):
    c=config(config_path);path=c["capture_config"];old=capture_host.load_config(path)
    adapter,_=capture_host.prepare(old)
    lock=os.open(old["lock"],os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        st=os.fstat(lock)
        need(stat.S_ISREG(st.st_mode) and st.st_uid==uid and not st.st_mode&0o077,
             "Unprotected release lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(config(config_path)==c and capture_host.load_config(path)==old,
             "Protected inputs changed before lock")
        capture_point.check_prior_captures(old["backup_root"],uid)
        updated,_,receipt=refresh_capture_locked(path,old,adapter,uid=uid)
        return {"format":1,"kind":"capture-identity-current","revision":updated["expected_revision"],
                "container":updated["expected_container"],"advanced":receipt is not None,
                "deploy_authorized":False}
    finally:
        os.close(lock)


def delivery_stage(c,artifact,*,reused=False):
    return {"format":1,"kind":"server-request-prepared","target":c["target"],
            "ci_run":c["ci_run"],"image":artifact["image"],
            "artifact_sha256":release_approval.digest(artifact),
            "rehearsal_required":True,"approval_required":True,"deploy_authorized":False,
            **({"queued_request_sha256":release_approval.digest(c["recent"])}
               if "recent" in c else {}),
            **({"live":artifact["live"],"ci_attempt":c["ci_attempt"],
                "ci_proof_sha256":c["ci_proof_sha256"],"reused":reused}
               if "ci_proof" in c else {})}


def accepted_queued_request(template,old,*,uid=0):
    """Retire only a completed exact request, never authorize a new policy.

    Caller owns the existing release lock and has refreshed capture identity.
    Reuse the protected successor receipt and terminal release history.
    """
    scope=queued_scope(template["recent"]["scope"])
    need(old["expected_revision"]==scope["target"]==template["target"],
         "Queued request has not been accepted")
    raw=capture_host.protected_bytes(template["artifact"],16384)
    artifact=offsite.object_json(raw)
    need(all(artifact[k]==scope[k] for k in ("live","target","source_tree","runtime_delta_sha256"))
         and artifact["image"]==old["expected_image"],"Accepted queued artifact changed")
    receipt_path=old["backup_root"]/("capture-successor-"+old["expected_container"]+".json")
    receipt_raw=capture_host.protected_bytes(receipt_path,16384)
    receipt=offsite.object_json(receipt_raw)
    need(receipt_raw==offsite.json_bytes(receipt)
         and set(receipt)=={"format","kind","journal_sha256","old_revision","old_id",
                            "revision","container","image","runtime_sha256","deploy_authorized"}
         and type(receipt["format"]) is int and receipt["format"]==1
         and receipt["kind"]=="accepted-capture-successor"
         and receipt["old_revision"]==scope["live"]
         and release_approval.hex_digest(receipt["old_id"])
         and receipt["revision"]==old["expected_revision"]
         and receipt["container"]==old["expected_container"]
         and receipt["image"]==old["expected_image"]
         and receipt["runtime_sha256"]==old["runtime_sha256"]
         and receipt["deploy_authorized"] is False
         and release_approval.hex_digest(receipt["journal_sha256"]),
         "Exact accepted queued successor receipt required")
    matches=[]
    for folder in sorted(old["backup_root"].glob("server-release-*")):
        state_raw=capture_host.protected_bytes(folder/"state.json",offsite.MAX_META)
        state,evidence,_,_=cr.effective_release_journal(folder,state_raw,uid)
        if hashlib.sha256(evidence).hexdigest()==receipt["journal_sha256"]:
            matches.append((folder,state,state_raw,evidence))
    need(len(matches)==1,"Exact accepted queued journal required")
    folder,state,state_raw,evidence=matches[0]
    need(state_raw==evidence and state["phase"]=="ACCEPTED"
         and state["live"]==scope["live"] and state["target"]==scope["target"]
         and state["old_id"]==receipt["old_id"] and state["new_id"]==receipt["container"]
         and state["image"]==receipt["image"]
         and state.get("recovery_mode")=="local-verified-encrypted-queue"
         and state.get("queue_delivery")=="queued"
         and state.get("fresh_independent_restore_verified") is False
         and release_approval.hex_digest(state.get("local_queue_sha256")),
         "Accepted queued journal differs from request")
    release_approval.receipt(state["approval"])
    fd=offsite.dir_fd(folder,uid,0o077)
    try:
        local=capture_point.journal_bytes(fd,"local-queue-receipt.json",uid)
    finally:
        os.close(fd)
    need(hashlib.sha256(local).hexdigest()==state["local_queue_sha256"],
         "Accepted local queue receipt changed")
    need(capture_host.protected_bytes(folder/"state.json",offsite.MAX_META)==state_raw
         and capture_host.protected_bytes(receipt_path,16384)==receipt_raw
         and capture_host.protected_bytes(template["artifact"],16384)==raw,
         "Accepted queued retirement evidence changed")
    return raw


def accepted_request_history(c,old,route,*,uid=0):
    """Only an exact, approved terminal journal can retire a request."""
    need(route in ("compatible","server"),"Unknown release route")
    raw=capture_host.protected_bytes(c["artifact"],16384)
    artifact=offsite.object_json(raw)
    need(isinstance(artifact,dict) and artifact.get("target")==c["target"]
         and isinstance(artifact.get("live"),str) and cr.SHA.fullmatch(artifact["live"])
         and isinstance(artifact.get("image"),str) and artifact["image"].startswith("sha256:")
         and release_approval.hex_digest(artifact["image"][7:]),
         "Exact accepted request artifact required")
    matches=[]
    for folder in sorted(old["backup_root"].glob(route+"-release-*")):
        path=folder/"state.json"
        state_raw=capture_host.protected_bytes(path,offsite.MAX_META)
        state,evidence,_,_=cr.effective_release_journal(folder,state_raw,uid)
        if state.get("phase")=="ACCEPTED" and all(state.get(k)==artifact[k] for k in ("live","target","image")):
            release_approval.receipt(state.get("approval"))
            need(isinstance(state.get("snapshot_id"),str) and offsite.ID.fullmatch(state["snapshot_id"])
                 and release_approval.hex_digest(state.get("old_id"))
                 and release_approval.hex_digest(state.get("new_id")),
                 "Incomplete accepted request journal")
            matches.append((path,state_raw,state,evidence))
    need(len(matches)==1,"Exact accepted request journal required")
    path,state_raw,state,evidence=matches[0]
    need(capture_host.protected_bytes(path,offsite.MAX_META)==state_raw
         and cr.effective_release_journal(path.parent,state_raw,uid)[1]==evidence
         and capture_host.protected_bytes(c["artifact"],16384)==raw,
         "Accepted request evidence changed")
    return raw,state,hashlib.sha256(evidence).hexdigest()


def delivery_baseline(template,old,request_path,*,uid=0):
    """Use the accepted live image, including a verified compatible successor."""
    raw=capture_host.protected_bytes(template["artifact"],16384)
    prior=offsite.object_json(raw)
    if prior.get("target")==old["expected_revision"] and prior.get("image")==old["expected_image"]:
        return raw
    need("recent" not in template and request_path.is_file(),
         "Prior server request requires reconciliation")
    accepted,_,_=accepted_request_history(template,old,"server",uid=uid)
    need(accepted==raw,"Prior server artifact changed")
    # A new staged UI request can coexist with the archived accepted baseline.
    # Only protected digest-named archives of the fixed request are eligible.
    paths=[request_path,*sorted(request_path.parent.glob(request_path.name+".accepted-*"))]
    matches=[]
    for path in paths:
        raw_request=capture_host.protected_bytes(path,16384)
        if path!=request_path:
            need(path.name==request_path.name+".accepted-"+hashlib.sha256(raw_request).hexdigest(),
                 "Compatible request archive identity changed")
        ui=ch.config(path)
        if ui["target"]==old["expected_revision"]:
            if not any(row[1]==raw_request for row in matches):
                matches.append((path,raw_request,ui))
    need(len(matches)==1,"Exact accepted compatible successor required")
    ui_path,ui_request_raw,ui=matches[0]
    need(all(ui[k]==template[k] for k in ("repo","capture_config","proxy_sha256")),
         "Compatible successor host context differs")
    ui_raw,state,journal_sha=accepted_request_history(ui,old,"compatible",uid=uid)
    artifact=offsite.object_json(ui_raw)
    need(artifact["image"]==old["expected_image"] and state["new_id"]==old["expected_container"],
         "Accepted compatible runtime differs")
    receipt_path=old["backup_root"]/("capture-successor-"+old["expected_container"]+".json")
    receipt=offsite.object_json(capture_host.protected_bytes(receipt_path,16384))
    need(receipt=={"format":1,"kind":"accepted-capture-successor","journal_sha256":journal_sha,
          "old_revision":state["live"],"old_id":state["old_id"],"revision":state["target"],
          "container":state["new_id"],"image":state["image"],"runtime_sha256":old["runtime_sha256"],
          "deploy_authorized":False},"Compatible successor receipt changed")
    ch.git(template["repo"],"merge-base","--is-ancestor",template["target"],ui["target"])
    need(ch.config(ui_path)==ui and capture_host.protected_bytes(ui_path,16384)==ui_request_raw,
         "Compatible successor request changed")
    return raw


def archive_accepted_request(path,raw):
    """Preserve exact prior bytes; never overwrite an existing archive."""
    archive=path.with_name(path.name+".accepted-"+hashlib.sha256(raw).hexdigest())
    if not archive.exists() and not archive.is_symlink():
        with archive.open("xb") as f:
            os.fchmod(f.fileno(),0o600)
            f.write(raw);f.flush();os.fsync(f.fileno())
        offsite.sync_dir(archive.parent)
    need(capture_host.protected_bytes(archive,16384)==raw,"Accepted request archive changed")


def retire_accepted_queue_for_ui(config_path,template,old,adapter,artifact_raw,*,uid=0):
    """Retire only an already accepted exact queued scope, under release lock."""
    need("recent" in template,"Exact completed queued request required")
    normalized={k:str(v) if isinstance(v,Path) else v for k,v in template.items()}
    raw=capture_host.protected_bytes(config_path,16384)
    def recheck():
        need(offsite.object_json(raw)==normalized and config(config_path)==template
             and capture_host.protected_bytes(config_path,16384)==raw
             and capture_host.load_config(template["capture_config"])==old
             and accepted_queued_request(template,old,uid=uid)==artifact_raw,
             "Accepted queued retirement context changed")
        adapter.preflight()
    recheck()
    archive_accepted_request(config_path,raw)
    recheck()
    retired={k:v for k,v in template.items() if k!="recent"}
    capture_point.durable_json(config_path,{k:str(v) if isinstance(v,Path) else v for k,v in retired.items()})
    need(config(config_path)==retired,"Retired queued request changed")
    return retired


def stage_compatible_ui_locked(config_path,template,old,adapter,ci,verified,*,request_path,reader=None,uid=0):
    """Prepare only the fixed compatible request; caller holds release lock."""
    need("recent" not in template,"Queued server scope cannot become a UI request")
    prior=delivery_baseline(template,old,request_path,uid=uid)
    target=ci["revision"]
    need(ci=={"repository":ch.REPO,"revision":target,"run_id":ci["run_id"],
              "event":"push","status":"completed","conclusion":"success"}
         and cr.SHA.fullmatch(target) and type(ci["run_id"]) is int and ci["run_id"]>0
         and verified["target"]==target and verified["live_claim"]==old["expected_revision"]
         and verified["ci_run"]==ci["run_id"] and verified["deploy_authorized"] is False
         and verified["write_authorized"] is False
         and type(verified["ci_attempt"]) is int and verified["ci_attempt"]>0
         and verified["delivery_scope"]["application"]=="changed"
         and bool(verified["delivery_scope"]["runtime_paths"])
         and set(verified["delivery_scope"]["runtime_paths"])<=set(ch.ASSETS),
         "Exact canonical UI CI required")
    plan=cr.compatible_plan(template["repo"],old["expected_revision"],target)
    parent=template["artifact"].parent
    prefix="ui-"+target+"-"+str(ci["run_id"])
    c={k:template[k] for k in ("repo","capture_config","proxy_sha256")}
    c.update(target=target,ci_run=ci["run_id"],ci_attempt=verified["ci_attempt"],
             ci_attestation=parent/(prefix+"-ci.json"),artifact=parent/(prefix+"-artifact.json"),
             ci_proof=parent/(prefix+"-proof.json"),ci_proof_sha256=release_approval.digest(verified))
    existing=False
    retired=None
    if request_path.exists() or request_path.is_symlink():
        previous=ch.config(request_path)
        if {k:v for k,v in previous.items() if k!="recent"}==c:
            c=previous
            existing=True
        else:
            need(all(previous[k]==template[k] for k in ("repo","capture_config","proxy_sha256")),
                 "Existing compatible request host context differs")
            accepted_request_history(previous,old,"compatible",uid=uid)
            retired=capture_host.protected_bytes(request_path,16384)
            need(ch.config(request_path)==previous,"Existing compatible request changed")
    if not existing:
        # Fixed optional protected enrollment. Never manufacture an anchor
        # or rebind an already staged request/approval to another capture.
        anchor=request_path.with_name("recent-ui-anchor.json")
        continuity_scope=anchor.with_name("recent-ui-continuity.json")
        continuity=continuity_scope.exists() or continuity_scope.is_symlink()
        if continuity:
            need(anchor.exists() or anchor.is_symlink(),"Missing reviewed continuity anchor")
        if anchor.exists() or anchor.is_symlink():
            need(reader is not None,"Dedicated recovery reader required")
            recent=(ch.select_continuity_ui_capture(adapter,anchor,reader.pw_uid,
                        plan["unchanged_runtime_tree_sha256"],uid=uid) if continuity else
                    ch.select_recent_ui_capture(adapter,anchor,reader.pw_uid,uid=uid))
            if recent is None:
                return {"format":1,"kind":"server-delivery-ui-prepared",
                        "status":"UI_RECOVERY_REQUIRED","route":"compatible-ui",
                        "live":old["expected_revision"],"target":target,
                        "technical_switch":"NOT_STARTED","deploy_authorized":False}
            c["recent"]=recent
        release_evidence.protected_ancestors(request_path)
        need(all(not p.exists() and not p.is_symlink() for p in
                 (c["ci_attestation"],c["artifact"],c["ci_proof"])),
             "Existing staged UI evidence requires reconciliation")
        adapter.preflight()
        ch.remote_main(c)
        capture_point.durable_json(c["ci_attestation"],ci)
        capture_point.durable_json(c["ci_proof"],verified)
    observed,ci_sha=ch.ci_and_main(c,old["expected_revision"])
    need(observed==plan,"Compatible source changed")
    if existing:
        artifact=ch.load_artifact(c,old["expected_image"],plan,ci_sha)
        ch.validate_image(adapter.m,old["expected_image"],artifact["image"],target,artifact["assets"])
    else:
        artifact=ch._build_image_locked(c,adapter)
    observed,ci_sha=ch.ci_and_main(c,old["expected_revision"])
    need(observed==plan and ch.load_artifact(c,old["expected_image"],plan,ci_sha)==artifact
         and config(config_path)==template and capture_host.load_config(template["capture_config"])==old
         and delivery_baseline(template,old,request_path,uid=uid)==prior,
         "UI staging inputs changed")
    adapter.preflight()
    if existing:
        need(ch.config(request_path)==c,"Compatible request changed")
    else:
        if retired is not None:
            need(capture_host.protected_bytes(request_path,16384)==retired,
                 "Retiring compatible request changed")
            archive_accepted_request(request_path,retired)
        else:
            need(not request_path.exists() and not request_path.is_symlink(),"Compatible request appeared")
        capture_point.durable_json(request_path,{k:str(v) if isinstance(v,Path) else v for k,v in c.items()})
    return {"format":1,"kind":"server-delivery-ui-prepared",
            "status":"UI_RECENT_POLICY_CONFIGURED" if "recent" in c else "UI_POLICY_REVIEW_REQUIRED",
            "route":"compatible-ui","live":old["expected_revision"],"target":target,
            "ci_run":ci["run_id"],"ci_attempt":verified["ci_attempt"],"image":artifact["image"],
            "artifact_sha256":release_approval.digest(artifact),"reused":existing,
            "ui_config_sha256":release_approval.digest(
                {k:str(v) if isinstance(v,Path) else v for k,v in c.items()}),
            "approval_required":True,"technical_switch":"NOT_STARTED","deploy_authorized":False}


def prepare_next_request(config_path,next_ci_path=None,*,uid=0,automatic=False,delivery=False):
    """Consume only protected CI metadata, not an unprivileged proposal.

    Existing request provides trusted host paths and proxy identity, not a
    target or approval. Stage per-target immutable evidence; publish the
    request only after all image/source checks succeed. No signing, switch,
    approval write or automatic fallback. Existing artifacts are not replaced.
    """
    template=config(config_path)
    need("recent" not in template or (automatic is True and delivery is True),
         "Queued server request is exact; use describe/activate or delivery, not request replacement")
    old=capture_host.load_config(template["capture_config"])
    adapter,reader=capture_host.prepare(old)
    lock=os.open(old["lock"],os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        st=os.fstat(lock)
        need(stat.S_ISREG(st.st_mode) and st.st_uid==uid and not st.st_mode&0o077,
             "Unprotected release lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(config(config_path)==template and capture_host.load_config(template["capture_config"])==old,
             "Protected request changed before lock")
        for previous in sorted([*old["backup_root"].glob("compatible-release-*"),
                                *old["backup_root"].glob("server-release-*")]):
            raw=capture_host.protected_bytes(previous/"state.json",offsite.MAX_META)
            need(cr.effective_release_journal(previous,raw,uid)[0].get("phase") in ("ACCEPTED","ROLLED_BACK"),
                 "Unreconciled prior release")
        capture_point.check_prior_captures(old["backup_root"],uid,
             incomplete_message="Unreconciled prior capture")
        need(type(automatic) is bool and (next_ci_path is None)==automatic
             and type(delivery) is bool and (not delivery or automatic),
             "Distinct automatic preparation required")
        prior_artifact_raw=None
        pending_queued=False
        retired_queued=False
        if automatic:
            old,adapter,_=refresh_capture_locked(template["capture_config"],old,adapter,uid=uid)
            if "recent" in template:
                scope=queued_scope(template["recent"]["scope"])
                if old["expected_revision"]==scope["live"]:
                    pending_queued=True
                else:
                    prior_artifact_raw=accepted_queued_request(template,old,uid=uid)
                    retired_queued=True
            if __package__:
                from . import release_ci_host
            else:
                import release_ci_host
            # Fixed public main only, under the same protected lock.
            ch.git(template["repo"],"fetch","--no-tags","--no-recurse-submodules","--no-write-fetch-head",
                   ch.URL,"refs/heads/main:refs/remotes/origin/main")
            # Only the already accepted exact live revision may be idle.
            # This observation is deliberately NOT a CI/provenance receipt.
            # A pending target, queued policy or source-only advance still
            # follows the complete existing verifier and approval boundary.
            if (delivery and "recent" not in template
                    and template["target"]==old["expected_revision"]
                    and ch.git(template["repo"],"rev-parse","refs/remotes/origin/main").decode().strip()
                        ==old["expected_revision"]):
                prior=offsite.object_json(capture_host.protected_bytes(template["artifact"],16384))
                need(prior["target"]==old["expected_revision"]
                     and prior["image"]==old["expected_image"],
                     "Accepted idle artifact changed")
                adapter.preflight()
                ch.remote_main(template)
                need(config(config_path)==template
                     and capture_host.load_config(template["capture_config"])==old,
                     "Idle delivery context changed")
                return {"format":1,"kind":"server-delivery-idle","status":"IDLE",
                        "live":old["expected_revision"],"target":template["target"],
                        "ci_checked":False,"technical_switch":"NOT_REQUIRED",
                        "deploy_authorized":False}
            acquire=release_ci_host.observe if delivery else release_ci_host.acquire
            noop_path=config_path.with_name("delivery-noop.json")
            reused_noop=(release_ci_host.reuse_noop(template["repo"],old["expected_revision"],
                         noop_path,uid=uid) if delivery and not pending_queued else None)
            ci,verified=(reused_noop if reused_noop is not None else
                         acquire(template["repo"],old["expected_revision"]))
            raw=offsite.json_bytes(ci)
            if delivery:
                scope=verified["delivery_scope"]
                if pending_queued:
                    need(ci["revision"]==template["target"] and scope["application"]=="changed"
                         and not set(scope["runtime_paths"])<=set(ch.ASSETS),
                         "Pending queued request requires exact current server target")
                need(scope["application"]!="hold","Unclassified delivery input")
                if scope["application"]=="unchanged":
                    need(config(config_path)==template
                         and capture_host.load_config(template["capture_config"])==old,
                         "Delivery context changed")
                    adapter.preflight()
                    if reused_noop is None:
                        release_ci_host.record_noop(noop_path,verified,uid=uid)
                    return {"format":1,"kind":"server-delivery-noop",
                            "live":old["expected_revision"],"target":ci["revision"],
                            "ci_run":ci["run_id"],"ci_attempt":verified["ci_attempt"],
                            "ci_receipts_reused":reused_noop is not None,
                            "technical_switch":"NOT_REQUIRED","deploy_authorized":False}
                need(reused_noop is None and scope["application"]=="changed",
                     "Cached no-op cannot authorize an application candidate")
                if set(scope["runtime_paths"])<=set(ch.ASSETS):
                    if retired_queued:
                        template=retire_accepted_queue_for_ui(config_path,template,old,adapter,
                            prior_artifact_raw,uid=uid)
                    return stage_compatible_ui_locked(config_path,template,old,adapter,ci,verified,
                        request_path=Path("/etc/velour/release-request.json"),reader=reader,uid=uid)
        else:
            raw=capture_host.protected_bytes(next_ci_path,16384)
            ci=offsite.object_json(raw)
        need(isinstance(ci,dict) and set(ci)=={"repository","revision","run_id","event","status","conclusion"}
             and ci["repository"]==ch.REPO and isinstance(ci["revision"],str)
             and cr.SHA.fullmatch(ci["revision"]) and type(ci["run_id"]) is int and ci["run_id"]>0
             and ci["event"]=="push" and ci["status"]=="completed" and ci["conclusion"]=="success",
             "Protected successful next CI required")
        c={k:v for k,v in template.items() if k not in ("original_ci","target","ci_run","ci_attestation","artifact","rehearsal","ci_proof","ci_proof_sha256","ci_attempt")}
        if retired_queued:
            c.pop("recent")
            need(ci["revision"]!=template["target"],"Accepted queued target cannot be rebuilt")
        parent=template["artifact"].parent
        prefix="server-"+ci["revision"]+"-"+str(ci["run_id"])
        c.update(target=ci["revision"],ci_run=ci["run_id"],
                 ci_attestation=parent/(prefix+"-ci.json"),
                 artifact=parent/(prefix+"-artifact.json"),
                 rehearsal=parent/(prefix+"-rehearsal.json"))
        if automatic:
            c.update(ci_proof=parent/(prefix+"-proof.json"),
                     ci_proof_sha256=release_approval.digest(verified),ci_attempt=verified["ci_attempt"])
        if delivery:
            # A published exact request is reusable, not a second build. Never
            # adopt an incomplete unpublished stage or a superseded CI attempt.
            if template["target"]==c["target"]:
                need(template==c,"Existing request differs from current exact CI; reconcile")
                plan,before,after,ci_sha=ci_and_source(c,old["expected_revision"])
                artifact=load_artifact(c,old["expected_image"],plan,ci_sha)
                if pending_queued:
                    need(all(c["recent"]["scope"][k]==artifact[k] for k in
                             ("live","target","source_tree","runtime_delta_sha256")),
                         "Queued review differs from exact artifact")
                validate_images(adapter.m,old["expected_image"],artifact,before,after)
                # The full receipt set was verified above and is bound by
                # template == c. Recheck mutable authority, not a second
                # download of the same immutable CI receipt archives.
                ch.remote_main(c)
                need(release_ci_host.verify_current(c,old["expected_revision"])==verified
                     and config(config_path)==template
                     and capture_host.load_config(c["capture_config"])==old,
                     "Prepared delivery evidence changed")
                adapter.preflight()
                return delivery_stage(c,artifact,reused=True)
            # Superseding an unresolved prepared request would discard the
            # operator's outstanding review. Only replace the request that
            # describes the accepted live image, including source-only reuse.
            need(not pending_queued,"Pending queued request cannot be superseded")
            observed_prior=capture_host.protected_bytes(template["artifact"],16384)
            need(not retired_queued or observed_prior==prior_artifact_raw,
                 "Accepted queued artifact changed")
            prior_artifact_raw=observed_prior
            ui_path=Path("/etc/velour/release-request.json")
            # A different outstanding UI request is not superseded by a server build.
            if ui_path.exists() or ui_path.is_symlink():
                ui=ch.config(ui_path)
                need(all(ui[k]==template[k] for k in ("repo","capture_config","proxy_sha256")),
                     "Compatible request host context differs")
                accepted_request_history(ui,old,"compatible",uid=uid)
            need(delivery_baseline(template,old,ui_path,uid=uid)==prior_artifact_raw,
                 "Prior prepared request requires reconciliation")
        paths=[c[k] for k in ("ci_attestation","artifact","rehearsal","ci_proof") if k in c]
        need(all(not p.exists() and not p.is_symlink() for p in paths),
             "Existing staged release; reconcile")
        ch.remote_main(c)
        # Fetch only the fixed public main ref into the protected source mirror.
        # No checkout, reset, forced update, submodules or arbitrary remote.
        if not automatic:
            ch.git(c["repo"],"fetch","--no-tags","--no-recurse-submodules","--no-write-fetch-head",
                   ch.URL,"refs/heads/main:refs/remotes/origin/main")
        ch.remote_main(c)
        source_plan(c["repo"],old["expected_revision"],c["target"])
        adapter.preflight()
        # A failed build retains the immutable staged evidence for diagnosis.
        capture_point.durable_json(c["ci_attestation"],ci)
        if automatic:
            capture_point.durable_json(c["ci_proof"],verified)
        artifact=build_server_image(c,adapter)
        need(config(config_path)==template and capture_host.load_config(c["capture_config"])==old
             and (automatic or capture_host.protected_bytes(next_ci_path,16384)==raw),
             "Protected request inputs changed")
        if automatic:
            ch.remote_main(c)
            need(release_ci_host.verify_current(c,old["expected_revision"])==verified,
                 "Current main or CI attempt changed during preparation")
        if delivery:
            need(capture_host.protected_bytes(template["artifact"],16384)==prior_artifact_raw,
                 "Prior accepted artifact changed during preparation")
            if retired_queued:
                need(accepted_queued_request(template,old,uid=uid)==prior_artifact_raw,
                     "Accepted queued retirement evidence changed")
            need(delivery_baseline(template,old,Path("/etc/velour/release-request.json"),uid=uid)==prior_artifact_raw,
                 "Accepted delivery baseline changed")
        final_plan,_,_,final_ci_sha=ci_and_source(c,old["expected_revision"])
        need(load_artifact(c,old["expected_image"],final_plan,final_ci_sha)==artifact,
             "Prepared artifact changed before request publication")
        adapter.preflight()
        capture_point.durable_json(config_path,{k:str(v) if isinstance(v,Path) else v for k,v in c.items()})
        return delivery_stage(c,artifact)
    finally:
        os.close(lock)


def reconcile_prepared_request(config_path, next_ci_path, recovery_path, *, uid=0):
    """Explicit exceptional reconciliation; not automatic adoption or a build receipt."""
    template=config(config_path)
    need("recent" not in template,"Queued server request is exact; use describe/activate, not request replacement")
    old=capture_host.load_config(template["capture_config"])
    adapter,_=capture_host.prepare(old)
    lock=os.open(old["lock"],os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        st=os.fstat(lock)
        need(stat.S_ISREG(st.st_mode) and st.st_uid==uid and not st.st_mode&0o077,
             "Unprotected release lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(config(config_path)==template and capture_host.load_config(template["capture_config"])==old,
             "Protected reconciliation configuration changed before lock")
        for previous in sorted([*old["backup_root"].glob("compatible-release-*"),
                                *old["backup_root"].glob("server-release-*")]):
            need(cr.effective_release_journal(previous,capture_host.protected_bytes(previous/"state.json",offsite.MAX_META),uid)[0].get("phase")
                 in ("ACCEPTED","ROLLED_BACK"),"Unreconciled prior release")
        capture_point.check_prior_captures(old["backup_root"],uid,incomplete_message="Unreconciled prior capture")
        raw=capture_host.protected_bytes(recovery_path,16384)
        recovery=offsite.object_json(raw)
        fields={"format","live","old_id","base_image","image","build_revision","build_ci_run",
                "build_ci_sha256","current_main","current_ci_run","deploy_authorized"}
        need(isinstance(recovery,dict) and set(recovery)==fields and type(recovery["format"]) is int
             and recovery["format"]==1 and recovery["deploy_authorized"] is False
             and recovery["live"]==old["expected_revision"]
             and recovery["old_id"]==old["expected_container"]
             and recovery["base_image"]==old["expected_image"]
             and all(isinstance(recovery[k],str) and cr.SHA.fullmatch(recovery[k]) for k in ("build_revision","current_main"))
             and all(type(recovery[k]) is int and recovery[k]>0 for k in ("build_ci_run","current_ci_run"))
             and release_approval.hex_digest(recovery["build_ci_sha256"])
             and isinstance(recovery["image"],str) and recovery["image"].startswith("sha256:")
             and release_approval.hex_digest(recovery["image"][7:])
             and recovery["image"]!=recovery["base_image"],"Invalid exact prepared recovery binding")
        built,target=recovery["build_revision"],recovery["current_main"]
        def expected(revision,run):
            return {"repository":ch.REPO,"revision":revision,"run_id":run,
                    "event":"push","status":"completed","conclusion":"success"}
        next_raw=capture_host.protected_bytes(next_ci_path,16384)
        current=expected(target,recovery["current_ci_run"])
        need(offsite.object_json(next_raw)==current,"Current protected CI mismatch")
        parent=template["artifact"].parent
        prefix="server-"+built+"-"+str(recovery["build_ci_run"])
        original=parent/(prefix+"-ci.json")
        original_raw=capture_host.protected_bytes(original,16384)
        need(offsite.object_json(original_raw)==expected(built,recovery["build_ci_run"])
             and hashlib.sha256(original_raw).hexdigest()==recovery["build_ci_sha256"],
             "Original staged CI mismatch")
        c={k:v for k,v in template.items() if k not in
           ("original_ci","target","ci_run","ci_attestation","artifact","rehearsal","ci_proof","ci_proof_sha256","ci_attempt")}
        current_prefix="server-"+target+"-"+str(recovery["current_ci_run"])
        c.update(target=target,ci_run=recovery["current_ci_run"],ci_attestation=parent/(current_prefix+"-ci.json"),
                 artifact=parent/(prefix+"-artifact.json"),rehearsal=parent/(prefix+"-rehearsal.json"))
        if built!=target:c["original_ci"]=original
        else:need(original==c["ci_attestation"],"Original/current CI identity differs")
        need(not c["rehearsal"].exists() and not c["rehearsal"].is_symlink(),"Existing rehearsal; reconcile separately")
        ch.remote_main(c)
        ch.git(c["repo"],"fetch","--no-tags","--no-recurse-submodules","--no-write-fetch-head",
               ch.URL,"refs/heads/main:refs/remotes/origin/main")
        ch.remote_main(c)
        plan,before,after=source_plan(c["repo"],old["expected_revision"],target)
        if built!=target:
            need(release_gate.prepared_content(str(c["repo"]),built,target)["runtime_equivalent"]
                 and runtime_hashes(c["repo"],built)==after,"Prepared runtime differs from current main")
        original_plan={**plan,"target":built,
            "source_tree":ch.git(c["repo"],"rev-parse",built+"^{tree}").decode().strip()}
        artifact={**{k:original_plan[k] for k in ("live","target","source_tree","old_runtime_sha256",
                    "target_runtime_sha256","runtime_delta_sha256")},
                  "base_image":recovery["base_image"],"image":recovery["image"],
                  "ci_sha256":recovery["build_ci_sha256"],"assets":{p:after[p] for p in ch.ASSETS}}
        adapter.preflight()
        m=adapter.m
        tag="velour-server:"+built
        need(ch.image_inspect(m,tag)["Id"]==artifact["image"],"Prepared image alias changed")
        ch.proxy(m,c)
        validate_images(m,artifact["base_image"],artifact,before,after)
        delta={"app/"+p:d for p,d in after.items() if before.get(p)!=d}
        need(shutil.disk_usage(parent).free>20*1024**3,"Insufficient reconciliation reserve")
        with tempfile.TemporaryDirectory(prefix="server-reconcile-",dir=parent) as tmp:
            archive=Path(tmp)/"candidate.tar"
            m.run("docker","image","save","-o",str(archive),artifact["image"],timeout=180)
            diff_id=release_evidence.verify_image_overlay(archive,ch.image_inspect(m,artifact["base_image"]),
                         ch.image_inspect(m,artifact["image"]),delta)
        def recheck():
            need(config(config_path)==template and capture_host.load_config(c["capture_config"])==old
                 and capture_host.protected_bytes(recovery_path,16384)==raw
                 and capture_host.protected_bytes(next_ci_path,16384)==next_raw
                 and capture_host.protected_bytes(original,16384)==original_raw,
                 "Reconciliation inputs changed")
            ch.remote_main(c)
            need(source_plan(c["repo"],old["expected_revision"],target)==(plan,before,after)
                 and ch.image_inspect(m,tag)["Id"]==artifact["image"],"Prepared evidence drift")
            adapter.preflight()
        recheck()
        # Explicit recovery evidence is not a reconstruction of a lost build IID.
        receipt={"format":1,"kind":"supervised-prepared-image-reconciliation",
                 "binding_sha256":hashlib.sha256(raw).hexdigest(),
                 "image":artifact["image"],"overlay_diff_id":diff_id,
                 "artifact_sha256":release_approval.digest(artifact),
                 "original_build_iid_verified":False,"deploy_authorized":False}
        def publish_once(path,value):
            if path.exists() or path.is_symlink():
                need(offsite.object_json(capture_host.protected_bytes(path,16384))==value,
                     "Conflicting staged reconciliation evidence")
            else:capture_point.durable_json(path,value)
        publish_once(parent/(prefix+"-reconciliation.json"),receipt)
        publish_once(c["ci_attestation"],current)
        publish_once(c["artifact"],artifact)
        if built!=target:
            accepted=prepared_inputs(c,old,original)
            need(accepted[3]==artifact,"Reconciled artifact mismatch")
        else:
            final,_,_,ci_sha=ci_and_source(c,old["expected_revision"])
            need(load_artifact(c,old["expected_image"],final,ci_sha)==artifact,
                 "Reconciled artifact mismatch")
        recheck()
        capture_point.durable_json(config_path,{k:str(v) if isinstance(v,Path) else v for k,v in c.items()})
        return {**receipt,"current_main":target,"build_revision":built,
                "rehearsal_required":True,"approval_required":True}
    finally:
        os.close(lock)


def validate_catalog(catalog,report):
    need(isinstance(catalog,list) and 1<=len(catalog)<=64,"Invalid image migration catalog")
    plan=report["expected_plan"]
    # Reuse the strict migration descriptor contract, then independently
    # compare the signed observed prefix/suffix and exact final contract.
    migration_intent.plan_report({**plan,"decision":"reconciliation-required",
        "pending":[],"reconciliation":catalog})
    need(catalog[0]["kind"]=="baseline" and catalog[0]["scope"]=="database"
         and catalog[0]["before"] is None and len({m["id"] for m in catalog})==len(catalog)
         and all(m["kind"]=="additive" and m["scope"]=="canonical" and
             m["before"]==catalog[i-1]["after"] for i,m in enumerate(catalog) if i),
         "Image catalog ordering mismatch")
    indices=[i for i,m in enumerate(catalog) if m["after"]==plan["schemaContractSha256"]]
    need(len(indices)==1,"Unknown observed schema in image")
    i=indices[0]
    if plan["decision"]=="no-op":
        need(i==len(catalog)-1 and report["expected_counts"]==[0,0]
             and report["target_schema_sha256"]==catalog[-1]["after"],
             "No-op rehearsal does not match image catalog")
        return
    applied=len(catalog)-i-1
    reconciled=i+1 if plan["decision"]=="reconciliation-required" else 0
    need(report["expected_counts"]==[applied,reconciled]
         and plan["pending"]==(catalog[i+1:] if plan["decision"]=="pending" else [])
         and plan["reconciliation"]==(catalog[:i+1] if reconciled else [])
         and report["target_schema_sha256"]==catalog[-1]["after"],
         "Signed rehearsal does not match image catalog")


def image_catalog(m,image,report):
    raw=m.run("docker","run","--rm","--pull=never","--network=none","--read-only",
        "--cap-drop=ALL","--security-opt=no-new-privileges","--no-healthcheck",
        "--user=node","--workdir=/app","--entrypoint","node",image,
        "--input-type=module","-e",CATALOG_PROGRAM,timeout=60)
    need(isinstance(raw,str) and 0<len(raw.encode())<=offsite.MAX_META,
         "Invalid image catalog report")
    validate_catalog(offsite.object_json(raw),report)


def verify_rehearsal(raw,signers,expected,*,uid=0):
    """Verify signed, bounded independent rehearsal metadata, not a local PASS.

    The signer is the already trusted independent recovery principal. This
    signature has a distinct namespace; an ordinary restore ACK is not valid.
    Exact runtime/plan compatibility is an independent operator attestation;
    actual rehearsal evidence must be retained for review.
    """
    s=signers.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid==uid and not s.st_mode&0o022,
         "Untrusted rehearsal signer file")
    envelope=offsite.object_json(raw)
    need(isinstance(envelope,dict) and set(envelope)=={"payload","signature"},"Invalid rehearsal envelope")
    payload,sig=(base64.b64decode(envelope[k],validate=True) for k in ("payload","signature"))
    need(0<len(raw)<=16384 and 0<len(payload)<=8192 and 0<len(sig)<=2048,"Invalid rehearsal size")
    # Select a distinct signature domain from the report's claimed policy.
    # This is not authorization: all fields and the signature are verified below.
    report=offsite.object_json(payload)
    need(isinstance(report,dict) and isinstance(report.get("expected_plan"),dict),
         "Invalid rehearsal report")
    noop=report["expected_plan"].get("decision")=="no-op"
    policy=rehearsal_policy(report)
    forward=policy==FORWARD_NOOP_POLICY
    namespace=FORWARD_NOOP_NAMESPACE if forward else NOOP_NAMESPACE if noop else REHEARSAL_NAMESPACE
    with tempfile.TemporaryDirectory(prefix="velour-rehearsal-") as folder:
        path=Path(folder)/"signature"
        path.write_bytes(sig)
        result=subprocess.run(["ssh-keygen","-Y","verify","-f",str(signers),"-I","velour-recovery",
            "-n",namespace,"-s",str(path)],input=payload,
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=10)
        need(result.returncode==0,"Invalid rehearsal signature")
    report=offsite.object_json(payload)
    need(isinstance(report,dict) and set(report)=={"format","binding","verified_at","checks","expected_plan",
         "expected_counts","target_schema_sha256","evidence_sha256","deploy_authorized"}
         and type(report["format"]) is int and report["format"]==1
         and report["binding"]==expected and report["deploy_authorized"] is False
         and report["checks"]=={k:"PASS" for k in (FORWARD_NOOP_CHECKS if forward else NOOP_CHECKS if noop else CHECKS)}
         and release_approval.hex_digest(report["target_schema_sha256"])
         and release_approval.hex_digest(report["evidence_sha256"]),
         "Exact independent compatibility rehearsal required")
    age=(offsite.utc()-release_approval.timestamp(report["verified_at"])).total_seconds()
    need(0<=age<=REHEARSAL_MAX_AGE,"Compatibility rehearsal expired")
    plan=migration_intent.plan_report(report["expected_plan"])
    counts=report["expected_counts"]
    if noop:
        release_schema_probe.noop(plan)
        need(isinstance(counts,list) and len(counts)==2 and all(type(n) is int and n==0 for n in counts)
             and report["target_schema_sha256"]==plan["schemaContractSha256"],
             "Exact signed no-op plan required")
        return report
    need(isinstance(counts,list) and len(counts)==2 and
         all(type(n) is int and 0<=n<=64 for n in counts) and sum(counts)>0
         and (plan["decision"]=="pending" and counts==[len(plan["pending"]),0]
              or plan["decision"]=="reconciliation-required" and counts[1]==len(plan["reconciliation"])),
         "Exact rehearsed migration counts required")
    return report


# Same pattern as Velvet's immutable candidate smoke: check the dependency
# before the live application is quiesced. This does not start the app,
# access PostgreSQL, mount media, send files, or change the relay.
RELAY_PREFLIGHT_PROGRAM = """import {createRelayTransport} from './server/storage-relay.mjs';
try {
  const transport=createRelayTransport({key:process.env.STORAGE_RELAY_KEY,
    botId:process.env.TELEGRAM_BOT_ID,chatId:process.env.STORAGE_CHAT_ID,timeoutMs:15000});
  await transport.verifyIdentity({startup:true});
  console.log('RELAY_IDENTITY_PASS');
} catch { console.error('RELAY_IDENTITY_HOLD'); process.exitCode=2; }"""


def candidate_relay_preflight(m, container, image):
    env={}
    for entry in container["Config"]["Env"]:
        k,sep,v=entry.partition("=")
        need(sep and k and k not in env,"Ambiguous runtime environment")
        env[k]=v
    mode=env.get("MEDIA_STORAGE_MODE") or "local"
    need(mode in ("local","telegram-forum-mirror"),"Unexpected media storage mode")
    if mode=="local":
        return
    network="velour-storage-operator_relay_front"
    need(network in container["NetworkSettings"]["Networks"],"Missing scoped relay network")
    keys=("STORAGE_RELAY_KEY","TELEGRAM_BOT_ID","STORAGE_CHAT_ID")
    need(all(env.get(k) for k in keys),"Missing relay identity configuration")
    need(isinstance(image,str) and image.startswith("sha256:")
         and release_approval.hex_digest(image[7:]),"Exact candidate image required")
    # Scoped credential is only passed through the existing private Docker
    # create transport; never emit it in shell arguments, logs or receipts.
    cfg={"Image":image,"User":"node","WorkingDir":"/app",
         "Env":[k+"="+env[k] for k in keys],"Entrypoint":["node"],
         "Cmd":["--input-type=module","-e",RELAY_PREFLIGHT_PROGRAM],
         "Healthcheck":{"Test":["NONE"]},
         "HostConfig":{"NetworkMode":network,"ReadonlyRootfs":True,
            "CapDrop":["ALL"],"SecurityOpt":["no-new-privileges"],
            "PidsLimit":32,"Memory":134217728,"AutoRemove":False,
            "RestartPolicy":{"Name":"no","MaximumRetryCount":0}}}
    # A unique name; do not use or replace an application container.
    with tempfile.TemporaryDirectory(prefix="velour-relay-preflight-") as work:
        name=Path(work).name
        ident=m.create(cfg,name)
        need(isinstance(ident,str) and cr.DIGEST.fullmatch(ident),"Unknown relay probe container")
        try:
            row=m.inspect(ident)
            need(row["Id"]==ident and row["Name"]=="/"+name and row["Image"]==image
                 and not row["Mounts"] and row["Config"]["User"]=="node"
                 and not row["HostConfig"]["Privileged"]
                 and row["HostConfig"]["ReadonlyRootfs"]
                 and set(row["NetworkSettings"]["Networks"])=={network}
                 and not row["State"]["Running"],"Unexpected relay probe scope")
            m.run("docker","start",ident)
            need(m.run("docker","wait",ident,timeout=30)=="0","Candidate relay identity failed")
            need(m.run("docker","logs",ident)=="RELAY_IDENTITY_PASS","Unverified relay response")
        finally:
            row=m.inspect(ident)
            need(row["Id"]==ident and row["Name"]=="/"+name,"Unexpected relay probe identity")
            if row["State"]["Running"]:
                m.run("docker","stop","-t","10",ident,timeout=20)
            m.run("docker","rm",ident)


class ServerHost(ch.Host):
    def __init__(self,c,adapter,artifact,plan,rehearsal,reuse=None):
        super().__init__(c,adapter,artifact)
        # Container label, signature and migration target remain the actual
        # immutable build revision. The latest main is checked independently.
        self.target=artifact["target"]
        self.plan=plan
        self.rehearsal=rehearsal
        self.reuse=reuse

    def evidence(self):
        plan,old,new,ci_sha,artifact,reuse=release_inputs(self.c,self.old)
        need(plan==self.plan and artifact==self.artifact and reuse==self.reuse,
             "Server source or artifact drift")
        raw=capture_host.protected_bytes(self.c["rehearsal"],16384)
        report=verify_rehearsal(raw,self.old["signers"],rehearsal_binding(self.old,artifact,plan))
        need(report==self.rehearsal,"Compatibility rehearsal changed")
        release_policy(self.c,report,artifact)
        validate_images(self.m,self.base,artifact,old,new)
        image_catalog(self.m,self.image,report)
        ch.proxy(self.m,self.c)
        return cr.server_binding({"live":plan["live"],"target":plan["target"],"old_id":self.old_id,
            "image":self.image,"ci_sha256":ci_sha,"artifact_sha256":release_approval.digest(artifact),
            "compatibility_sha256":release_approval.digest(report),"deploy_authorized":False},
            plan["live"],plan["target"],self.old_id,self.image)

    def server_preflight(self,live,target,old_id,image):
        # The existing preflight's shell/health and config validations are
        # retained. Only the evidence provider differs.
        report=super().preflight(live,target,old_id,image)
        candidate_relay_preflight(self.m,self.old_config,image)
        return report

    def server_evidence(self):
        return self.evidence()

    def schema_plan(self):
        if rehearsal_policy(self.rehearsal) in (NOOP_POLICY,FORWARD_NOOP_POLICY):
            old,new=self.paired_schema_plan()
            need(release_schema_probe.noop(old)==release_schema_probe.noop(new),
                 "Paired no-op schema changed")
            return new
        return self.server_schema_plan()

    def advance_schema(self,expected,counts,work,approved):
        need(rehearsal_policy(self.rehearsal)==SERVER_POLICY,"No-op cannot advance schema")
        result=super().advance_schema(expected,counts,work,approved)
        need(result["after"]["schemaContractSha256"]==self.rehearsal["target_schema_sha256"],
             "Migrated schema differs from rehearsed target")
        return result


def rehearsal_binding(old,artifact,plan):
    return {"live":plan["live"],"target":plan["target"],"old_id":old["expected_container"],
            "base_image":artifact["base_image"],"image":artifact["image"],
            "source_tree":plan["source_tree"],"runtime_sha256":old["runtime_sha256"],
            "artifact_sha256":release_approval.digest(artifact)}


def exact_binding(config_path,c,old,artifact,report,context):
    need(config(config_path)==c and capture_host.load_config(c["capture_config"])==old,
         "Server release configuration changed")
    need(offsite.object_json(capture_host.protected_bytes(c["artifact"],16384))==artifact,
         "Server artifact changed")
    ci_raw=capture_host.protected_bytes(c["ci_attestation"],16384)
    ci_sha=hashlib.sha256(ci_raw).hexdigest()
    if "ci_proof" in c:
        if __package__:
            from . import release_ci_host
        else:
            import release_ci_host
        release_ci_host.verify_current(c,old["expected_revision"])
    if "original_ci" in c:
        _,_,_,observed_sha,observed_artifact,reuse=release_inputs(c,old)
        need(observed_artifact==artifact and observed_sha==ci_sha and reuse is not None,
             "Prepared artifact provenance changed")
    else:
        need(ci_sha==artifact["ci_sha256"],"CI attestation changed")
    raw=capture_host.protected_bytes(c["rehearsal"],16384)
    plan={k:artifact[k] for k in ("live","target","source_tree")}
    need(verify_rehearsal(raw,old["signers"],rehearsal_binding(old,artifact,plan))==report,
         "Compatibility rehearsal changed")
    expected=cr.server_binding({k:context[k] for k in ("live","target","old_id","image",
        "ci_sha256","artifact_sha256","compatibility_sha256","deploy_authorized")},
        artifact["live"],artifact["target"],old["expected_container"],artifact["image"])
    policy=release_policy(c,report,artifact)
    extra={}
    if policy==QUEUED_POLICY:
        prior=context.get("recent_recovery")
        need(isinstance(prior,dict) and prior.get("independent_restore_verified") is True
             and prior.get("deploy_authorized") is False
             and release_approval.hex_digest(prior.get("signed_ack_sha256"))
             and release_approval.hex_digest(prior.get("capture_epoch_sha256")),
             "Exact recent signed recovery context required")
        epoch=release_evidence.presentation_epoch(prior.get("epoch_binding"),
            live=artifact["live"],old_id=old["expected_container"],
            capture_name=c["recent"]["capture_name"])
        need(prior.get("live")==epoch["live"] and prior.get("old_id")==epoch["old_id"]
             and all(prior.get(k)==epoch[k] for k in
                     ("snapshot_id","capture_evidence_sha256","schema_not_before"))
             and epoch["schema_plan_sha256"]==release_approval.digest(report["expected_plan"]),
             "Recent recovery differs from reviewed schema epoch")
        extra={"recent_recovery":prior}
    need(expected["artifact_sha256"]==release_approval.digest(artifact)
         and expected["ci_sha256"]==ci_sha
         and expected["compatibility_sha256"]==release_approval.digest(report)
         and context=={**expected,"policy":policy,"migration_plan":report["expected_plan"],
                       "expected_counts":report["expected_counts"],**extra},
         "Exact protected migration context required")
    def normalize(v):
        return {k:str(x) if isinstance(x,Path) else x for k,x in v.items()}
    return release_approval.binding({"live":artifact["live"],"target":artifact["target"],
        "old_id":old["expected_container"],"image":artifact["image"],"ci_run":c["ci_run"],
        "ci_sha256":ci_sha,"artifact_sha256":release_approval.digest(artifact),
        "plan_sha256":release_approval.digest(context),"config_sha256":release_approval.digest(normalize(c)),
        "capture_config_sha256":release_approval.digest(normalize(old)),"policy":policy})


def prepare(config_path):
    c=config(config_path)
    old=capture_host.load_config(c["capture_config"])
    adapter,reader=capture_host.prepare(old)
    plan,_,_,_,artifact,reuse=release_inputs(c,old)
    report=verify_rehearsal(capture_host.protected_bytes(c["rehearsal"],16384),old["signers"],
                            rehearsal_binding(old,artifact,plan))
    release_policy(c,report,artifact)
    return c,old,ServerHost(c,adapter,artifact,plan,report,reuse=reuse),reader


def describe_reuse(config_path,original_ci):
    """Protected host preflight only; no approval creation or release."""
    need(isinstance(original_ci,Path) and original_ci.is_absolute()
         and ".." not in original_ci.parts,"Canonical original CI path required")
    release_evidence.protected_ancestors(original_ci)
    c=config(config_path)
    old=capture_host.load_config(c["capture_config"])
    adapter,_=capture_host.prepare(old)
    report=verify_prepared_reuse(c,adapter,original_ci)
    need(config(config_path)==c and capture_host.load_config(c["capture_config"])==old,
         "Reuse configuration changed")
    return report


def queued_transaction(c,old,host,reader,approval,*,describe_only=False):
    need(release_policy(c,host.rehearsal,host.artifact)==QUEUED_POLICY,
         "Separate queued server policy required")
    return cr.locked_server_queued_noop_release(host,old["backup_root"],old["lock"],
        live=host.plan["live"],target=host.target,old_id=host.old_id,expected_image=host.image,
        approve_target=host.target,expected_plan=host.rehearsal["expected_plan"],
        expected_counts=tuple(host.rehearsal["expected_counts"]),
        capture_name=c["recent"]["capture_name"],export=old["export"],acks=old["acks"],
        signers=old["signers"],reader_uid=reader.pw_uid,reader_gid=reader.pw_gid,
        attest_schema_epoch=host.recent_epoch,approval_check=approval,describe_only=describe_only)


def describe(config_path):
    c,old,host,reader=prepare(config_path)
    if "recent" in c:
        def no_approval(_):
            raise ValueError("Description cannot consume approval")
        context=queued_transaction(c,old,host,reader,no_approval,describe_only=True)
    else:
        observed=host.server_preflight(host.plan["live"],host.target,host.old_id,host.image)
        context={**observed,"policy":rehearsal_policy(host.rehearsal),"migration_plan":host.rehearsal["expected_plan"],
                 "expected_counts":host.rehearsal["expected_counts"]}
    return exact_binding(config_path,c,old,host.artifact,host.rehearsal,context)


def activate(config_path,approval_path,*,expected_binding=None):
    """Internal protected entry: no legacy approval shortcut or fallback."""
    c,old,host,reader=prepare(config_path)
    def approval(context):
        binding=exact_binding(config_path,c,old,host.artifact,host.rehearsal,context)
        need(expected_binding is None or binding==expected_binding,
             "Delivery approval context changed")
        return ch.approval_from_file(approval_path,binding)
    if "recent" in c:
        return queued_transaction(c,old,host,reader,approval)
    def publish(source,captured_at):
        return release_evidence.publish_and_wait(source,old["export"],old["acks"],old["signers"],
            reader.pw_uid,reader.pw_gid,captured_at=captured_at,expected_revision=host.plan["live"],
            expected_container=host.old_id,max_age=3600,wait_seconds=300)
    def verify(source,captured_at):
        return release_evidence.verify_quiesced_capture(source,old["export"],old["acks"],old["signers"],
            reader.pw_uid,captured_at=captured_at,expected_revision=host.plan["live"],
            expected_container=host.old_id,max_age=3600)
    release={NOOP_POLICY:cr.locked_server_noop_release,
             FORWARD_NOOP_POLICY:cr.locked_server_forward_noop_release,
             SERVER_POLICY:cr.locked_server_release}[rehearsal_policy(host.rehearsal)]
    return release(host,old["backup_root"],old["lock"],
        live=host.plan["live"],target=host.target,old_id=host.old_id,expected_image=host.image,
        approve_target=host.target,expected_plan=host.rehearsal["expected_plan"],
        expected_counts=tuple(host.rehearsal["expected_counts"]),publish_and_verify=publish,
        verify_recovery=verify,approval_check=approval)

# Optional owner-enrolled transport, compatible UI only. Never infer consent from merge.
OWNER_UI_ENROLLMENT=Path("/etc/velour/owner-ui-approval.json")
OWNER_UI_ISSUE=326
OWNER_UI_AGE=2700
OWNER_UI_POLICIES=frozenset({"compatible-fresh-schema-v2","compatible-recent-ui-schema-v1",
    "compatible-continuity-ui-schema-v1"})


def owner_ui_enrollment(raw):
    value=offsite.object_json(raw)
    need(isinstance(value,dict) and set(value)=={"format","repository","repository_id",
         "issue","owner_id","enabled"} and type(value["format"]) is int and value["format"]==1
         and value["repository"]==ch.REPO and type(value["repository_id"]) is int
         and value["repository_id"]==1506122186 and type(value["issue"]) is int
         and value["issue"]==OWNER_UI_ISSUE and type(value["owner_id"]) is int
         and 0<value["owner_id"]<2**63 and value["enabled"] is True
         and raw==offsite.json_bytes(value),"Invalid owner UI enrollment")
    return value


def owner_comment_approval(comment,binding,owner_id,now):
    release_approval.binding(binding)
    need(binding["policy"] in OWNER_UI_POLICIES,"UI approval policy required")
    if not isinstance(comment,dict):
        return None
    body="VELOUR-APPROVE "+binding["target"]+" "+release_approval.digest(binding)
    user=comment.get("user")
    ident=comment.get("id")
    issue_url="https://api.github.com/repos/"+ch.REPO+"/issues/326"
    if not (comment.get("body")==body and isinstance(user,dict)
            and type(user.get("id")) is int and user["id"]==owner_id
            and user.get("type")=="User" and comment.get("author_association")=="OWNER"
            and comment.get("performed_via_github_app") is None
            and comment.get("issue_url")==issue_url
            and type(ident) is int and 0<ident<2**63
            and comment.get("url")=="https://api.github.com/repos/"+ch.REPO+"/issues/comments/"+str(ident)
            and comment.get("created_at")==comment.get("updated_at")):
        return None
    try:
        issued=release_approval.timestamp(comment["created_at"])
    except (ValueError,TypeError,KeyError):
        return None
    expires=issued+dt.timedelta(seconds=OWNER_UI_AGE)
    if not issued<=now<expires:
        return None
    # Stable nonce and expiry: polling cannot renew or replay an accepted comment.
    value={"format":1,"nonce":release_approval.digest({"kind":"owner-ui-comment-v1",
          "repository":ch.REPO,"issue":OWNER_UI_ISSUE,"owner_id":owner_id,"comment_id":ident}),
          "issued_at":comment["created_at"],"expires_at":expires.strftime("%Y-%m-%dT%H:%M:%SZ"),
          "binding":binding}
    release_approval.validate(value,binding,now=now)
    return value


def find_owner_ui_approval(get,binding,owner_id,*,now=None):
    now=offsite.utc() if now is None else now
    since=(now-dt.timedelta(seconds=OWNER_UI_AGE)).strftime("%Y-%m-%dT%H:%M:%SZ")
    comments=json.loads(get("issues/326/comments?per_page=100&since="+since))
    need(isinstance(comments,list) and len(comments)<100,"Ambiguous owner approval listing")
    matches=[]
    for comment in comments:
        value=owner_comment_approval(comment,binding,owner_id,now)
        if value is not None:
            matches.append((comment["id"],value))
    need(len(matches)<=1,"Ambiguous exact owner approvals")
    if not matches:
        return None
    ident,value=matches[0]
    confirmed=json.loads(get("issues/comments/"+str(ident)))
    need(isinstance(confirmed,dict) and confirmed.get("id")==ident
         and owner_comment_approval(confirmed,binding,owner_id,now)==value,
         "Owner approval changed before acceptance")
    return value


def materialize_owner_ui_approval(request_path,approval_path,binding,*,uid=0):
    """Only opt-in, no new credential or arbitrary remote command; retain manual file."""
    enrollment=approval_path.with_name(OWNER_UI_ENROLLMENT.name)
    if not enrollment.exists() and not enrollment.is_symlink():
        return None
    need(os.geteuid()==uid and binding["policy"] in OWNER_UI_POLICIES,
         "Protected compatible UI approval required")
    raw=capture_host.protected_bytes(enrollment,16384)
    owner=owner_ui_enrollment(raw)
    c=ch.config(request_path)
    old=capture_host.load_config(c["capture_config"])
    lock=os.open(old["lock"],os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        st=os.fstat(lock)
        need(stat.S_ISREG(st.st_mode) and st.st_uid==uid and not st.st_mode&0o077,
             "Unprotected release lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        def recheck():
            need(ch.config(request_path)==c and capture_host.load_config(c["capture_config"])==old
                 and capture_host.protected_bytes(enrollment,16384)==raw
                 and release_approval.digest({k:str(v) if isinstance(v,Path) else v for k,v in c.items()})
                     ==binding["config_sha256"]
                 and release_approval.digest({k:str(v) if isinstance(v,Path) else v for k,v in old.items()})
                     ==binding["capture_config_sha256"]
                 and old["expected_revision"]==binding["live"] and c["target"]==binding["target"]
                 and c["ci_run"]==binding["ci_run"],"Owner approval context changed")
        recheck()
        if __package__:
            from . import release_ci_host
        else:
            import release_ci_host
        get=release_ci_host.protected_get()
        value=find_owner_ui_approval(get,binding,owner["owner_id"])
        if value is None:
            return None
        recheck()
        release_approval.validate(value,binding)
        path=approval_path.with_name("owner-ui-approval-"+value["nonce"]+".json")
        if not path.exists() and not path.is_symlink():
            with path.open("xb") as file:
                os.fchmod(file.fileno(),0o600)
                file.write(offsite.json_bytes(value));file.flush();os.fsync(file.fileno())
            offsite.sync_dir(path.parent)
        need(capture_host.protected_bytes(path,16384)==offsite.json_bytes(value),
             "Existing owner approval differs")
        return path
    finally:
        os.close(lock)


def resolve_ui_approval(request_path,approval_path,binding,*,uid=0):
    """Manual approval retains precedence; absent enrollment preserves existing HOLD."""
    invalid=False
    if approval_path.exists() or approval_path.is_symlink():
        try:
            ch.approval_from_file(approval_path,binding)
            return approval_path,False
        except ValueError:
            invalid=True
    return materialize_owner_ui_approval(request_path,approval_path,binding,uid=uid),invalid


def deliver_recent_ui(config_path,staged,*,request_path,approval_path,uid=0):
    """Resume only an explicitly configured fast UI policy, never select one."""
    c=ch.config(request_path)
    old=capture_host.load_config(c["capture_config"])
    config_sha=release_approval.digest({k:str(v) if isinstance(v,Path) else v for k,v in c.items()})
    need(staged["status"]=="UI_RECENT_POLICY_CONFIGURED"
         and "recent" in c and "review" not in c
         and staged["target"]==c["target"] and staged["ci_run"]==c["ci_run"]
         and staged["ci_attempt"]==c["ci_attempt"]
         and staged["live"]==old["expected_revision"]
         and staged["ui_config_sha256"]==config_sha,
         "Staged recent UI context changed")
    # Description is the same locked proof verification as activation.
    # An absent/expired/mismatched recovery proof is HOLD, never fresh fallback.
    binding=ch.recent_ui_release(request_path,uid=uid)
    need(all(binding[k]==staged[k] for k in ("live","target","image","ci_run","artifact_sha256"))
         and binding["config_sha256"]==config_sha
         and binding["policy"]==("compatible-continuity-ui-schema-v1" if
             c["recent"].get("continuity") is True else "compatible-recent-ui-schema-v1"),
         "Prepared recent UI approval context changed")
    result={**staged,"kind":"compatible-ui-delivery","status":"APPROVAL_REQUIRED",
            "approval_binding":binding}
    approved,invalid=resolve_ui_approval(request_path,approval_path,binding,uid=uid)
    if approved is None:
        return {**result,**({"existing_approval_valid":False} if invalid else {})}
    switched=ch.recent_ui_release(request_path,approved,expected_binding=binding,uid=uid)
    need(switched["revision"]==binding["target"] and switched["technical_switch"]=="PASS",
         "Unexpected UI technical switch result")
    current=refresh_accepted_capture(config_path,uid=uid)
    need(current["revision"]==switched["revision"] and current["container"]==switched["container"],
         "Capture identity not advanced after UI delivery")
    return {"format":1,"kind":"compatible-ui-delivery","status":"TECHNICAL_SWITCH_PASS",
            **switched,"capture_identity_refreshed":True,"deploy_authorized":False}


def deliver_fresh_ui(config_path,staged,*,request_path,approval_path,uid=0):
    """Describe and consume only an explicitly approved fresh UI policy."""
    c=ch.config(request_path)
    old=capture_host.load_config(c["capture_config"])
    config_sha=release_approval.digest({k:str(v) if isinstance(v,Path) else v for k,v in c.items()})
    need(staged["status"]=="UI_POLICY_REVIEW_REQUIRED"
         and "recent" not in c and "review" not in c
         and staged["target"]==c["target"] and staged["ci_run"]==c["ci_run"]
         and staged["ci_attempt"]==c["ci_attempt"]
         and staged["live"]==old["expected_revision"]
         and staged["ui_config_sha256"]==config_sha,
         "Staged fresh UI context changed")
    binding=ch.fresh_ui_release(request_path,uid=uid)
    need(all(binding[k]==staged[k] for k in ("live","target","image","ci_run","artifact_sha256"))
         and binding["config_sha256"]==config_sha
         and binding["policy"]=="compatible-fresh-schema-v2",
         "Prepared fresh UI approval context changed")
    result={**staged,"kind":"compatible-ui-delivery","status":"APPROVAL_REQUIRED",
            "approval_binding":binding,"fresh_independent_restore_required":True}
    approved,invalid=resolve_ui_approval(request_path,approval_path,binding,uid=uid)
    if approved is None:
        return {**result,**({"existing_approval_valid":False} if invalid else {})}
    switched=ch.fresh_ui_release(request_path,approved,expected_binding=binding,uid=uid)
    need(switched["revision"]==binding["target"] and switched["technical_switch"]=="PASS",
         "Unexpected UI technical switch result")
    current=refresh_accepted_capture(config_path,uid=uid)
    need(current["revision"]==switched["revision"] and current["container"]==switched["container"],
         "Capture identity not advanced after UI delivery")
    return {"format":1,"kind":"compatible-ui-delivery","status":"TECHNICAL_SWITCH_PASS",
            **switched,"capture_identity_refreshed":True,"deploy_authorized":False}


def refresh_permit(raw):
    value=offsite.object_json(raw)
    need(isinstance(value,dict) and set(value)=={"format","kind","enabled",
         "anchor_sha256","scope_sha256","runtime_tree_sha256","minimum_free_bytes"}
         and type(value["format"]) is int and value["format"]==1
         and value["kind"]=="periodic-ui-checkpoint-v1" and value["enabled"] is True
         and all(release_approval.hex_digest(value[k]) for k in
                 ("anchor_sha256","scope_sha256","runtime_tree_sha256"))
         and type(value["minimum_free_bytes"]) is int
         and 20*1024**3<=value["minimum_free_bytes"]<2**63
         and raw==offsite.json_bytes(value),"Invalid separately approved periodic capture permit")
    return value


def periodic_ui_checkpoint(config_path,staged,*,uid=0):
    """Fixed opt-in producer on source-only passes; never deploy or retry every poll."""
    permit_path=config_path.with_name("recent-ui-refresh.json")
    if not permit_path.exists() and not permit_path.is_symlink():
        return staged
    need(os.geteuid()==uid and staged["kind"] in ("server-delivery-idle","server-delivery-noop")
         and staged["technical_switch"]=="NOT_REQUIRED" and staged["deploy_authorized"] is False,
         "Periodic checkpoint requires an idle delivery pass")
    raw=capture_host.protected_bytes(permit_path,16384,uid)
    permit=refresh_permit(raw)
    permit_digest=hashlib.sha256(raw).hexdigest()
    attempt=config_path.with_name("recent-ui-refresh-attempt.json")
    def due():
        if not attempt.exists() and not attempt.is_symlink():
            return True
        value=offsite.object_json(capture_host.protected_bytes(attempt,16384,uid))
        need(isinstance(value,dict) and set(value)=={"format","kind","permit_sha256","checked_at"}
             and type(value["format"]) is int and value["format"]==1
             and value["kind"]=="periodic-ui-checkpoint-attempt"
             and release_approval.hex_digest(value["permit_sha256"]),
             "Invalid periodic capture attempt")
        checked=release_approval.timestamp(value["checked_at"])
        now=offsite.utc()
        need(checked<=now,"Periodic capture clock changed")
        # A changed enrollment is not a way to bypass the capture cooldown.
        return (now-checked).total_seconds()>=3600
    if not due():
        return {**staged,"checkpoint_refresh":"DEFERRED"}
    c=config(config_path)
    old=capture_host.load_config(c["capture_config"])
    adapter,reader=capture_host.prepare(old)
    anchor_path=config_path.with_name("recent-ui-anchor.json")
    scope_path=anchor_path.with_name("recent-ui-continuity.json")
    ui_path=config_path.with_name("release-request.json")
    started=False
    def precheck():
        nonlocal started
        if not started:
            if not due():
                return False
            # Write the cooldown before expensive verification or any stop,
            # including failed attempts. It grants no recovery/approval proof.
            capture_point.durable_json(attempt,{"format":1,"kind":"periodic-ui-checkpoint-attempt",
                "permit_sha256":permit_digest,"checked_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ")})
            started=True
        need(capture_host.protected_bytes(permit_path,16384,uid)==raw
             and config(config_path)==c and capture_host.load_config(c["capture_config"])==old
             and staged["live"]==old["expected_revision"],"Periodic capture context changed")
        anchor,araw,_=capture_host.read_epoch_anchor(anchor_path,uid)
        _,sraw,_=capture_host.read_continuity_scope(scope_path,anchor,araw,uid)
        need(hashlib.sha256(araw).hexdigest()==permit["anchor_sha256"]
             and hashlib.sha256(sraw).hexdigest()==permit["scope_sha256"]
             and hashlib.sha256(cr.runtime_tree(c["repo"],old["expected_revision"])).hexdigest()
                 ==permit["runtime_tree_sha256"],"Periodic capture permit differs from audited scope")
        # No unresolved request may be silently rebound to the new point.
        accepted_request_history(c,old,"server",uid=uid)
        if ui_path.exists() or ui_path.is_symlink():
            ui=ch.config(ui_path)
            accepted_request_history(ui,old,"compatible",uid=uid)
        delivery_baseline(c,old,ui_path,uid=uid)
        source=release_gate.plan(str(c["repo"]),old["expected_revision"],staged["target"])
        need(source["delivery_scope"]["application"]=="unchanged",
             "Application target pending; no periodic capture")
        ch.remote_main({**c,"target":staged["target"]})
        return True
    result=ch.refresh_ui_checkpoint(adapter,reader,anchor_path,permit["runtime_tree_sha256"],
        precheck=precheck,minimum_free_bytes=permit["minimum_free_bytes"],uid=uid)
    return {**staged,"checkpoint_refresh":("VERIFIED" if result is not None else
                                           "NOT_DUE" if started else "DEFERRED")}


def deliver_main(config_path,approval_path,*,uid=0):
    """Single resumable server delivery entry; never issues an approval.

    Independent signed rehearsal and exact short-lived approval remain
    external trust boundaries. Repeat this fixed command after those
    inputs arrive, not a build or a copied terminal script.
    """
    staged=prepare_next_request(config_path,automatic=True,delivery=True,uid=uid)
    if staged["kind"]=="server-delivery-ui-prepared" and staged.get("status")=="UI_RECENT_POLICY_CONFIGURED":
        return deliver_recent_ui(config_path,staged,request_path=Path("/etc/velour/release-request.json"),
            approval_path=Path("/etc/velour/release-approval.json"),uid=uid)
    if staged["kind"]=="server-delivery-ui-prepared" and staged.get("status")=="UI_POLICY_REVIEW_REQUIRED":
        return deliver_fresh_ui(config_path,staged,request_path=Path("/etc/velour/release-request.json"),
            approval_path=Path("/etc/velour/release-approval.json"),uid=uid)
    if staged["kind"] in ("server-delivery-idle","server-delivery-noop"):
        return periodic_ui_checkpoint(config_path,staged,uid=uid)
    if staged["kind"]!="server-request-prepared":
        return staged
    c=config(config_path)
    old=capture_host.load_config(c["capture_config"])
    need(staged["target"]==c["target"] and staged["ci_run"]==c["ci_run"]
         and staged["ci_attempt"]==c["ci_attempt"]
         and staged["ci_proof_sha256"]==c["ci_proof_sha256"]
         and staged["live"]==old["expected_revision"]
         and staged.get("queued_request_sha256")==
             (release_approval.digest(c["recent"]) if "recent" in c else None),
         "Staged request changed")
    result={**staged,"kind":"server-delivery","technical_switch":"NOT_STARTED"}
    rehearsal=c["rehearsal"]
    if not rehearsal.exists() and not rehearsal.is_symlink():
        return {**result,"status":"REHEARSAL_REQUIRED"}
    # The existing describe route verifies the signed exact rehearsal and
    # returns the complete protected approval context. Invalid signatures
    # are errors, never a request to sign arbitrary supplied metadata.
    binding=describe(config_path)
    need(binding["live"]==staged["live"] and binding["target"]==staged["target"]
         and binding["image"]==staged["image"] and binding["ci_run"]==staged["ci_run"]
         and binding["artifact_sha256"]==staged["artifact_sha256"]
         and (binding.get("policy")==QUEUED_POLICY)==("recent" in c)
         and ("recent" not in c or binding.get("config_sha256")==release_approval.digest(
             {k:str(v) if isinstance(v,Path) else v for k,v in c.items()})),
         "Prepared approval context changed")
    if not approval_path.exists() and not approval_path.is_symlink():
        return {**result,"status":"APPROVAL_REQUIRED","rehearsal_required":False,
                "approval_binding":binding}
    try:
        ch.approval_from_file(approval_path,binding)
    except ValueError:
        # Never renew, delete, overwrite or consume a stale approval here.
        return {**result,"status":"APPROVAL_REQUIRED","rehearsal_required":False,
                "approval_binding":binding,"existing_approval_valid":False}
    switched=activate(config_path,approval_path,expected_binding=binding)
    need(switched["revision"]==binding["target"] and switched["technical_switch"]=="PASS",
         "Unexpected technical switch result")
    current=refresh_accepted_capture(config_path,uid=uid)
    need(current["revision"]==switched["revision"] and current["container"]==switched["container"],
         "Capture identity not advanced after delivery")
    return {"format":1,"kind":"server-delivery","status":"TECHNICAL_SWITCH_PASS",
            **switched,"capture_identity_refreshed":True,"deploy_authorized":False}


def forward_hold_binding(journal, state, old, artifact, evidence, schema):
    """Classify only the reviewed forward-noop health-failure boundary.

    The historical snapshot is NOT a fresh backup of the stopped target.
    No approval, restart, journal mutation, or old-runtime resume is allowed.
    """
    need(isinstance(journal,str) and re.fullmatch(r"server-release-[A-Za-z0-9_]{8}",journal)
         and isinstance(state,dict),"Expected exact forward release journal")
    need(state.get("phase")=="SERVER_FORWARD_HOLD"
         and state.get("failed_phase")=="CANDIDATE_SMOKE"
         and state.get("failure_code")=="CANDIDATE_HEALTH"
         and state.get("old_runtime_resume_allowed") is False,
         "Unsupported forward HOLD boundary")
    for k in ("migration_applied","migration_reconciled"):
        need(type(state.get(k)) is int and state[k]==0,"Not a forward no-op release")
    need(state.get("live")==old["expected_revision"]==artifact["live"]
         and state.get("target")==artifact["target"] and state["live"]!=state["target"]
         and state.get("old_id")==old["expected_container"]
         and artifact["base_image"]==old["expected_image"]
         and state.get("image")==artifact["image"] and artifact["image"]!=artifact["base_image"]
         and all(isinstance(state[k],str) and cr.SHA.fullmatch(state[k]) for k in ("live","target"))
         and all(release_approval.hex_digest(state.get(k)) for k in ("old_id","new_id"))
         and state["old_id"]!=state["new_id"]
         and isinstance(state["image"],str) and state["image"].startswith("sha256:")
         and release_approval.hex_digest(state["image"][7:])
         and state.get("candidate")=="private-universe-next-"+journal
         and state.get("rollback")=="private-universe-old-"+journal,
         "Forward release identity changed")
    release_approval.receipt(state.get("approval"))
    e=offsite.evidence(offsite.json_bytes(evidence))
    stamp=release_approval.timestamp(state.get("captured_at"))
    expected_id="snap-"+stamp.strftime("%Y%m%dT%H%M%SZ")+"-"+e["encrypted_sha256"][:12]
    need(state.get("snapshot_id")==expected_id
         and e["revision"]==state["live"] and e["old_id"]==state["old_id"],
         "Historical capture does not bind the held release")
    digest=release_approval.digest(release_schema_probe.noop(schema))
    need(state.get("schema_plan_sha256")==digest,"Current target schema differs from held plan")
    return {"classification":"forward-noop-health-hold","journal":journal,
            "old_revision":state["live"],"target_revision":state["target"],
            "old_container":state["old_id"],"target_container":state["new_id"],
            "target_image":state["image"],"snapshot_id":expected_id,
            "schema_plan_sha256":digest,"old_runtime_resume_allowed":False,
            "fresh_current_recovery_required":True,"deploy_authorized":False}


def attest_held_runtime(m,state,old,artifact):
    retained=m.inspect(state["old_id"])
    target=m.inspect(state["new_id"])
    need(retained["Id"]==state["old_id"] and retained["Name"]=="/"+state["rollback"]
         and retained["Image"]==old["expected_image"]
         and m.rev(retained)==old["expected_revision"]
         and target["Id"]==state["new_id"] and target["Name"]=="/"+m.NAME
         and m.inspect(m.NAME)["Id"]==state["new_id"] and not m.running_apps(),
         "Held runtime identity or exclusivity changed")
    for row in (retained,target):
        need(row["State"]["Running"] is False and not row["State"].get("Restarting")
             and row["HostConfig"]["RestartPolicy"]=={"Name":"no","MaximumRetryCount":0},
             "Held runtime containment changed")
    need(retained["State"]["ExitCode"]==0,"Retained old runtime did not quiesce")
    normalized=copy.deepcopy(retained)
    normalized["HostConfig"]["RestartPolicy"]={"Name":"unless-stopped","MaximumRetryCount":0}
    need(capture_host.runtime_sha(normalized)==old["runtime_sha256"],
         "Retained runtime differs from protected prior config")
    ch.matching_config(m,retained,target,artifact["target"],artifact["image"],"no")
    m.deps()
    def observed(row):
        return {"runtime_sha256":capture_host.runtime_sha(row),
                "state":{k:row["State"].get(k) for k in
                         ("Running","Restarting","ExitCode","StartedAt","FinishedAt")}}
    return target,{"old":observed(retained),"target":observed(target)},retained


def describe_forward_hold(config_path):
    """Protected read-only review of the sole unresolved forward health HOLD."""
    c=config(config_path)
    old=capture_host.load_config(c["capture_config"])
    adapter,reader=capture_host.prepare(old)
    with cr.forward_recovery_lock(old["backup_root"],old["lock"],0):
        report,_=describe_forward_hold_locked(config_path,c,old,adapter,reader)
        return report


def describe_forward_hold_locked(config_path,c,old,adapter,reader):
    """Caller owns the existing release lock. Never acquire it a second time."""
    m=adapter.m
    root=old["backup_root"]
    pending=[]
    for d in sorted([*root.glob("server-release-*"),*root.glob("compatible-release-*")]):
        fd=offsite.dir_fd(d,0,0o077)
        try:
            raw=capture_point.journal_bytes(fd,"state.json",0)
        finally:
            os.close(fd)
        state=cr.effective_release_journal(d,raw)[0]
        if state.get("phase") not in {"ACCEPTED","ROLLED_BACK"}:
            pending.append((d,raw,state))
    need(len(pending)==1,"Expected one unresolved forward release")
    d,raw,state=pending[0]
    capture_point.check_prior_captures(root)
    artifact_raw=capture_host.protected_bytes(c["artifact"],16384)
    artifact=offsite.object_json(artifact_raw)
    need(state.get("phase")=="SERVER_FORWARD_HOLD"
         and state.get("old_runtime_resume_allowed") is False
         and isinstance(state.get("snapshot_id"),str) and offsite.ID.fullmatch(state["snapshot_id"]),
         "Unexpected held release")
    # Validate identities before any container inspection or schema probe.
    need(isinstance(artifact,dict) and state.get("old_id")==old["expected_container"]
         and release_approval.hex_digest(state.get("new_id"))
         and state["new_id"]!=state["old_id"]
         and state.get("target")==artifact.get("target") and state.get("image")==artifact.get("image"),
         "Held container binding changed")
    target,before,retained=attest_held_runtime(m,state,old,artifact)
    # The retained clean stop is the attested equivalent connection/mount
    # witness. Execute the exact target image, not the retained runtime.
    # Never normalize the failed target exit code or relax the probe gate.
    schema=release_schema_probe.read(m.run,retained,artifact["image"])
    sealed_raw,e=release_evidence.read_evidence(d/"sealed",0,0o077)
    result=forward_hold_binding(d.name,state,old,artifact,e,schema)
    ident=result["snapshot_id"]
    published_raw,_=release_evidence.read_evidence(old["export"]/ident,0,0o027)
    need(published_raw==sealed_raw,"Historical published evidence changed")
    ack=release_evidence.read_ack(old["acks"],ident,reader.pw_uid)
    need(ack is not None,"Historical signed ACK missing")
    proof=offsite.verify_receipt(old["export"],ident,ack,old["signers"],max_age=None,uid=0)
    need(proof["restore"]=={**{k:e[k] for k in offsite.BOUND},
                            "independent_restore":"operator-verified-pass"},
         "Historical proof mismatch")
    _,after,_=attest_held_runtime(m,state,old,artifact)
    fd=offsite.dir_fd(d,0,0o077)
    try:
        need(capture_point.journal_bytes(fd,"state.json",0)==raw,"Held journal changed")
    finally:
        os.close(fd)
    need(before==after and config(config_path)==c
         and capture_host.load_config(c["capture_config"])==old
         and capture_host.protected_bytes(c["artifact"],16384)==artifact_raw,
         "Held recovery inputs changed during review")
    protected_inputs=release_approval.digest({
        "server":hashlib.sha256(capture_host.protected_bytes(config_path,16384)).hexdigest(),
        "capture":hashlib.sha256(capture_host.protected_bytes(c["capture_config"],16384)).hexdigest(),
        "artifact":hashlib.sha256(artifact_raw).hexdigest()})
    return {**result,"original_state_sha256":hashlib.sha256(raw).hexdigest(),
            "target_state_sha256":release_approval.digest(before["target"]["state"]),
            "protected_inputs_sha256":protected_inputs,
            "target_runtime_sha256":before["target"]["runtime_sha256"],
            "historical_evidence_sha256":hashlib.sha256(sealed_raw).hexdigest(),
            "historical_ack_sha256":hashlib.sha256(ack).hexdigest(),
            "historical_restore_verified":True,"current_data_verified":False,
            "relay_identity_preflight_required":True},target


class ForwardCaptureHost:
    """Capture-only adapter for the existing forward recovery transaction.

    The helper and permit must be reviewed and provisioned separately on the
    protected host. No automatic helper upgrade, permission or resume path.
    """
    def __init__(self,config_path,c,old,adapter,reader,permit_path):
        self.config_path,self.c,self.old=config_path,c,old
        self.adapter,self.reader=adapter,reader
        self.permit_path=permit_path
        self.report=None
        self.target=None
        self.receipt=None

    def review_held(self):
        m=self.adapter.m
        need(callable(getattr(m,"snapshot_failed_target",None))
             and callable(getattr(m,"attest_failed_target_quiescent",None)),
             "Reviewed crash capture capability required")
        report,target=describe_forward_hold_locked(
            self.config_path,self.c,self.old,self.adapter,self.reader)
        binding=release_approval.forward_capture_binding({
            "policy":"server-forward-capture-v1",
            "held_review_sha256":release_approval.digest(report),
            "helper_sha256":self.old["helper_sha256"],
            "target_container":report["target_container"],"deploy_authorized":False})
        value=offsite.object_json(capture_host.protected_bytes(self.permit_path,16384))
        receipt=release_approval.validate_forward_capture(value,binding)
        need(self.receipt is None or self.receipt==receipt,"Capture permit changed")
        need(self.report is None or self.report==report,"Held capture context changed")
        self.report,self.target,self.receipt=copy.deepcopy(report),target,receipt
        return copy.deepcopy(report)

    def attest_target(self):
        self.review_held()
        return self.target

    def relay_preflight(self):
        target=self.attest_target()
        candidate_relay_preflight(self.adapter.m,target,self.report["target_image"])
        self.review_held()

    def snapshot_current(self,folder,stamp):
        report=self.review_held()
        return capture_host.failed_target_snapshot(
            self.adapter,report,self.attest_target,folder,stamp)

    def encrypt(self,folder,output):
        self.review_held()
        return self.adapter.encrypt(folder,output)


def prepare_forward_capture(config_path,permit_path):
    """Capture and independently restore the exact current stopped target.

    Separate protected capture permission only; never issue or consume an
    activation approval, start a runtime or terminalize the original HOLD.
    """
    c=config(config_path)
    old=capture_host.load_config(c["capture_config"])
    adapter,reader=capture_host.prepare(old)
    host=ForwardCaptureHost(config_path,c,old,adapter,reader,permit_path)
    def publish(source,captured_at):
        report=host.review_held()
        return release_evidence.publish_and_wait(source,old["export"],old["acks"],old["signers"],
            reader.pw_uid,reader.pw_gid,captured_at=captured_at,
            expected_revision=report["target_revision"],
            expected_container=report["target_container"],max_age=3600,wait_seconds=300)
    return cr.prepare_forward_recovery(host,old["backup_root"],old["lock"],
                                       publish_and_verify=publish)


# This is a fixed read-only program from the reviewed operator, not a
# user-supplied command. Recompute the optional entry-art mode without starting
# either application, since the original pre-start shell is no longer live.
ENTRY_ART_PROBE = """import {loadEntryArt} from './server/entry-art.mjs';
console.log(loadEntryArt() === null ? 'ENTRY_ART_OFF' : 'ENTRY_ART_ON')"""


def held_entry_art(m,row,image):
    need(row["Image"]==image and not row["State"]["Running"]
         and image.startswith("sha256:") and release_approval.hex_digest(image[7:]),
         "Exact stopped image required for entry-art probe")
    dest=Path("/app/private/entry")
    related=[v for v in row["Mounts"] if
        Path(v["Destination"])==dest or dest in Path(v["Destination"]).parents
        or Path(v["Destination"]) in dest.parents]
    args=["docker","run","--rm","--pull","never","--network","none",
          "--read-only","--cap-drop","ALL","--security-opt","no-new-privileges",
          "--pids-limit","32","--memory","134217728","--user","node",
          "--workdir","/app","--no-healthcheck","--entrypoint","node"]
    if related:
        need(len(related)==1 and related[0]["Destination"]==str(dest)
             and related[0]["Type"]=="bind" and related[0]["RW"] is False,
             "Unexpected entry-art mount")
        source=release_schema_probe.source_for(row["Mounts"],str(dest),directory=True)
        need(not any(x in str(source) for x in (",","\n","\r")),
             "Unexpected entry-art source")
        args.extend(("--mount","type=bind,src="+str(source)+",dst="+str(dest)+",readonly"))
    value=m.run(*args,image,"--input-type=module","-e",ENTRY_ART_PROBE,timeout=30)
    need(value in {"ENTRY_ART_ON","ENTRY_ART_OFF"},"Unverified entry-art mode")
    return value=="ENTRY_ART_ON"


class ForwardResumeHost(ForwardCaptureHost):
    """Reuse the reviewed exact-image smoke and containment implementation."""
    def __init__(self,*args):
        super().__init__(*args)
        self.runtime=None

    def relay_preflight(self):
        super().relay_preflight()
        report=self.review_held()
        m=self.adapter.m
        artifact=offsite.object_json(capture_host.protected_bytes(self.c["artifact"],16384))
        need(artifact["target"]==report["target_revision"]
             and artifact["image"]==report["target_image"]
             and artifact["live"]==report["old_revision"],
             "Held artifact identity changed")
        runtime=ch.Host(self.c,self.adapter,artifact)
        runtime.target=report["target_revision"]
        prior=m.inspect(report["old_container"])
        runtime.old_config=prior
        runtime.target_files=ch.assets(self.c["repo"],runtime.target)
        need({p:hashlib.sha256(raw).hexdigest() for p,raw in runtime.target_files.items()}
             ==artifact["assets"],"Held target public asset evidence changed")
        old_mode=held_entry_art(m,prior,prior["Image"])
        runtime.entry_art=held_entry_art(m,self.target,report["target_image"])
        need(old_mode==runtime.entry_art,"Held target entry-art mode changed")
        ch.proxy(m,self.c)
        need(self.review_held()==report,"Held context changed during resume preflight")
        self.runtime=runtime

    def exact_resume_id(self,new):
        need(self.runtime is not None and self.report is not None
             and new==self.report["target_container"]
             and new!=self.report["old_container"],
             "Exact held target required")

    def resume_exact(self,new):
        self.exact_resume_id(new)
        self.review_held()
        self.adapter.m.run("docker","start",new)

    def smoke(self,new,target):
        self.exact_resume_id(new)
        need(target==self.report["target_revision"],"Exact held revision required")
        self.runtime.smoke(new,target)

    def commit(self,new):
        self.exact_resume_id(new)
        self.runtime.commit(new)

    def hold_after_mutation(self,new,candidate,rollback):
        self.exact_resume_id(new)
        self.runtime.hold_after_mutation(new,candidate,rollback)


def activate_forward_capture(config_path,permit_path,approval_path):
    """Explicit, protected exact-target resume, never ordinary activation."""
    need(approval_path!=permit_path,"Separate recovery approval required")
    c=config(config_path)
    old=capture_host.load_config(c["capture_config"])
    adapter,reader=capture_host.prepare(old)
    host=ForwardResumeHost(config_path,c,old,adapter,reader,permit_path)
    def verify(source,captured_at):
        report=host.review_held()
        return release_evidence.verify_quiesced_capture(
            source,old["export"],old["acks"],old["signers"],reader.pw_uid,
            captured_at=captured_at,expected_revision=report["target_revision"],
            expected_container=report["target_container"],max_age=3600)
    def approval(binding):
        value=offsite.object_json(capture_host.protected_bytes(approval_path,16384))
        return release_approval.validate_forward_recovery(value,binding)
    return cr.activate_forward_recovery(host,old["backup_root"],old["lock"],
                                        verify_recovery=verify,approval_check=approval)


def review_forward_reconciliation_locked(config_path,c,old,adapter,reader,uid=0):
    """Observe the already-running successor; do not capture or restart it."""
    root=old["backup_root"]
    pending=[];consumed=set()
    for folder in sorted([*root.glob("server-release-*"),*root.glob("compatible-release-*")]):
        raw=capture_host.protected_bytes(folder/"state.json",offsite.MAX_META)
        state,_,extra,_=cr.effective_release_journal(folder,raw,uid)
        consumed.update(extra)
        if "approval" in state:
            consumed.add(release_approval.receipt(state["approval"])["nonce"])
        if state.get("phase") not in {"ACCEPTED","ROLLED_BACK"}:
            pending.append((folder,raw))
    need(len(pending)==1,"Expected one unresolved forward release")
    folder,raw=pending[0]
    work=folder/"forward-recovery"
    resume_raw=capture_host.protected_bytes(work/"state.json",offsite.MAX_META)
    original,resume,nonces=cr.verified_forward_resume(folder,raw,resume_raw)
    resume_nonce=release_approval.receipt(resume["approval"])["nonce"]
    need(resume_nonce not in consumed,"Resume approval already consumed by another release")
    consumed.update(nonces)
    capture_point.check_prior_captures(root,uid)
    report,proof=resume["review"],resume["proof"]
    need(report["old_container"]==old["expected_container"]
         and report["old_revision"]==old["expected_revision"]
         and original["candidate"]=="private-universe-next-"+folder.name
         and original["rollback"]=="private-universe-old-"+folder.name,
         "Original protected predecessor changed")
    artifact_raw=capture_host.protected_bytes(c["artifact"],16384)
    artifact=offsite.object_json(artifact_raw)
    inputs=release_approval.digest({
        "server":hashlib.sha256(capture_host.protected_bytes(config_path,16384)).hexdigest(),
        "capture":hashlib.sha256(capture_host.protected_bytes(c["capture_config"],16384)).hexdigest(),
        "artifact":hashlib.sha256(artifact_raw).hexdigest()})
    need(inputs==report["protected_inputs_sha256"]
         and artifact["live"]==report["old_revision"]
         and artifact["base_image"]==old["expected_image"]
         and artifact["target"]==report["target_revision"]
         and artifact["image"]==report["target_image"],
         "Protected forward recovery inputs changed")
    # Audit the exact proof that authorized the already completed resume.
    # This never permits a start or a new release, even if the proof is recent.
    cr.historical_forward_recovery_proof(work/"sealed",resume["captured_at"],report,proof,uid)
    historical_raw,historical=release_evidence.read_evidence(folder/"sealed",uid,0o077)
    need(hashlib.sha256(historical_raw).hexdigest()==report["historical_evidence_sha256"]
         and historical["revision"]==report["old_revision"]
         and historical["old_id"]==report["old_container"],"Original recovery evidence changed")
    def signed(ident,sealed_raw,expected):
        published,_=release_evidence.read_evidence(old["export"]/ident,uid,0o027)
        need(published==sealed_raw,"Published recovery evidence changed")
        ack=release_evidence.read_ack(old["acks"],ident,reader.pw_uid)
        need(ack is not None,"Independent signed receipt missing")
        result=offsite.verify_receipt(old["export"],ident,ack,old["signers"],max_age=None,uid=uid)
        need(result["restore"]=={**{k:expected[k] for k in offsite.BOUND},
                                "independent_restore":"operator-verified-pass"},
             "Independent historical restore mismatch")
        return ack,result
    historical_ack,_=signed(report["snapshot_id"],historical_raw,historical)
    need(hashlib.sha256(historical_ack).hexdigest()==report["historical_ack_sha256"],
         "Original independent receipt changed")
    sealed_raw,sealed=release_evidence.read_evidence(work/"sealed",uid,0o077)
    _,verified=signed(proof["snapshot_id"],sealed_raw,sealed)
    need(proof["verified_at"]==verified["verified_at"] and proof["restore"]==verified["restore"],
         "Verified resume proof changed")
    m=adapter.m
    def observe():
        prior=m.inspect(report["old_container"]);current=m.inspect(m.NAME)
        need(prior["Id"]==report["old_container"] and prior["Image"]==old["expected_image"]
             and m.rev(prior)==old["expected_revision"] and prior["Name"]=="/"+original["rollback"]
             and prior["State"]["Running"] is False and not prior["State"].get("Restarting")
             and prior["State"]["ExitCode"]==0
             and prior["HostConfig"]["RestartPolicy"]=={"Name":"no","MaximumRetryCount":0}
             and current["Id"]==report["target_container"] and current["Name"]=="/"+m.NAME
             and current["State"]["Running"] is True and not current["State"].get("Restarting")
             and m.running_apps()=={current["Id"]},"Forward successor identity changed")
        normalized=copy.deepcopy(prior)
        normalized["HostConfig"]["RestartPolicy"]={"Name":"unless-stopped","MaximumRetryCount":0}
        need(capture_host.runtime_sha(normalized)==old["runtime_sha256"],
             "Retained predecessor configuration changed")
        ch.matching_config(m,normalized,current,report["target_revision"],report["target_image"],"unless-stopped")
        normalized_current=copy.deepcopy(current)
        normalized_current["HostConfig"]["RestartPolicy"]={"Name":"no","MaximumRetryCount":0}
        need(capture_host.runtime_sha(normalized_current)==report["target_runtime_sha256"],
             "Resumed runtime differs from the verified held target")
        return prior,current,capture_host.runtime_sha(current)
    prior,current,runtime_sha=observe()
    runtime=ch.Host(c,adapter,artifact)
    runtime.target=report["target_revision"]
    runtime.old_config=prior
    runtime.target_files=ch.assets(c["repo"],runtime.target)
    need({p:hashlib.sha256(v).hexdigest() for p,v in runtime.target_files.items()}==artifact["assets"],
         "Resumed asset evidence changed")
    runtime.entry_art=held_entry_art(m,prior,prior["Image"])
    runtime.smoke(current["Id"],runtime.target)
    need(observe()[2]==runtime_sha and config(config_path)==c
         and capture_host.load_config(c["capture_config"])==old
         and capture_host.protected_bytes(c["artifact"],16384)==artifact_raw
         and capture_host.protected_bytes(folder/"state.json",offsite.MAX_META)==raw
         and capture_host.protected_bytes(work/"state.json",offsite.MAX_META)==resume_raw,
         "Reconciliation context changed")
    binding=cr.forward_reconciliation_binding(folder,raw,resume_raw,runtime_sha)
    return folder,raw,resume_raw,binding,consumed


def reconcile_forward_resume(config_path,approval_path=None,*,uid=0):
    c=config(config_path);path=c["capture_config"];old=capture_host.load_config(path)
    adapter,reader=capture_host.prepare(old)
    with cr.forward_recovery_lock(old["backup_root"],old["lock"],uid):
        need(config(config_path)==c and capture_host.load_config(path)==old,
             "Protected reconciliation configuration changed")
        review=review_forward_reconciliation_locked(config_path,c,old,adapter,reader,uid)
        folder,raw,resume_raw,binding,consumed=review
        if approval_path is None:
            return binding
        def approve():
            return release_approval.validate_forward_reconciliation(
                offsite.object_json(capture_host.protected_bytes(approval_path,16384)),binding)
        approved=approve()
        need(approved["nonce"] not in consumed,"Reconciliation approval already consumed")
        need(review_forward_reconciliation_locked(config_path,c,old,adapter,reader,uid)==review
             and approve()==approved,"Reconciliation approval or evidence changed")
        marker=folder/"forward-recovery"/cr.FORWARD_RECONCILED
        need(not marker.exists() and not marker.is_symlink(),"Existing reconciliation receipt")
        receipt={"format":1,"kind":"forward-recovery-reconciled","binding":binding,
                 "approval":approved,"completed_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
                 "client_acceptance":"PENDING","deploy_authorized":False}
        capture_point.durable_json(marker,receipt)
        state,_,_,_=cr.effective_release_journal(folder,raw,uid)
        need(state["phase"]=="ACCEPTED","Reconciliation publication failed")
        # If interrupted after the durable terminal receipt, the existing
        # server-refresh-capture path completes this idempotently; never
        # replay the original resume or replace its approval.
        updated,_,_=refresh_capture_locked(path,old,adapter,uid=uid)
        need(updated["expected_container"]==binding["target_container"]
             and updated["runtime_sha256"]==binding["runtime_sha256"],
             "Capture identity not advanced")
        return {"format":1,"kind":"forward-recovery-reconciled","technical_switch":"PASS",
                "capture_identity_refreshed":True,"revision":updated["expected_revision"],
                "container":updated["expected_container"],"snapshot_id":binding["snapshot_id"],
                "client_acceptance":"PENDING","deploy_authorized":False}


# Read-only local projection. Never an authorization input.
DELIVERY_STATUS_PATH=Path("/run/velour-delivery-status.json")
DELIVERY_STATUS_VALUES=frozenset({"IDLE","NOT_REQUIRED","UI_RECOVERY_REQUIRED",
    "UI_POLICY_REVIEW_REQUIRED","UI_RECENT_POLICY_CONFIGURED",
    "APPROVAL_REQUIRED","REHEARSAL_REQUIRED","TECHNICAL_SWITCH_PASS"})
DELIVERY_STATUS_KINDS=frozenset({"server-delivery-idle","server-delivery-noop",
    "server-delivery-ui-prepared","compatible-ui-delivery","server-delivery"})


def delivery_status(result=None, *, failure=None, now=None):
    """Project only fixed non-secret metadata; never expose raw protected inputs."""
    stamp=offsite.utc() if now is None else now
    view={"format":1,"kind":"delivery-status",
          "observed_at":stamp.strftime("%Y-%m-%dT%H:%M:%SZ"),
          "status":"RUNNING","deploy_authorized":False}
    release_approval.timestamp(view["observed_at"])
    if failure is not None:
        need(result is None and failure in cr.HOLD_CODES,"Invalid status failure")
        return {**view,"status":"HOLD","failure_code":failure}
    if result is None:
        return view
    need(isinstance(result,dict) and result.get("kind") in DELIVERY_STATUS_KINDS
         and result.get("deploy_authorized") is False,"Unexpected delivery status")
    status=result.get("status")
    if result["kind"]=="server-delivery-noop":
        need(result.get("technical_switch")=="NOT_REQUIRED","Invalid no-op result")
        status="NOT_REQUIRED"
    need(status in DELIVERY_STATUS_VALUES,"Unknown delivery status")
    view["status"]=status
    for field in ("live","target","revision"):
        if field in result:
            value=result[field]
            need(isinstance(value,str) and cr.SHA.fullmatch(value),"Invalid status revision")
            view[field]=value
    for field in ("ci_run","ci_attempt"):
        if field in result:
            value=result[field]
            need(type(value) is int and value>0,"Invalid status CI identity")
            view[field]=value
    if "image" in result:
        image=result["image"]
        need(isinstance(image,str) and image.startswith("sha256:")
             and cr.DIGEST.fullmatch(image[7:]),"Invalid status image")
        view["image"]=image
    switch=result.get("technical_switch")
    need(switch in ("NOT_REQUIRED","NOT_STARTED","PASS"),"Invalid switch status")
    view["technical_switch"]=switch
    if "checkpoint_refresh" in result:
        need(result["checkpoint_refresh"] in ("VERIFIED","NOT_DUE","DEFERRED")
             and status in ("IDLE","NOT_REQUIRED"),"Invalid periodic recovery status")
        view["checkpoint_refresh"]=result["checkpoint_refresh"]
    if status=="TECHNICAL_SWITCH_PASS":
        need(switch=="PASS" and "revision" in view
             and result.get("client_acceptance")=="PENDING","Invalid switch receipt")
        view["client_acceptance"]="PENDING"
    if status=="APPROVAL_REQUIRED":
        binding=release_approval.binding(result.get("approval_binding"))
        need(all(view.get(k)==binding[k] for k in ("live","target","image","ci_run")),
             "Status approval identity differs")
        view["approval_binding_sha256"]=release_approval.digest(binding)
        view["policy"]=binding["policy"]
    return view


def write_delivery_status(view, path=DELIVERY_STATUS_PATH, *, uid=0):
    """Fixed root-owned advisory file; never follow or overwrite a symlink."""
    need(os.geteuid()==uid,"Root required for status publication")
    release_evidence.protected_ancestors(path)
    if path.exists() or path.is_symlink():
        s=path.lstat()
        need(stat.S_ISREG(s.st_mode) and s.st_uid==uid and s.st_nlink==1
             and stat.S_IMODE(s.st_mode)==0o644,"Unprotected delivery status")
    raw=offsite.json_bytes(view)
    need(0<len(raw)<=4096,"Oversized delivery status")
    fd,name=tempfile.mkstemp(prefix=".velour-delivery-status-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as file:
            file.write(raw)
            file.flush()
            os.fchmod(file.fileno(),0o644)
            os.fsync(file.fileno())
        os.replace(name,path)
        offsite.sync_dir(path.parent)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def publish_delivery_status(result=None, *, failure=None):
    # A status publication failure must not change the transaction outcome.
    try:
        write_delivery_status(delivery_status(result,failure=failure))
    except Exception:
        print("DELIVERY_STATUS_UNAVAILABLE",file=sys.stderr)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config",type=Path,required=True)
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--describe-approval",action="store_true")
    mode.add_argument("--describe-forward-hold",action="store_true")
    mode.add_argument("--describe-forward-reconciliation",action="store_true")
    mode.add_argument("--reconcile-forward-recovery",type=Path,metavar="PROTECTED_RECONCILIATION_APPROVAL")
    mode.add_argument("--prepare-forward-recovery",type=Path,metavar="PROTECTED_CAPTURE_PERMIT")
    mode.add_argument("--activate-forward-recovery",type=Path,metavar="PROTECTED_RECOVERY_APPROVAL")
    mode.add_argument("--approval-file",type=Path)
    parser.add_argument("--forward-capture-permit",type=Path)
    mode.add_argument("--describe-reuse",type=Path,metavar="ORIGINAL_CI")
    mode.add_argument("--prepare-next",type=Path,metavar="PROTECTED_CI")
    mode.add_argument("--prepare-auto",action="store_true")
    mode.add_argument("--deliver-main",type=Path,metavar="PROTECTED_SERVER_APPROVAL")
    mode.add_argument("--refresh-capture",action="store_true")
    mode.add_argument("--reconcile-prepared",type=Path,metavar="PROTECTED_RECOVERY")
    parser.add_argument("--reconcile-ci",type=Path)
    args=parser.parse_args()
    os.umask(0o077)
    try:
        need(os.geteuid()==0,"Root required")
        os.environ["PATH"]="/usr/sbin:/usr/bin:/sbin:/bin"
        def interrupted(*_):raise cr.ReleaseHold("RELEASE_INTERRUPTED")
        for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
            signal.signal(sig,interrupted)
        need((args.reconcile_prepared is None)==(args.reconcile_ci is None),
             "Separate protected reconciliation inputs required")
        need((args.activate_forward_recovery is None)==(args.forward_capture_permit is None),
             "Separate protected forward activation inputs required")
        if args.activate_forward_recovery is not None:
            print(json.dumps(activate_forward_capture(args.config,args.forward_capture_permit,
                                                     args.activate_forward_recovery),sort_keys=True))
        elif args.describe_forward_reconciliation or args.reconcile_forward_recovery is not None:
            print(json.dumps(reconcile_forward_resume(args.config,args.reconcile_forward_recovery),sort_keys=True))
        elif args.reconcile_prepared is not None:
            print(json.dumps(reconcile_prepared_request(args.config,args.reconcile_ci,args.reconcile_prepared),sort_keys=True))
        elif args.refresh_capture:
            print(json.dumps(refresh_accepted_capture(args.config),sort_keys=True))
        elif args.deliver_main is not None:
            publish_delivery_status()
            result=deliver_main(args.config,args.deliver_main)
            publish_delivery_status(result)
            print(json.dumps(result,sort_keys=True))
        elif args.prepare_auto:
            print(json.dumps(prepare_next_request(args.config,automatic=True),sort_keys=True))
        elif args.prepare_next is not None:
            print(json.dumps(prepare_next_request(args.config,args.prepare_next),sort_keys=True))
        elif args.prepare_forward_recovery is not None:
            print(json.dumps(prepare_forward_capture(args.config,args.prepare_forward_recovery),sort_keys=True))
        elif args.describe_forward_hold:
            print(json.dumps(describe_forward_hold(args.config),sort_keys=True))
        elif args.describe_approval:
            print(json.dumps(describe(args.config),sort_keys=True))
        elif args.describe_reuse is not None:
            print(json.dumps(describe_reuse(args.config,args.describe_reuse),sort_keys=True))
        else:
            result=activate(args.config,args.approval_file)
            print("SERVER_TECHNICAL_SWITCH_PASS",result["revision"],result["snapshot_id"],
                  "CLIENT_ACCEPTANCE_PENDING")
            if result.get("recovery_mode")=="local-verified-encrypted-queue":
                print("FRESH_RECOVERY_QUEUED_NOT_INDEPENDENTLY_RESTORED",
                      result["snapshot_id"],"PRIOR_RESTORED",result["recent_snapshot_id"])
        return 0
    except Exception as exc:
        if args.deliver_main is not None and os.geteuid()==0:
            publish_delivery_status(failure=cr.failure_code(exc))
        print("SERVER_RELEASE_HOLD",cr.failure_code(exc),
              "; inspect protected journal and exact live health",file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
