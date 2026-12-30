"""Rootless exact-image rehearsal adapter; all outcomes remain unsigned.

Host trust is checked before entering a user namespace and again afterwards.
Only a detached verified copy enters the mapped node UID. The original host
home is masked in the disposable mount namespace. No host socket, key, live
database or activation operation is accepted.
"""
import argparse
import hashlib
import os
from pathlib import Path
import pwd
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import traceback

if __package__:
    from . import offsite, release_approval, restore_snapshot, server_rehearsal as r
else:
    import offsite
    import release_approval
    import restore_snapshot
    import server_rehearsal as r

need = offsite.need
DOCKER = ("/usr/bin/docker", "--host", "unix:///run/docker.sock")
ROOTLESSKIT = "/usr/bin/rootlesskit"
PYTHON = "/usr/bin/python3"
CONFIG_FIELDS = {"format", "operator_revision", "request", "docker_bin", "base_archive",
                 "target_archive", "base_sha256", "target_sha256"}
MAX_BINDING = 256 * 1024
MAX_TOOLS = 512 * 1024**2
NODE_UID = 1000


def mapping(path):
    return [tuple(map(int, row.split())) for row in Path(path).read_text().splitlines()]


def initial_namespace():
    need(mapping("/proc/self/uid_map") == [(0, 0, 4294967295)]
         and mapping("/proc/self/gid_map") == [(0, 0, 4294967295)],
         "Host trust must be checked in the initial user namespace")


def subrange(path, user, ident):
    # These are host-authoritative assignment files, not namespace-root files.
    r.public_signers(Path(path))
    rows = [line.split(":") for line in Path(path).read_text().splitlines()
            if line.split(":", 1)[0] in (user, str(ident))]
    need(len(rows) == 1 and len(rows[0]) == 3, "One reviewed subordinate range required")
    start, count = map(int, rows[0][1:])
    need(start > 65535 and 65536 <= count <= 2**31 and start + count < 2**32,
         "Invalid subordinate range")
    return [[0, ident, 1], [1, start, count]]


def config(raw):
    obj = offsite.object_json(raw)
    need(isinstance(obj, dict) and set(obj) == CONFIG_FIELDS and type(obj["format"]) is int
         and obj["format"] == 1, "Invalid rootless rehearsal configuration")
    for key in ("request", "docker_bin", "base_archive", "target_archive"):
        val = obj[key]
        need(isinstance(val, str) and re.fullmatch(r"/[a-zA-Z0-9_./-]+", val)
             and str(Path(val)) == val and ".." not in Path(val).parts,
             "Invalid reviewed rootless path")
        obj[key] = Path(val)
    for key in ("base_sha256", "target_sha256"):
        need(release_approval.hex_digest(obj[key]), "Protected archive digest required")
    need(isinstance(obj["operator_revision"],str) and re.fullmatch(r"[a-f0-9]{40}",obj["operator_revision"]),
         "Exact reviewed operator revision required")
    need(obj["base_archive"] != obj["target_archive"], "Distinct archives required")
    return obj


def below(path, root):
    return path.is_absolute() and path.resolve(strict=True) == path and root in path.parents


