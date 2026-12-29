"""Protected server-release evidence adapter. No installation or approval issuance.

Only the separately reviewed high-risk route can use this adapter. An exact
signed rehearsal is mandatory, in addition to the fresh independently
restored recovery point acquired by the enclosing release transaction.
"""
import base64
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
    from . import compatible_host as ch, capture_host, compatible_release as cr, offsite, release_gate, release_approval, release_evidence, migration_intent, release_schema_probe
else:
    import compatible_host as ch
    import capture_host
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
NOOP_CHECKS=frozenset({"exact-images","isolated-restore","old-runtime-baseline",
    "paired-noop-schema","target-runtime","prewrite-rollback","postwrite-rollback",
    "postwrite-authorization","native-media-and-relay-integrity","authorization-and-ai-off"})


def rehearsal_policy(report):
    return NOOP_POLICY if report["expected_plan"]["decision"]=="no-op" else SERVER_POLICY

CATALOG_PROGRAM="""import {verifyMigrationCatalog} from './server/postgres-migration-catalog.mjs';
console.log(JSON.stringify(verifyMigrationCatalog().map(({id,checksum,kind,scope,before,after})=>
  ({id,checksum,kind,scope,before,after}))))"""

CHECKS=frozenset({"exact-images","isolated-restore","old-runtime-baseline",
    "ordered-migration","target-runtime","prewrite-rollback","postwrite-hold",
    "native-media-and-relay-integrity","authorization-and-ai-off"})


def config(path):
    value=offsite.object_json(capture_host.protected_bytes(path,16384))
    need(isinstance(value,dict) and set(value) in (FIELDS,FIELDS|{"original_ci"}),
         "Invalid server release configuration")
    for k in (*PATHS, *(("original_ci",) if "original_ci" in value else ())):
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
    namespace=NOOP_NAMESPACE if noop else REHEARSAL_NAMESPACE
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
         and report["checks"]=={k:"PASS" for k in (NOOP_CHECKS if noop else CHECKS)}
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
        return super().preflight(live,target,old_id,image)

    def server_evidence(self):
        return self.evidence()

    def schema_plan(self):
        if rehearsal_policy(self.rehearsal)==NOOP_POLICY:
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
    need(expected["artifact_sha256"]==release_approval.digest(artifact)
         and expected["ci_sha256"]==ci_sha
         and expected["compatibility_sha256"]==release_approval.digest(report)
         and context=={**expected,"policy":rehearsal_policy(report),"migration_plan":report["expected_plan"],
                       "expected_counts":report["expected_counts"]},
         "Exact protected migration context required")
    def normalize(v):
        return {k:str(x) if isinstance(x,Path) else x for k,x in v.items()}
    return release_approval.binding({"live":artifact["live"],"target":artifact["target"],
        "old_id":old["expected_container"],"image":artifact["image"],"ci_run":c["ci_run"],
        "ci_sha256":ci_sha,"artifact_sha256":release_approval.digest(artifact),
        "plan_sha256":release_approval.digest(context),"config_sha256":release_approval.digest(normalize(c)),
        "capture_config_sha256":release_approval.digest(normalize(old)),"policy":rehearsal_policy(report)})


def prepare(config_path):
    c=config(config_path)
    old=capture_host.load_config(c["capture_config"])
    adapter,reader=capture_host.prepare(old)
    plan,_,_,_,artifact,reuse=release_inputs(c,old)
    report=verify_rehearsal(capture_host.protected_bytes(c["rehearsal"],16384),old["signers"],
                            rehearsal_binding(old,artifact,plan))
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


def describe(config_path):
    c,old,host,_=prepare(config_path)
    observed=host.server_preflight(host.plan["live"],host.target,host.old_id,host.image)
    context={**observed,"policy":rehearsal_policy(host.rehearsal),"migration_plan":host.rehearsal["expected_plan"],
             "expected_counts":host.rehearsal["expected_counts"]}
    return exact_binding(config_path,c,old,host.artifact,host.rehearsal,context)


def activate(config_path,approval_path):
    """Internal protected entry: no legacy approval shortcut or fallback."""
    c,old,host,reader=prepare(config_path)
    def approval(context):
        return ch.approval_from_file(approval_path,exact_binding(config_path,c,old,host.artifact,host.rehearsal,context))
    def publish(source,captured_at):
        return release_evidence.publish_and_wait(source,old["export"],old["acks"],old["signers"],
            reader.pw_uid,reader.pw_gid,captured_at=captured_at,expected_revision=host.plan["live"],
            expected_container=host.old_id,max_age=3600,wait_seconds=300)
    def verify(source,captured_at):
        return release_evidence.verify_quiesced_capture(source,old["export"],old["acks"],old["signers"],
            reader.pw_uid,captured_at=captured_at,expected_revision=host.plan["live"],
            expected_container=host.old_id,max_age=3600)
    release=(cr.locked_server_noop_release if rehearsal_policy(host.rehearsal)==NOOP_POLICY
             else cr.locked_server_release)
    return release(host,old["backup_root"],old["lock"],
        live=host.plan["live"],target=host.target,old_id=host.old_id,expected_image=host.image,
        approve_target=host.target,expected_plan=host.rehearsal["expected_plan"],
        expected_counts=tuple(host.rehearsal["expected_counts"]),publish_and_verify=publish,
        verify_recovery=verify,approval_check=approval)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config",type=Path,required=True)
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--describe-approval",action="store_true")
    mode.add_argument("--approval-file",type=Path)
    mode.add_argument("--describe-reuse",type=Path,metavar="ORIGINAL_CI")
    args=parser.parse_args()
    os.umask(0o077)
    try:
        need(os.geteuid()==0,"Root required")
        os.environ["PATH"]="/usr/sbin:/usr/bin:/sbin:/bin"
        def interrupted(*_):raise cr.ReleaseHold("RELEASE_INTERRUPTED")
        for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
            signal.signal(sig,interrupted)
        if args.describe_approval:
            print(json.dumps(describe(args.config),sort_keys=True))
        elif args.describe_reuse is not None:
            print(json.dumps(describe_reuse(args.config,args.describe_reuse),sort_keys=True))
        else:
            result=activate(args.config,args.approval_file)
            print("SERVER_TECHNICAL_SWITCH_PASS",result["revision"],result["snapshot_id"],
                  "CLIENT_ACCEPTANCE_PENDING")
        return 0
    except Exception as exc:
        print("SERVER_RELEASE_HOLD",cr.failure_code(exc),
              "; inspect protected journal and exact live health",file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
