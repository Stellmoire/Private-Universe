"""Root-only compatible UI release host adapter.

Image preparation and approved activation are separate actions. No CI workflow
contacts a real host; the operator supplies exact, protected CI attestation.
All runtime operations use previously reviewed pinned local helpers.
"""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time

if __package__:
    from . import capture_host, capture_point, compatible_release as cr, offsite, release_evidence, release_approval, release_schema_probe, release_gate
else:
    import capture_host
    import capture_point
    import compatible_release as cr
    import offsite
    import release_evidence
    import release_approval
    import release_schema_probe
    import release_gate

need=offsite.need
REPO="Stellmoire/Private-Universe"
URL="https://github.com/"+REPO+".git"
PATHS=("capture_config","repo","ci_attestation","artifact")
FIELDS={*PATHS,"target","ci_run","proxy_sha256"}
CI_FIELDS={"ci_proof","ci_proof_sha256","ci_attempt"}
ASSETS=tuple(sorted(cr.ASSETS))


def protected_dir(path):
    release_evidence.protected_ancestors(path)
    s=path.lstat()
    need(stat.S_ISDIR(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,
         "Untrusted release directory")


def recent_config(r):
    need(isinstance(r,dict) and set(r) in ({"anchor","capture_name"},{"anchor","capture_name","continuity"},
         {"anchor","capture_name","continuity","checkpoint_sha256"})
         and ("continuity" not in r or r["continuity"] is True)
         and ("checkpoint_sha256" not in r or release_approval.hex_digest(r["checkpoint_sha256"]))
         and isinstance(r["anchor"],str) and str(Path(r["anchor"]))==r["anchor"]
         and isinstance(r["capture_name"],str) and re.fullmatch(r"offsite-capture-[A-Za-z0-9_]{8}",r["capture_name"]),
         "Exact protected recent configuration required")
    release_evidence.protected_ancestors(Path(r["anchor"]))
    if "continuity" in r:
        need(Path(r["anchor"]).name=="recent-ui-anchor.json","Fixed continuity anchor required")
    return r


def config(path):
    c=offsite.object_json(capture_host.protected_bytes(path,16384))
    need(isinstance(c,dict) and set(c) in (FIELDS,FIELDS|{"review"},FIELDS|{"recent"},
         FIELDS|CI_FIELDS,FIELDS|CI_FIELDS|{"recent"}), "Invalid compatible release config")
    if CI_FIELDS<=set(c):
        need(type(c["ci_attempt"]) is int and c["ci_attempt"]>0
             and release_approval.hex_digest(c["ci_proof_sha256"]), "Invalid CI attempt binding")
    if "review" in c:
        c["review"]=cr.review_identity(c["review"])
    if "recent" in c:
        recent_config(c["recent"])
    for k in (*PATHS, *(("ci_proof",) if "ci_proof" in c else ())):
        need(isinstance(c[k],str),"Invalid release path")
        p=Path(c[k])
        need(str(p)==c[k] and p.is_absolute(),"Canonical absolute release path required")
        release_evidence.protected_ancestors(p)
        c[k]=p
    need(isinstance(c["target"],str) and cr.SHA.fullmatch(c["target"])
         and type(c["ci_run"]) is int and c["ci_run"]>0
         and isinstance(c["proxy_sha256"],str) and cr.DIGEST.fullmatch(c["proxy_sha256"]),
         "Exact target, CI and proxy required")
    protected_dir(c["repo"])
    protected_dir(c["repo"]/".git")
    protected_dir(c["artifact"].parent)
    return c


def command(*args,timeout=60):
    return subprocess.check_output([str(x) for x in args],stderr=subprocess.DEVNULL,
                                   timeout=timeout)


def git(repo,*args):
    return command("git","-C",repo,*args)


def assets(repo,target):
    files={}
    for path in ASSETS:
        ls=git(repo,"ls-tree",target,"--",path).decode().strip()
        meta,name=ls.split("\t",1)
        mode,kind,_=meta.split()
        need(name==path and mode=="100644" and kind=="blob","Unexpected public asset type")
        raw=git(repo,"show",target+":"+path)
        need(0<len(raw)<=8*1024**2,"Invalid public asset size")
        files[path]=raw
    return files


@contextmanager
def stage(code):
    """Expose only fixed, non-sensitive failure codes."""
    try:
        yield
    except cr.ReleaseHold:
        raise
    except Exception:
        raise cr.ReleaseHold(code) from None


@contextmanager
def timeout_stage(code):
    """Distinguish timeouts without persisting command arguments or private values."""
    try:
        yield
    except (TimeoutError, subprocess.TimeoutExpired):
        raise cr.ReleaseHold(code) from None


def rendered_shell(files, entry_art):
    """Reproduce the unchanged server/app.mjs public shell transformation.

    Hash the exact expected bytes, never accept normalized arbitrary HTML.
    The immutable image itself is still checked against the raw Git blobs.
    """
    need(set(files)==set(ASSETS) and type(entry_art) is bool,
         "Invalid shell input")
    html=files["public/index.html"].decode("utf-8","strict")
    if entry_art:
        html=html.replace("<body>","<body data-entry-art>",1)
    def version(match):
        attr,path=match.groups()
        digest=hashlib.sha256(files["public"+path]).hexdigest()
        return attr+'="'+path+'?v='+digest+'"'
    html=re.sub(r'(href|src)="(/(?:style\.css|app\.js|entry-art\.js))"',
                version,html)
    return html.encode("utf-8")


def verify_shell(m,files,entry_art=None):
    """Determine old entry-art mode from exact trusted HTML, preserve it."""
    for p,raw in files.items():
        if p!="public/index.html":
            need(m.http_get("/"+Path(p).name,200,True)==raw,
                 "Public static asset mismatch")
    actual=m.http_get("/",200,True)
    if entry_art is None:
        matches=[mode for mode in (False,True)
                 if actual==rendered_shell(files,mode)]
        need(len(matches)==1,"Old shell does not match exactly one trusted mode")
        return matches[0]
    need(actual==rendered_shell(files,entry_art),"Rendered HTML mismatch")
    return entry_art


def remote_main(c):
    # Retry only unavailable transport, never an actual different ref. The
    # bounded aggregate network budget remains about 30 seconds.
    for attempt in range(2):
        try:
            remote=command("git","ls-remote","--exit-code",URL,
                           "refs/heads/main",timeout=14)
        except (subprocess.SubprocessError,OSError):
            if attempt==0:
                time.sleep(1)
                continue
            raise cr.ReleaseHold("REMOTE_MAIN_UNAVAILABLE") from None
        if remote.decode().strip()!=c["target"]+"\trefs/heads/main":
            raise cr.ReleaseHold("REMOTE_MAIN_MISMATCH")
        return
    raise cr.ReleaseHold("REMOTE_MAIN_UNAVAILABLE")


def exact_ci(c):
    raw=capture_host.protected_bytes(c["ci_attestation"],16384)
    a=offsite.object_json(raw)
    need(a=={"repository":REPO,"revision":c["target"],"run_id":c["ci_run"],
             "event":"push","status":"completed","conclusion":"success"},
         "Protected exact-main CI attestation mismatch")
    # Read-only remote query; no checkout, credential transfer, or automatic
    # installation of whatever revision a remote responds with.
    remote_main(c)
    return hashlib.sha256(raw).hexdigest()


def remote_review_refs(review,target):
    # Like exact main, retry only an unavailable transport. Git exit 2
    # means no matching ref; successful but different refs also fail now.
    prefix="refs/pull/"+str(review["pr"])
    expected={target+"\t"+prefix+"/head",review["merge"]+"\t"+prefix+"/merge"}
    for attempt in range(2):
        try:
            raw=command("git","ls-remote","--exit-code",URL,
                        prefix+"/head",prefix+"/merge",timeout=14)
        except (subprocess.SubprocessError,OSError) as exc:
            if isinstance(exc,subprocess.CalledProcessError) and exc.returncode==2:
                raise cr.ReleaseHold("REMOTE_REVIEW_MISMATCH") from None
            if attempt==0:
                time.sleep(1)
                continue
            raise cr.ReleaseHold("REMOTE_REVIEW_UNAVAILABLE") from None
        refs=raw.decode().splitlines()
        if len(refs)!=2 or set(refs)!=expected:
            raise cr.ReleaseHold("REMOTE_REVIEW_MISMATCH")
        return


def reviewed_ci(c,live):
    plan=cr.reviewed_ui_plan(c["repo"],live,c["target"],c["review"])
    review=plan["review_ui"]
    raw=capture_host.protected_bytes(c["ci_attestation"],16384)
    a=offsite.object_json(raw)
    need(a=={
        "review":{"repository":REPO,"revision":c["target"],"run_id":c["ci_run"],
            "event":"pull_request","status":"completed","conclusion":"success",
            "pr":review["pr"],"base":live,"merge":review["merge"],"tree":review["tree"],
            "workflow_id":review["workflow_id"],"workflow_blob":review["workflow_blob"]},
        "main":{"repository":REPO,"revision":review["main"],"run_id":review["main_ci_run"],
            "event":"push","status":"completed","conclusion":"success"}},
        "Protected exact reviewed UI and main CI required")
    # Only GitHub's fixed PR refs and the exact reviewed main; no arbitrary
    # branch or checkout supplied by a caller.
    remote_review_refs(review,c["target"])
    remote_main({"target":review["main"]})
    return plan,hashlib.sha256(raw).hexdigest()


def ci_and_main(c,live):
    if "review" in c:
        return reviewed_ci(c,live)
    ci_sha=exact_ci(c)
    if CI_FIELDS<=set(c):
        if __package__:
            from . import release_ci_host
        else:
            import release_ci_host
        release_ci_host.verify_current(c,live)
    return cr.compatible_plan(c["repo"],live,c["target"]),ci_sha


def describe_delivery(config_path):
    """Classify the actual live-to-main delta before touching an app artifact."""
    c=config(config_path)
    need("review" not in c,"Review UI uses its own exact approval description")
    old=capture_host.load_config(c["capture_config"])
    adapter,_=capture_host.prepare(old)
    adapter.attest(old["expected_revision"],old["expected_container"],running=True)
    ci_sha=exact_ci(c)
    plan=release_gate.plan(str(c["repo"]),old["expected_revision"],c["target"])
    need(config(config_path)==c and capture_host.load_config(c["capture_config"])==old
         and exact_ci(c)==ci_sha
         and release_gate.plan(str(c["repo"]),old["expected_revision"],c["target"])==plan,
         "Delivery inputs changed")
    adapter.attest(old["expected_revision"],old["expected_container"],running=True)
    return {"format":1,"kind":"delivery-plan","live":plan["live"],"target":plan["target"],
        "old_id":old["expected_container"],"ci_run":c["ci_run"],"ci_sha256":ci_sha,
        "delivery":plan["delivery"],"delivery_scope":plan["delivery_scope"],
        "required":plan["required"],"deploy_authorized":False}


def image_inspect(m,ident):
    rows=json.loads(m.run("docker","image","inspect",ident))
    need(isinstance(rows,list) and len(rows)==1,"Unexpected image inspection")
    return rows[0]


def validate_image(m,base,ident,target,hashes):
    old,new=image_inspect(m,base),image_inspect(m,ident)
    need(old["Id"]==base and new["Id"]==ident and ident!=base,"Image identity changed")
    a,b=old["RootFS"]["Layers"],new["RootFS"]["Layers"]
    need(len(b)==len(a)+1 and b[:-1]==a,"Candidate not a single reviewed overlay")
    oc,nc=dict(old["Config"]),dict(new["Config"])
    ol=oc.pop("Labels",{}) or {};nl=nc.pop("Labels",{}) or {}
    need(oc==nc and nl=={**ol,"org.opencontainers.image.revision":target},
         "Candidate image config changed")
    paths=["/app/"+p for p in ASSETS]
    checks=m.run("docker","run","--rm","--network","none","--read-only",
                 "--cap-drop","ALL","--security-opt","no-new-privileges",
                 "--entrypoint","sha256sum",ident,*paths,timeout=60)
    observed={p:h for h,p in (line.split(None,1) for line in checks.splitlines())}
    need(observed=={"/app/"+p:h for p,h in hashes.items()},"Public image bytes changed")


def load_artifact(c,base,plan,ci_sha):
    a=offsite.object_json(capture_host.protected_bytes(c["artifact"],16384))
    keys={"live","target","base_image","image","runtime_tree_sha256","ci_sha256","assets"}
    if "review_ui" in plan:
        keys.add("review_overlay")
    need(isinstance(a,dict) and set(a)==keys and a["live"]==plan["live"]
         and a["target"]==plan["target"] and a["base_image"]==base
         and a["runtime_tree_sha256"]==plan["unchanged_runtime_tree_sha256"]
         and a["ci_sha256"]==ci_sha and isinstance(a["image"],str)
         and a["image"].startswith("sha256:") and cr.DIGEST.fullmatch(a["image"][7:]),
         "Protected image attestation mismatch")
    expected={p:hashlib.sha256(raw).hexdigest() for p,raw in assets(c["repo"],c["target"]).items()}
    need(a["assets"]==expected,"Image attestation assets changed")
    if "review_ui" in plan:
        receipt=a["review_overlay"]
        overlay={"app/"+p:expected[p] for p in set(plan["paths"])&set(ASSETS)}
        need(isinstance(receipt,dict) and set(receipt)=={
             "format","review_pr","review_ci","revision","base_image","image",
             "overlay_diff_id","overlay","runtime_config_unchanged_except_revision","deploy_authorized"}
             and type(receipt["format"]) is int and receipt["format"]==1
             and receipt["review_pr"]==plan["review_ui"]["pr"]
             and receipt["review_ci"]==c["ci_run"] and receipt["revision"]==a["target"]
             and receipt["base_image"]==base and receipt["image"]==a["image"]
             and receipt["overlay"]==overlay
             and isinstance(receipt["overlay_diff_id"],str) and receipt["overlay_diff_id"].startswith("sha256:")
             and release_approval.hex_digest(receipt["overlay_diff_id"][7:])
             and receipt["runtime_config_unchanged_except_revision"] is True
             and receipt["deploy_authorized"] is False,
             "Reviewed immutable overlay evidence mismatch")
    return a


def exact_approval_binding(config_path,c,old,artifact,plan):
    """Derive approval identity from protected configuration and evidence.

    Hash the complete validated configuration, never expose private paths or
    values. Re-read all protected inputs at both authorization boundaries.
    Existing Host.evidence independently verifies source, image and remote main.
    """
    need(config(config_path)==c and capture_host.load_config(c["capture_config"])==old,
         "Release configuration changed")
    need(offsite.object_json(capture_host.protected_bytes(c["artifact"],16384))==artifact,
         "Release artifact changed")
    ci_raw=capture_host.protected_bytes(c["ci_attestation"],16384)
    need(hashlib.sha256(ci_raw).hexdigest()==artifact["ci_sha256"],"CI attestation changed")
    def normalized(value):
        return {k:str(v) if isinstance(v,Path) else v for k,v in value.items()}
    return release_approval.binding({
        "live":plan["live"],"target":plan["target"],"old_id":old["expected_container"],
        "image":artifact["image"],"ci_run":c["ci_run"],
        "ci_sha256":artifact["ci_sha256"],"plan_sha256":release_approval.digest(plan),
        "artifact_sha256":release_approval.digest(artifact),
        "config_sha256":release_approval.digest(normalized(c)),
        "capture_config_sha256":release_approval.digest(normalized(old)),
        "policy":("compatible-reviewed-legacy-ui-v1" if "review_ui" in plan else
                  "compatible-continuity-ui-schema-v1" if plan.get("continuity_ui_noop") is True
                  and "recent_recovery" in plan else
                  "compatible-recent-ui-schema-v1" if plan.get("compatible_ui_noop") is True
                  and "recent_recovery" in plan else
                  "compatible-presentation-schema-v1" if "recent_recovery" in plan
                  else "compatible-fresh-schema-v2"),
    })


def approval_from_file(path,expected):
    need(path.is_absolute() and str(path)==str(Path(os.path.abspath(path))),
         "Canonical protected approval path required")
    raw=capture_host.protected_bytes(path,16384)
    return release_approval.validate(offsite.object_json(raw),expected)


def proxy(m,c):
    need(m.sha(m.CADDY)==c["proxy_sha256"],"Proxy config changed")
    disk,live=m.caddy_adapt(m.CADDY),m.caddy_live()
    need(disk.get("apps")==live.get("apps") and disk.get("logging")==live.get("logging"),
         "Active proxy differs from disk")
    need(live["logging"]["logs"]["default"]["encoder"]["format"]=="filter",
         "Proxy log redaction missing")


def build_image(c,adapter):
    need("review" not in c,"Reviewed UI requires previously verified immutable image")
    old=adapter.c
    m=adapter.m
    # Same existing exclusive release lock. No app stop or container switch.
    lock=os.open(old["lock"],os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        s=os.fstat(lock)
        need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o077,
             "Unprotected release lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        return _build_image_locked(c,adapter)
    finally:
        os.close(lock)


def _build_image_locked(c,adapter):
    """Internal builder: caller owns the protected release lock."""
    need("review" not in c,"Reviewed UI requires previously verified immutable image")
    old=adapter.c
    m=adapter.m
    adapter.preflight()
    proxy(m,c)
    plan,ci_sha=ci_and_main(c,old["expected_revision"])
    need(not c["artifact"].exists() and not c["artifact"].is_symlink(),
         "Existing artifact; reconcile, do not overwrite")
    need(shutil.disk_usage(c["artifact"].parent).free>20*1024**3,
         "Insufficient build reserve")
    files=assets(c["repo"],c["target"])
    hashes={p:hashlib.sha256(raw).hexdigest() for p,raw in files.items()}
    base=old["expected_image"]
    tag="velour-compatible-base:"+base[7:]
    target_tag="velour-compatible:"+c["target"]
    # Use a unique content-addressed alias, and do not alter any live tag.
    existing=m.run("docker","image","ls","--no-trunc","--format","{{.ID}}",tag)
    need(existing in ("",base),"Base alias occupied")
    if not existing:
        m.run("docker","image","tag",base,tag)
    need(image_inspect(m,tag)["Id"]==base,"Base alias changed")
    need(not m.run("docker","image","ls","--no-trunc","--format","{{.ID}}",target_tag),
         "Target tag exists; reconcile")
    work=Path(tempfile.mkdtemp(prefix="compatible-image-",dir=c["artifact"].parent))
    (work/"public").mkdir(mode=0o755)
    (work/"public").chmod(0o755)
    for name,raw in files.items():
        p=work/name
        with p.open("xb") as f:f.write(raw)
        p.chmod(0o644)
    # Entire build context generated from exact Git blobs; no RUN,
    # untrusted Dockerfile, secrets, mounts, or network access.
    (work/"Dockerfile").write_text(
        "FROM "+tag+"\nCOPY --chown=0:0 public/ /app/public/\n"+
        "LABEL org.opencontainers.image.revision="+c["target"]+"\n")
    m.run("docker","build","--network=none","--pull=false","--no-cache",
          "--iidfile",str(work/"image-id"),"--tag",target_tag,str(work),timeout=600)
    ident=(work/"image-id").read_text().strip()
    need(ident.startswith("sha256:") and cr.DIGEST.fullmatch(ident[7:]),
         "Invalid built image ID")
    need(image_inspect(m,tag)["Id"]==base
         and image_inspect(m,target_tag)["Id"]==ident,"Build tag drift")
    validate_image(m,base,ident,c["target"],hashes)
    need(ci_and_main(c,old["expected_revision"])==(plan,ci_sha),"Release changed during build")
    adapter.preflight()
    a={"live":plan["live"],"target":plan["target"],"base_image":base,"image":ident,
       "runtime_tree_sha256":plan["unchanged_runtime_tree_sha256"],
       "ci_sha256":ci_sha,"assets":hashes}
    capture_point.durable_json(c["artifact"],a)
    return a


def matching_config(m,old,new,target,image,restart):
    need(new["Image"]==image and m.rev(new)==target
         and m.nets(old)==m.nets(new) and m.mountset(old)==m.mountset(new),
         "Candidate identity, mount or network drift")
    a,b=dict(old["Config"]),dict(new["Config"])
    old_labels=a.pop("Labels",{}) or {};new_labels=b.pop("Labels",{}) or {}
    a.pop("Image",None);b.pop("Image",None)
    need(a==b and new_labels=={**old_labels,"org.opencontainers.image.revision":target},
         "Candidate runtime config drift")
    a,b=dict(old["HostConfig"]),dict(new["HostConfig"])
    a.pop("RestartPolicy",None)
    need(b.pop("RestartPolicy",None)=={"Name":restart,"MaximumRetryCount":0},
         "Candidate restart policy mismatch")
    if a.get("OomKillDisable") is None and b.get("OomKillDisable") is False:
        a["OomKillDisable"]=False
    need(a==b,"Candidate host configuration drift")


class Host:
    def __init__(self,c,adapter,artifact):
        self.c,self.adapter,self.artifact=c,adapter,artifact
        self.m=adapter.m
        self.old=adapter.c
        self.old_id=self.old["expected_container"]
        self.target=c["target"]
        self.base=self.old["expected_image"]
        self.image=artifact["image"]
        self.old_config=None
        self.entry_art=None
        self.target_files=None
        self.review_overlay_verified=False

    def evidence(self):
        with timeout_stage("RELEASE_CI_TIMEOUT"):
            plan,ci_sha=ci_and_main(self.c,self.old["expected_revision"])
        with timeout_stage("RELEASE_ARTIFACT_TIMEOUT"):
            need(load_artifact(self.c,self.base,plan,ci_sha)==self.artifact,"Artifact changed")
        with timeout_stage("RELEASE_IMAGE_TIMEOUT"):
            validate_image(self.m,self.base,self.image,self.target,self.artifact["assets"])
            if "review_ui" in plan:
                # Verify actual saved OCI bytes once per invocation; the immutable
                # digest and exact layer ancestry are rechecked on every gate.
                old,new=image_inspect(self.m,self.base),image_inspect(self.m,self.image)
                receipt=self.artifact["review_overlay"]
                need(old["Id"]==self.base and new["Id"]==self.image
                     and new["RootFS"]["Layers"]==old["RootFS"]["Layers"]+[receipt["overlay_diff_id"]],
                     "Reviewed overlay identity changed")
                if not self.review_overlay_verified:
                    with tempfile.TemporaryDirectory(prefix="ui-overlay-review-",dir=self.c["artifact"].parent) as work:
                        archive=Path(work)/"image.tar"
                        self.m.run("docker","image","save","-o",str(archive),self.image,timeout=120)
                        need(release_evidence.verify_image_overlay(archive,old,new,receipt["overlay"])
                             ==receipt["overlay_diff_id"],"Actual overlay differs from reviewed receipt")
                    self.review_overlay_verified=True
        with timeout_stage("RELEASE_PROXY_TIMEOUT"):
            proxy(self.m,self.c)
        return plan

    def preflight(self,live,target,old_id,image):
        need((live,target,old_id,image)==(self.old["expected_revision"],self.target,self.old_id,self.image),
             "Unexpected release request")
        self.adapter.preflight()
        self.old_config=self.adapter.identity()
        plan=self.evidence()
        with stage("OLD_SHELL_MISMATCH"):
            self.entry_art=verify_shell(self.m,assets(self.c["repo"],live))
            self.target_files=assets(self.c["repo"],target)
            need({p:hashlib.sha256(raw).hexdigest() for p,raw in self.target_files.items()}
                 ==self.artifact["assets"],"Target asset evidence changed")
            # Exercise the exact transformation before stopping production.
            rendered_shell(self.target_files,self.entry_art)
        return plan

    def create_candidate(self,name):
        m=self.m;old=self.old_config
        cfg=dict(old["Config"]);cfg["Image"]=self.image
        cfg["Labels"]={**old["Config"]["Labels"],"org.opencontainers.image.revision":self.target}
        h=dict(old["HostConfig"]);h["RestartPolicy"]={"Name":"no","MaximumRetryCount":0}
        cfg["HostConfig"]=h
        need(all(not any((v.get("IPAMConfig") or {}).values()) and not v.get("Links")
                 and not v.get("Aliases") for v in old["NetworkSettings"]["Networks"].values()),
             "Custom network config requires separate release")
        cfg["NetworkingConfig"]={"EndpointsConfig":{n:{} for n in m.nets(old)}}
        return m.create(cfg,name)

    def validate_candidate(self,new,image):
        n=self.m.inspect(new)
        need(not n["State"]["Running"] and image==self.image,"Unexpected candidate state")
        matching_config(self.m,self.old_config,n,self.target,image,"no")

    def attest_old(self,*,running):
        self.adapter.attest(self.old["expected_revision"],self.old_id,running=running)

    def stop_old(self):
        self.adapter.stop()

    def snapshot(self,folder,stamp):
        return self.adapter.snapshot(folder,stamp)

    def encrypt(self,folder,output):
        return self.adapter.encrypt(folder,output)

    def schema_plan(self):
        self.attest_old(running=False)
        return release_schema_probe.read(self.m.run,self.adapter.identity(),self.image)

    def paired_schema_plan(self):
        """Read both exact images against the same stopped database."""
        self.attest_old(running=False)
        old=release_schema_probe.read(self.m.run,self.adapter.identity(),self.base)
        self.attest_old(running=False)
        new=release_schema_probe.read(self.m.run,self.adapter.identity(),self.image)
        self.attest_old(running=False)
        need(old==new,"Old and target schema observations differ")
        return old,new

    def recent_epoch(self, *, running, active, uid=0):
        need("recent" in self.c and "review" not in self.c,
             "Separate protected recent policy required")
        r=self.c["recent"]
        observed=capture_host.observe_capture_epoch(self.adapter,Path(r["anchor"]),
                                                     running=running,active=active,uid=uid)
        folder=self.old["backup_root"]/r["capture_name"]
        fd=offsite.dir_fd(folder,uid,0o077)
        try:
            raw=capture_point.journal_bytes(fd,capture_point.CAPTURE_EPOCH,uid)
        finally:
            os.close(fd)
        record=release_evidence.presentation_epoch(offsite.object_json(raw),
            live=self.old["expected_revision"],old_id=self.old_id,capture_name=r["capture_name"])
        need(raw==offsite.json_bytes(record) and all(record[k]==v for k,v in observed.items()),
             "Original capture epoch differs from current host observation")
        return record

    def continuity_recovery(self, *, running, active, reader_uid, uid=0):
        r=self.c["recent"]
        need(r.get("continuity") is True and "review" not in self.c,
             "Distinct protected UI continuity policy required")
        anchor=Path(r["anchor"])
        return capture_host.observe_ui_continuity(self.adapter,anchor,
            anchor.with_name("recent-ui-continuity.json"),r["capture_name"],reader_uid,
            self.artifact["runtime_tree_sha256"],running=running,active=active,uid=uid,
            checkpoint_sha256=r.get("checkpoint_sha256"))

    def continuity_successor(self,new_id,proof):
        """Post-commit smoke passed; attest actual stable scope and successor."""
        m=self.m
        before=self.old_config
        old,current=m.inspect(self.old_id),m.inspect(m.NAME)
        need(old["Id"]==self.old_id and old["Image"]==self.base and not old["State"]["Running"]
             and old["State"].get("Restarting") is not True
             and old["State"]["ExitCode"]==0
             and current["Id"]==new_id and current["State"]["Running"] is True
             and m.running_apps()=={new_id}
             and capture_host.runtime_sha(before)==proof["runtime_sha256"],
             "UI continuity successor identity changed")
        matching_config(m,before,old,self.old["expected_revision"],self.base,"no")
        matching_config(m,before,current,self.target,self.image,"unless-stopped")
        need(capture_host.continuity_storage_identity(old)==proof["storage_scope_sha256"]
             and capture_host.continuity_storage_identity(current)==proof["storage_scope_sha256"],
             "UI continuity storage scope changed at acceptance")
        return {"from_runtime_sha256":proof["runtime_sha256"],
                "to_runtime_sha256":capture_host.runtime_sha(current)}

    def paired_legacy_ui_schema(self):
        need("review" in self.c,"Separate reviewed UI policy required")
        self.attest_old(running=False)
        old=release_schema_probe.read_legacy_ui(self.m.run,self.adapter.identity(),self.base)
        self.attest_old(running=False)
        new=release_schema_probe.read_legacy_ui(self.m.run,self.adapter.identity(),self.image)
        self.attest_old(running=False)
        need(old==new,"Old and candidate legacy structural observations differ")
        return new

    def server_schema_plan(self):
        self.attest_old(running=False)
        return release_schema_probe.read_server_plan(self.m.run,self.adapter.identity(),self.image)

    def advance_schema(self,expected,counts,work,approved):
        self.attest_old(running=False)
        return release_schema_probe.advance(self.m.run,self.adapter.identity(),self.image,
            work=work,backup_root=self.old["backup_root"],expected=expected,counts=counts,
            approved=approved,target=self.target)

    def pre_switch(self,live,target,old_id,image):
        need((live,target,old_id,image)==(self.old["expected_revision"],self.target,self.old_id,self.image),
             "Unexpected pre-switch identity")
        self.evidence()
        with timeout_stage("RELEASE_OLD_TIMEOUT"):
            self.attest_old(running=False)

    def switch(self,new,rollback):
        m=self.m
        self.attest_old(running=False)
        self.validate_candidate(new,self.image)
        m.run("docker","update","--restart=no",self.old_id)
        m.run("docker","rename",self.old_id,rollback)
        m.run("docker","rename",new,m.NAME)
        m.run("docker","start",new)

    def smoke(self,new,target):
        m=self.m
        with stage("CANDIDATE_CONFIG"):
            n=m.inspect(m.NAME)
            need(n["Id"]==new and target==self.target and n["State"]["Running"]
                 and m.running_apps()=={new},"Candidate running identity changed")
            restart=n["HostConfig"]["RestartPolicy"]["Name"]
            need(restart in {"no","unless-stopped"},"Unexpected restart policy")
            matching_config(m,self.old_config,n,target,self.image,restart)
        with stage("CANDIDATE_HEALTH"):
            m.health(new);m.deps()
        with stage("CANDIDATE_PROXY"):
            proxy(m,self.c)
        with stage("CANDIDATE_AUTH"):
            need(json.loads(m.http_get("/api/browser-login",200,True))=={"enabled":True},
                 "Browser login unavailable")
            m.http_get("/api/me",401,True);m.http_get("/api/phones",401,True)
        with stage("NEW_SHELL_MISMATCH"):
            need(type(self.entry_art) is bool and self.target_files is not None,
                 "Missing exact shell preflight")
            verify_shell(m,self.target_files,self.entry_art)
        with stage("CANDIDATE_PILOT"):
            need(self.adapter.guard.pilot_snapshot(m,new,False)==self.old["pilot_sha256"],
                 "Private pilot changed")

    def commit(self,new):
        self.m.run("docker","update","--restart=unless-stopped",new)
        need(self.m.inspect(new)["HostConfig"]["RestartPolicy"]==
             {"Name":"unless-stopped","MaximumRetryCount":0},"Restart policy not committed")

    def hold_after_mutation(self,new,candidate,rollback):
        """Post-mutation or forward-start containment: never resume, rename, delete or restore."""
        m=self.m
        need(isinstance(new,str) and cr.DIGEST.fullmatch(new) and new!=self.old_id,
             "Exact candidate required for mutation HOLD")
        old,n=m.inspect(self.old_id),m.inspect(new)
        need(old["Id"]==self.old_id and n["Id"]==new
             and old["Name"] in ("/"+m.NAME,"/"+rollback)
             and n["Name"] in ("/"+m.NAME,"/"+candidate)
             and m.running_apps().issubset({self.old_id,new}),
             "Competing application or identity drift; supervised reconciliation")
        for row,revision,image in ((old,self.old["expected_revision"],self.base),
                                   (n,self.target,self.image)):
            restart=row["HostConfig"]["RestartPolicy"]["Name"]
            need(restart in {"no","unless-stopped"},"Unexpected restart policy")
            matching_config(m,self.old_config,row,revision,image,restart)
        # Disable restarts before stopping a known exact container. If either
        # operation fails, the durable server HOLD remains authoritative.
        for ident in (self.old_id,new):
            m.run("docker","update","--restart=no",ident)
            need(m.inspect(ident)["HostConfig"]["RestartPolicy"]==
                 {"Name":"no","MaximumRetryCount":0},"Mutation HOLD restart drift")
        for ident in (new,self.old_id):
            if m.inspect(ident)["State"]["Running"]:
                m.run("docker","stop","-t","300",ident,timeout=330)
        need(not m.running_apps() and all(not m.inspect(i)["State"]["Running"]
             and m.inspect(i)["HostConfig"]["RestartPolicy"]=={"Name":"no","MaximumRetryCount":0}
             for i in (self.old_id,new)),"Mutation HOLD containment incomplete")

    def rollback(self,new,candidate,rollback):
        m=self.m
        def exact_name(name):
            value=m.run("docker","ps","-a","--no-trunc","--filter","name=^/"+name+"$",
                        "--format","{{.ID}}")
            need(not value or cr.DIGEST.fullmatch(value),"Ambiguous container name")
            return value or None
        by_name=exact_name(candidate)
        current=exact_name(m.NAME)
        if new is not None:
            need(cr.DIGEST.fullmatch(new) and new!=self.old_id,"Untrusted candidate identity")
        if new is None:
            need(current==self.old_id,"Uncertain candidate creation; production name changed")
            new=by_name
        else:
            need(by_name in (None,new),"Candidate name occupied")
        need(current in (None,self.old_id,new) and m.running_apps().issubset({self.old_id,new}),
             "Another release active; manual reconciliation")
        def old_row():
            row=m.inspect(self.old_id)
            need(row["Id"]==self.old_id and row["Name"] in ("/"+m.NAME,"/"+rollback),
                 "Old container identity changed")
            restart=row["HostConfig"]["RestartPolicy"]["Name"]
            need(restart in {"no","unless-stopped"},"Unexpected old restart policy")
            matching_config(m,self.old_config,row,self.old["expected_revision"],self.base,restart)
            return row
        def fenced_candidate(*, stopped):
            row=m.inspect(new)
            need(row["Id"]==new and row["Name"] in ("/"+m.NAME,"/"+candidate),
                 "Candidate identity changed")
            matching_config(m,self.old_config,row,self.target,self.image,"no")
            if stopped:
                need(not row["State"]["Running"] and not row["State"].get("Restarting"),
                     "Candidate still running or restarting; do not start old")
            return row
        old_row()
        if new:
            n=m.inspect(new)
            # Even uncertain create responses may be reconciled only against
            # this exact image and runtime configuration.
            need(n["Id"]==new and n["Name"] in ("/"+m.NAME,"/"+candidate),
                 "Candidate identity changed")
            restart=n["HostConfig"]["RestartPolicy"]["Name"]
            need(restart in {"no","unless-stopped"},"Unexpected candidate restart policy")
            matching_config(m,self.old_config,n,self.target,self.image,restart)
            # Fence automatic restart before stopping; verify the result.
            m.run("docker","update","--restart=no",new)
            n=fenced_candidate(stopped=False)
            if n["State"]["Running"] or n["State"].get("Restarting"):
                m.run("docker","stop","-t","300",new,timeout=330)
            if fenced_candidate(stopped=True)["Name"]=="/"+m.NAME:
                m.run("docker","rename",new,candidate)
            need(fenced_candidate(stopped=True)["Name"]=="/"+candidate,
                 "Candidate name changed during rollback")
        def only_old():
            if new:
                need(fenced_candidate(stopped=True)["Name"]=="/"+candidate,
                     "Candidate name changed during rollback")
            need(m.running_apps().issubset({self.old_id}),
                 "Competing app still running; do not resume old")
        only_old()
        old=old_row()
        if old["Name"]!="/"+m.NAME:
            m.run("docker","rename",self.old_id,m.NAME)
        need(old_row()["Name"]=="/"+m.NAME,"Old container rename not verified")
        only_old()
        m.run("docker","update","--restart=unless-stopped",self.old_id)
        old=old_row()
        need(old["Name"]=="/"+m.NAME and old["HostConfig"]["RestartPolicy"]==
             {"Name":"unless-stopped","MaximumRetryCount":0},
             "Old container restart policy not restored")
        only_old()
        self.adapter.resume()
        proxy(m,self.c)


def select_continuity_ui_capture(adapter,anchor_path,reader_uid,runtime_tree_sha256,*,uid=0):
    """Select the immutable origin of the accepted chain; never renew its age."""
    old=adapter.c
    scope_path=anchor_path.with_name("recent-ui-continuity.json")
    selected=capture_host.read_ui_checkpoint(anchor_path,old["backup_root"],uid=uid)
    if selected is not None:
        checkpoint,raw=selected
        name=checkpoint["capture_name"]
        digest=hashlib.sha256(raw).hexdigest()
        proof=capture_host.observe_ui_continuity(adapter,anchor_path,scope_path,name,reader_uid,
            runtime_tree_sha256,running=True,uid=uid,checkpoint_sha256=digest)
        need(proof["checkpoint_sha256"]==digest,"Selected checkpoint changed")
        return {"anchor":str(anchor_path),"capture_name":name,"continuity":True,
                "checkpoint_sha256":digest}
    anchor,raw,identity=capture_host.read_epoch_anchor(anchor_path,uid)
    _,_,scope_identity=capture_host.read_continuity_scope(scope_path,anchor,raw,uid)
    inventory=capture_host.epoch_release_inventory(old["backup_root"],uid,include_rows=True)
    _,suffix,latest,stamp=capture_host.continuity_prefix(inventory[2],anchor,identity)
    boundary=max(release_approval.timestamp(stamp).timestamp()*10**9,latest,*scope_identity[2:])
    snapshot=None
    if suffix:
        first=min(suffix,key=lambda row:max(row[3:]))
        state=inventory[3][first[0]]
        need(first[0].startswith("compatible-release-")
             and state.get("phase")=="ACCEPTED"
             and state.get("recovery_mode")=="recent-verified-continuity-ui"
             and offsite.ID.fullmatch(state.get("snapshot_id","")),
             "Continuity interrupted by release history")
        snapshot=state["snapshot_id"]
    parent=offsite.dir_fd(old["backup_root"],uid,0o077)
    candidates=[]
    try:
        names=sorted(n for n in os.listdir(parent) if n.startswith("offsite-capture-"))
        need(len(names)<=4096,"Capture inventory exceeds bound")
        for name in names:
            need(re.fullmatch(r"offsite-capture-[A-Za-z0-9_]{8}",name),"Unexpected capture directory")
            fd=os.open(name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=parent)
            try:
                st=os.fstat(fd)
                need(st.st_uid==uid and not st.st_mode&0o077,"Unprotected capture directory")
                state=offsite.object_json(capture_point.journal_bytes(fd,"state.json",uid))
                if (state.get("phase"),state.get("revision"),state.get("old_id"))!=(
                        "VERIFIED",anchor["live"],anchor["old_id"]):
                    continue
                if snapshot is not None and state.get("snapshot_id")!=snapshot:
                    continue
                captured=release_approval.timestamp(state["captured_at"])
                age=(offsite.utc()-captured).total_seconds()
                if int(captured.timestamp())*10**9<=boundary or not 0<=age<=release_evidence.PRESENTATION_MAX_AGE:
                    continue
                try:
                    capture_point.journal_bytes(fd,capture_point.CAPTURE_EPOCH,uid)
                except FileNotFoundError:
                    continue
                candidates.append((captured,name))
            finally:
                os.close(fd)
        need(names==sorted(n for n in os.listdir(parent) if n.startswith("offsite-capture-")),
             "Capture inventory changed")
    finally:
        os.close(parent)
    if not candidates:
        return None
    latest=max(row[0] for row in candidates)
    matches=[name for captured,name in candidates if captured==latest]
    need(len(matches)==1 and (snapshot is None or len(candidates)==1),"Ambiguous continuity origin")
    name=matches[0]
    proof=capture_host.observe_ui_continuity(adapter,anchor_path,scope_path,name,reader_uid,
        runtime_tree_sha256,running=True,uid=uid)
    need(proof["live"]==old["expected_revision"] and proof["old_id"]==old["expected_container"]
         and capture_host.epoch_release_inventory(old["backup_root"],uid,include_rows=True)==inventory,
         "Selected continuity origin changed")
    return {"anchor":str(anchor_path),"capture_name":name,"continuity":True}


def refresh_ui_checkpoint(adapter,reader,anchor_path,runtime_tree_sha256,*,
                          precheck,minimum_free_bytes,uid=0):
    """One periodic capture from a still-verified chain, under the capture lock.

    No coverage audit is issued, no existing approval or request is rewritten.
    The original pointer remains authoritative until the new independent
    restore has been verified and its immutable checkpoint receipt published.
    """
    need(callable(precheck) and type(minimum_free_bytes) is int
         and minimum_free_bytes>=20*1024**3,"Explicit capture reserve required")
    old=adapter.c
    scope_path=anchor_path.with_name("recent-ui-continuity.json")
    pointer=anchor_path.with_name(capture_host.UI_CHECKPOINT)
    context={}
    def observe_prior(*,running):
        r=context["recent"]
        return capture_host.observe_ui_continuity(adapter,anchor_path,scope_path,
            r["capture_name"],reader.pw_uid,runtime_tree_sha256,running=running,uid=uid,
            checkpoint_sha256=r.get("checkpoint_sha256"))
    def before():
        allowed=precheck()
        need(type(allowed) is bool,"Invalid periodic capture decision")
        if not allowed:
            return False
        r=select_continuity_ui_capture(adapter,anchor_path,reader.pw_uid,
                                      runtime_tree_sha256,uid=uid)
        need(r is not None,"No still-verified UI recovery origin")
        context["recent"]=r
        proof=observe_prior(running=True)
        capture=old["backup_root"]/r["capture_name"]
        state=offsite.object_json(capture_host.protected_bytes(capture/"state.json",16384,uid))
        need(state["snapshot_id"]==proof["snapshot_id"],"Prior capture identity changed")
        captured=release_approval.timestamp(state["captured_at"])
        if (offsite.utc()-captured).total_seconds()<43200:
            return False
        adapter.preflight()
        need(shutil.disk_usage(old["backup_root"]).free>=minimum_free_bytes,
             "Periodic capture reserve insufficient")
        anchor,raw,identity=capture_host.read_epoch_anchor(anchor_path,uid)
        scope,sraw,si=capture_host.read_continuity_scope(scope_path,anchor,raw,uid)
        inventory=capture_host.epoch_release_inventory(old["backup_root"],uid,include_rows=True)
        app=adapter.identity()
        need(proof["history_sha256"]==inventory[0]
             and proof["runtime_sha256"]==capture_host.runtime_sha(app)
             and proof["storage_scope_sha256"]==capture_host.continuity_storage_identity(app)
             and proof["anchor_sha256"]==hashlib.sha256(raw).hexdigest()
             and proof["scope_sha256"]==hashlib.sha256(sraw).hexdigest(),
             "Verified predecessor differs from current checkpoint basis")
        boundary=max(inventory[1],identity[2],*si[2:])
        stamp=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime(boundary//10**9))
        base={k:proof[k] for k in ("live","old_id","runtime_sha256","schema_plan_sha256",
                                  "anchor_sha256","scope_sha256","runtime_tree_sha256")}
        base.update(storage_identity_sha256=capture_host.epoch_storage_identity(app),
                    release_inventory_sha256=inventory[0],anchor_identity=list(identity),
                    scope_identity=list(si),boundary_ns=boundary,
                    prior_proof_sha256=release_approval.digest(proof),
                    prior_snapshot_id=proof["snapshot_id"])
        context.update(proof=proof,base=base,epoch=capture_host.checkpoint_epoch(base,stamp),
                       inventory=inventory,previous=capture_host.read_ui_checkpoint(
                           anchor_path,old["backup_root"],uid=uid),
                       anchor=(anchor,raw,identity),scope=(scope,sraw,si))
        return True
    def observe_epoch():
        need(observe_prior(running=False)==context["proof"],
             "Prior UI continuity changed while capturing")
        return context["epoch"]
    def completed(folder,result):
        need(precheck() is True,"Periodic capture context changed")
        need(observe_prior(running=True)==context["proof"]
             and capture_host.epoch_release_inventory(old["backup_root"],uid,include_rows=True)==context["inventory"]
             and capture_host.read_ui_checkpoint(anchor_path,old["backup_root"],uid=uid)==context["previous"],
             "Checkpoint context changed after independent restore")
        raw=capture_host.protected_bytes(folder/capture_point.CAPTURE_EPOCH,16384,uid)
        epoch=release_evidence.presentation_epoch(offsite.object_json(raw),
            live=old["expected_revision"],old_id=old["expected_container"],capture_name=folder.name)
        need(raw==offsite.json_bytes(epoch)
             and all(epoch[k]==v for k,v in context["epoch"].items()),
             "New checkpoint capture epoch differs")
        proof=release_evidence.verify_recent_capture(old["backup_root"],folder.name,old["export"],
            old["acks"],old["signers"],reader.pw_uid,
            expected_revision=old["expected_revision"],expected_container=old["expected_container"],
            schema_not_before=context["epoch"]["schema_not_before"],
            journal_not_before_ns=context["inventory"][1],uid=uid,epoch_binding=epoch)
        need(proof["snapshot_id"]==result["snapshot_id"]
             and proof["capture_epoch_sha256"]==hashlib.sha256(raw).hexdigest(),
             "New independently verified checkpoint differs")
        value={"format":1,"kind":"verified-ui-checkpoint-v1","base":context["base"],
               "capture_name":folder.name,"snapshot_id":proof["snapshot_id"],
               "capture_epoch_sha256":proof["capture_epoch_sha256"],
               "signed_ack_sha256":proof["signed_ack_sha256"]}
        anchor,araw,identity=context["anchor"]
        scope,sraw,si=context["scope"]
        derived=capture_host.verify_continuity_chain(anchor,araw,scope,sraw,
            context["inventory"][2],context["inventory"][3],identity,proof,runtime_tree_sha256,
            checkpoint=value,scope_identity=si)
        need(derived["live"]==old["expected_revision"] and derived["old_id"]==old["expected_container"],
             "Derived checkpoint is not current live")
        receipt=folder/capture_host.UI_CHECKPOINT
        need(not receipt.exists() and not receipt.is_symlink(),"Checkpoint receipt already exists")
        capture_point.durable_json(receipt,value)
        need(capture_host.protected_bytes(receipt,16384,uid)==offsite.json_bytes(value)
             and capture_host.read_ui_checkpoint(anchor_path,old["backup_root"],uid=uid)==context["previous"],
             "Checkpoint publication context changed")
        capture_point.durable_json(pointer,value)
        need(capture_host.read_ui_checkpoint(anchor_path,old["backup_root"],uid=uid)==
             (value,offsite.json_bytes(value)),"Checkpoint pointer publication failed")
    return capture_point.capture(adapter,old["backup_root"],old["lock"],
        expected_revision=old["expected_revision"],expected_container=old["expected_container"],
        observe_epoch=observe_epoch,before_capture=before,after_verified=completed,uid=uid,
        publish=lambda source,captured_at:offsite.publish(source,old["export"],reader.pw_gid,
                                                        captured_at=captured_at,uid=uid),
        wait=lambda ident:release_evidence.wait_verified(old["export"],old["acks"],ident,
            old["signers"],reader.pw_uid,max_age=3600,wait_seconds=300,uid=uid))


def select_recent_ui_capture(adapter, anchor_path, reader_uid, *, uid=0):
    """Select existing evidence only; caller holds the shared release lock.

    The reviewed anchor is an external trust input, not minted here. The newest
    eligible capture is verified once; a bad signature is HOLD, not a fallback.
    """
    old=adapter.c
    live,old_id=old["expected_revision"],old["expected_container"]
    observed=capture_host.observe_capture_epoch(adapter,anchor_path,uid=uid,running=True)
    inventory=capture_host.epoch_release_inventory(old["backup_root"],uid)
    boundary=release_approval.timestamp(observed["schema_not_before"])
    now=offsite.utc()
    parent=offsite.dir_fd(old["backup_root"],uid,0o077)
    candidates=[]
    try:
        names=sorted(n for n in os.listdir(parent) if n.startswith("offsite-capture-"))
        need(len(names)<=4096,"Capture inventory exceeds bound")
        for name in names:
            need(re.fullmatch(r"offsite-capture-[A-Za-z0-9_]{8}",name),"Unexpected capture directory")
            fd=os.open(name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=parent)
            try:
                st=os.fstat(fd)
                need(st.st_uid==uid and not st.st_mode&0o077,"Unprotected capture directory")
                state=offsite.object_json(capture_point.journal_bytes(fd,"state.json",uid))
                need(isinstance(state,dict),"Invalid capture journal")
                if (state.get("phase"),state.get("revision"),state.get("old_id"))!=("VERIFIED",live,old_id):
                    continue
                captured=release_approval.timestamp(state["captured_at"])
                if (captured<=boundary or captured>now
                        or int(captured.timestamp())*10**9<=inventory[1]
                        or (now-captured).total_seconds()>release_evidence.PRESENTATION_MAX_AGE):
                    continue
                try:
                    raw=capture_point.journal_bytes(fd,capture_point.CAPTURE_EPOCH,uid)
                except FileNotFoundError:
                    # An ordinary capture without the separately reviewed epoch
                    # is not a fast-path candidate.
                    continue
                epoch=release_evidence.presentation_epoch(offsite.object_json(raw),
                    live=live,old_id=old_id,capture_name=name)
                need(raw==offsite.json_bytes(epoch)
                     and epoch["snapshot_id"]==state["snapshot_id"],"Capture epoch identity changed")
                if all(epoch[k]==v for k,v in observed.items()):
                    candidates.append((captured,name,epoch))
            finally:
                os.close(fd)
        need(names==sorted(n for n in os.listdir(parent) if n.startswith("offsite-capture-")),
             "Capture inventory changed")
    finally:
        os.close(parent)
    if not candidates:
        return None
    latest=max(row[0] for row in candidates)
    matches=[row for row in candidates if row[0]==latest]
    need(len(matches)==1,"Ambiguous newest UI capture")
    _,name,epoch=matches[0]
    proof=release_evidence.verify_recent_capture(old["backup_root"],name,old["export"],old["acks"],
        old["signers"],reader_uid,expected_revision=live,expected_container=old_id,
        schema_not_before=observed["schema_not_before"],journal_not_before_ns=inventory[1],
        uid=uid,epoch_binding=epoch)
    need(proof["independent_restore_verified"] is True and proof["deploy_authorized"] is False
         and proof["snapshot_id"]==epoch["snapshot_id"]
         and proof["capture_evidence_sha256"]==epoch["capture_evidence_sha256"]
         and release_approval.hex_digest(proof.get("capture_epoch_sha256"))
         and capture_host.observe_capture_epoch(adapter,anchor_path,uid=uid,running=True)==observed
         and capture_host.epoch_release_inventory(old["backup_root"],uid)==inventory,
         "Selected UI recovery evidence changed")
    return {"anchor":str(anchor_path),"capture_name":name}


def fresh_ui_release(config_path,approval_path=None,*,expected_binding=None,uid=0):
    """Existing conservative UI policy; never a fallback from another policy."""
    c=config(config_path)
    need("recent" not in c and "review" not in c,"Distinct fresh UI policy required")
    need(CI_FIELDS<=set(c),"Protected exact current CI required for delivery")
    need(expected_binding is None or approval_path is not None,"Activation binding requires approval")
    old=capture_host.load_config(c["capture_config"])
    adapter,reader=capture_host.prepare(old)
    plan,ci_sha=ci_and_main(c,old["expected_revision"])
    artifact=load_artifact(c,old["expected_image"],plan,ci_sha)
    host=Host(c,adapter,artifact)
    def binding(observed):
        result=exact_approval_binding(config_path,c,old,artifact,observed)
        need(result["policy"]=="compatible-fresh-schema-v2","Unexpected fresh UI policy")
        if expected_binding is not None:
            need(result==expected_binding,"Fresh UI approval context changed")
        return result
    args=dict(live=plan["live"],target=plan["target"],old_id=old["expected_container"],
              expected_image=artifact["image"])
    if approval_path is None:
        # Description is read-only. The transaction repeats preflight and
        # consumes exact approval under the existing exclusive release lock.
        return binding(host.preflight(args["live"],args["target"],args["old_id"],args["expected_image"]))
    def schema():
        old_report,new_report=(release_schema_probe.noop(report) for report in host.paired_schema_plan())
        need(old_report==new_report,"Old and target schema observations differ")
        return new_report
    return cr.locked_release(host,old["backup_root"],old["lock"],**args,
        approve_target=c["target"],uid=uid,
        approval_check=lambda observed:approval_from_file(approval_path,binding(observed)),
        schema_check=schema,
        publish_and_verify=lambda source,captured_at:release_evidence.publish_and_wait(
            source,old["export"],old["acks"],old["signers"],reader.pw_uid,reader.pw_gid,
            captured_at=captured_at,expected_revision=plan["live"],
            expected_container=old["expected_container"],max_age=3600,wait_seconds=300))


def recent_ui_release(config_path,approval_path=None,*,expected_binding=None,uid=0):
    """Run only the existing protected recent UI transaction; no fallback."""
    c=config(config_path)
    need("recent" in c and "review" not in c,"Explicit recent UI policy required")
    need(expected_binding is None or approval_path is not None,"Activation binding requires approval")
    continuity=c["recent"].get("continuity") is True
    need(not continuity or CI_FIELDS<=set(c),"Protected exact current CI required for continuity")
    old=capture_host.load_config(c["capture_config"])
    adapter,reader=capture_host.prepare(old)
    plan,ci_sha=ci_and_main(c,old["expected_revision"])
    artifact=load_artifact(c,old["expected_image"],plan,ci_sha)
    host=Host(c,adapter,artifact)
    def binding(observed):
        result=exact_approval_binding(config_path,c,old,artifact,observed)
        need(result["policy"]==("compatible-continuity-ui-schema-v1" if continuity else
             "compatible-recent-ui-schema-v1"),"Unexpected recent UI policy")
        if expected_binding is not None:
            need(result==expected_binding,"Recent UI approval context changed")
        return result
    def approval_check(observed):
        need(approval_path is not None,"Protected recent approval required")
        return approval_from_file(approval_path,binding(observed))
    if continuity:
        result=cr.locked_continuity_ui_release(host,old["backup_root"],old["lock"],
            live=plan["live"],target=plan["target"],old_id=old["expected_container"],
            expected_image=artifact["image"],approve_target=c["target"],
            attest_continuity=lambda **kw:host.continuity_recovery(reader_uid=reader.pw_uid,uid=uid,**kw),
            approval_check=approval_check,schema_check=host.paired_schema_plan,
            describe_only=approval_path is None,uid=uid)
        return binding(result) if approval_path is None else result
    result=cr.locked_presentation_release(host,old["backup_root"],old["lock"],
        live=plan["live"],target=plan["target"],old_id=old["expected_container"],
        expected_image=artifact["image"],approve_target=c["target"],
        capture_name=c["recent"]["capture_name"],export=old["export"],acks=old["acks"],
        signers=old["signers"],reader_uid=reader.pw_uid,attest_schema_epoch=host.recent_epoch,
        approval_check=approval_check,schema_check=host.paired_schema_plan,
        compatible_ui=True,host_epoch=True,describe_only=approval_path is None,uid=uid)
    return binding(result) if approval_path is None else result


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--config",type=Path,required=True)
    mode=p.add_mutually_exclusive_group()
    mode.add_argument("--prepare-image",action="store_true")
    mode.add_argument("--confirm-target")
    mode.add_argument("--describe-approval",action="store_true")
    mode.add_argument("--approval-file",type=Path)
    mode.add_argument("--describe-delivery",action="store_true")
    args=p.parse_args()
    os.umask(0o077)
    try:
        need(os.geteuid()==0,"Root required")
        os.environ["PATH"]="/usr/sbin:/usr/bin:/sbin:/bin"
        def interrupted(*_):raise cr.ReleaseHold("RELEASE_INTERRUPTED")
        for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
            signal.signal(sig,interrupted)
        if args.describe_delivery:
            print(json.dumps(describe_delivery(args.config),sort_keys=True))
            return 0
        c=config(args.config)
        reviewed="review" in c
        recent="recent" in c
        need(not recent or args.describe_approval or args.approval_file is not None,
             'Recent UI requires protected approval; no legacy or build fallback')
        need(not reviewed or args.describe_approval or args.approval_file is not None,
             "Reviewed UI requires protected approval; no legacy or build fallback")
        if recent:
            result=recent_ui_release(args.config,args.approval_file)
            if args.describe_approval:
                print(json.dumps(result,sort_keys=True))
            else:
                print("COMPATIBLE_TECHNICAL_SWITCH_PASS",result["revision"],result["snapshot_id"],
                      "CLIENT_ACCEPTANCE_PENDING")
            return 0
        old=capture_host.load_config(c["capture_config"])
        adapter,reader=capture_host.prepare(old)
        if args.prepare_image:
            a=build_image(c,adapter)
            print("COMPATIBLE_IMAGE_PREPARED",a["image"])
            return 0
        plan,ci_sha=ci_and_main(c,old["expected_revision"])
        a=load_artifact(c,old["expected_image"],plan,ci_sha)
        host=Host(c,adapter,a)
        if args.confirm_target is None and args.approval_file is None:
            observed=host.preflight(plan["live"],plan["target"],old["expected_container"],a["image"])
            if args.describe_approval:
                print(json.dumps(exact_approval_binding(args.config,c,old,a,observed),sort_keys=True))
            else:
                print("COMPATIBLE_PREFLIGHT_PASS; NO_SWITCH")
            return 0
        check=None
        if args.approval_file is not None:
            def check(observed):
                return approval_from_file(args.approval_file,
                    exact_approval_binding(args.config,c,old,a,observed))
            approved_target=c["target"]
        else:
            need(args.confirm_target==c["target"],"Exact approved target required")
            approved_target=args.confirm_target
        release=cr.locked_reviewed_ui_release if reviewed else cr.locked_release
        schema=host.paired_legacy_ui_schema if reviewed else (
            host.schema_plan if args.approval_file is not None else None)
        result=release(host,old["backup_root"],old["lock"],
            live=plan["live"],target=plan["target"],old_id=old["expected_container"],
            expected_image=a["image"],approve_target=approved_target,approval_check=check,
            schema_check=schema,
            publish_and_verify=lambda source,captured_at:release_evidence.publish_and_wait(
                source,old["export"],old["acks"],old["signers"],reader.pw_uid,reader.pw_gid,
                captured_at=captured_at,expected_revision=plan["live"],
                expected_container=old["expected_container"],max_age=3600,wait_seconds=300))
        print("COMPATIBLE_TECHNICAL_SWITCH_PASS",result["revision"],result["snapshot_id"],
              "CLIENT_ACCEPTANCE_PENDING")
        return 0
    except Exception as exc:
        print("COMPATIBLE_RELEASE_HOLD",cr.failure_code(exc),
              "; inspect protected journal and exact live health",file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