def trusted_bin(path):
    for p in (path, *path.parents):
        s = p.lstat()
        need(stat.S_ISDIR(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022,
             "Untrusted Docker binary directory")
    for name in ("dockerd", "containerd", "containerd-shim-runc-v2", "runc"):
        s = (path / name).lstat()
        need(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022
             and s.st_mode & 0o111, "Untrusted Docker executable")


def archive_copy(source, dest, expected):
    uid = os.getuid()
    fd = offsite.dir_fd(source.parent, uid, 0o077)
    try:
        with offsite.open_at(fd, source.name, offsite.MAX_ARCHIVE, uid, 0o077) as f:
            need(os.fstat(f.fileno()).st_nlink == 1, "Linked image archive")
            _, sha = offsite.copy_file(f, dest, 0o600)
    finally:
        os.close(fd)
    need(sha == expected, "Protected archive digest mismatch")


def tool_copy(source, dest, budget):
    """Copy only reviewed public tool paths; no external symlinks or special files."""
    need(source.resolve(strict=True) == source, "Noncanonical reviewed tool")
    if source.is_dir():
        dest.mkdir(parents=True, mode=0o700, exist_ok=False)
        for p in sorted(source.rglob("*")):
            relative = p.relative_to(source)
            target = dest / relative
            s = p.lstat()
            if stat.S_ISLNK(s.st_mode):
                resolved = p.resolve(strict=True)
                need(source in resolved.parents and not Path(os.readlink(p)).is_absolute(),
                     "Tool symlink escapes reviewed tree")
                target.symlink_to(os.readlink(p))
            elif stat.S_ISDIR(s.st_mode):
                target.mkdir(mode=0o700)
            else:
                need(stat.S_ISREG(s.st_mode), "Unexpected tool file")
                budget[0] += s.st_size
                need(budget[0] <= MAX_TOOLS, "Tool copy exceeds bound")
                shutil.copyfile(p, target)
                target.chmod(0o555 if s.st_mode & 0o111 else 0o444)
    else:
        s = source.lstat()
        need(stat.S_ISREG(s.st_mode), "Expected reviewed tool file")
        budget[0] += s.st_size
        need(budget[0] <= MAX_TOOLS, "Tool copy exceeds bound")
        dest.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        shutil.copyfile(source, dest)
        dest.chmod(0o555 if s.st_mode & 0o111 else 0o444)


def verify_native(native, evidence, total, name, uid):
    need(r.private_tree(native, uid) == total, "Detached native inventory changed")
    bundle = restore_snapshot.one_bundle(native)
    need(bundle.name == name and set(p.name for p in native.iterdir()) ==
         {name, "relay.sqlite"}, "Detached bundle changed")
    restore_snapshot.verify_tree(bundle, evidence)
    need(restore_snapshot.relay_hash(native / "relay.sqlite") == evidence["relay_logical_sha256"],
         "Detached relay changed")
    return bundle


def operator_modules(revision):
    """The protected operator revision may differ from the prepared app target."""
    repo=Path(__file__).resolve().parents[1]
    def git(*args):
        return subprocess.check_output(["git","-C",str(repo),*args],stderr=subprocess.DEVNULL,timeout=20)
    need(git("rev-parse","HEAD").decode().strip()==revision
         and not git("status","--porcelain","--untracked-files=all","--","ops"),
         "Reviewed operator checkout changed")
    result={}
    for row in git("ls-tree","-r","-z",revision,"--","ops").split(b"\0"):
        if not row:
            continue
        match=re.fullmatch(rb"100644 blob ([a-f0-9]{40})\tops/([a-zA-Z0-9_]+\.py)",row)
        if not match:
            continue
        oid,name=match[1].decode(),match[2].decode()
        raw=git("cat-file","blob",oid)
        need(0<len(raw)<=8*1024**2 and name not in result
             and hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()==oid,
             "Unexpected operator module")
        result[name]=raw
    need("rootless_rehearsal.py" in result and "server_rehearsal.py" in result
         and len(result)<=128,"Missing reviewed operator code")
    return result


def code_inventory(code):
    st=code.lstat()
    need(stat.S_ISDIR(st.st_mode) and st.st_uid==0 and st.st_mode&0o022==0,
         "Unprotected namespace code directory")
    result={}
    for p in code.iterdir():
        st=p.lstat()
        need(re.fullmatch(r"[a-zA-Z0-9_]+\.py",p.name) and stat.S_ISREG(st.st_mode)
             and st.st_uid==0 and st.st_mode&0o022==0 and st.st_nlink==1
             and 0<st.st_size<=8*1024**2,"Unprotected namespace code")
        result[p.name]=offsite.sha(p)
    return result


def stage_inputs(stage, args, prepared, cfg, uid_map, gid_map, home, modules):
    need(prepared["image_inputs"] is not None, "Exact-image preparation required")
    native = stage / "native"
    shutil.copytree(prepared["bundle"].parent, native, symlinks=True)
    bundle_name = prepared["bundle"].name
    verify_native(native, prepared["evidence"], prepared["total"], bundle_name, os.getuid())
    archive_copy(cfg["base_archive"], stage / "base.tar", cfg["base_sha256"])
    archive_copy(cfg["target_archive"], stage / "target.tar", cfg["target_sha256"])
    budget = [0]
    tools = stage / "tools"
    tools.mkdir(mode=0o700)
    def dest(p):
        return tools / p.relative_to("/")
    tool_copy(args["pg_bin"].parent, dest(args["pg_bin"].parent), budget)
    tool_copy(args["pg_share"], dest(args["pg_share"]), budget)
    if args["pg_lib"] is not None:
        tool_copy(args["pg_lib"], dest(args["pg_lib"]), budget)
    tool_copy(args["node"], dest(args["node"]), budget)
    for p in sorted((p for p in tools.rglob("*") if p.is_dir() and not p.is_symlink()), reverse=True):
        p.chmod(0o555)
    tools.chmod(0o555)
    code = stage / "code"
    code.mkdir(mode=0o700)
    for module_name,raw in modules.items():
        p=code/module_name
        p.write_bytes(raw)
        p.chmod(0o444)
    code.chmod(0o555)
    (stage / "work").mkdir(mode=0o700)
    (stage / "daemon").mkdir(mode=0o700)
    value = {"format":1, "snapshot_id":prepared["snapshot_id"], "evidence":prepared["evidence"],
             "plan":prepared["plan"], "image_inputs":prepared["image_inputs"],
             "neutral_editorial_fixture":prepared.get("neutral_editorial_fixture",False),
             "prepared_reuse":prepared.get("prepared_reuse"),
             "total":prepared["total"], "bundle":bundle_name, "uid_map":uid_map, "gid_map":gid_map,
             "host_mount_ns":os.readlink("/proc/self/ns/mnt"), "home":str(home),
             "docker_bin":str(cfg["docker_bin"]), "operator_revision":cfg["operator_revision"],
             "code":{name:hashlib.sha256(raw).hexdigest() for name,raw in modules.items()},
             "archive_sha256":[cfg["base_sha256"], cfg["target_sha256"]],
             "tools":{k:str(dest(args[k]).relative_to(stage)) if args[k] is not None else None
                      for k in ("pg_bin", "pg_share", "node", "pg_lib")}}
    raw = offsite.json_bytes(value)
    need(len(raw) <= MAX_BINDING, "Prepared binding exceeds bound")
    p = stage / "binding.json"
    p.write_bytes(raw)
    p.chmod(0o444)
    return value, hashlib.sha256(raw).hexdigest()


def require_mapping(rows, observed):
    need(isinstance(rows,list) and len(rows)==2 and rows[0]==[0,NODE_UID,1]
         and isinstance(rows[1],list) and len(rows[1])==3 and rows[1][0]==1
         and all(type(n) is int for n in rows[1])
         and rows[1][1]>65535 and 65536<=rows[1][2]<=2**31
         and rows[1][1]+rows[1][2]<2**32
         and observed==[tuple(row) for row in rows],
         "Unexpected rootless namespace mapping")


def read_binding(stage, digest):
    need(release_approval.hex_digest(digest), "Expected host-verified binding digest")
    st=stage.lstat()
    need(stat.S_ISDIR(st.st_mode) and st.st_uid==0
         and stat.S_IMODE(st.st_mode) in (0o700,0o711),"Unprotected namespace stage")
    p = stage / "binding.json"
    s = p.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and s.st_nlink == 1
         and s.st_mode & 0o022 == 0 and 0 < s.st_size <= MAX_BINDING,
         "Unprotected namespace binding")
    raw = p.read_bytes()
    need(hashlib.sha256(raw).hexdigest() == digest, "Host-prepared binding changed")
    value = offsite.object_json(raw)
    need(value["format"] == 1, "Invalid binding version")
    for key,proc in (("uid_map","/proc/self/uid_map"),("gid_map","/proc/self/gid_map")):
        require_mapping(value[key],mapping(proc))
    need(os.readlink("/proc/self/ns/mnt") != value["host_mount_ns"],
         "Host mount namespace must not be used")
    need(code_inventory(stage/"code")==value["code"],"Staged operator code changed")
    return value


