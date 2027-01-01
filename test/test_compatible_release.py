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

    def approved(self, check):
        return cr.locked_release(self.adapter,self.backups,self.lock,live=self.live,
            target=self.target,old_id=self.old,expected_image=self.image,
            approve_target=self.target,publish_and_verify=self.proof,uid=os.getuid(),
            approval_check=check)

    def test_single_use_approval_consumed_even_on_rollback(self):
        receipt={"nonce":"9"*64,"approval_sha256":"8"*64}
        self.failure="proof"
        with self.assertRaises(RuntimeError):
            self.approved(lambda plan:receipt)
        self.assertEqual(self.running,"old")
        self.assertEqual(self.phases(),["ROLLED_BACK"])
        before=list(self.events)
        self.failure=None
        with self.assertRaisesRegex(ValueError,"already consumed"):
            self.approved(lambda plan:receipt)
        self.assertEqual(self.events[len(before):],["preflight"])
        self.assertEqual(self.phases(),["ROLLED_BACK"])

    def test_approval_is_rechecked_before_switch(self):
        receipt={"nonce":"9"*64,"approval_sha256":"8"*64}
        calls=[]
        def check(plan):
            calls.append(plan)
            return receipt if len(calls)==1 else {**receipt,"approval_sha256":"7"*64}
        with self.assertRaisesRegex(ValueError,"Approval changed"):
            self.approved(check)
        self.assertEqual(len(calls),2)
        self.assertNotIn("switch",self.events)
        self.assertEqual(self.running,"old")
        self.assertEqual(self.phases(),["ROLLED_BACK"])

    def test_invalid_approval_never_creates_candidate(self):
        def check(plan):raise ValueError("Expired approval")
        with self.assertRaisesRegex(ValueError,"Expired"):
            self.approved(check)
        self.assertEqual(self.events,["preflight"])
        self.assertEqual(self.phases(),[])

    def schema_report(self, **changes):
        return {"format":1,"operation":"check","decision":"no-op",
            "expectedStateSha256":"a"*64,"schemaContractSha256":"b"*64,
            "evidenceSha256":"c"*64,"pending":[],"reconciliation":[],
            "writeAuthorized":False,"deployAuthorized":False,**changes}

    def schema_checked(self, check):
        def probe():
            self.assertIsNone(self.running)
            self.events.append("schema")
            return check()
        return cr.locked_release(self.adapter,self.backups,self.lock,live=self.live,
            target=self.target,old_id=self.old,expected_image=self.image,
            approve_target=self.target,publish_and_verify=self.proof,uid=os.getuid(),
            approval_check=lambda plan:{"nonce":"9"*64,"approval_sha256":"8"*64},
            schema_check=probe)

    def test_schema_checked_before_capture_and_switch(self):
        result=self.schema_checked(self.schema_report)
        self.assertEqual(result["technical_switch"],"PASS")
        indices=[i for i,v in enumerate(self.events) if v=="schema"]
        self.assertEqual(len(indices),2)
        self.assertLess(self.events.index("stop"),indices[0])
        self.assertLess(indices[0],self.events.index("snapshot"))
        self.assertLess(indices[1],self.events.index("switch"))
        state=json.loads(next(self.backups.glob("*/state.json")).read_bytes())
        self.assertRegex(state["schema_plan_sha256"],r"^[a-f0-9]{64}$")
        self.assertEqual(state["phase"],"ACCEPTED")

    def test_pending_or_unreconciled_schema_holds_before_backup(self):
        for decision in ("pending","reconciliation-required","hold"):
            with self.subTest(decision=decision):
                # Each attempt uses a new fixture journal directory.
                self.backups=self.root/decision
                self.backups.mkdir(mode=0o700)
                self.events.clear()
                with self.assertRaises(ValueError):
                    self.schema_checked(lambda:self.schema_report(decision=decision))
                self.assertEqual(self.running,"old")
                self.assertNotIn("snapshot",self.events)
                self.assertNotIn("switch",self.events)
                self.assertEqual(self.phases(),["ROLLED_BACK"])

    def test_changed_schema_before_switch_rolls_back(self):
        reports=iter([self.schema_report(),self.schema_report(expectedStateSha256="d"*64)])
        with self.assertRaisesRegex(ValueError,"Schema plan changed"):
            self.schema_checked(lambda:next(reports))
        self.assertEqual(self.running,"old")
        self.assertNotIn("switch",self.events)
        self.assertEqual(self.phases(),["ROLLED_BACK"])


    def reviewed_release(self, reports, *, approve=None, proof=None):
        normal=self.preflight
        receipt={"nonce":"9"*64,"approval_sha256":"8"*64}
        def eligible(*args):
            return {**normal(*args),"paths":["public/app.js"],"review_ui":{"pr":123}}
        def schema():
            self.assertIsNone(self.running)
            self.events.append("legacy-schema")
            return next(reports)
        with patch.object(self,"preflight",side_effect=eligible):
            return cr.locked_reviewed_ui_release(self.adapter,self.backups,self.lock,
                live=self.live,target=self.target,old_id=self.old,expected_image=self.image,
                approve_target=self.target,publish_and_verify=proof or self.proof,
                uid=os.getuid(),approval_check=approve or (lambda plan:receipt),schema_check=schema)

    def legacy_report(self,**changes):
        return {"format":1,"operation":"legacy-ui-check","decision":"compatible-runtime",
            "legacyLayoutSha256":sorted(cr.release_schema_probe.LEGACY_LAYOUTS)[0],
            "evidenceSha256":"a"*64,"versionedLedgerPresent":False,
            "writeAuthorized":False,"deployAuthorized":False,**changes}

    def test_reviewed_ui_requires_fresh_proof_and_two_legacy_observations(self):
        report=self.legacy_report()
        result=self.reviewed_release(iter([report,report]))
        self.assertEqual(result["technical_switch"],"PASS")
        indices=[i for i,v in enumerate(self.events) if v=="legacy-schema"]
        self.assertEqual(len(indices),2)
        self.assertLess(self.events.index("stop"),indices[0])
        self.assertLess(indices[0],self.events.index("snapshot"))
        self.assertLess(self.events.index("proof"),indices[1])
        self.assertLess(indices[1],self.events.index("switch"))
        state=json.loads(next(self.backups.glob("*/state.json")).read_bytes())
        self.assertRegex(state["legacy_schema_sha256"],r"^[a-f0-9]{64}$")
        self.assertNotIn("schema_plan_sha256",state)
        self.assertEqual(state["phase"],"ACCEPTED")

    def test_reviewed_ui_invalid_schema_proof_or_approval_never_switches(self):
        for fault in ("ledger","drift","proof","approval","versioned"):
            with self.subTest(fault=fault):
                self.backups=self.root/fault
                self.backups.mkdir(mode=0o700)
                self.events.clear();self.running="old";self.failure=None
                report=self.legacy_report()
                pair=[report,report]
                if fault=="ledger":pair[0]=self.legacy_report(versionedLedgerPresent=True)
                if fault=="drift":pair[1]=self.legacy_report(evidenceSha256="b"*64)
                if fault=="proof":self.failure="proof"
                if fault=="versioned":pair[0]=self.schema_report()
                calls=[]
                def check(plan):
                    self.assertIn("review_ui",plan);calls.append(plan)
                    return {"nonce":"9"*64,"approval_sha256":("7" if fault=="approval" and len(calls)>1 else "8")*64}
                with self.assertRaises((ValueError,RuntimeError)):
                    self.reviewed_release(iter(pair),approve=check)
                self.assertEqual(self.running,"old")
                self.assertNotIn("switch",self.events)
                self.assertEqual(self.phases(),["ROLLED_BACK"])

    def test_reviewed_ui_cannot_use_unprotected_or_standard_route(self):
        normal=self.preflight
        def eligible(*args):
            return {**normal(*args),"review_ui":{"pr":123}}
        with patch.object(self,"preflight",side_effect=eligible):
            with self.assertRaisesRegex(ValueError,"another release policy"):
                self.invoke()
        self.assertNotIn("create",self.events)
        with self.assertRaisesRegex(ValueError,"protected approval"):
            cr.locked_reviewed_ui_release(self.adapter,self.backups,self.lock,
                live=self.live,target=self.target,old_id=self.old,expected_image=self.image,
                approve_target=self.target,publish_and_verify=self.proof,uid=os.getuid(),
                approval_check=None,schema_check=self.legacy_report)

    def phases(self):
        return [json.loads(p.read_bytes())["phase"] for p in self.backups.glob("*/state.json")]

    def presentation_extended(self, *, risk="presentation", paths=None, fail=None, approve=None, seen_boundaries=None,
                              approval_check=None, schema_check=None, compatible_ui=False,
                              epoch_fault=None, host_epoch=False, describe_only=False):
        self.events.clear()
        normal=self.preflight
        ident="snap-"+offsite.utc().strftime("%Y%m%dT%H%M%SZ")+"-"+self.digest[:12]
        proof={"snapshot_id":ident,"live":self.live,"old_id":self.old,
               "schema_not_before":"2026-01-01T00:00:00Z",
               "captured_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
               "capture_evidence_sha256":"a"*64,"signed_ack_sha256":"b"*64,
               "independent_restore_verified":True,"deploy_authorized":False}
        def eligible(*args):
            return {**normal(*args),"risk":risk,
                    "paths":["public/style.css","docs/fixture.md"] if paths is None else paths}
        def epoch(*,running,active=None):
            if host_epoch:
                if running:self.assertIsNone(active)
                else:
                    self.assertIsNotNone(active)
                    self.assertEqual((self.backups/active[0]/'state.json').read_bytes(),active[1])
                    self.assertEqual(json.loads(active[1])['phase'],'RECENT_RECOVERY_RECHECK_INTENT')
            self.events.append(("epoch",running))
            self.assertEqual(self.running,"old" if running else None)
            stamp = "2026-01-01T00:00:00Z"
            if approval_check is None or epoch_fault == "timestamp":
                return stamp
            binding = {"format":1,"live":self.live,"old_id":self.old,
                "capture_name":"offsite-capture-fixture0","schema_not_before":stamp,
                "snapshot_id":ident,"capture_evidence_sha256":proof["capture_evidence_sha256"],
                "schema_plan_sha256":cr.release_approval.digest(self.schema_report()),
                "storage_identity_sha256":"d"*64,"epoch_ledger_sha256":"e"*64}
            if epoch_fault == "wrong-capture":
                binding["capture_evidence_sha256"] = "0"*64
            if epoch_fault == "wrong-schema":
                binding["schema_plan_sha256"] = "0"*64
            if epoch_fault == "extra":
                binding["unreviewed"] = True
            if not running and epoch_fault == "storage-drift":
                binding["storage_identity_sha256"] = "0"*64
            if not running and epoch_fault == "ledger-drift":
                binding["epoch_ledger_sha256"] = "0"*64
            return binding
        def verify(*args,**kwargs):
            self.events.append("recent")
            if seen_boundaries is not None:seen_boundaries.append(kwargs["journal_not_before_ns"])
            if fail=="missing" or (fail=="expired" and self.running is None):
                raise ValueError("Independent restore unavailable")
            if fail=="changed" and self.running is None:
                return {**proof,"signed_ack_sha256":"0"*64}
            if approval_check is not None:
                self.assertIsInstance(kwargs["epoch_binding"],dict)
                return {**proof,"capture_epoch_sha256":"f"*64}
            return proof
        with patch.object(self,"preflight",side_effect=eligible), \
             patch.object(cr.release_evidence,"verify_recent_capture",side_effect=verify):
            return cr.locked_presentation_release(
                self,self.backups,self.lock,live=self.live,target=self.target,old_id=self.old,
                expected_image=self.image,approve_target=self.target if approve is None else approve,
                capture_name="offsite-capture-fixture0",export=self.root,acks=self.root,
                signers=self.root/"signers",reader_uid=1000,attest_schema_epoch=epoch,uid=os.getuid(),
                compatible_ui=compatible_ui,host_epoch=host_epoch,describe_only=describe_only,
                **({"approval_check":approval_check,"schema_check":schema_check}
                   if approval_check is not None or schema_check is not None else {}))

    def test_protected_recent_host_dispatch_never_falls_back_to_fresh(self):
        from contextlib import ExitStack, redirect_stdout, redirect_stderr
        import io
        c={"target":self.target,"capture_config":self.root/"capture.json",
           "recent":{"anchor":str(self.root/"anchor.json"),"capture_name":"offsite-capture-fixture0"}}
        old={"expected_revision":self.live,"expected_container":self.old,"expected_image":self.image,
             "backup_root":self.backups,"lock":self.lock,"export":self.root,"acks":self.root,
             "signers":self.root/"signers"}
        plan={"live":self.live,"target":self.target}
        art={"image":self.image}
        def approval_binding(*args):
            self.assertEqual(args[-1],{"recent_recovery":"fixture"})
            return {"policy":"compatible-recent-ui-schema-v1"}
        for mode,allowed in ((["--describe-approval"],True),(["--approval-file",str(self.root/"approval")],True),
                             (["--confirm-target",self.target],False),(["--prepare-image"],False),([],False)):
            with self.subTest(mode=mode),ExitStack() as stack:
                def mocked(obj,name,**kw):
                    return stack.enter_context(patch.object(obj,name,**kw))
                mocked(ch.sys,"argv",new=["compatible_host","--config",str(self.root/"request"),*mode])
                mocked(ch.os,"geteuid",return_value=0)
                mocked(ch.os,"umask",return_value=0)
                mocked(ch.signal,"signal")
                mocked(ch,"config",return_value=c)
                mocked(ch.capture_host,"load_config",return_value=old)
                mocked(ch.capture_host,"prepare",return_value=(self,SimpleNamespace(pw_uid=1000)))
                mocked(ch,"ci_and_main",return_value=(plan,"a"*64))
                mocked(ch,"load_artifact",return_value=art)
                host=SimpleNamespace(recent_epoch=lambda **kw:None,paired_schema_plan=lambda:None)
                mocked(ch,"Host",return_value=host)
                mocked(ch,"exact_approval_binding",side_effect=approval_binding)
                fresh=mocked(cr,"locked_release",side_effect=AssertionError("fresh fallback"))
                describe=mode==["--describe-approval"]
                recent=mocked(cr,"locked_presentation_release",return_value=({"recent_recovery":"fixture"}
                    if describe else {"revision":self.target,"snapshot_id":"fixture"}))
                with redirect_stdout(io.StringIO()),redirect_stderr(io.StringIO()):
                    self.assertEqual(ch.main(),0 if allowed else 2)
                self.assertEqual(fresh.call_count,0)
                self.assertEqual(recent.call_count,int(allowed))
                if allowed:
                    kw=recent.call_args.kwargs
                    self.assertTrue(kw["host_epoch"] and kw["compatible_ui"])
                    self.assertEqual(kw["describe_only"],describe)
                    self.assertIs(kw["schema_check"],host.paired_schema_plan)
                    self.assertEqual(kw["capture_name"],c["recent"]["capture_name"])

    def test_fresh_ui_host_description_and_activation_bind_same_policy(self):
        c={"target":self.target,"capture_config":self.root/"capture.json",
           "ci_proof":self.root/"proof","ci_proof_sha256":"a"*64,"ci_attempt":1}
        old={"expected_revision":self.live,"expected_container":self.old,"expected_image":self.image,
             "backup_root":self.backups,"lock":self.lock,"export":self.root,"acks":self.root,
             "signers":self.root/"signers"}
        plan={"live":self.live,"target":self.target}
        art={"image":self.image}
        binding={"policy":"compatible-fresh-schema-v2","target":self.target}
        request=self.root/"request"
        approval=self.root/"approval"
        report=self.schema_report()
        from unittest.mock import Mock
        host=Mock()
        host.preflight.return_value=plan
        host.paired_schema_plan.return_value=(report,report)
        with patch.object(ch,"config",return_value=c), \
             patch.object(ch.capture_host,"load_config",return_value=old), \
             patch.object(ch.capture_host,"prepare",return_value=(self,SimpleNamespace(pw_uid=1000,pw_gid=1000))), \
             patch.object(ch,"ci_and_main",return_value=(plan,"a"*64)), \
             patch.object(ch,"load_artifact",return_value=art), \
             patch.object(ch,"Host",return_value=host), \
             patch.object(ch,"exact_approval_binding",return_value=binding), \
             patch.object(ch,"approval_from_file",return_value={"nonce":"9"*64,"approval_sha256":"8"*64}) as approve, \
             patch.object(ch.release_evidence,"publish_and_wait",return_value={"fixture":True}) as publish, \
             patch.object(cr,"locked_release") as release, \
             patch.object(cr,"locked_presentation_release") as recent:
            self.assertEqual(ch.fresh_ui_release(request,uid=os.getuid()),binding)
            release.assert_not_called();approve.assert_not_called();publish.assert_not_called()
            def locked(*args,**kw):
                self.assertEqual(kw["schema_check"](),report)
                kw["approval_check"](plan)
                self.assertEqual(kw["publish_and_verify"](self.root,"fixture"),{"fixture":True})
                return {"revision":self.target,"technical_switch":"PASS"}
            release.side_effect=locked
            result=ch.fresh_ui_release(request,approval,expected_binding=binding,uid=os.getuid())
            self.assertEqual(result["technical_switch"],"PASS")
            approve.assert_called_once_with(approval,binding)
            self.assertEqual(publish.call_args.kwargs["expected_revision"],self.live)
            self.assertEqual(publish.call_args.kwargs["expected_container"],self.old)
            recent.assert_not_called()
            with self.assertRaisesRegex(ValueError,"Fresh UI approval context changed"):
                ch.fresh_ui_release(request,approval,expected_binding={**binding,"target":"e"*40})
            c["recent"]={"anchor":"fixture","capture_name":"fixture"}
            with self.assertRaisesRegex(ValueError,"Distinct fresh UI policy required"):
                ch.fresh_ui_release(request,approval,uid=os.getuid())

    def test_host_recent_description_and_activation_share_exact_context(self):
        contexts=[]
        def approve(context):
            contexts.append(copy.deepcopy(context))
            return {"nonce":"9"*64,"approval_sha256":"8"*64}
        def pair():
            self.assertIsNone(self.running)
            return self.schema_report(),self.schema_report()
        args=dict(risk="high",paths=["public/app.js"],compatible_ui=True,
                  approval_check=approve,schema_check=pair,host_epoch=True)
        stamp=offsite.utc()
        with patch.object(offsite,'utc',return_value=stamp):
            described=self.presentation_extended(**args,describe_only=True)
        self.assertIn("recent_recovery",described)
        self.assertEqual(contexts,[])
        self.assertEqual(self.events,["preflight",("epoch",True),"recent"])
        self.assertEqual(self.phases(),[])
        self.assertEqual(self.running,"old")
        with patch.object(offsite,'utc',return_value=stamp):
            accepted=self.presentation_extended(**args)
        self.assertEqual(accepted["technical_switch"],"PASS")
        self.assertEqual(contexts,[described,described])
        self.assertEqual(self.phases(),["ACCEPTED"])
        for event in ("snapshot","encrypt","proof"):
            self.assertNotIn(event,self.events)

    def test_compatible_ui_reuses_point_with_paired_noop_and_approval(self):
        contexts=[]
        def approve(context):
            contexts.append(copy.deepcopy(context))
            return {"nonce":"9"*64,"approval_sha256":"8"*64}
        def pair():
            self.assertIsNone(self.running)
            self.events.append("pair")
            return self.schema_report(),self.schema_report()
        result=self.presentation_extended(risk="high",
            paths=["public/app.js","public/index.html","ops/server_rehearsal.py"],
            compatible_ui=True,approval_check=approve,schema_check=pair)
        self.assertEqual(result["technical_switch"],"PASS")
        self.assertEqual(contexts[0],contexts[1])
        self.assertTrue(contexts[0]["compatible_ui_noop"])
        self.assertEqual(self.events.count("pair"),2)
        for event in ("snapshot","encrypt","proof"):
            self.assertNotIn(event,self.events)
        state=json.loads(next(self.backups.glob("*/state.json")).read_bytes())
        self.assertEqual(state["recovery_mode"],"recent-verified-compatible-ui")
        self.assertEqual(state["phase"],"ACCEPTED")

    def test_compatible_ui_backend_or_missing_approval_holds_before_create(self):
        approve=lambda _:{"nonce":"9"*64,"approval_sha256":"8"*64}
        pair=lambda:(self.schema_report(),self.schema_report())
        for paths,approval in ((["public/app.js","server/app.mjs"],approve),
            (["public/app.js",".github/workflows/ci.yml"],approve),
            (["public/app.js"],None)):
            with self.subTest(paths=paths,approved=bool(approval)),self.assertRaises(ValueError):
                self.presentation_extended(risk="high",paths=paths,compatible_ui=True,
                    approval_check=approval,schema_check=pair)
            self.assertNotIn("create",self.events)
            self.assertEqual(self.phases(),[])

    def test_compatible_ui_paired_schema_drift_or_pending_never_switches(self):
        for fault in ("mismatch","pending","unpaired","late-drift"):
            with self.subTest(fault=fault):
                self.backups=self.root/fault;self.backups.mkdir(mode=0o700)
                attempts=[]
                def pair():
                    attempts.append(True)
                    old=self.schema_report()
                    if fault=="unpaired":return old
                    if fault=="pending":return old,self.schema_report(decision="pending")
                    if fault=="mismatch" or fault=="late-drift" and len(attempts)>1:
                        return old,self.schema_report(evidenceSha256="e"*64)
                    return old,old
                with self.assertRaises(ValueError):
                    self.presentation_extended(risk="high",paths=["public/app.js"],
                        compatible_ui=True,approval_check=lambda _:{"nonce":"9"*64,"approval_sha256":"8"*64},
                        schema_check=pair)
                self.assertEqual(self.running,"old")
                self.assertNotIn("switch",self.events)
                self.assertNotIn("snapshot",self.events)
                self.assertEqual(self.phases(),["ROLLED_BACK"])

    def continuity_fixture(self):
        import datetime as dt
        from ops import capture_host as cap
        now=offsite.utc().replace(microsecond=0)
        anchor_at=now-dt.timedelta(seconds=30)
        captured=now-dt.timedelta(seconds=15)
        stamp=lambda value:value.strftime("%Y-%m-%dT%H:%M:%SZ")
        anchor={"format":1,"live":self.live,"old_id":self.old,
                "runtime_sha256":"4"*64,"schema_plan_sha256":cr.release_approval.digest(self.schema_report()),
                "storage_identity_sha256":"5"*64,"coverage_sha256":"6"*64,
                "release_inventory_sha256":cr.release_approval.digest([])}
        raw=offsite.json_bytes(anchor)
        scope={"format":1,"kind":"compatible-ui-continuity-v1",
               "anchor_sha256":hashlib.sha256(raw).hexdigest(),
               "coverage_sha256":anchor["coverage_sha256"],"storage_scope_sha256":"7"*64}
        scope_raw=offsite.json_bytes(scope)
        identity=(1,2,int(anchor_at.timestamp())*10**9)
        root={"live":self.live,"old_id":self.old,"independent_restore_verified":True,
              "deploy_authorized":False,"schema_not_before":stamp(anchor_at),
              "journal_not_before_ns":0,"captured_at":stamp(captured),
              "capture_epoch_sha256":"8"*64,"signed_ack_sha256":"9"*64,
              "snapshot_id":"snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"+self.digest[:12]}
        def proof(active=None):
            inventory=cap.epoch_release_inventory(self.backups,os.getuid(),active=active,include_rows=True)
            return cap.verify_continuity_chain(anchor,raw,scope,scope_raw,
                    inventory[2],inventory[3],identity,root,"3"*64)
        return cap,anchor,raw,scope,scope_raw,identity,root,proof

    def test_two_approved_continuity_switches_reuse_same_origin_without_capture(self):
        cap,anchor,raw,scope,scope_raw,identity,root,proof=self.continuity_fixture()
        normal=self.preflight
        def eligible(*args):
            return {**normal(*args),"paths":["public/style.css"],"risk":"presentation"}
        def observe(*,running,active=None):
            self.assertEqual(self.running,"old" if running else None)
            self.assertEqual(active is None,running)
            value=proof(active)
            self.assertEqual((value["live"],value["old_id"]),(self.live,self.old))
            self.events.append(("continuity",running))
            return value
        def schema():
            self.assertIsNone(self.running)
            return self.schema_report(),self.schema_report()
        def successor(ident,value):
            self.assertEqual((ident,self.running),(self.new,"new"))
            return {"from_runtime_sha256":value["runtime_sha256"],
                    "to_runtime_sha256":hashlib.sha256(ident.encode()).hexdigest()}
        def run(nonce,describe=False):
            def approve(ctx):
                self.assertTrue(ctx["continuity_ui_noop"])
                self.assertEqual(ctx["recent_recovery"]["snapshot_id"],root["snapshot_id"])
                return {"nonce":nonce,"approval_sha256":"8"*64}
            return cr.locked_continuity_ui_release(self,self.backups,self.lock,live=self.live,
                target=self.target,old_id=self.old,expected_image=self.image,approve_target=self.target,
                attest_continuity=observe,approval_check=approve,schema_check=schema,
                describe_only=describe,uid=os.getuid())
        with patch.object(self,"preflight",side_effect=eligible), \
             patch.object(self,"continuity_successor",side_effect=successor,create=True):
            described=run("1"*64,True)
            self.assertTrue(described["continuity_ui_noop"])
            self.assertEqual(self.phases(),[])
            first=run("1"*64)
            self.assertEqual(first["technical_switch"],"PASS")
            p1=proof()
            self.assertEqual(p1["live"],self.target)
            self.assertEqual(p1["old_id"],self.new)
            self.live,self.old=self.target,self.new
            self.target,self.new,self.image="d"*40,"f"*64,"sha256:"+"a"*64
            self.running="old"
            second=run("2"*64)
            self.assertEqual(second["snapshot_id"],first["snapshot_id"])
            self.assertEqual(second["technical_switch"],"PASS")
            p2=proof()
            self.assertEqual((p2["live"],p2["old_id"]),(self.target,self.new))
            self.assertEqual(p2["origin_proof_sha256"],p1["origin_proof_sha256"])
            self.assertNotEqual(p2["history_sha256"],p1["history_sha256"])
            self.assertEqual(self.phases(),["ACCEPTED","ACCEPTED"])
            self.assertNotIn("snapshot",self.events)
            self.assertNotIn("encrypt",self.events)
            self.assertNotIn("proof",self.events)
            self.assertFalse(list(self.backups.glob("*/native")))
            for folder in self.backups.iterdir():
                state=json.loads((folder/"state.json").read_bytes())
                self.assertEqual(state["recovery_mode"],"recent-verified-continuity-ui")
                self.assertIn("ui_continuity",state)
        inv=cap.epoch_release_inventory(self.backups,os.getuid(),include_rows=True)
        for key,changed in (("phase","ROLLED_BACK"),("schema_plan_sha256","0"*64),
                            ("recovery_proof_sha256","0"*64),("old_id","0"*64),
                            ("ui_continuity",None)):
            states=copy.deepcopy(inv[3])
            first=min(inv[2],key=lambda row:row[3])[0]
            states[first][key]=changed
            with self.subTest(key=key),self.assertRaises(ValueError):
                cap.verify_continuity_chain(anchor,raw,scope,scope_raw,inv[2],states,
                                            identity,root,"3"*64)
        with self.assertRaises(ValueError):
            cap.verify_continuity_chain(anchor,raw,scope,scope_raw,inv[2],inv[3],
                                        identity,{**root,"signed_ack_sha256":"0"*64},"3"*64)
        with self.assertRaises(ValueError):
            cap.verify_continuity_chain(anchor,raw,scope,scope_raw,inv[2],inv[3],
                                        identity,root,"0"*64)

    def test_continuity_drift_or_rollback_never_records_accepted_link(self):
        cap,anchor,raw,scope,scope_raw,identity,root,proof=self.continuity_fixture()
        normal=self.preflight
        def eligible(*args):
            return {**normal(*args),"paths":["public/style.css"],"risk":"presentation"}
        def observe(*,running,active=None):
            value=proof(active)
            return value if running else {**value,"storage_scope_sha256":"0"*64}
        with patch.object(self,"preflight",side_effect=eligible), \
             patch.object(self,"continuity_successor",create=True) as successor:
            with self.assertRaisesRegex(ValueError,"UI continuity changed"):
                cr.locked_continuity_ui_release(self,self.backups,self.lock,live=self.live,
                    target=self.target,old_id=self.old,expected_image=self.image,approve_target=self.target,
                    attest_continuity=observe,approval_check=lambda ctx:{"nonce":"1"*64,"approval_sha256":"8"*64},
                    schema_check=lambda:(self.schema_report(),self.schema_report()),uid=os.getuid())
            successor.assert_not_called()
        self.assertEqual(self.running,"old")
        self.assertEqual(self.phases(),["ROLLED_BACK"])
        with self.assertRaises(ValueError):proof()
        self.assertNotIn("switch",self.events)

    def test_presentation_reuses_verified_point_without_fresh_snapshot(self):
        result=self.presentation_extended()
        self.assertEqual(result["technical_switch"],"PASS")
        self.assertEqual(result["client_acceptance"],"PENDING")
        self.assertEqual(self.events,["preflight",("epoch",True),"recent","create","validate",
            ("old",True),"stop",("old",False),"validate","pre-switch",
            ("epoch",False),"recent",("old",False),"switch","smoke","commit","smoke"])
        state=json.loads(next(self.backups.glob("*/state.json")).read_bytes())
        self.assertEqual(state["phase"],"ACCEPTED")
        self.assertEqual(state["recovery_mode"],"recent-verified-presentation")
        self.assertEqual(state["snapshot_id"],result["snapshot_id"])
        self.assertNotIn("captured_at",state)
        self.assertIn("stopped_at",state)
        self.assertRegex(state["recovery_proof_sha256"],r"^[0-9a-f]{64}$")
        self.assertFalse(list(self.backups.glob("*/native")))

    def test_approved_presentation_binds_exact_recent_proof_and_schema(self):
        contexts=[]
        def approve(context):
            contexts.append(copy.deepcopy(context))
            self.events.append("approve")
            return {"nonce":"9"*64,"approval_sha256":"8"*64}
        def schema():
            self.assertIsNone(self.running)
            self.events.append("schema")
            return self.schema_report()
        result=self.presentation_extended(approval_check=approve,schema_check=schema)
        self.assertEqual(result["technical_switch"],"PASS")
        self.assertEqual(len(contexts),2)
        self.assertEqual(contexts[0],contexts[1])
        bound=contexts[0]["recent_recovery"]
        self.assertEqual(bound["snapshot_id"],result["snapshot_id"])
        self.assertIs(bound["independent_restore_verified"],True)
        self.assertEqual(bound["epoch_binding"]["schema_plan_sha256"],cr.release_approval.digest(self.schema_report()))
        self.assertEqual(bound["epoch_binding"]["capture_evidence_sha256"],bound["capture_evidence_sha256"])
        self.assertEqual(bound["epoch_binding"]["snapshot_id"],bound["snapshot_id"])
        self.assertEqual(bound["epoch_binding"]["storage_identity_sha256"],"d"*64)
        self.assertEqual(bound["epoch_binding"]["epoch_ledger_sha256"],"e"*64)
        self.assertLess(self.events.index("approve"),self.events.index("create"))
        self.assertEqual(self.events.count("schema"),2)
        self.assertNotIn("snapshot",self.events)
        self.assertNotIn("encrypt",self.events)
        state=json.loads(next(self.backups.glob("*/state.json")).read_bytes())
        self.assertEqual(state["recovery_proof_sha256"],cr.release_approval.digest(bound))
        self.assertEqual(state["schema_plan_sha256"],cr.release_approval.digest(self.schema_report()))
        self.assertEqual(state["approval"]["nonce"],"9"*64)

    def test_approved_presentation_rejects_missing_gate_before_mutation(self):
        approve=lambda _:{"nonce":"9"*64,"approval_sha256":"8"*64}
        for args in ({"approval_check":approve},{"schema_check":self.schema_report}):
            with self.subTest(args=args):
                with self.assertRaises(ValueError):
                    self.presentation_extended(**args)
                self.assertNotIn("create",self.events)
                self.assertEqual(self.phases(),[])

    def test_approved_presentation_drift_and_expiry_never_switch(self):
        for fault in ("schema","approval","proof"):
            with self.subTest(fault=fault):
                self.backups=self.root/fault
                self.backups.mkdir(mode=0o700)
                attempts=[]
                def approve(context):
                    attempts.append(context)
                    if fault=="approval" and len(attempts)>1:
                        raise ValueError("Expired approval")
                    return {"nonce":"9"*64,"approval_sha256":"8"*64}
                reports=iter([self.schema_report(),self.schema_report(expectedStateSha256="d"*64) if fault=="schema" else self.schema_report()])
                with self.assertRaises(ValueError):
                    self.presentation_extended(approval_check=approve,schema_check=lambda:next(reports),
                        fail="changed" if fault=="proof" else None)
                self.assertEqual(self.running,"old")
                self.assertNotIn("switch",self.events)
                self.assertNotIn("snapshot",self.events)
                self.assertEqual(self.phases(),["ROLLED_BACK"])

    def test_approved_presentation_epoch_bound_before_create_and_switch(self):
        for fault in ("timestamp","wrong-capture","extra","wrong-schema","storage-drift","ledger-drift"):
            with self.subTest(fault=fault):
                self.backups=self.root/fault
                self.backups.mkdir(mode=0o700)
                with self.assertRaises(ValueError):
                    self.presentation_extended(epoch_fault=fault,
                        approval_check=lambda _:{"nonce":"9"*64,"approval_sha256":"8"*64},
                        schema_check=self.schema_report)
                self.assertEqual(self.running,"old")
                self.assertNotIn("switch",self.events)
                self.assertNotIn("snapshot",self.events)
                self.assertNotIn("encrypt",self.events)
                if fault in ("timestamp","wrong-capture","extra"):
                    self.assertNotIn("create",self.events)
                    self.assertEqual(self.phases(),[])
                else:
                    self.assertEqual(self.phases(),["ROLLED_BACK"])

    def test_presentation_ineligible_or_missing_proof_never_creates_candidate(self):
        for kwargs in ({"risk":"high"},{"paths":["public/style.css","server/app.mjs"]},
                       {"paths":["public/style.css",".github/workflows/ci.yml"]},
                       {"paths":["docs/fixture.md"]},{"fail":"missing"},{"approve":"0"*40}):
            with self.subTest(kwargs=kwargs):
                with self.assertRaises(ValueError):
                    self.presentation_extended(**kwargs)
                self.assertEqual(self.running,"old")
                self.assertNotIn("create",self.events)
                self.assertNotIn("stop",self.events)
                self.assertEqual(self.phases(),[])

    def test_presentation_revalidation_failure_resumes_old(self):
        for fail in ("expired","changed"):
            with self.subTest(fail=fail):
                with self.assertRaises(ValueError):
                    self.presentation_extended(fail=fail)
                self.assertEqual(self.running,"old")
                self.assertIn(("rollback",self.new),self.events)
                self.assertNotIn("switch",self.events)
                self.assertEqual(self.phases()[-1],"ROLLED_BACK")

    def test_presentation_switch_or_smoke_failure_keeps_data_and_old_runtime(self):
        for fail in ("switch","smoke"):
            with self.subTest(fail=fail):
                self.failure=fail
                with self.assertRaises(RuntimeError):
                    self.presentation_extended()
                self.assertEqual(self.running,"old")
                self.assertIn(("rollback",self.new),self.events)
                self.assertNotIn("snapshot",self.events)
                self.assertNotIn("commit",self.events)
                self.assertEqual(self.phases()[-1],"ROLLED_BACK")

    def test_presentation_lock_and_failed_rollback_hold(self):
        with self.lock.open("r+") as locked:
            fcntl.flock(locked,fcntl.LOCK_EX|fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.presentation_extended()
        self.assertEqual(self.events,[])
        self.failure="rollback"
        with self.assertRaisesRegex(RuntimeError,"rollback failed"):
            self.presentation_extended(fail="changed")
        self.assertEqual(self.phases(),["ROLLBACK_INTENT"])
        self.assertNotIn("switch",self.events)
        self.running="old"  # even manual resume cannot erase the journal HOLD
        with self.assertRaisesRegex(ValueError,"Unreconciled prior release"):
            self.presentation_extended()
        self.assertEqual(self.events,[])

    def test_both_release_paths_hold_on_unreconciled_server_activation(self):
        p=self.backups/"server-release-wallpaper-fixture"
        p.mkdir(mode=0o700)
        cr.capture_point.durable_json(p/"state.json",{"phase":"HOLD"})
        for invoke in (self.invoke,self.presentation_extended):
            with self.assertRaisesRegex(ValueError,"Unreconciled prior release"):
                invoke()
            self.assertEqual(self.events,[])

    def test_recent_proof_receives_previous_release_boundary(self):
        p=self.backups/"server-release-schema-fixture"
        p.mkdir(mode=0o700)
        cr.capture_point.durable_json(p/"state.json",{"phase":"ACCEPTED"})
        boundary=(p/"state.json").stat().st_mtime_ns
        seen=[]
        self.presentation_extended(seen_boundaries=seen)
        self.assertEqual(seen,[boundary,boundary])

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
        (repo/"ops").mkdir()
        (repo/"ops"/"release_ci_host.py").write_text("# Reviewed nonruntime verifier fixture")
        git("add",".");git("commit","-m","operator only")
        (repo/"public"/"app.js").write_text("new")
        git("commit","-am","ui")
        target=git("rev-parse","HEAD")
        git("update-ref","refs/remotes/origin/main",target)
        plan=cr.compatible_plan(repo,live,target)
        self.assertEqual(plan["risk"],"high")
        self.assertFalse(plan["deploy_authorized"])
        self.assertFalse(plan["migration_allowed"])
        self.assertIn("ops/release_ci_host.py",plan["paths"])
        (repo/"ops"/"unknown.py").write_text("# Unreviewed operation")
        git("add",".");git("commit","-m","unknown ops")
        git("update-ref","refs/remotes/origin/main",git("rev-parse","HEAD"))
        with self.assertRaisesRegex(ValueError,"Runtime or unreviewed path changed"):
            cr.compatible_plan(repo,live,git("rev-parse","HEAD"))
        git("rm","ops/unknown.py");git("commit","-m","remove unknown ops")
        (repo/"server"/"main.mjs").write_text("changed")
        git("commit","-am","backend")
        target=git("rev-parse","HEAD")
        git("update-ref","refs/remotes/origin/main",target)
        with self.assertRaises(ValueError):
            cr.compatible_plan(repo,live,target)


    def test_exact_reviewed_ui_projection_and_protected_ci(self):
        repo=self.root/"review-repo";repo.mkdir()
        def git(*args):
            return subprocess.check_output(["git","-C",str(repo),*args],stderr=subprocess.DEVNULL).decode().strip()
        git("init","-b","main")
        git("config","user.email","fixture@example.invalid");git("config","user.name","Fixture")
        for path in sorted(cr.ASSETS|{"server/main.mjs","package.json","package-lock.json","Dockerfile",
                ".dockerignore",".github/workflows/ci.yml"}):
            p=repo/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_text("fixture "+path)
        git("add",".");git("commit","-m","live")
        live=git("rev-parse","HEAD")
        git("switch","-c","review")
        (repo/"public/app.js").write_text("reviewed UI")
        git("commit","-am","UI");target=git("rev-parse","HEAD")
        git("switch","-c","review-base",live);git("merge","--no-ff","review","-m","test merge")
        merge=git("rev-parse","HEAD")
        git("switch","main")
        (repo/"public/app.js").write_text("reviewed UI")
        (repo/"server/main.mjs").write_text("different main backend")
        git("commit","-am","main");unjoined=git("rev-parse","HEAD")
        git("update-ref","refs/remotes/origin/main",unjoined)
        review={"pr":123,"merge":merge,"main":unjoined,"main_ci_run":456,"workflow_id":789}
        with self.assertRaises(subprocess.CalledProcessError):
            cr.reviewed_ui_plan(repo,live,target,review)
        # Explicit source-only ancestry integration, retaining main bytes.
        before=git("rev-parse","HEAD^{tree}")
        git("merge","-s","ours","--no-ff","review","-m","retain reviewed UI lineage")
        self.assertEqual(git("rev-parse","HEAD^{tree}"),before)
        main=git("rev-parse","HEAD")
        git("update-ref","refs/remotes/origin/main",main)
        review["main"]=main
        plan=cr.reviewed_ui_plan(repo,live,target,review)
        self.assertEqual(plan["paths"],["public/app.js"])
        self.assertFalse(plan["migration_allowed"]);self.assertFalse(plan["deploy_authorized"])
        self.assertEqual(plan["review_ui"]["tree"],git("rev-parse",merge+"^{tree}"))
        with self.assertRaises(ValueError):
            cr.reviewed_ui_plan(repo,live,target,{**review,"merge":main})
        with self.assertRaises(ValueError):
            cr.reviewed_ui_plan(repo,live,target,{**review,"pr":True})
        cfg={"repo":repo,"target":target,"review":review,"ci_run":12,"ci_attestation":repo/"fixture.json"}
        receipt={"review":{"repository":ch.REPO,"revision":target,"run_id":12,
            "event":"pull_request","status":"completed","conclusion":"success","pr":123,
            "base":live,"merge":merge,"tree":plan["review_ui"]["tree"],"workflow_id":789,
            "workflow_blob":plan["review_ui"]["workflow_blob"]},
            "main":{"repository":ch.REPO,"revision":main,"run_id":456,"event":"push",
                "status":"completed","conclusion":"success"}}
        raw=offsite.json_bytes(receipt)
        refs=(target+"\trefs/pull/123/head\n"+merge+"\trefs/pull/123/merge\n").encode()
        with patch.object(ch.capture_host,"protected_bytes",return_value=raw), \
             patch.object(ch,"command",return_value=refs) as cmd, \
             patch.object(ch,"remote_main") as remote:
            self.assertEqual(ch.reviewed_ci(cfg,live),(plan,hashlib.sha256(raw).hexdigest()))
            remote.assert_called_once_with({"target":main})
            self.assertEqual(cmd.call_args.args[-2:],("refs/pull/123/head","refs/pull/123/merge"))
            cmd.return_value=refs.replace(merge.encode(),main.encode())
            with self.assertRaisesRegex(cr.ReleaseHold,"REMOTE_REVIEW_MISMATCH"):ch.reviewed_ci(cfg,live)
        with patch.object(ch.capture_host,"protected_bytes",return_value=offsite.json_bytes({
                **receipt,"review":{**receipt["review"],"tree":"0"*40}})):
            with self.assertRaisesRegex(ValueError,"CI required"):ch.reviewed_ci(cfg,live)
        (repo/"public/app.js").write_text("drift")
        git("commit","-am","drift");changed=git("rev-parse","HEAD")
        git("update-ref","refs/remotes/origin/main",changed)
        with self.assertRaisesRegex(ValueError,"current-main UI"):
            cr.reviewed_ui_plan(repo,live,target,{**review,"main":changed})
        git("switch","-c","bad-review",live)
        (repo/"public/app.js").write_text("reviewed UI")
        (repo/"server/main.mjs").write_text("unexpected backend")
        git("commit","-am","bad projection");bad=git("rev-parse","HEAD")
        git("switch","-c","bad-base",live);git("merge","--no-ff","bad-review","-m","bad test merge")
        badmerge=git("rev-parse","HEAD")
        git("switch","main")
        git("merge","-s","ours","--no-ff","bad-review","-m","bad lineage")
        badmain=git("rev-parse","HEAD")
        git("update-ref","refs/remotes/origin/main",badmain)
        with self.assertRaisesRegex(ValueError,"Only reviewed public assets"):
            cr.reviewed_ui_plan(repo,live,bad,{**review,"main":badmain,"merge":badmerge})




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

    def test_delivery_plan_skips_artifact_for_tooling_and_preserves_outstanding_runtime(self):
        from unittest.mock import Mock,call
        with tempfile.TemporaryDirectory() as td:
            repo=Path(td)
            def git(*args):
                return subprocess.check_output(["git","-C",td,*args],
                    stderr=subprocess.DEVNULL).decode().strip()
            git("init","-b","main");git("config","user.name","Fixture")
            git("config","user.email","fixture@example.invalid")
            (repo/"public").mkdir();(repo/"public/app.js").write_text("old")
            def commit(message):
                git("add","-A");git("commit","-m",message)
                rev=git("rev-parse","HEAD");git("update-ref","refs/remotes/origin/main",rev)
                return rev
            live=commit("live")
            (repo/"ops").mkdir();(repo/"ops/tool.py").write_text("# neutral")
            target=commit("tooling")
            cfg={"repo":repo,"capture_config":repo/"capture","target":target,
                 "ci_run":12,"ci_attestation":repo/"ci"}
            old={"expected_revision":live,"expected_container":self.old_id}
            adapter=Mock()
            def receipt():
                return offsite.json_bytes({"repository":ch.REPO,"revision":cfg["target"],
                   "run_id":12,"event":"push","status":"completed","conclusion":"success"})
            def describe():
                return ch.describe_delivery(repo/"request")
            with patch.object(ch,"config",return_value=cfg), \
                 patch.object(ch.capture_host,"load_config",return_value=old), \
                 patch.object(ch.capture_host,"prepare",return_value=(adapter,None)), \
                 patch.object(ch.capture_host,"protected_bytes",side_effect=lambda p,n:receipt()) as read, \
                 patch.object(ch,"remote_main") as remote, \
                 patch.object(ch,"load_artifact") as artifact,patch.object(ch,"build_image") as build, \
                 patch.object(ch,"Host") as host:
                plan=describe()
                self.assertEqual(plan["delivery"]["route"],"source-only")
                self.assertEqual(plan["delivery"]["build"],"none")
                self.assertFalse(plan["deploy_authorized"])
                self.assertEqual(adapter.mock_calls,[call.attest(live,self.old_id,running=True)]*2)
                self.assertEqual(remote.call_count,2)
                self.assertEqual(read.call_count,2)
                artifact.assert_not_called();build.assert_not_called();host.assert_not_called()
                (repo/"public/app.js").write_text("updated")
                cfg["target"]=commit("runtime")
                self.assertEqual(describe()["delivery"]["route"],"schema-check")
                artifact.assert_not_called();build.assert_not_called();host.assert_not_called()
                with patch.object(ch,"exact_ci",side_effect=["a"*64,"b"*64]):
                    with self.assertRaisesRegex(ValueError,"Delivery inputs changed"):describe()
                with patch.object(ch,"config",side_effect=[cfg,{**cfg,"ci_run":13}]):
                    with self.assertRaisesRegex(ValueError,"Delivery inputs changed"):describe()
                with patch.object(ch.capture_host,"protected_bytes",return_value=b"{}"):
                    with self.assertRaises(ValueError):describe()
                artifact.assert_not_called();build.assert_not_called();host.assert_not_called()

    def test_rollback_disables_candidate_restart_before_stop_then_renames_and_resumes(self):
        self.rows[self.old_id]["Name"]="/"+self.archived
        self.rows[self.old_id]["State"]["Running"]=False
        self.rows[self.old_id]["HostConfig"]["RestartPolicy"]["Name"]="no"
        self.rows[self.new_id]["Name"]="/"+self.name
        self.rows[self.new_id]["State"]["Running"]=True
        with patch.object(ch,"proxy"):
            self.host.rollback(self.new_id,self.candidate,self.archived)
        self.assertEqual(self.m.running_apps(),{self.old_id})
        self.assertEqual(self.events,[
           ("update","--restart=no",self.new_id),("stop","-t","300",self.new_id),
           ("rename",self.new_id,self.candidate),("rename",self.old_id,self.name),
           ("update","--restart=unless-stopped",self.old_id),("resume",self.old_id)])

    def test_rollback_restart_fence_rejects_lost_update_or_later_drift(self):
        for fault in ("lost-update","ineffective-update","restarting","policy-drift","old-policy","old-drift","competitor"):
            with self.subTest(fault=fault):
                self.setUp()
                old,new=self.rows[self.old_id],self.rows[self.new_id]
                old["Name"]="/"+self.archived
                old["State"]["Running"]=False
                old["HostConfig"]["RestartPolicy"]["Name"]="no"
                new["Name"]="/"+self.name
                new["State"]["Running"]=True
                new["HostConfig"]["RestartPolicy"]["Name"]="unless-stopped"
                if fault=="old-drift":
                    old["Mounts"][0]["RW"]=True
                def command(*a,**kw):
                    if a[1]=="update" and a[-1]==self.new_id:
                        if fault=="lost-update":
                            raise subprocess.TimeoutExpired("fixture",1)
                        if fault=="ineffective-update":
                            self.events.append(tuple(a[1:]));return
                    if a[1]=="update" and a[-1]==self.old_id and fault=="old-policy":
                        self.events.append(tuple(a[1:]));return
                    self.docker_run(*a,**kw)
                    if a[1]=="stop" and fault=="restarting":
                        new["State"]["Restarting"]=True
                    if a[1]=="rename" and a[-1]==self.candidate and fault=="policy-drift":
                        new["HostConfig"]["RestartPolicy"]["Name"]="unless-stopped"
                    if a[1]=="rename" and a[-1]==self.name and fault=="competitor":
                        self.rows["9"*64]={"State":{"Running":True}}
                self.m.run=command
                with patch.object(ch,"proxy") as proxy:
                    with self.assertRaises((ValueError,subprocess.TimeoutExpired)):
                        self.host.rollback(self.new_id,self.candidate,self.archived)
                    proxy.assert_not_called()
                self.assertNotIn(("resume",self.old_id),self.events)
                self.assertFalse(old["State"]["Running"])
                if fault in ("lost-update","ineffective-update","old-drift"):
                    self.assertNotIn(("stop","-t","300",self.new_id),self.events)
                if fault=="old-drift":
                    self.assertEqual(self.events,[])

    def test_mutation_hold_disables_restart_and_never_resumes_or_renames(self):
        self.rows[self.old_id]["Name"]="/"+self.archived
        self.rows[self.old_id]["State"]["Running"]=False
        self.rows[self.new_id]["Name"]="/"+self.name
        self.rows[self.new_id]["State"]["Running"]=True
        self.rows[self.new_id]["HostConfig"]["RestartPolicy"]["Name"]="unless-stopped"
        self.host.hold_after_mutation(self.new_id,self.candidate,self.archived)
        self.assertEqual(self.m.running_apps(),set())
        self.assertEqual(self.events,[("update","--restart=no",self.old_id),
            ("update","--restart=no",self.new_id),("stop","-t","300",self.new_id)])
        self.assertEqual(self.rows[self.old_id]["Name"],"/"+self.archived)
        self.assertEqual(self.rows[self.new_id]["Name"],"/"+self.name)

    def test_mutation_hold_rejects_unknown_container_configuration(self):
        self.rows[self.new_id]["Mounts"][0]["RW"]=True
        with self.assertRaisesRegex(ValueError,"mount"):
            self.host.hold_after_mutation(self.new_id,self.candidate,self.archived)
        self.assertEqual(self.events,[])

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

    def test_pre_switch_reports_timeout_stage_without_running_later_checks(self):
        plan={"fixture":True}
        self.host.artifact["assets"]={}
        args=(self.live,self.target,self.old_id,self.image)
        for failed,code in enumerate(("RELEASE_CI_TIMEOUT","RELEASE_ARTIFACT_TIMEOUT",
                                     "RELEASE_IMAGE_TIMEOUT","RELEASE_PROXY_TIMEOUT",
                                     "RELEASE_OLD_TIMEOUT")):
            with patch.object(ch,"ci_and_main",return_value=(plan,"ci")) as ci, \
                 patch.object(ch,"load_artifact",return_value=self.host.artifact) as artifact, \
                 patch.object(ch,"validate_image") as image, \
                 patch.object(ch,"proxy") as proxy, \
                 patch.object(self.host,"attest_old") as old:
                checks=[ci,artifact,image,proxy,old]
                checks[failed].side_effect=subprocess.TimeoutExpired("private fixture",14)
                with self.assertRaisesRegex(cr.ReleaseHold,code) as caught:
                    self.host.pre_switch(*args)
                self.assertEqual(cr.failure_code(caught.exception),code)
                for i,check in enumerate(checks):
                    self.assertEqual(check.call_count,int(i<=failed))
                self.assertEqual(self.events,[])
        with patch.object(ch,"ci_and_main",return_value=(plan,"ci")), \
             patch.object(ch,"load_artifact",return_value=self.host.artifact), \
             patch.object(ch,"validate_image"),patch.object(ch,"proxy"), \
             patch.object(self.host,"attest_old") as old:
            self.host.pre_switch(*args)
            old.assert_called_once_with(running=False)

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

    def test_review_refs_retry_transport_but_never_retry_missing_or_wrong_refs(self):
        review={"pr":123,"merge":"b"*40}
        target="a"*40
        refs=(target+"\trefs/pull/123/head\n"+review["merge"]+"\trefs/pull/123/merge\n").encode()
        with patch.object(ch,"command",side_effect=[subprocess.TimeoutExpired("private fixture",14),refs]) as cmd, patch.object(ch.time,"sleep") as pause:
            ch.remote_review_refs(review,target)
            self.assertEqual(cmd.call_count,2)
            pause.assert_called_once_with(1)
            self.assertEqual(cmd.call_args.args[-2:],("refs/pull/123/head","refs/pull/123/merge"))
        for bad in (b"wrong",refs.splitlines()[0],refs+refs):
            with patch.object(ch,"command",return_value=bad) as cmd, patch.object(ch.time,"sleep") as pause:
                with self.assertRaisesRegex(cr.ReleaseHold,"REMOTE_REVIEW_MISMATCH"):
                    ch.remote_review_refs(review,target)
                cmd.assert_called_once()
                pause.assert_not_called()
        with patch.object(ch,"command",side_effect=subprocess.CalledProcessError(2,"private fixture")) as cmd, patch.object(ch.time,"sleep") as pause:
            with self.assertRaisesRegex(cr.ReleaseHold,"REMOTE_REVIEW_MISMATCH"):
                ch.remote_review_refs(review,target)
            cmd.assert_called_once()
            pause.assert_not_called()
        with patch.object(ch,"command",side_effect=subprocess.TimeoutExpired("private fixture",14)) as cmd, patch.object(ch.time,"sleep") as pause:
            with self.assertRaisesRegex(cr.ReleaseHold,"REMOTE_REVIEW_UNAVAILABLE") as caught:
                ch.remote_review_refs(review,target)
            self.assertEqual(cmd.call_count,2)
            pause.assert_called_once_with(1)
            self.assertNotIn("private fixture",str(caught.exception))

    def test_timeout_stage_preserves_specific_holds_and_other_failures(self):
        for code in ("RELEASE_CI_TIMEOUT","RELEASE_ARTIFACT_TIMEOUT","RELEASE_IMAGE_TIMEOUT",
                     "RELEASE_PROXY_TIMEOUT","RELEASE_OLD_TIMEOUT"):
            with self.assertRaisesRegex(cr.ReleaseHold,code) as caught:
                with ch.timeout_stage(code):
                    raise subprocess.TimeoutExpired("private fixture",14)
            self.assertEqual(cr.failure_code(caught.exception),code)
            self.assertNotIn("private fixture",str(caught.exception))
        with self.assertRaisesRegex(cr.ReleaseHold,"REMOTE_REVIEW_MISMATCH"):
            with ch.timeout_stage("RELEASE_CI_TIMEOUT"):
                raise cr.ReleaseHold("REMOTE_REVIEW_MISMATCH")
        with self.assertRaisesRegex(ValueError,"fixture drift"):
            with ch.timeout_stage("RELEASE_IMAGE_TIMEOUT"):
                raise ValueError("fixture drift")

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


class ContinuityStorageIdentity(unittest.TestCase):
    def test_only_exact_image_revision_and_restart_are_normalized(self):
        from ops import capture_host as cap
        with tempfile.TemporaryDirectory() as td:
            mount=Path(td)/"storage"
            mount.mkdir()
            app={"Config":{"Image":"sha256:"+"a"*64,"User":"node","Env":["FIXTURE=neutral"],
                            "Labels":{"org.opencontainers.image.revision":"b"*40,"other":"fixed"}},
                 "HostConfig":{"RestartPolicy":{"Name":"unless-stopped","MaximumRetryCount":0},
                               "ReadonlyRootfs":True,"OomKillDisable":None},
                 "Mounts":[{"Source":str(mount),"Destination":"/app/storage","Type":"bind","RW":True}],
                 "NetworkSettings":{"Networks":{"fixture":{}}}}
            original=copy.deepcopy(app)
            digest=cap.continuity_storage_identity(app)
            self.assertEqual(app,original)
            new=copy.deepcopy(app)
            new["Config"]["Image"]="sha256:"+"c"*64
            new["Config"]["Labels"]["org.opencontainers.image.revision"]="d"*40
            new["HostConfig"]["RestartPolicy"]={"Name":"no","MaximumRetryCount":0}
            new["HostConfig"]["OomKillDisable"]=False
            self.assertNotEqual(cap.epoch_storage_identity(app),cap.epoch_storage_identity(new))
            self.assertEqual(cap.continuity_storage_identity(new),digest)
            for field,value in (("Env",["FIXTURE=changed"]),("User","root")):
                changed=copy.deepcopy(new);changed["Config"][field]=value
                self.assertNotEqual(cap.continuity_storage_identity(changed),digest)
            mount.rename(Path(td)/"retained")
            mount.mkdir()
            self.assertNotEqual(cap.continuity_storage_identity(new),digest)


class ContinuityHostObservation(unittest.TestCase):
    def test_exact_signed_origin_selection_and_current_successor_observation(self):
        import datetime as dt
        from unittest.mock import Mock
        from ops import capture_host as cap, capture_point as cp
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)
            backups=root/"backups";backups.mkdir(mode=0o700)
            storage=root/"storage";storage.mkdir()
            live,target="a"*40,"b"*40
            old_id,new_id="c"*64,"d"*64
            base,image="sha256:"+"e"*64,"sha256:"+"f"*64
            app={"Config":{"Image":base,"User":"node","Env":["FIXTURE=neutral"],
                            "Labels":{"org.opencontainers.image.revision":live}},
                 "HostConfig":{"RestartPolicy":{"Name":"unless-stopped","MaximumRetryCount":0},
                               "ReadonlyRootfs":True},
                 "Mounts":[{"Source":str(storage),"Destination":"/app/storage","Type":"bind","RW":True}],
                 "NetworkSettings":{"Networks":{"fixture":{}}}}
            now=offsite.utc().replace(microsecond=0)
            anchor_at=now-dt.timedelta(seconds=60)
            captured=now-dt.timedelta(seconds=30)
            stamp=lambda d:d.strftime("%Y-%m-%dT%H:%M:%SZ")
            anchor_path=root/"recent-ui-anchor.json"
            scope_path=root/"recent-ui-continuity.json"
            report={"format":1,"operation":"check","decision":"no-op",
                    "expectedStateSha256":"a"*64,"schemaContractSha256":"b"*64,
                    "evidenceSha256":"c"*64,"pending":[],"reconciliation":[],
                    "writeAuthorized":False,"deployAuthorized":False}
            anchor={"format":1,"live":live,"old_id":old_id,
                    "runtime_sha256":cap.runtime_sha(app),
                    "schema_plan_sha256":cr.release_approval.digest(report),
                    "storage_identity_sha256":cap.epoch_storage_identity(app),
                    "release_inventory_sha256":cr.release_approval.digest([]),"coverage_sha256":"1"*64}
            araw=offsite.json_bytes(anchor)
            ai=(1,2,int(anchor_at.timestamp())*10**9)
            scope={"format":1,"kind":"compatible-ui-continuity-v1",
                   "anchor_sha256":hashlib.sha256(araw).hexdigest(),
                   "coverage_sha256":anchor["coverage_sha256"],
                   "storage_scope_sha256":cap.continuity_storage_identity(app)}
            sraw=offsite.json_bytes(scope)
            si=(1,3,ai[2]+1,ai[2]+1)
            name="offsite-capture-fixture0"
            folder=backups/name;folder.mkdir(mode=0o700)
            snap="snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"+"2"*12
            epoch={"format":1,"live":live,"old_id":old_id,"capture_name":name,
                   "schema_not_before":stamp(anchor_at),"snapshot_id":snap,
                   "capture_evidence_sha256":"3"*64,
                   "schema_plan_sha256":anchor["schema_plan_sha256"],
                   "storage_identity_sha256":anchor["storage_identity_sha256"],
                   "epoch_ledger_sha256":cr.release_approval.digest({
                       "anchor_sha256":scope["anchor_sha256"],"anchor_identity":list(ai),
                       "release_inventory_sha256":anchor["release_inventory_sha256"]})}
            eraw=offsite.json_bytes(epoch)
            cp.durable_json(folder/cp.CAPTURE_EPOCH,epoch)
            cp.durable_json(folder/"state.json",{"revision":live,"old_id":old_id,
                "phase":"VERIFIED","captured_at":stamp(captured),"snapshot_id":snap})
            root_proof={"live":live,"old_id":old_id,"snapshot_id":snap,
                        "schema_not_before":stamp(anchor_at),"captured_at":stamp(captured),
                        "journal_not_before_ns":0,"capture_evidence_sha256":"3"*64,
                        "capture_epoch_sha256":hashlib.sha256(eraw).hexdigest(),
                        "signed_ack_sha256":"4"*64,"independent_restore_verified":True,
                        "deploy_authorized":False}
            old={"expected_revision":live,"expected_container":old_id,"expected_image":base,
                 "backup_root":backups,"export":root,"acks":root,"signers":root/"signers"}
            adapter=SimpleNamespace(c=old,attest=Mock(),identity=Mock(return_value=app),
                                    m=SimpleNamespace(run=Mock()))
            uid=os.getuid()
            with patch.object(cap,"read_epoch_anchor",return_value=(anchor,araw,ai)), \
                 patch.object(cap,"read_continuity_scope",return_value=(scope,sraw,si)), \
                 patch.object(cap.release_schema_probe,"read",return_value=report) as schema, \
                 patch.object(cap.release_evidence,"verify_recent_capture",return_value=root_proof) as verified:
                def observe(running=True):
                    return cap.observe_ui_continuity(adapter,anchor_path,scope_path,name,1000,
                        "5"*64,running=running,uid=uid)
                first=observe()
                self.assertEqual(ch.select_continuity_ui_capture(adapter,anchor_path,1000,
                    "5"*64,uid=uid),{"anchor":str(anchor_path),"capture_name":name,"continuity":True})
                self.assertEqual(observe(False),first)
                self.assertEqual(verified.call_args.kwargs["expected_revision"],live)
                self.assertEqual(verified.call_args.kwargs["expected_container"],old_id)
                self.assertEqual(verified.call_args.kwargs["epoch_binding"],epoch)
                self.assertEqual(schema.call_count,1)
                new=copy.deepcopy(app)
                new["Config"]["Image"]=image
                new["Config"]["Labels"]["org.opencontainers.image.revision"]=target
                d=backups/"compatible-release-fixture0";d.mkdir(mode=0o700)
                state={"phase":"ACCEPTED","live":live,"target":target,"old_id":old_id,"new_id":new_id,
                       "image":image,"snapshot_id":snap,"schema_plan_sha256":anchor["schema_plan_sha256"],
                       "recovery_mode":"recent-verified-continuity-ui",
                       "recovery_proof_sha256":cr.release_approval.digest(first),
                       "approval":{"nonce":"6"*64,"approval_sha256":"7"*64},
                       "ui_continuity":{"from_runtime_sha256":cap.runtime_sha(app),
                                        "to_runtime_sha256":cap.runtime_sha(new)}}
                cp.durable_json(d/"state.json",state)
                adapter.c={**old,"expected_revision":target,"expected_container":new_id,"expected_image":image}
                adapter.identity.return_value=new
                current=observe()
                self.assertEqual((current["live"],current["old_id"]),(target,new_id))
                self.assertEqual(current["snapshot_id"],snap)
                self.assertEqual(observe(False),current)
                self.assertEqual(ch.select_continuity_ui_capture(adapter,anchor_path,1000,
                    "5"*64,uid=uid)["capture_name"],name)
                self.assertEqual(verified.call_args.kwargs["expected_revision"],live)
                schema.return_value={**report,"evidenceSha256":"9"*64}
                with self.assertRaisesRegex(ValueError,"Quiesced schema differs"):observe(False)
                schema.return_value=report
                verified.side_effect=ValueError("Invalid signed origin")
                with self.assertRaisesRegex(ValueError,"Invalid signed origin"):observe()
                verified.side_effect=None
                new["Config"]["Env"]=["FIXTURE=changed"]
                with self.assertRaisesRegex(ValueError,"storage scope changed"):observe()
