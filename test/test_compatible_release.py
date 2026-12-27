import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import copy

from ops import compatible_release as cr, compatible_host as ch, offsite


class CompatibleRelease(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.backups=self.root/"backups"
        self.backups.mkdir(mode=0o700)
        self.lock=self.root/"deploy.lock"
        self.lock.touch(mode=0o600)
        self.live="a"*40
        self.target="b"*40
        self.old="c"*64
        self.image="sha256:"+"d"*64
        self.new="e"*64
        self.digest="f"*64
        self.events=[]
        self.running="old"
        self.failure=None
        self.adapter=self
        self.data={"native_tree_sha256":"1"*64,"relay_logical_sha256":"2"*64,
                   "workspaces":1,"totals":{"mediaCount":1,"mediaBytes":5,"metadataRows":2}}

    def preflight(self,live,target,old_id,image):
        self.events.append("preflight")
        self.assertEqual((live,target,old_id,image),(self.live,self.target,self.old,self.image))
        return {"live":live,"target":target,"unchanged_runtime_tree_sha256":"3"*64,
                "migration_allowed":False,"deploy_authorized":False}

    def create_candidate(self,name):
        self.events.append("create")
        if self.failure=="create":raise RuntimeError("create failed after request")
        return self.new

    def validate_candidate(self,new,image):
        self.events.append("validate")
        self.assertEqual((new,image),(self.new,self.image))
        self.assertNotEqual(self.running,"new")

    def attest_old(self,*,running):
        self.events.append(("old",running))
        self.assertEqual(self.running,"old" if running else None)

    def stop_old(self):
        self.events.append("stop")
        self.running=None

    def snapshot(self,folder,stamp):
        self.events.append("snapshot")
        self.assertIsNone(self.running)
        folder.mkdir(mode=0o700)
        if self.failure=="drift" and folder.name=="recheck":
            return {**self.data,"native_tree_sha256":"4"*64}
        return self.data

    def encrypt(self,folder,output):
        self.events.append("encrypt")
        self.assertIsNone(self.running)
        output.write_bytes(b"fixture")
        return self.digest

    def proof(self,sealed,captured_at):
        self.events.append("proof")
        self.assertIsNone(self.running)
        if self.failure=="proof":raise RuntimeError("ACK timeout")
        e=offsite.evidence((sealed/"backup-evidence.json").read_bytes())
        out={"snapshot_id":"snap-"+captured_at.replace("-","").replace(":","")+"-"+self.digest[:12],
             "old_id":self.old,"capture_evidence_sha256":hashlib.sha256(offsite.json_bytes(e)).hexdigest(),
             "restore":{**{k:e[k] for k in offsite.BOUND},"independent_restore":"operator-verified-pass"},
             "deploy_authorized":False}
        if self.failure=="wrong-proof":out["old_id"]="0"*64
        return out

    def pre_switch(self,*args):
        self.events.append("pre-switch")
        self.assertIsNone(self.running)

    def switch(self,new,rollback):
        self.events.append("switch")
        self.assertIsNone(self.running)
        self.running="new"
        if self.failure=="switch":raise RuntimeError("start outcome uncertain")

    def smoke(self,new,target):
        self.events.append("smoke")
        self.assertEqual(self.running,"new")
        if self.failure=="smoke":raise RuntimeError("unhealthy candidate")

    def commit(self,new):
        self.events.append("commit")
        self.assertEqual(self.running,"new")

    def rollback(self,new,candidate,rollback):
        self.events.append(("rollback",new))
        if self.failure=="rollback":raise RuntimeError("rollback failed")
        self.running="old"

    def invoke(self,**kwargs):
        return cr.locked_release(self.adapter,self.backups,self.lock,live=self.live,
            target=self.target,old_id=self.old,expected_image=self.image,
            approve_target=kwargs.get("approve",self.target),publish_and_verify=kwargs.get("proof",self.proof),
            uid=os.getuid())

    def phases(self):
        return [json.loads(p.read_bytes())["phase"] for p in self.backups.glob("*/state.json")]

    def test_exact_quiesced_proof_before_switch(self):
        result=self.invoke()
        self.assertEqual(result["technical_switch"],"PASS")
        self.assertEqual(result["client_acceptance"],"PENDING")
        self.assertEqual(self.phases(),["ACCEPTED"])
        self.assertEqual(self.events,["preflight","create","validate",("old",True),
            "stop",("old",False),"snapshot",("old",False),"encrypt","proof",
            ("old",False),"snapshot",("old",False),"validate","pre-switch",
            "switch","smoke","commit","smoke"])

    def test_failures_restore_old_and_never_switch_without_proof(self):
        for fail in ("create","proof","wrong-proof","drift","switch","smoke"):
            with self.subTest(fail=fail):
                self.failure=fail
                self.events.clear()
                self.running="old"
                with self.assertRaises((ValueError,RuntimeError)):
                    self.invoke()
                self.assertEqual(self.running,"old")
                self.assertEqual(self.phases()[-1],"ROLLED_BACK")
                self.assertIn(("rollback",None if fail=="create" else self.new),self.events)
                self.assertNotIn("commit",self.events)
                if fail in ("create","proof","wrong-proof","drift"):
                    self.assertNotIn("switch",self.events)

    def test_lock_approval_and_unreconciled_state_hold(self):
        with self.assertRaisesRegex(ValueError,"approval"):
            self.invoke(approve="0"*40)
        self.assertEqual(self.events,[])
        with self.lock.open("r+") as locked:
            fcntl.flock(locked,fcntl.LOCK_EX|fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.invoke()
        self.assertEqual(self.events,[])
        self.failure="rollback"
        def fail(*args):raise RuntimeError("no independent proof")
        with self.assertRaisesRegex(RuntimeError,"rollback failed"):
            self.invoke(proof=fail)
        self.assertEqual(self.phases(),["ROLLBACK_INTENT"])
        self.events.clear()
        with self.assertRaisesRegex(ValueError,"Unreconciled"):
            self.invoke()
        self.assertEqual(self.events,[])

    def test_failed_rollback_intent_journal_still_resumes_old(self):
        real=cr.capture_point.durable_json
        self.failure="proof"
        def journal(path,state):
            if state.get("phase")=="ROLLBACK_INTENT":
                raise OSError("fixture disk full")
            return real(path,state)
        with patch.object(cr.capture_point,"durable_json",journal):
            with self.assertRaisesRegex(OSError,"disk full"):
                self.invoke()
        self.assertEqual(self.running,"old")
        self.assertEqual(self.phases(),["SEALED"])
        self.assertIn(("rollback",self.new),self.events)
        self.events.clear()
        with self.assertRaisesRegex(ValueError,"Unreconciled"):
            self.invoke()
        self.assertEqual(self.events,[])

    def test_smoke_failure_stage_and_safe_code_persist_after_rollback(self):
        def fail(*args):
            raise cr.ReleaseHold("NEW_SHELL_MISMATCH")
        with patch.object(self,"smoke",side_effect=fail):
            with self.assertRaisesRegex(cr.ReleaseHold,"NEW_SHELL_MISMATCH"):
                self.invoke()
        state=json.loads(next(self.backups.glob("*/state.json")).read_bytes())
        self.assertEqual(state["phase"],"ROLLED_BACK")
        self.assertEqual(state["failed_phase"],"CANDIDATE_SMOKE")
        self.assertEqual(state["failure_code"],"NEW_SHELL_MISMATCH")
        self.assertEqual(self.running,"old")

    def test_prior_capture_incomplete_holds(self):
        p=self.backups/"offsite-capture-fixture"
        p.mkdir(mode=0o700)
        (p/"state.json").write_text('{"phase":"QUIESCED"}')
        (p/"state.json").chmod(0o600)
        with self.assertRaisesRegex(ValueError,"Unreconciled prior capture"):
            self.invoke()
        self.assertEqual(self.events,[])

    def test_compatible_plan_does_not_relabel_risk(self):
        repo=self.root/"repo"
        repo.mkdir()
        def git(*args):
            return subprocess.check_output(["git","-C",str(repo),*args],
                                           stderr=subprocess.DEVNULL).decode().strip()
        git("init","-b","main")
        git("config","user.email","fixture@example.invalid")
        git("config","user.name","Fixture")
        (repo/"public").mkdir()
        (repo/"server").mkdir()
        (repo/"server"/"main.mjs").write_text("server")
        (repo/"public"/"app.js").write_text("old")
        (repo/"package.json").write_text("{}")
        (repo/"package-lock.json").write_text("{}")
        (repo/"Dockerfile").write_text("FROM scratch")
        (repo/".dockerignore").write_text("fixture")
        git("add",".");git("commit","-m","old")
        live=git("rev-parse","HEAD")
        (repo/"public"/"app.js").write_text("new")
        git("commit","-am","ui")
        target=git("rev-parse","HEAD")
        git("update-ref","refs/remotes/origin/main",target)
        plan=cr.compatible_plan(repo,live,target)
        self.assertEqual(plan["risk"],"high")
        self.assertFalse(plan["deploy_authorized"])
        self.assertFalse(plan["migration_allowed"])
        (repo/"server"/"main.mjs").write_text("changed")
        git("commit","-am","backend")
        target=git("rev-parse","HEAD")
        git("update-ref","refs/remotes/origin/main",target)
        with self.assertRaises(ValueError):
            cr.compatible_plan(repo,live,target)


class HostAdapter(unittest.TestCase):
    def setUp(self):
        self.old_id="a"*64
        self.new_id="b"*64
        self.live="c"*40
        self.target="d"*40
        self.base="sha256:"+"e"*64
        self.image="sha256:"+"f"*64
        self.name="private-universe"
        self.candidate="private-universe-fixture-next"
        self.archived="private-universe-fixture-old"
        self.events=[]
        self.rows={}
        for ident,revision,image,name,running,restart in [
            (self.old_id,self.live,self.base,self.name,True,"unless-stopped"),
            (self.new_id,self.target,self.image,self.candidate,False,"no"),
        ]:
            self.rows[ident]={"Id":ident,"Name":"/"+name,"Image":image,
               "State":{"Running":running},
               "Config":{"Image":image,"User":"node","Labels":{"org.opencontainers.image.revision":revision}},
               "HostConfig":{"ReadonlyRootfs":True,"RestartPolicy":{"Name":restart,"MaximumRetryCount":0}},
               "Mounts":[{"Destination":"/app/private","RW":False}],
               "NetworkSettings":{"Networks":{"bridge":{}}}}
        self.m=SimpleNamespace(NAME=self.name,inspect=self.inspect,
           rev=lambda r:r["Config"]["Labels"]["org.opencontainers.image.revision"],
           nets=lambda r:set(r["NetworkSettings"]["Networks"]),
           mountset=lambda r:r["Mounts"],run=self.docker_run,
           running_apps=lambda:{i for i,r in self.rows.items() if r["State"]["Running"]})
        self.adapter=SimpleNamespace(m=self.m,c={"expected_container":self.old_id,
          "expected_revision":self.live,"expected_image":self.base},resume=self.resume)
        self.host=ch.Host({"target":self.target},self.adapter,{"image":self.image})
        self.host.old_config=copy.deepcopy(self.rows[self.old_id])

    def inspect(self,name):
        if name in self.rows:
            return copy.deepcopy(self.rows[name])
        return copy.deepcopy(next(r for r in self.rows.values() if r["Name"]=="/"+name))

    def resume(self):
        self.assertFalse(self.rows[self.new_id]["State"]["Running"])
        self.assertEqual(self.rows[self.old_id]["Name"],"/"+self.name)
        self.events.append(("resume",self.old_id))
        self.rows[self.old_id]["State"]["Running"]=True

    def docker_run(self,*a,**kwargs):
        self.assertEqual(a[0],"docker")
        if a[1]=="ps":
            name=a[a.index("--filter")+1].removeprefix("name=^/").removesuffix("$")
            return "\n".join(i for i,r in self.rows.items() if r["Name"]=="/"+name)
        self.events.append(tuple(a[1:]))
        if a[1]=="stop":self.rows[a[-1]]["State"]["Running"]=False
        elif a[1]=="update":self.rows[a[-1]]["HostConfig"]["RestartPolicy"]={"Name":a[2].split("=")[1],"MaximumRetryCount":0}
        elif a[1]=="rename":self.rows[a[2]]["Name"]="/"+a[3]
        else:raise AssertionError(a)

    def test_rollback_stops_candidate_first_then_renames_and_resumes(self):
        self.rows[self.old_id]["Name"]="/"+self.archived
        self.rows[self.old_id]["State"]["Running"]=False
        self.rows[self.old_id]["HostConfig"]["RestartPolicy"]["Name"]="no"
        self.rows[self.new_id]["Name"]="/"+self.name
        self.rows[self.new_id]["State"]["Running"]=True
        with patch.object(ch,"proxy"):
            self.host.rollback(self.new_id,self.candidate,self.archived)
        self.assertEqual(self.m.running_apps(),{self.old_id})
        self.assertEqual(self.events,[
           ("stop","-t","300",self.new_id),("update","--restart=no",self.new_id),
           ("rename",self.new_id,self.candidate),("rename",self.old_id,self.name),
           ("update","--restart=unless-stopped",self.old_id),("resume",self.old_id)])

    def test_uncertain_create_resolved_by_exact_candidate_name(self):
        with patch.object(ch,"proxy"):
            self.host.rollback(None,self.candidate,self.archived)
        self.assertEqual(self.m.running_apps(),{self.old_id})
        self.assertNotIn(("stop","-t","300",self.old_id),self.events)
        self.assertIn(("update","--restart=no",self.new_id),self.events)

    def test_candidate_config_or_identity_drift_holds_without_mutation(self):
        self.rows[self.new_id]["Mounts"][0]["RW"]=True
        with self.assertRaisesRegex(ValueError,"mount"):
            self.host.rollback(None,self.candidate,self.archived)
        self.assertEqual(self.events,[])
        with self.assertRaisesRegex(ValueError,"candidate identity"):
            self.host.rollback(self.old_id,self.candidate,self.archived)
        self.assertEqual(self.events,[])

    def test_image_overlay_checks_base_layers_config_and_public_bytes(self):
        hashes={p:"1"*64 for p in ch.ASSETS}
        old={"Id":self.base,"RootFS":{"Layers":["base1","base2"]},
             "Config":{"User":"node","Labels":{"org.opencontainers.image.revision":self.live}}}
        new={"Id":self.image,"RootFS":{"Layers":["base1","base2","asset-overlay"]},
             "Config":{"User":"node","Labels":{"org.opencontainers.image.revision":self.target}}}
        m=SimpleNamespace(run=lambda *a,**kw:"\n".join(h+"  /app/"+p for p,h in hashes.items()))
        with patch.object(ch,"image_inspect",side_effect=lambda m,i:old if i==self.base else new):
            ch.validate_image(m,self.base,self.image,self.target,hashes)
            new["RootFS"]["Layers"]=["different","base2","asset-overlay"]
            with self.assertRaisesRegex(ValueError,"overlay"):
                ch.validate_image(m,self.base,self.image,self.target,hashes)
            new["RootFS"]["Layers"]=["base1","base2","asset-overlay"]
            new["Config"]["User"]="root"
            with self.assertRaisesRegex(ValueError,"config"):
                ch.validate_image(m,self.base,self.image,self.target,hashes)

class ShellAndDiagnostics(unittest.TestCase):
    def setUp(self):
        self.files={"public/index.html":b'<link href="/style.css"><script src="/app.js"></script><script src="/entry-art.js"></script><body>fixture</body>',
                    "public/style.css":b"css","public/app.js":b"js","public/entry-art.js":b"art"}
        self.hashes={k:hashlib.sha256(v).hexdigest().encode() for k,v in self.files.items()}
        self.expected=self.files["public/index.html"]
        for p in ("/style.css","/app.js","/entry-art.js"):
            self.expected=self.expected.replace(p.encode()+b'"',p.encode()+b'?v='+self.hashes["public"+p]+b'"')

    def test_exact_transformed_html_in_both_modes(self):
        for mode in (False,True):
            expected=self.expected.replace(b"<body>",b"<body data-entry-art>",1) if mode else self.expected
            self.assertEqual(ch.rendered_shell(self.files,mode),expected)
            self.assertNotEqual(hashlib.sha256(expected).digest(),
                                hashlib.sha256(self.files["public/index.html"]).digest())
            def get(path,status,public):
                self.assertEqual((status,public),(200,True))
                return expected if path=="/" else self.files["public"+path]
            m=SimpleNamespace(http_get=get)
            self.assertIs(ch.verify_shell(m,self.files),mode)
            self.assertIs(ch.verify_shell(m,self.files,mode),mode)
            with self.assertRaisesRegex(ValueError,"Rendered HTML"):
                ch.verify_shell(m,self.files,not mode)

    def test_tampered_shell_and_asset_rejected(self):
        for raw in (self.files["public/index.html"],self.expected+b"unexpected",
                    self.expected.replace(self.hashes["public/app.js"],b"0"*64)):
            m=SimpleNamespace(http_get=lambda path,*a:raw if path=="/" else self.files["public"+path])
            with self.assertRaises(ValueError):
                ch.verify_shell(m,self.files,False)
        m=SimpleNamespace(http_get=lambda path,*a:self.expected if path=="/" else b"unexpected")
        with self.assertRaisesRegex(ValueError,"static asset"):
            ch.verify_shell(m,self.files,False)

    def test_remote_retry_only_transport_and_never_accepts_wrong_main(self):
        c={"target":"a"*40}
        correct=(c["target"]+"\trefs/heads/main\n").encode()
        with patch.object(ch,"command",side_effect=[subprocess.TimeoutExpired("fixture",14),correct]) as cmd, patch.object(ch.time,"sleep") as pause:
            ch.remote_main(c)
            self.assertEqual(cmd.call_count,2)
            pause.assert_called_once_with(1)
        with patch.object(ch,"command",return_value=b"wrong") as cmd, patch.object(ch.time,"sleep") as pause:
            with self.assertRaisesRegex(cr.ReleaseHold,"REMOTE_MAIN_MISMATCH"):
                ch.remote_main(c)
            self.assertEqual(cmd.call_count,1)
            pause.assert_not_called()
        with patch.object(ch,"command",side_effect=OSError("private fixture")),patch.object(ch.time,"sleep"):
            with self.assertRaisesRegex(cr.ReleaseHold,"REMOTE_MAIN_UNAVAILABLE"):
                ch.remote_main(c)

    def test_fixed_codes_never_include_exception_text(self):
        with self.assertRaisesRegex(cr.ReleaseHold,"NEW_SHELL_MISMATCH") as caught:
            with ch.stage("NEW_SHELL_MISMATCH"):
                raise RuntimeError("private fixture")
        self.assertNotIn("private fixture",str(caught.exception))
        self.assertEqual(cr.failure_code(caught.exception),"NEW_SHELL_MISMATCH")
        self.assertEqual(cr.failure_code(RuntimeError("private fixture")),"OPERATOR_HOLD")
        self.assertEqual(cr.failure_code(cr.ReleaseHold("arbitrary text")),"OPERATOR_HOLD")


if __name__=="__main__":
    unittest.main()