def private_copy_owner(root):
    # Only freshly copied disposable data is mapped. Do not follow links or
    # walk any original handoff, tool directory, or host mount.
    need(root.name in ("native", "work"), "Unexpected mapping target")
    r.private_tree(root, 0)
    for p in sorted(root.rglob("*"), reverse=True):
        os.chown(p, NODE_UID, NODE_UID, follow_symlinks=False)
    os.chown(root, NODE_UID, NODE_UID, follow_symlinks=False)


def checked_receipt(report, value):
    evidence = report.get("exact_image_runtime_evidence")
    a = value["image_inputs"]["artifact"]
    need(report.get("kind") == "unsigned-native-source-rehearsal"
         and report.get("snapshot_id") == value["snapshot_id"]
         and report.get("old_id") == value["evidence"]["old_id"]
         and report.get("source_plan") == value["plan"]
         and isinstance(evidence, dict)
         and evidence.get("base_image") == a["base_image"]
         and evidence.get("image") == a["image"]
         and evidence.get("artifact_sha256") == release_approval.digest(a)
         and evidence.get("ci_sha256") == value["image_inputs"]["ci_sha256"]
         and isinstance(evidence.get("overlay_diff_id"),str)
         and evidence["overlay_diff_id"].startswith("sha256:")
         and release_approval.hex_digest(evidence["overlay_diff_id"][7:])
         and evidence.get("overlay_files") == sum(1 for p,h in value["image_inputs"]["new"].items()
             if value["image_inputs"]["old"].get(p) != h)
         and all(report.get(k) is False for k in ("deploy_authorized",
             "exact_image_independent_acceptance", "release_host_hold_and_acl_acceptance")),
         "Rootless worker receipt binding mismatch")
    results = report["results"]
    neutral=value.get("neutral_editorial_fixture",False)
    need(type(neutral) is bool and
         (results.get("neutral_editorial_postwrite_probe")=="target-publish-legacy-exposure-target-reopen"
          and results.get("neutral_editorial_native_parity") is True if neutral else
          not {"neutral_editorial_postwrite_probe","neutral_editorial_native_parity"}&results.keys()),
         "Neutral editorial witness binding mismatch")
    before=r.migration_intent.plan_report(results["before"])
    need(not neutral or before["decision"]=="no-op","Neutral editorial witness requires no-op")
    after=r.migration_intent.plan_report(results["after"])
    applied,reconciled=results["applied"],results["reconciled"]
    need(all(results.get(k) is True for k in ("old_runtime_prewrite",
        "target_runtime_postwrite","relay_preserved","ai_off","anonymous_acl_denial",
        "canonical_role_gate","current_role_revocation","sequences_preserved"))
         and type(applied) is int and type(reconciled) is int
         and 0<=applied<=64 and 0<=reconciled<=64
         and after["decision"]=="no-op"
         and type(results["tables"]) is int and results["tables"]>0
         and type(results["media_objects"]) is int and results["media_objects"]>=0
         and results["restricted_album_acl"] in ("pass","not-observed")
         and results["personal_workspace_http_acl"]=="pass"
         and results.get("personal_workspace_probe")==r.PERSONAL_PROBE_KIND,
         "Incomplete rehearsal or ACL evidence")
    if before["decision"]=="no-op":
        need((applied,reconciled)==(0,0)
             and before["schemaContractSha256"]==after["schemaContractSha256"]
             and all(results.get(k) is True for k in ("paired_noop_schema",
                 "old_runtime_postwrite_readback","generated_write_readback_preserved"))
             and results.get("release_specific_postwrite_authorization_verified") is False
             and "old_runtime_layout_rejected" not in results,
             "Incomplete no-op readback evidence")
    else:
        need(applied+reconciled>0 and before!=after
             and all(results.get(k) is True for k in ("rejected_plan_preserved_data",
                 "old_runtime_layout_rejected","stale_replay_rejected"))
             and (before["decision"]=="pending" and applied==len(before["pending"]) and reconciled==0
                  or before["decision"]=="reconciliation-required" and reconciled==len(before["reconciliation"])),
             "Incomplete migration execution evidence")
    return report


def mapped_inputs(stage, digest):
    need(os.getuid() == NODE_UID and os.getgid() == NODE_UID, "Mapped node UID/GID required")
    value = read_binding(stage, digest)
    native = stage / "native"
    def verify():
        need(read_binding(stage, digest) == value, "Namespace binding changed")
        return verify_native(native, value["evidence"], value["total"], value["bundle"], NODE_UID)
    bundle = verify()
    prepared = {k:value[k] for k in ("evidence","snapshot_id","total","plan","image_inputs")}
    prepared.update(bundle=bundle, old=Path("/old"), new=Path("/new"),
                    neutral_editorial_fixture=value.get("neutral_editorial_fixture",False))
    paths = {k:stage / v if v is not None else None for k,v in value["tools"].items()}
    r.check_prepared_workspace(prepared,stage/"work")
    return value,prepared,paths,verify


def mapped_probe(stage,digest):
    """Validate mapped access before the daemon or any database is started."""
    _,prepared,paths,_=mapped_inputs(stage,digest)
    env={"HOME":str(stage/"work"),"PATH":"/usr/bin:/bin","LANG":"C.UTF-8"}
    pg_env={**env,**({"LD_LIBRARY_PATH":str(paths["pg_lib"])} if paths["pg_lib"] is not None else {})}
    pg=subprocess.check_output([str(paths["pg_bin"]/"postgres"),"--version"],env=pg_env,stderr=subprocess.DEVNULL,timeout=10)
    node=subprocess.check_output([str(paths["node"]),"--version"],env=env,stderr=subprocess.DEVNULL,timeout=10)
    need(pg.startswith(b"postgres (PostgreSQL) 18.") and node.strip()==b"v22.22.1",
         "Mapped reviewed PG18/Node22 required")
    print("MAPPED_INPUTS_AND_TOOLS_PASS",flush=True)


def worker(stage, digest):
    value,prepared,paths,verify=mapped_inputs(stage,digest)
    output = r.execute_rehearsal(prepared, stage/"work", paths["pg_bin"], paths["pg_share"],
                                 paths["node"], paths["pg_lib"], verify)
    checked_receipt(offsite.object_json(output.read_bytes()), value)
    result = stage / "work" / "result.json"
    with result.open("xb") as f:
        f.write(offsite.json_bytes({"run":output.parent.name,"sha256":offsite.sha(output)}))
    print("MAPPED_EXACT_IMAGE_REHEARSAL_PASS", flush=True)


def namespace(stage, digest):
    need(os.getuid() == 0 and os.getgid() == 0, "Namespace launcher requires mapped root")
    value = read_binding(stage, digest)
    need(stage.is_dir() and stage.resolve(strict=True) == stage
         and stage.stat().st_uid == 0 and stat.S_IMODE(stage.stat().st_mode) == 0o700,
         "Expected private prepared stage")
    home=Path(value["home"])
    need(home==Path(pwd.getpwuid(NODE_UID).pw_dir) and home.parent==Path("/home")
         and below(stage,home),"Unexpected masked home")
    mount_types=subprocess.check_output(["/usr/bin/findmnt","-n","-T","/run","-o","FSTYPE"],timeout=10)
    need(set(mount_types.split())=={b"tmpfs"} and Path("/run").stat().st_uid==0
         and not Path("/run/docker.sock").exists(),"Private /run copy-up required")
    # /run must be private copy-up. Never put a socket in the host mount namespace.
    subprocess.run(["/usr/bin/mount", "--make-rprivate", "/"], check=True, timeout=10)
    path = Path(tempfile.mkdtemp(prefix="vr.", dir="/run"))
    subprocess.run(["/usr/bin/mount", "--bind", str(stage), str(path)], check=True, timeout=10)
    os.chdir("/")
    subprocess.run(["/usr/bin/mount", "-t", "tmpfs", "-o", "mode=0755,nosuid,nodev,noexec",
                    "tmpfs", value["home"]], check=True, timeout=10)
    need(not stage.exists(), "Original host home not masked")
    need(read_binding(path, digest) == value, "Mounted preparation changed")
    path.chmod(0o711)
    private_copy_owner(path/"native")
    private_copy_owner(path/"work")
    def mapped(mode,timeout):
        subprocess.run(["/usr/bin/setpriv","--reuid=1000","--regid=1000","--clear-groups",
            "--no-new-privs",PYTHON,"-B","-E","-s","-S",str(path/"code/rootless_rehearsal.py"),
            mode,str(path),"--binding",digest],
            env={"HOME":str(path/"work"),"PATH":"/usr/bin:/bin","LANG":"C.UTF-8"},
            check=True,timeout=timeout)
    try:
        mapped("--probe",60)
    except BaseException:
        path.chmod(0o700)
        raise
    daemon_root = path/"daemon"
    conf = daemon_root/"daemon.json"
    conf.write_text('{"features":{"containerd-snapshotter":true}}\n')
    env = {"HOME":str(daemon_root),"PATH":value["docker_bin"]+":/usr/bin:/bin","LANG":"C.UTF-8",
           "XDG_RUNTIME_DIR":"/run/user/1000","DBUS_SESSION_BUS_ADDRESS":"unix:path=/run/user/1000/bus"}
    need(Path("/run/user/1000/bus").is_socket(), "Reviewed user manager unavailable")
    # Dockerd needs the RootlessKit runtime API; never forward arbitrary host env.
    for key in ("ROOTLESSKIT_STATE_DIR","ROOTLESSKIT_PARENT_EUID","ROOTLESSKIT_PARENT_EGID"):
        if key in os.environ:
            env[key]=os.environ[key]
    need(bool(env.get("ROOTLESSKIT_STATE_DIR")),"RootlessKit state unavailable")
    def docker(*argv, timeout=120):
        return subprocess.check_output([*DOCKER,*argv],env=env,stderr=subprocess.PIPE,timeout=timeout)
    def info():
        return offsite.object_json(docker("info","--format","{{json .}}",timeout=10))
    with (daemon_root/"daemon.log").open("xb") as log:
        proc = subprocess.Popen([value["docker_bin"]+"/dockerd","--rootless",
            "--config-file="+str(conf),"--host=unix:///run/docker.sock","--group=1000",
            "--data-root="+str(daemon_root/"data"),"--exec-root="+str(path/"e"),
            "--pidfile="+str(path/"daemon.pid"),"--storage-driver=overlayfs",
            "--exec-opt","native.cgroupdriver=systemd","--cgroup-parent=app.slice",
            "--bridge=none","--iptables=false","--ip6tables=false","--ip-forward=false","--ip-masq=false"],
            env=env,stdout=log,stderr=log)
        try:
            for _ in range(40):
                need(proc.poll() is None,"Disposable daemon failed")
                try:
                    state=info()
                    break
                except (OSError,subprocess.SubprocessError):
                    time.sleep(1)
            else:
                need(False,"Disposable daemon not ready")
            need(state["Images"]==0 and state["Containers"]==0 and state["Driver"]=="overlayfs"
                 and state["CgroupDriver"]=="systemd" and str(state["CgroupVersion"])=="2"
                 and "name=rootless" in state["SecurityOptions"],"Unexpected disposable daemon")
            for name,sha in zip(("base.tar","target.tar"),value["archive_sha256"]):
                need(offsite.sha(path/name)==sha,"Staged image archive changed")
                docker("load","-i",str(path/name),timeout=300)
            a=value["image_inputs"]["artifact"]
            for key in ("base_image","image"):
                need(docker("image","inspect",a[key],"--format","{{.Id}}").decode().strip()==a[key],
                     "Exact imported image identity mismatch")
            need(info()["Images"]==2 and info()["Containers"]==0,"Unexpected imported inventory")
            mapped("--worker",3600)
            need(not docker("ps","-aq").strip(),"Disposable workers remain")
            res=offsite.object_json(r.private_bytes(path/"work/result.json",NODE_UID))
            need(set(res)=={"run","sha256"} and re.fullmatch(r"sr-[A-Za-z0-9_]+",res["run"])
                 and release_approval.hex_digest(res["sha256"]),"Invalid mapped result path")
            run=path/"work"/res["run"]
            r.private_directory(run,NODE_UID)
            need(not (run/"pg/postmaster.pid").exists(),"Disposable PostgreSQL still running")
            raw=r.private_bytes(run/"unsigned-rehearsal.json",NODE_UID,MAX_BINDING)
            need(hashlib.sha256(raw).hexdigest()==res["sha256"],"Mapped result digest changed")
            checked_receipt(offsite.object_json(raw),value)
            journals=list(run.glob("velour-rehearsal-*.json"))
            need(journals and all(offsite.object_json(r.private_bytes(p,NODE_UID))["phase"]=="CLEANED"
                                  for p in journals),"Unreconciled disposable worker journal")
            with (path/"host-receipt.json").open("xb") as f:
                f.write(raw)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=45)
                need(proc.returncode==0,"Disposable daemon did not exit cleanly")
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=10)
                raise RuntimeError("Disposable daemon stop uncertain")
            finally:
                path.chmod(0o700)


def host(request_path):
    initial_namespace()
    uid,gid=os.getuid(),os.getgid()
    need(uid==gid==NODE_UID,"Reviewed host recovery UID/GID required")
    identity=pwd.getpwuid(uid)
    home=Path(identity.pw_dir)
    raw=r.public_metadata(request_path)
    cfg=config(raw)
    request_raw=r.public_metadata(cfg["request"])
    args=r.request(request_raw)
    for p in (args["handoff"],args["work_root"],args["pg_bin"],args["pg_share"],
              args["node"],args["native_root"],args["pg_lib"],cfg["base_archive"],cfg["target_archive"]):
        need(p is None or below(p,home),"Rootless inputs must be in the masked recovery home")
    trusted_bin(cfg["docker_bin"])
    need(not Path("/run/docker.sock").exists(),"Existing host Docker socket")
    group=Path("/proc/self/cgroup").read_text().strip()
    need(group.startswith("0::/user.slice/user-1000.slice/user@1000.service/"),
         "Run in the existing delegated user-manager scope")
    prepared=r.prepare_rehearsal(**args)
    need(all(below(prepared[k],home) for k in ("old","new","bundle")),"Unmasked source or handoff")
    uid_map=subrange("/etc/subuid",identity.pw_name,uid)
    gid_map=subrange("/etc/subgid",identity.pw_name,gid)
    stage=Path(tempfile.mkdtemp(prefix="rl-",dir=args["work_root"]))
    modules=operator_modules(cfg["operator_revision"])
    value,digest=stage_inputs(stage,args,prepared,cfg,uid_map,gid_map,home,modules)
    def journal(phase):
        path=stage/"intent.json"
        with tempfile.NamedTemporaryFile(dir=stage,prefix=".intent-",delete=False) as f:
            tmp=Path(f.name)
            f.write(offsite.json_bytes({"format":1,"phase":phase,"binding_sha256":digest,
                                        "deploy_authorized":False}))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp,path)
        offsite.sync_dir(stage)
    journal("PREPARED")
    print("ROOTLESS_PREPARED",digest,flush=True)
    env={"HOME":str(home),"PATH":"/usr/bin:/bin","LANG":"C.UTF-8","XDG_RUNTIME_DIR":"/run/user/1000",
         "DBUS_SESSION_BUS_ADDRESS":"unix:path=/run/user/1000/bus"}
    try:
        journal("NAMESPACE_INTENT")
        subprocess.run([ROOTLESSKIT,"--net=slirp4netns","--disable-host-loopback","--copy-up=/etc",
                        "--copy-up=/run","--propagation=rprivate",PYTHON,"-B","-E","-s","-S",
                        str(Path(__file__).resolve()),"--namespace",str(stage),"--binding",digest],
                        env=env,check=True,timeout=3900)
        journal("NAMESPACE_EXIT_VERIFIED")
    except BaseException:
        journal("HOLD_RECONCILE")
        raise
    finally:
        need(stage.is_dir() and stage.resolve(strict=True)==stage and stage.stat().st_uid==uid,
             "Prepared stage identity changed")
        stage.chmod(0o700)
    receipt=r.private_bytes(stage/"host-receipt.json",uid,MAX_BINDING)
    checked_receipt(offsite.object_json(receipt),value)
    need(r.public_metadata(request_path)==raw and r.public_metadata(cfg["request"])==request_raw
         and r.prepare_rehearsal(**args)==prepared
         and operator_modules(cfg["operator_revision"])==modules,"Original protected inputs changed")
    need(not Path("/run/docker.sock").exists(),"Unexpected host Docker socket")
    result={"format":1,"kind":"unsigned-rootless-exact-image-rehearsal","binding_sha256":digest,
            "receipt_sha256":hashlib.sha256(receipt).hexdigest(),"operator_revision":cfg["operator_revision"],
            "original_revalidated":True,
            "deploy_authorized":False}
    with (stage/"rootless-result.json").open("xb") as f:
        f.write(offsite.json_bytes(result))
        f.flush()
        os.fsync(f.fileno())
    offsite.sync_dir(stage)
    journal("UNSIGNED_REVIEW_REQUIRED")
    print("ROOTLESS_EXACT_IMAGE_REHEARSAL_PASS",offsite.sha(stage/"rootless-result.json"),flush=True)
    print("INDEPENDENT_REVIEW_REQUIRED; NO_DEPLOY_AUTHORIZATION",flush=True)


DIAGNOSTIC_MODULES=frozenset({"rootless_rehearsal.py","server_rehearsal.py","offsite.py",
    "restore_snapshot.py","release_evidence.py","release_approval.py","migration_intent.py",
    "recover_once.py","server_host.py","compatible_host.py"})


def failure_location(exc):
    # No exception text, command arguments, values, paths or source contents.
    frames=[]
    for frame,line in traceback.walk_tb(exc.__traceback__):
        name=Path(frame.f_code.co_filename).name
        if name in DIAGNOSTIC_MODULES:
            frames.append(f"{name}:{frame.f_code.co_name}:{line}")
    error=type(exc).__name__
    if not re.fullmatch(r"[A-Za-z0-9_]+",error):
        error="Error"
    errno=getattr(exc,"errno",None)
    suffix=f" errno={errno}" if type(errno) is int else ""
    return error+suffix+" at "+(" > ".join(frames[-6:]) or "unknown")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    modes=parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--request",type=Path)
    modes.add_argument("--namespace",type=Path)
    modes.add_argument("--worker",type=Path)
    modes.add_argument("--probe",type=Path)
    parser.add_argument("--binding")
    args=parser.parse_args()
    os.umask(0o077)
    def interrupted(*_):
        raise RuntimeError("Rootless rehearsal interrupted")
    for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
        signal.signal(sig,interrupted)
    try:
        if args.request:
            need(args.binding is None,"Host request must not accept caller binding")
            host(args.request)
        elif args.namespace:
            namespace(args.namespace,args.binding)
        elif args.probe:
            mapped_probe(args.probe,args.binding)
        else:
            worker(args.worker,args.binding)
        return 0
    except (ValueError,OSError,RuntimeError,subprocess.SubprocessError,KeyError,TypeError) as exc:
        print("ROOTLESS_REHEARSAL_HOLD; "+failure_location(exc),file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
