"""Neutral server evidence fixtures: no installed host or production writes."""
import base64
import copy
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
from types import SimpleNamespace
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from ops import server_host as h, compatible_host as ch, release_approval as a, offsite


class ForwardHoldBinding(unittest.TestCase):
    def setUp(self):
        self.name="server-release-fixture_"
        self.live="a"*40
        self.target="b"*40
        self.old_id="c"*64
        self.new_id="d"*64
        self.base="sha256:"+"e"*64
        self.image="sha256:"+"f"*64
        self.plan={"format":1,"operation":"check","decision":"no-op",
            "expectedStateSha256":"1"*64,"schemaContractSha256":"2"*64,
            "evidenceSha256":"3"*64,"pending":[],"reconciliation":[],
            "writeAuthorized":False,"deployAuthorized":False}
        self.old={"expected_revision":self.live,"expected_container":self.old_id,
                  "expected_image":self.base}
        self.artifact={"live":self.live,"target":self.target,"base_image":self.base,"image":self.image}
        self.state={"phase":"SERVER_FORWARD_HOLD","failed_phase":"CANDIDATE_SMOKE",
            "failure_code":"CANDIDATE_HEALTH","old_runtime_resume_allowed":False,
            "live":self.live,"target":self.target,"old_id":self.old_id,"new_id":self.new_id,
            "image":self.image,"candidate":"private-universe-next-"+self.name,
            "rollback":"private-universe-old-"+self.name,
            "captured_at":"2026-01-02T03:04:05Z",
            "snapshot_id":"snap-20260102T030405Z-"+"4"*12,
            "schema_plan_sha256":a.digest(self.plan),"migration_applied":0,"migration_reconciled":0,
            "approval":{"nonce":"5"*64,"approval_sha256":"6"*64}}
        self.evidence={"revision":self.live,"old_id":self.old_id,
            "encrypted_sha256":"4"*64,"native_tree_sha256":"7"*64,
            "relay_logical_sha256":"8"*64,"workspaces":1,
            "totals":{"mediaCount":0,"mediaBytes":0,"metadataRows":0}}

    def held_runtime(self):
        def row(ident,name,revision,image):
            return {"Id":ident,"Name":name,"Image":image,
                    "Config":{"User":"node","Labels":{"org.opencontainers.image.revision":revision},
                              "Image":image,"Env":["FIXTURE=neutral"]},
                    "HostConfig":{"RestartPolicy":{"Name":"no","MaximumRetryCount":0},
                                  "ReadonlyRootfs":True,"Privileged":False},
                    "Mounts":[],"NetworkSettings":{"Networks":{"fixture":{}}},
                    "State":{"Running":False,"Restarting":False,"ExitCode":0,
                             "StartedAt":"fixture-start","FinishedAt":"fixture-stop"}}
        retained=row(self.old_id,"/"+self.state["rollback"],self.live,self.base)
        target=row(self.new_id,"/private-universe",self.target,self.image)
        normalized=copy.deepcopy(retained)
        normalized["HostConfig"]["RestartPolicy"]={"Name":"unless-stopped","MaximumRetryCount":0}
        self.old["runtime_sha256"]=h.capture_host.runtime_sha(normalized)
        running=set()
        m=SimpleNamespace(NAME="private-universe",
            inspect=lambda ident:retained if ident==self.old_id else target,
            rev=lambda r:r["Config"]["Labels"]["org.opencontainers.image.revision"],
            nets=lambda r:set(r["NetworkSettings"]["Networks"]),
            mountset=lambda r:r["Mounts"],running_apps=lambda:running,
            deps=lambda:None)
        return m,retained,target,running

    def test_held_runtime_requires_exact_stopped_pair_and_prior_runtime_hash(self):
        m,retained,target,running=self.held_runtime()
        result,observed,probe=h.attest_held_runtime(m,self.state,self.old,self.artifact)
        self.assertIs(probe,retained)
        self.assertIs(result,target)
        self.assertEqual(observed["target"]["runtime_sha256"],h.capture_host.runtime_sha(target))
        target["State"]["Running"]=True
        with self.assertRaises(ValueError):
            h.attest_held_runtime(m,self.state,self.old,self.artifact)
        target["State"]["Running"]=False
        running.add("other")
        with self.assertRaises(ValueError):
            h.attest_held_runtime(m,self.state,self.old,self.artifact)
        running.clear()
        target["Config"]["Env"]=["FIXTURE=drift"]
        with self.assertRaises(ValueError):
            h.attest_held_runtime(m,self.state,self.old,self.artifact)
        target["Config"]["Env"]=["FIXTURE=neutral"]
        retained["HostConfig"]["RestartPolicy"]["Name"]="unless-stopped"
        with self.assertRaises(ValueError):
            h.attest_held_runtime(m,self.state,self.old,self.artifact)
        retained["HostConfig"]["RestartPolicy"]["Name"]="no"
        self.old["runtime_sha256"]="0"*64
        with self.assertRaises(ValueError):
            h.attest_held_runtime(m,self.state,self.old,self.artifact)

    def test_failed_target_schema_probe_uses_attested_clean_predecessor(self):
        import socket
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            sockdir=root/"socket";sockdir.mkdir()
            password=root/"password";password.write_text("neutral-fixture")
            with socket.socket(socket.AF_UNIX) as sock:
                sock.bind(str(sockdir/".s.PGSQL.5432"))
                m,retained,target,running=self.held_runtime()
                for row in (retained,target):
                    row["Config"]["Env"]=["PGHOST=/fixture/socket","PGDATABASE=velour",
                        "PGUSER=velour_fixture","PGPASSWORD_FILE=/fixture/password"]
                    row["Mounts"]=[{"Type":"bind","Source":str(sockdir),"Destination":"/fixture/socket"},
                        {"Type":"bind","Source":str(password),"Destination":"/fixture/password"}]
                normalized=copy.deepcopy(retained)
                normalized["HostConfig"]["RestartPolicy"]={"Name":"unless-stopped","MaximumRetryCount":0}
                self.old["runtime_sha256"]=h.capture_host.runtime_sha(normalized)
                target["State"]["ExitCode"]=1
                with self.assertRaisesRegex(ValueError,"cleanly stopped"):
                    h.release_schema_probe.command(target,self.image)
                calls=[]
                def run(*args,**kwargs):
                    calls.append(args)
                    self.assertEqual(args[-3:],(self.image,"/app/server/postgres-migration-plan-cli.mjs","--check"))
                    self.assertIn("--network=none",args)
                    self.assertIn("--read-only",args)
                    return offsite.json_bytes(self.plan).decode()
                m.run=run
                # Exercise the actual held review orchestration, not a mock of the probe.
                work=root/self.name;work.mkdir(mode=0o700)
                self.old.update(backup_root=root,export=root/"export",acks=root/"acks",signers=root/"signers")
                request=root/"request.json"
                c={"capture_config":root/"capture.json","artifact":root/"artifact.json"}
                raw=offsite.json_bytes(self.state)
                eraw=offsite.json_bytes(self.evidence)
                self.old["runtime_sha256"]=h.capture_host.runtime_sha(normalized)
                reader=SimpleNamespace(pw_uid=os.getuid())
                adapter=SimpleNamespace(m=m)
                with patch.object(offsite,"dir_fd",side_effect=lambda path,*_:os.open(path,os.O_RDONLY|os.O_DIRECTORY)), \
                     patch.object(h.capture_point,"journal_bytes",return_value=raw), \
                     patch.object(h.capture_point,"check_prior_captures"), \
                     patch.object(h.capture_host,"protected_bytes",side_effect=lambda path,*_:offsite.json_bytes(self.artifact) if path==c["artifact"] else b"fixture"), \
                     patch.object(h.release_evidence,"read_evidence",return_value=(eraw,self.evidence)), \
                     patch.object(h.release_evidence,"read_ack",return_value=b"fixture-ack"), \
                     patch.object(offsite,"verify_receipt",return_value={"restore":{**{k:self.evidence[k] for k in offsite.BOUND},"independent_restore":"operator-verified-pass"}}), \
                     patch.object(h,"config",return_value=c), \
                     patch.object(h.capture_host,"load_config",return_value=self.old):
                    report,result=h.describe_forward_hold_locked(request,c,self.old,adapter,reader)
                self.assertIs(result,target)
                self.assertTrue(report["historical_restore_verified"])
                self.assertFalse(report["current_data_verified"])
                self.assertFalse(report["deploy_authorized"])
                self.assertEqual(len(calls),1)
                self.assertEqual(target["State"]["ExitCode"],1)
                retained["State"]["ExitCode"]=1
                with self.assertRaises(ValueError):
                    h.attest_held_runtime(m,self.state,self.old,self.artifact)
                retained["State"]["ExitCode"]=0
                target["Config"]["Env"].append("FIXTURE=drift")
                with self.assertRaises(ValueError):
                    h.attest_held_runtime(m,self.state,self.old,self.artifact)
                self.assertEqual(len(calls),1)

    def test_exact_hold_binds_historical_snapshot_and_current_noop_schema(self):
        result=h.forward_hold_binding(self.name,self.state,self.old,self.artifact,self.evidence,self.plan)
        self.assertEqual(result["target_container"],self.new_id)
        self.assertEqual(result["snapshot_id"],self.state["snapshot_id"])
        self.assertEqual(result["schema_plan_sha256"],a.digest(self.plan))
        self.assertFalse(result["old_runtime_resume_allowed"])
        self.assertFalse(result["deploy_authorized"])
        self.assertTrue(result["fresh_current_recovery_required"])

    def test_ambiguous_or_unrelated_hold_is_rejected(self):
        for key,value in (("phase","ACCEPTED"),("failed_phase","FORWARD_SWITCH_INTENT"),
                ("failure_code","CANDIDATE_AUTH"),("old_runtime_resume_allowed",True),
                ("old_id","0"*64),("new_id",self.old_id),("target","0"*40),
                ("image",self.base),("snapshot_id","snap-20260102T030405Z-"+"9"*12),
                ("migration_applied",1),("migration_reconciled",False),
                ("rollback","private-universe"),("schema_plan_sha256","9"*64)):
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    h.forward_hold_binding(self.name,{**self.state,key:value},self.old,self.artifact,self.evidence,self.plan)

    def test_reject_wrong_capture_and_schema_drift(self):
        for evidence,plan in (({**self.evidence,"old_id":"9"*64},self.plan),
                ({**self.evidence,"revision":self.target},self.plan),
                (self.evidence,{**self.plan,"expectedStateSha256":"9"*64})):
            with self.assertRaises(ValueError):
                h.forward_hold_binding(self.name,self.state,self.old,self.artifact,evidence,plan)


class ForwardCaptureHostTests(unittest.TestCase):
    def setUp(self):
        self.config_path=Path("/fixture/server.json")
        self.permit_path=Path("/fixture/forward-capture.json")
        self.c={"capture_config":Path("/fixture/capture.json")}
        self.old={"helper_sha256":"a"*64}
        self.report={"target_container":"b"*64,"target_revision":"c"*40,
            "target_image":"sha256:"+"d"*64,"target_runtime_sha256":"e"*64,
            "original_state_sha256":"f"*64,"target_state_sha256":"1"*64,
            "protected_inputs_sha256":"2"*64}
        self.target={"Id":self.report["target_container"]}
        self.m=SimpleNamespace(snapshot_failed_target=lambda *_:None,
                               attest_failed_target_quiescent=lambda *_:None)
        self.adapter=SimpleNamespace(m=self.m)
        self.reader=SimpleNamespace(pw_uid=1000,pw_gid=1000)
        self.now=dt.datetime(2026,1,1,12,tzinfo=dt.timezone.utc)
        self.permit={"format":1,"nonce":"3"*64,
            "issued_at":"2026-01-01T11:59:00Z","expires_at":"2026-01-01T12:15:00Z",
            "binding":{"policy":"server-forward-capture-v1",
                "held_review_sha256":a.digest(self.report),"helper_sha256":self.old["helper_sha256"],
                "target_container":self.report["target_container"],"deploy_authorized":False}}

    def host(self):
        return h.ForwardCaptureHost(self.config_path,self.c,self.old,
                                    self.adapter,self.reader,self.permit_path)

    def test_exact_capture_permit_and_review_are_rechecked(self):
        host=self.host()
        with patch.object(h,"describe_forward_hold_locked",return_value=(self.report,self.target)) as review, \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda *_:offsite.json_bytes(self.permit)), \
             patch.object(offsite,"utc",return_value=self.now):
            self.assertEqual(host.review_held(),self.report)
            self.assertEqual(host.attest_target(),self.target)
            self.assertEqual(review.call_count,2)
            self.permit["nonce"]="4"*64
            with self.assertRaises(ValueError):host.review_held()

    def test_wrong_or_missing_permit_and_capability_are_fail_closed(self):
        with patch.object(h,"describe_forward_hold_locked",return_value=(self.report,self.target)), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda *_:offsite.json_bytes(self.permit)), \
             patch.object(offsite,"utc",return_value=self.now):
            self.permit["binding"]["helper_sha256"]="0"*64
            with self.assertRaises(ValueError):self.host().review_held()
            self.permit["binding"]["helper_sha256"]=self.old["helper_sha256"]
            self.m.snapshot_failed_target=None
            with self.assertRaises(ValueError):self.host().review_held()

    def test_prepare_dispatches_only_target_bound_capture_transaction(self):
        from unittest.mock import Mock
        self.old.update(backup_root=Path("/fixture/backups"),lock=Path("/fixture/lock"),
                        export=Path("/fixture/export"),acks=Path("/fixture/acks"),
                        signers=Path("/fixture/signers"))
        host=Mock()
        host.report=self.report
        host.review_held.return_value=self.report
        def prepare(adapter,root,lock,*,publish_and_verify):
            self.assertIs(adapter,host)
            self.assertEqual(root,self.old["backup_root"])
            self.assertEqual(lock,self.old["lock"])
            return publish_and_verify(Path("/fixture/sealed"),"2026-01-01T12:00:00Z")
        with patch.object(h,"config",return_value=self.c), \
             patch.object(h.capture_host,"load_config",return_value=self.old), \
             patch.object(h.capture_host,"prepare",return_value=(self.adapter,self.reader)), \
             patch.object(h,"ForwardCaptureHost",return_value=host), \
             patch.object(h.cr,"prepare_forward_recovery",side_effect=prepare), \
             patch.object(h.release_evidence,"publish_and_wait",return_value={"fixture":True}) as publish:
            self.assertEqual(h.prepare_forward_capture(self.config_path,self.permit_path),{"fixture":True})
            self.assertEqual(publish.call_args.kwargs["expected_revision"],self.report["target_revision"])
            self.assertEqual(publish.call_args.kwargs["expected_container"],self.report["target_container"])


class ForwardResumeHostTests(unittest.TestCase):
    def setUp(self):
        from unittest.mock import Mock
        self.request=Path("/fixture/server.json")
        self.permit=Path("/fixture/capture-permit.json")
        self.approval=Path("/fixture/recovery-approval.json")
        self.report={"old_container":"a"*64,"target_container":"b"*64,
                     "old_revision":"c"*40,"target_revision":"d"*40,
                     "target_image":"sha256:"+"e"*64}
        self.prior={"Id":self.report["old_container"],"Image":"sha256:"+"f"*64}
        self.target={"Id":self.report["target_container"],"Image":self.report["target_image"]}
        self.files={"public/index.html":b"fixture"}
        self.artifact={"live":self.report["old_revision"],"target":self.report["target_revision"],
                       "image":self.report["target_image"],
                       "assets":{k:hashlib.sha256(v).hexdigest() for k,v in self.files.items()}}
        self.c={"artifact":Path("/fixture/artifact.json"),"repo":Path("/fixture/repo"),
                "capture_config":Path("/fixture/capture.json")}
        self.old={k:Path("/fixture/"+k) for k in ("backup_root","lock","export","acks","signers")}
        self.m=Mock()
        self.m.inspect.return_value=self.prior
        self.adapter=SimpleNamespace(m=self.m)
        self.reader=SimpleNamespace(pw_uid=1000)
        self.host=h.ForwardResumeHost(self.request,self.c,self.old,self.adapter,self.reader,self.permit)
        self.host.report=self.report
        self.host.target=self.target
        self.runtime=Mock()

    def preflight(self,modes=(True,True)):
        with patch.object(h.ForwardCaptureHost,"relay_preflight"), \
             patch.object(self.host,"review_held",return_value=self.report), \
             patch.object(h.capture_host,"protected_bytes",return_value=offsite.json_bytes(self.artifact)), \
             patch.object(ch,"Host",return_value=self.runtime), \
             patch.object(ch,"assets",return_value=self.files), \
             patch.object(ch,"proxy") as proxy, \
             patch.object(h,"held_entry_art",side_effect=modes):
            self.host.relay_preflight()
            proxy.assert_called_once_with(self.m,self.c)

    def test_exact_target_resume_reuses_smoke_commit_and_containment(self):
        self.preflight()
        self.assertIs(self.host.runtime,self.runtime)
        self.assertEqual(self.runtime.old_config,self.prior)
        self.assertEqual(self.runtime.target_files,self.files)
        self.assertTrue(self.runtime.entry_art)
        self.m.run.assert_not_called()
        with patch.object(self.host,"review_held",return_value=self.report):
            with self.assertRaises(ValueError):self.host.resume_exact(self.report["old_container"])
            self.m.run.assert_not_called()
            self.host.resume_exact(self.report["target_container"])
        self.m.run.assert_called_once_with("docker","start",self.report["target_container"])
        with self.assertRaises(ValueError):self.host.smoke(self.report["target_container"],self.report["old_revision"])
        self.host.smoke(self.report["target_container"],self.report["target_revision"])
        self.runtime.smoke.assert_called_once_with(self.report["target_container"],self.report["target_revision"])
        self.host.commit(self.report["target_container"])
        self.runtime.commit.assert_called_once_with(self.report["target_container"])
        self.host.hold_after_mutation(self.report["target_container"],"fixture-next","fixture-old")
        self.runtime.hold_after_mutation.assert_called_once_with(self.report["target_container"],"fixture-next","fixture-old")

    def test_entry_art_mismatch_or_asset_drift_holds_before_start(self):
        with self.assertRaises(ValueError):self.preflight((True,False))
        self.assertIsNone(self.host.runtime)
        self.artifact["assets"]["public/index.html"]="0"*64
        with self.assertRaises(ValueError):self.preflight()
        self.m.run.assert_not_called()

    def test_probe_only_exact_networkless_readonly_entry_mount(self):
        with tempfile.TemporaryDirectory() as work:
            source=Path(work).resolve()
            row={"Image":self.report["target_image"],"State":{"Running":False},
                 "Mounts":[{"Type":"bind","Source":str(source),"Destination":"/app/private/entry","RW":False}]}
            self.m.run.return_value="ENTRY_ART_ON"
            self.assertTrue(h.held_entry_art(self.m,row,row["Image"]))
            args=self.m.run.call_args.args
            self.assertEqual(args[:8],("docker","run","--rm","--pull","never","--network","none","--read-only"))
            self.assertIn("type=bind,src="+str(source)+",dst=/app/private/entry,readonly",args)
            self.assertEqual(args[-4:],(row["Image"],"--input-type=module","-e",h.ENTRY_ART_PROBE))
            self.m.run.reset_mock()
            row["Mounts"][0]["RW"]=True
            with self.assertRaises(ValueError):h.held_entry_art(self.m,row,row["Image"])
            self.m.run.assert_not_called()

    def test_dispatch_verifies_exact_current_proof_and_separate_approval(self):
        from unittest.mock import Mock
        host=Mock()
        host.review_held.return_value=self.report
        def activate(adapter,root,lock,*,verify_recovery,approval_check):
            self.assertIs(adapter,host)
            self.assertEqual(root,self.old["backup_root"])
            self.assertEqual(lock,self.old["lock"])
            self.assertEqual(verify_recovery(Path("/fixture/sealed"),"2026-01-01T12:00:00Z"),{"proof":True})
            self.assertEqual(approval_check({"binding":True}),{"receipt":True})
            return {"resume":True}
        with patch.object(h,"config",return_value=self.c), \
             patch.object(h.capture_host,"load_config",return_value=self.old), \
             patch.object(h.capture_host,"prepare",return_value=(self.adapter,self.reader)), \
             patch.object(h,"ForwardResumeHost",return_value=host), \
             patch.object(h.cr,"activate_forward_recovery",side_effect=activate), \
             patch.object(h.release_evidence,"verify_quiesced_capture",return_value={"proof":True}) as verify, \
             patch.object(h.capture_host,"protected_bytes",return_value=b'{"approval":true}') as read, \
             patch.object(h.release_approval,"validate_forward_recovery",return_value={"receipt":True}) as validate:
            self.assertEqual(h.activate_forward_capture(self.request,self.permit,self.approval),{"resume":True})
            self.assertEqual(verify.call_args.kwargs["expected_revision"],self.report["target_revision"])
            self.assertEqual(verify.call_args.kwargs["expected_container"],self.report["target_container"])
            read.assert_called_once_with(self.approval,16384)
            validate.assert_called_once_with({"approval":True},{"binding":True})
            with self.assertRaises(ValueError):h.activate_forward_capture(self.request,self.permit,self.permit)


class SingleServerDelivery(unittest.TestCase):
    def setUp(self):
        from unittest.mock import Mock
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root=Path(self.temp.name)
        self.request=root/"request";self.approval=root/"approval"
        self.c={"target":"b"*40,"ci_run":12,"ci_attempt":2,"ci_proof_sha256":"1"*64,
                "capture_config":root/"capture","rehearsal":root/"rehearsal"}
        self.old={"expected_revision":"a"*40}
        self.staged={"format":1,"kind":"server-request-prepared","target":self.c["target"],
                     "ci_run":12,"ci_attempt":2,"ci_proof_sha256":"1"*64,
                     "live":self.old["expected_revision"],"image":"sha256:"+"2"*64,
                     "artifact_sha256":"3"*64,"rehearsal_required":True,
                     "approval_required":True,"deploy_authorized":False,"reused":True}
        self.binding={k:self.staged[k] for k in ("live","target","image","ci_run","artifact_sha256")}
        self.switched={"revision":self.c["target"],"container":"4"*64,
                       "snapshot_id":"snap-20260101T000000Z-"+"5"*12,
                       "technical_switch":"PASS","client_acceptance":"PENDING"}
        self.patches=[]
        for obj,name,kwargs in [
            (h,"prepare_next_request",{"return_value":self.staged}),
            (h,"config",{"return_value":self.c}),
            (h.capture_host,"load_config",{"return_value":self.old}),
            (h,"describe",{"return_value":self.binding}),
            (ch,"approval_from_file",{"return_value":{"nonce":"6"*64,"approval_sha256":"7"*64}}),
            (h,"activate",{"return_value":self.switched}),
            (h,"refresh_accepted_capture",{"return_value":{"revision":self.switched["revision"],
                                                          "container":self.switched["container"]}})]:
            p=patch.object(obj,name,**kwargs);self.patches.append(p)
            setattr(self,"mock_"+name,p.start());self.addCleanup(p.stop)

    def invoke(self):return h.deliver_main(self.request,self.approval,uid=os.getuid())

    def test_queued_delivery_refuses_policy_drift_between_stage_and_approval(self):
        recent={"scope":"neutral exact fixture"}
        self.c["recent"]=recent
        self.staged["queued_request_sha256"]=a.digest(recent)
        self.binding["policy"]=h.QUEUED_POLICY
        self.binding["config_sha256"]=a.digest(
            {k:str(v) if isinstance(v,Path) else v for k,v in self.c.items()})
        self.c["rehearsal"].touch()
        self.assertEqual(self.invoke()["status"],"APPROVAL_REQUIRED")
        self.c.pop("recent")
        with self.assertRaisesRegex(ValueError,"Staged request changed"):self.invoke()
        self.c["recent"]={"scope":"different fixture"}
        with self.assertRaisesRegex(ValueError,"Staged request changed"):self.invoke()
        self.c["recent"]=recent
        self.binding["policy"]=h.NOOP_POLICY
        with self.assertRaisesRegex(ValueError,"Prepared approval context changed"):self.invoke()
        self.binding["policy"]=h.QUEUED_POLICY
        self.binding["config_sha256"]="0"*64
        with self.assertRaisesRegex(ValueError,"Prepared approval context changed"):self.invoke()
        self.mock_activate.assert_not_called()

    def test_noop_and_explicit_route_do_not_activate(self):
        for kind in ("server-delivery-idle","server-delivery-noop","server-delivery-ui-prepared"):
            self.mock_prepare_next_request.return_value={"kind":kind,"deploy_authorized":False}
            self.assertEqual(self.invoke()["kind"],kind)
        self.mock_config.assert_not_called()
        self.mock_activate.assert_not_called()

    def test_recent_ui_delivery_requires_exact_policy_and_approval(self):
        ui_request=self.request.with_name("ui-request")
        ui_approval=self.approval.with_name("ui-approval")
        ui={**self.c,"recent":{"capture_name":"offsite-capture-fixture0","anchor":"/neutral/anchor"}}
        config_sha=a.digest({k:str(v) if isinstance(v,Path) else v for k,v in ui.items()})
        staged={**self.staged,"kind":"server-delivery-ui-prepared",
                "status":"UI_RECENT_POLICY_CONFIGURED","ui_config_sha256":config_sha}
        binding={**self.binding,"config_sha256":config_sha,"policy":"compatible-recent-ui-schema-v1"}
        with patch.object(ch,"config",return_value=ui), \
             patch.object(ch,"recent_ui_release",return_value=binding) as release:
            def invoke():
                return h.deliver_recent_ui(self.request,staged,request_path=ui_request,
                           approval_path=ui_approval,uid=os.getuid())
            self.assertEqual(invoke()["status"],"APPROVAL_REQUIRED")
            release.assert_called_once_with(ui_request,uid=os.getuid())
            self.mock_refresh_accepted_capture.assert_not_called()
            ui_approval.write_bytes(b"neutral")
            self.mock_approval_from_file.side_effect=ValueError("expired")
            self.assertFalse(invoke()["existing_approval_valid"])
            self.assertEqual(ui_approval.read_bytes(),b"neutral")
            self.mock_approval_from_file.side_effect=None
            release.return_value={**binding,"policy":"compatible-fresh-schema-v2"}
            with self.assertRaisesRegex(ValueError,"Prepared recent UI approval context changed"):invoke()
            release.return_value=binding
            ui["recent"]={"capture_name":"offsite-capture-fixture1","anchor":"/neutral/anchor"}
            with self.assertRaisesRegex(ValueError,"Staged recent UI context changed"):invoke()
            ui["recent"]={"capture_name":"offsite-capture-fixture0","anchor":"/neutral/anchor"}
            release.side_effect=[binding,ValueError("recovery HOLD")]
            with self.assertRaisesRegex(ValueError,"recovery HOLD"):invoke()
            self.mock_refresh_accepted_capture.assert_not_called()
            release.side_effect=[binding,self.switched]
            result=invoke()
            self.assertEqual(result["status"],"TECHNICAL_SWITCH_PASS")
            self.assertEqual(result["client_acceptance"],"PENDING")
            self.assertTrue(result["capture_identity_refreshed"])
            release.assert_called_with(ui_request,ui_approval,expected_binding=binding,uid=os.getuid())
            self.mock_refresh_accepted_capture.assert_called_once_with(self.request,uid=os.getuid())
            self.mock_activate.assert_not_called()

    def test_fresh_ui_delivery_requires_exact_fresh_approval(self):
        ui_request=self.request.with_name("ui-request")
        ui_approval=self.approval.with_name("ui-approval")
        ui=dict(self.c)
        config_sha=a.digest({k:str(v) if isinstance(v,Path) else v for k,v in ui.items()})
        staged={**self.staged,"kind":"server-delivery-ui-prepared",
                "status":"UI_POLICY_REVIEW_REQUIRED","ui_config_sha256":config_sha}
        binding={**self.binding,"config_sha256":config_sha,"policy":"compatible-fresh-schema-v2"}
        with patch.object(ch,"config",return_value=ui), \
             patch.object(ch,"fresh_ui_release",return_value=binding) as release:
            def invoke():
                return h.deliver_fresh_ui(self.request,staged,request_path=ui_request,
                           approval_path=ui_approval,uid=os.getuid())
            result=invoke()
            self.assertEqual(result["status"],"APPROVAL_REQUIRED")
            self.assertTrue(result["fresh_independent_restore_required"])
            release.assert_called_once_with(ui_request,uid=os.getuid())
            self.mock_refresh_accepted_capture.assert_not_called()
            ui_approval.write_bytes(b"neutral")
            self.mock_approval_from_file.side_effect=ValueError("expired")
            self.assertFalse(invoke()["existing_approval_valid"])
            self.assertEqual(ui_approval.read_bytes(),b"neutral")
            self.mock_approval_from_file.side_effect=None
            release.return_value={**binding,"policy":"compatible-recent-ui-schema-v1"}
            with self.assertRaisesRegex(ValueError,"Prepared fresh UI approval context changed"):invoke()
            release.return_value=binding
            ui["recent"]={"capture_name":"offsite-capture-fixture0","anchor":"/neutral/anchor"}
            with self.assertRaisesRegex(ValueError,"Staged fresh UI context changed"):invoke()
            ui.pop("recent")
            release.side_effect=[binding,ValueError("recovery HOLD")]
            with self.assertRaisesRegex(ValueError,"recovery HOLD"):invoke()
            self.mock_refresh_accepted_capture.assert_not_called()
            release.side_effect=[binding,self.switched]
            result=invoke()
            self.assertEqual(result["status"],"TECHNICAL_SWITCH_PASS")
            self.assertEqual(result["client_acceptance"],"PENDING")
            self.assertTrue(result["capture_identity_refreshed"])
            release.assert_called_with(ui_request,ui_approval,expected_binding=binding,uid=os.getuid())
            self.mock_refresh_accepted_capture.assert_called_once_with(self.request,uid=os.getuid())
            self.mock_activate.assert_not_called()

    def test_fixed_delivery_dispatches_fresh_ui_but_never_falls_back(self):
        staged={"kind":"server-delivery-ui-prepared","status":"UI_POLICY_REVIEW_REQUIRED"}
        self.mock_prepare_next_request.return_value=staged
        with patch.object(h,"deliver_fresh_ui",return_value={"status":"APPROVAL_REQUIRED"}) as fresh, \
             patch.object(h,"deliver_recent_ui") as recent:
            self.assertEqual(self.invoke()["status"],"APPROVAL_REQUIRED")
            fresh.assert_called_once_with(self.request,staged,
                request_path=Path("/etc/velour/release-request.json"),
                approval_path=Path("/etc/velour/release-approval.json"),uid=os.getuid())
            fresh.reset_mock()
            self.mock_prepare_next_request.return_value={**staged,"status":"UI_RECOVERY_REQUIRED"}
            self.assertEqual(self.invoke()["status"],"UI_RECOVERY_REQUIRED")
            fresh.assert_not_called();recent.assert_not_called()
        self.mock_activate.assert_not_called()

    def test_fixed_delivery_dispatches_reviewed_recent_ui_only(self):
        staged={"kind":"server-delivery-ui-prepared","status":"UI_RECENT_POLICY_CONFIGURED"}
        self.mock_prepare_next_request.return_value=staged
        with patch.object(h,"deliver_recent_ui",return_value={"status":"APPROVAL_REQUIRED"}) as ui:
            self.assertEqual(self.invoke()["status"],"APPROVAL_REQUIRED")
            ui.assert_called_once_with(self.request,staged,
                request_path=Path("/etc/velour/release-request.json"),
                approval_path=Path("/etc/velour/release-approval.json"),uid=os.getuid())
        self.mock_activate.assert_not_called()

    def test_staged_rehearsal_and_approval_wait_then_activate_once(self):
        self.assertEqual(self.invoke()["status"],"REHEARSAL_REQUIRED")
        self.mock_describe.assert_not_called()
        self.c["rehearsal"].touch()
        result=self.invoke()
        self.assertEqual(result["status"],"APPROVAL_REQUIRED")
        self.assertEqual(result["approval_binding"],self.binding)
        self.approval.write_bytes(b"neutral")
        self.mock_approval_from_file.side_effect=ValueError("stale")
        self.assertFalse(self.invoke()["existing_approval_valid"])
        self.assertEqual(self.approval.read_bytes(),b"neutral")
        self.mock_activate.assert_not_called()
        self.mock_approval_from_file.side_effect=None
        actual=self.invoke()
        self.assertEqual(actual["status"],"TECHNICAL_SWITCH_PASS")
        self.assertTrue(actual["capture_identity_refreshed"])
        self.assertEqual(actual["client_acceptance"],"PENDING")
        self.mock_activate.assert_called_once_with(self.request,self.approval,expected_binding=self.binding)
        self.mock_refresh_accepted_capture.assert_called_once_with(self.request,uid=os.getuid())

    def test_drift_invalid_signature_and_activation_error_never_report_success(self):
        self.c["rehearsal"].touch();self.approval.touch()
        self.c["ci_attempt"]=3
        with self.assertRaises(ValueError):self.invoke()
        self.c["ci_attempt"]=2
        self.mock_describe.side_effect=ValueError("bad signature")
        with self.assertRaises(ValueError):self.invoke()
        self.mock_describe.side_effect=None
        self.mock_describe.return_value={**self.binding,"target":"8"*40}
        with self.assertRaises(ValueError):self.invoke()
        self.mock_describe.return_value=self.binding
        self.mock_activate.assert_not_called()
        self.mock_activate.side_effect=ValueError("hold")
        with self.assertRaisesRegex(ValueError,"hold"):self.invoke()
        self.mock_refresh_accepted_capture.assert_not_called()

    def test_refresh_failure_does_not_claim_completed_delivery(self):
        self.c["rehearsal"].touch();self.approval.touch()
        self.mock_refresh_accepted_capture.side_effect=RuntimeError("refresh interrupted")
        with self.assertRaisesRegex(RuntimeError,"refresh interrupted"):self.invoke()
        self.mock_activate.assert_called_once()
        # The next invocation reuses actual accepted-successor refresh
        # inside prepare_next_request and reports source-only, not replay.
        self.mock_prepare_next_request.return_value={"kind":"server-delivery-noop","deploy_authorized":False}
        self.assertEqual(self.invoke()["kind"],"server-delivery-noop")
        self.mock_activate.assert_called_once()


class CandidateRelayPreflight(unittest.TestCase):
    def setUp(self):
        self.network="velour-storage-operator_relay_front"
        self.image="sha256:"+"a"*64
        self.ident="b"*64
        self.container={"Config":{"Env":[
            "MEDIA_STORAGE_MODE=telegram-forum-mirror",
            "STORAGE_RELAY_KEY=neutral-fixture",
            "TELEGRAM_BOT_ID=123","STORAGE_CHAT_ID=-456",
            "BOT_TOKEN=must-not-copy","PGPASSWORD=must-not-copy"]},
            "NetworkSettings":{"Networks":{self.network:{}}}}
        self.events=[]
        self.exit="0"
        self.logs="RELAY_IDENTITY_PASS"
        self.running=False
    def create(self,cfg,name):
        self.cfg=cfg;self.name=name;self.events.append("create")
        return self.ident
    def inspect(self,ident):
        self.assertEqual(ident,self.ident)
        return {"Id":ident,"Name":"/"+self.name,"Image":self.image,
          "Mounts":[],"Config":{"User":"node"},"HostConfig":{
             "Privileged":False,"ReadonlyRootfs":True},
          "NetworkSettings":{"Networks":{self.network:{}}},
          "State":{"Running":self.running}}
    def docker_run(self,*args,**kw):
        self.assertEqual(args[0],"docker")
        self.events.append(args[1])
        if args[1]=="start":self.running=True
        if args[1]=="wait":self.running=False;return self.exit
        if args[1]=="logs":return self.logs
        if args[1]=="stop":self.running=False
        return ""
    def test_scoped_exact_image_and_cleanup(self):
        h.candidate_relay_preflight(SimpleNamespace(create=self.create,inspect=self.inspect,run=self.docker_run),self.container,self.image)
        self.assertEqual(self.events,["create","start","wait","logs","rm"])
        self.assertEqual(self.cfg["Image"],self.image)
        self.assertEqual(self.cfg["Env"],["STORAGE_RELAY_KEY=neutral-fixture",
             "TELEGRAM_BOT_ID=123","STORAGE_CHAT_ID=-456"])
        self.assertEqual(self.cfg["HostConfig"]["NetworkMode"],self.network)
        self.assertEqual(self.cfg["HostConfig"]["CapDrop"],["ALL"])
        self.assertEqual(self.cfg["HostConfig"]["RestartPolicy"]["Name"],"no")
        self.assertNotIn("Binds",self.cfg["HostConfig"])
        self.assertNotIn("VolumesFrom",self.cfg["HostConfig"])
        self.assertNotIn("server/main.mjs",str(self.cfg["Cmd"]))
        self.assertIn("verifyIdentity({startup:true})",self.cfg["Cmd"][-1])
    def test_failure_does_not_pass_and_cleans_up(self):
        self.exit="2"
        with self.assertRaises(ValueError):
            h.candidate_relay_preflight(SimpleNamespace(create=self.create,inspect=self.inspect,run=self.docker_run),self.container,self.image)
        self.assertEqual(self.events,["create","start","wait","rm"])
    def test_wrong_identity_output_fails(self):
        self.logs="unexpected"
        with self.assertRaises(ValueError):
            h.candidate_relay_preflight(SimpleNamespace(create=self.create,inspect=self.inspect,run=self.docker_run),self.container,self.image)
        self.assertEqual(self.events[-1],"rm")
    def test_local_no_probe(self):
        self.container["Config"]["Env"][0]="MEDIA_STORAGE_MODE=local"
        h.candidate_relay_preflight(SimpleNamespace(create=self.create,inspect=self.inspect,run=self.docker_run),self.container,self.image)
        self.assertEqual(self.events,[])
    def test_missing_network_or_duplicate_environment_refused(self):
        self.container["NetworkSettings"]["Networks"]={}
        with self.assertRaises(ValueError):
            h.candidate_relay_preflight(SimpleNamespace(create=self.create,inspect=self.inspect,run=self.docker_run),self.container,self.image)
        self.container["NetworkSettings"]["Networks"]={self.network:{}}
        self.container["Config"]["Env"].append("STORAGE_RELAY_KEY=duplicate")
        with self.assertRaises(ValueError):
            h.candidate_relay_preflight(SimpleNamespace(create=self.create,inspect=self.inspect,run=self.docker_run),self.container,self.image)
        self.assertEqual(self.events,[])


class ServerEvidence(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.repo=self.root/"repo";self.repo.mkdir()
        self.git("init","-b","main")
        self.git("config","user.name","Fixture")
        self.git("config","user.email","fixture@example.invalid")
        for path in sorted(set(ch.ASSETS)|{"server/main.mjs","package.json","package-lock.json","Dockerfile",".dockerignore"}):
            self.write(path, json.dumps({"name":"fixture","scripts":{"check":"old"},"dependencies":{}})
                       if path=="package.json" else "neutral "+path)
        self.live=self.commit("baseline")
        self.write("server/main.mjs","new server")
        self.write("server/new.mjs","new migration")
        self.write("package.json",json.dumps({"name":"fixture","scripts":{"check":"new"},"dependencies":{}}))
        self.target=self.commit("target")
        self.plan,self.old,self.new=h.source_plan(self.repo,self.live,self.target)
        self.base="sha256:"+"a"*64;self.image="sha256:"+"b"*64
        self.artifact={**{k:self.plan[k] for k in ("live","target","source_tree","old_runtime_sha256",
            "target_runtime_sha256","runtime_delta_sha256")},"base_image":self.base,"image":self.image,
            "ci_sha256":"c"*64,"assets":{p:self.new[p] for p in ch.ASSETS}}
        self.config={"expected_container":"d"*64,"runtime_sha256":"e"*64}
        self.binding=h.rehearsal_binding(self.config,self.artifact,self.plan)

    def git(self,*args):
        return subprocess.check_output(["git","-C",str(self.repo),*args],stderr=subprocess.DEVNULL).decode().strip()

    def write(self,path,raw):
        p=self.repo/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(raw)

    def commit(self,message):
        self.git("add","-A");self.git("commit","-m",message)
        sha=self.git("rev-parse","HEAD");self.git("update-ref","refs/remotes/origin/main",sha)
        return sha

    def test_exact_git_inventory_and_script_only_package_change(self):
        self.assertEqual(self.new["server/new.mjs"],hashlib.sha256(b"new migration").hexdigest())
        self.assertEqual(self.plan["target_runtime_sha256"],a.digest(self.new))
        self.assertEqual(self.plan["runtime_delta_sha256"],a.digest(["package.json","server/main.mjs","server/new.mjs"]))
        self.write("server/main.mjs","dirty checkout")
        self.assertEqual(h.source_plan(self.repo,self.live,self.target),(self.plan,self.old,self.new))

    def test_reject_dependency_build_runtime_removal_and_symlink(self):
        cases=[("package-lock.json","different"),("Dockerfile","different"),
               ("package.json",json.dumps({"name":"fixture","scripts":{},"dependencies":{"new":"1"}}))]
        for path,raw in cases:
            self.git("reset","--hard",self.target)
            self.write(path,raw)
            target=self.commit("changed")
            with self.assertRaises(ValueError):h.source_plan(self.repo,self.live,target)
        self.git("reset","--hard",self.target)
        (self.repo/"server/main.mjs").unlink()
        with self.assertRaises(ValueError):h.source_plan(self.repo,self.live,self.commit("removed"))
        self.git("reset","--hard",self.target)
        (self.repo/"server/link.mjs").symlink_to("main.mjs")
        with self.assertRaises(ValueError):h.source_plan(self.repo,self.live,self.commit("symlink"))

    def test_tooling_only_is_not_a_server_image_release(self):
        self.write("ops/server_rehearsal.py","# neutral")
        target=self.commit("tooling only")
        with self.assertRaisesRegex(ValueError,"No classified application release required"):
            h.source_plan(self.repo,self.target,target)

    def test_rehearsal_prepared_image_requires_both_ci_and_exact_equivalence(self):
        from ops import server_rehearsal as r
        def ci(revision,run):
            return offsite.json_bytes({"repository":ch.REPO,"revision":revision,"run_id":run,
                "event":"push","status":"completed","conclusion":"success"})
        original=self.root/"original-ci";original.write_bytes(ci(self.target,12))
        self.artifact["ci_sha256"]=hashlib.sha256(original.read_bytes()).hexdigest()
        art=self.root/"artifact";art.write_bytes(offsite.json_bytes(self.artifact))
        self.write("ops/release_gate.py","# source-only successor")
        latest=self.commit("source-only successor")
        current=self.root/"current-ci";current.write_bytes(ci(latest,13))
        plan,old,new=h.source_plan(self.repo,self.live,latest)
        with patch.object(r,"public_metadata",side_effect=lambda p:p.read_bytes()):
            inputs=r.image_inputs(self.repo,plan,art,current,original_ci=original)
            self.assertEqual(inputs["artifact"],self.artifact)
            self.assertEqual(inputs["old"],old);self.assertEqual(inputs["new"],new)
            self.assertEqual(inputs["ci_sha256"],self.artifact["ci_sha256"])
            self.assertEqual(inputs["prepared_reuse"]["current_main"],latest)
            self.assertEqual(inputs["prepared_reuse"]["current_ci_sha256"],hashlib.sha256(current.read_bytes()).hexdigest())
            for wrong in (None,current):
                with self.assertRaises(ValueError):
                    r.image_inputs(self.repo,plan,art,current,original_ci=wrong)
            original.write_bytes(ci(self.target,99))
            with self.assertRaises(ValueError):
                r.image_inputs(self.repo,plan,art,current,original_ci=original)
            original.write_bytes(ci(self.target,12))
            current.write_bytes(ci(self.target,13))
            with self.assertRaises(ValueError):
                r.image_inputs(self.repo,plan,art,current,original_ci=original)
            current.write_bytes(ci(latest,13))
            self.write("server/main.mjs","unexpected runtime change")
            changed=self.commit("changed application")
            current.write_bytes(ci(changed,14))
            changed_plan,_,_=h.source_plan(self.repo,self.live,changed)
            with self.assertRaisesRegex(ValueError,"Prepared application inputs changed"):
                r.image_inputs(self.repo,changed_plan,art,current,original_ci=original)

    def test_prepared_reuse_binds_both_ci_revisions_without_relabeling(self):
        def ci(revision,run):
            return offsite.json_bytes({"repository":ch.REPO,"revision":revision,"run_id":run,
                "event":"push","status":"completed","conclusion":"success"})
        original=ci(self.target,12)
        self.artifact["ci_sha256"]=hashlib.sha256(original).hexdigest()
        self.write("ops/release_gate.py","# neutral")
        latest=self.commit("tooling only")
        current=ci(latest,13)
        cfg={"repo":self.repo,"target":latest,"ci_run":13,"artifact":self.root/"artifact",
             "ci_attestation":self.root/"ci"}
        original_path=self.root/"original-ci"
        files={cfg["artifact"]:offsite.json_bytes(self.artifact),
               cfg["ci_attestation"]:current,original_path:original}
        from unittest.mock import Mock
        adapter=Mock()
        adapter.c={"expected_revision":self.live,"expected_image":self.base,
                   "expected_container":"d"*64}
        def verify():
            return h.verify_prepared_reuse(cfg,adapter,original_path)
        with patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:files[p]), \
             patch.object(ch,"remote_main") as remote,patch.object(h,"validate_images") as images, \
             patch.object(ch,"proxy"):
            proof=verify()
            self.assertEqual(proof["build_revision"],self.target)
            self.assertEqual(proof["current_main"],latest)
            self.assertEqual(proof["image"],self.image)
            self.assertEqual(proof["build_ci_sha256"],hashlib.sha256(original).hexdigest())
            self.assertEqual(proof["current_main_ci_sha256"],hashlib.sha256(current).hexdigest())
            self.assertFalse(proof["deploy_authorized"])
            self.assertFalse(proof["independent_rehearsal_transferred"])
            images.assert_called_once_with(adapter.m,self.base,self.artifact,self.old,self.new)
            self.assertEqual(remote.call_count,2)
            for path,bad in ((original_path,ci(latest,13)),
                             (cfg["ci_attestation"],ci(self.target,12)),
                             (cfg["artifact"],offsite.json_bytes({**self.artifact,"source_tree":"f"*40})),
                             (cfg["artifact"],offsite.json_bytes({**self.artifact,"ci_sha256":"f"*64}))):
                saved=files[path];files[path]=bad
                with self.subTest(path=path),self.assertRaises(ValueError):verify()
                files[path]=saved
            # A new runtime delta cannot use the previously prepared image.
            self.write("server/main.mjs","different server")
            changed=self.commit("runtime")
            cfg["target"]=changed
            files[cfg["ci_attestation"]]=ci(changed,13)
            with self.assertRaises(ValueError):verify()

    def test_reuse_description_does_not_dispatch_activation_and_rechecks_config(self):
        old={"expected_revision":self.live,"expected_image":self.base}
        config_path=self.root/"request"
        original_ci=self.root/"original-ci"
        cfg={"capture_config":self.root/"capture"}
        adapter=SimpleNamespace(c=old)
        report={"deploy_authorized":False}
        with patch.object(h.release_evidence,"protected_ancestors"), \
             patch.object(h,"config",return_value=cfg), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h,"verify_prepared_reuse",return_value=report) as verify, \
             patch.object(h,"activate") as activate:
            self.assertEqual(h.describe_reuse(config_path,original_ci),report)
            verify.assert_called_once_with(cfg,adapter,original_ci)
            activate.assert_not_called()
            with self.assertRaises(ValueError):
                h.describe_reuse(config_path,Path("relative"))
            with patch.object(h,"config",side_effect=[cfg,{**cfg,"target":"f"*40}]):
                with self.assertRaises(ValueError):h.describe_reuse(config_path,original_ci)

    def test_reuse_activation_preserves_original_signed_image_and_binds_current_ci(self):
        def ci(revision,run):
            return offsite.json_bytes({"repository":ch.REPO,"revision":revision,"run_id":run,
                "event":"push","status":"completed","conclusion":"success"})
        original=ci(self.target,12)
        self.artifact["ci_sha256"]=hashlib.sha256(original).hexdigest()
        self.binding=h.rehearsal_binding(self.config,self.artifact,self.plan)
        sign=self.signed_fixture()
        self.write("ops/release_gate.py","# neutral")
        latest=self.commit("tooling only")
        current=ci(latest,13)
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "signers":self.signers}
        cfg={"repo":self.repo,"target":latest,"ci_run":13,"artifact":self.root/"artifact",
             "ci_attestation":self.root/"ci","original_ci":self.root/"original",
             "capture_config":self.root/"capture","rehearsal":self.root/"rehearsal"}
        files={cfg["artifact"]:offsite.json_bytes(self.artifact),cfg["ci_attestation"]:current,
               cfg["original_ci"]:original,cfg["rehearsal"]:sign(self.report)}
        adapter=SimpleNamespace(c=old,m=SimpleNamespace())
        config_path=self.root/"request"
        verify=h.verify_rehearsal
        with patch.object(h,"config",return_value=cfg), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:files[p]), \
             patch.object(ch,"remote_main"),patch.object(ch,"proxy"), \
             patch.object(h,"validate_images") as images,patch.object(h,"image_catalog"), \
             patch.object(h,"verify_rehearsal",side_effect=lambda raw,signers,expected:
                 verify(raw,signers,expected,uid=os.getuid())):
            _,_,host,_=h.prepare(config_path)
            self.assertEqual(host.target,self.target)
            self.assertEqual(host.rehearsal["binding"],self.binding)
            self.assertEqual(host.reuse["current_main"],latest)
            observed=host.evidence()
            self.assertEqual(observed["target"],self.target)
            self.assertEqual(observed["ci_sha256"],hashlib.sha256(current).hexdigest())
            self.assertEqual(observed["artifact_sha256"],a.digest(self.artifact))
            images.assert_called_once_with(adapter.m,self.base,self.artifact,self.old,self.new)
            context={**observed,"policy":h.SERVER_POLICY,
                "migration_plan":self.report["expected_plan"],"expected_counts":self.report["expected_counts"]}
            binding=h.exact_binding(config_path,cfg,old,self.artifact,self.report,context)
            self.assertEqual(binding["target"],self.target)
            self.assertEqual(binding["ci_run"],13)
            self.assertEqual(binding["ci_sha256"],hashlib.sha256(current).hexdigest())
            self.assertEqual(binding["artifact_sha256"],a.digest(self.artifact))
            # An independently signed report for a different source tree is
            # never accepted, even when the new main has equal app content.
            good=files[cfg["rehearsal"]]
            files[cfg["rehearsal"]]=sign({**self.report,"binding":
                {**self.binding,"target":latest,"source_tree":"f"*40}})
            with self.assertRaises(ValueError):h.prepare(config_path)
            files[cfg["rehearsal"]]=good
            # Both original and current CI are immutable inputs to activation.
            for path,bad in ((cfg["original_ci"],ci(self.target,99)),
                             (cfg["ci_attestation"],ci(latest,99))):
                saved=files[path];files[path]=bad
                with self.assertRaises(ValueError):host.evidence()
                with self.assertRaises(ValueError):
                    h.exact_binding(config_path,cfg,old,self.artifact,self.report,context)
                files[path]=saved
            self.write("server/main.mjs","different server")
            changed=self.commit("runtime")
            cfg["target"]=changed;files[cfg["ci_attestation"]]=ci(changed,13)
            with self.assertRaises(ValueError):h.prepare(config_path)

    def test_server_overlay_context_uses_only_exact_changed_git_blobs(self):
        work=self.root/"context";work.mkdir()
        self.write("server/main.mjs","dirty checkout not shipped")
        delta=h.write_overlay_context(self.repo,self.target,self.old,self.new,work,
                                      "velour-server-base:"+"a"*64)
        self.assertEqual(delta,{"app/"+p:self.new[p] for p in self.new if self.old.get(p)!=self.new[p]})
        self.assertEqual((work/"runtime/server/main.mjs").read_text(),"new server")
        self.assertEqual((work/"runtime/server/main.mjs").stat().st_mode&0o777,0o644)
        self.assertEqual((work/"runtime/server").stat().st_mode&0o777,0o755)
        self.assertEqual(set(str(p.relative_to(work/"runtime")) for p in (work/"runtime").rglob("*") if p.is_file()),
                         {p.removeprefix("app/") for p in delta})
        docker=(work/"Dockerfile").read_text()
        self.assertEqual(docker.splitlines(),["FROM velour-server-base:"+"a"*64,
            "COPY --chown=0:0 runtime/ /app/","LABEL org.opencontainers.image.revision="+self.target])
        for bad in ("../outside","server/../../outside"):
            other=self.root/("bad"+str(len(bad)));other.mkdir()
            with self.assertRaises(ValueError):
                h.write_overlay_context(self.repo,self.target,self.old,{**self.new,bad:"a"*64},other,
                                        "velour-server-base:"+"a"*64)

    def test_prepare_next_uses_protected_ci_and_publishes_only_after_image(self):
        from unittest.mock import Mock
        config_path=self.root/"request";config_path.write_text("unchanged")
        ci_path=self.root/"next-ci"
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "lock":self.root/"lock","backup_root":self.root/"backups"}
        old["lock"].touch(mode=0o600);old["backup_root"].mkdir(mode=0o700)
        template={"repo":self.repo,"capture_config":self.root/"capture","target":self.live,
                  "ci_run":1,"artifact":self.root/"old-artifact","rehearsal":self.root/"old-rehearsal",
                  "ci_attestation":self.root/"old-ci","proxy_sha256":"a"*64,"original_ci":self.root/"original-ci"}
        ci={"repository":ch.REPO,"revision":self.target,"run_id":12,"event":"push",
            "status":"completed","conclusion":"success"}
        adapter=Mock()
        adapter.c=old
        events=[]
        def build(c,ad):
            events.append("build")
            self.assertIs(ad,adapter)
            self.assertEqual(c["target"],self.target)
            self.assertNotIn("original_ci",c)
            self.assertEqual(config_path.read_text(),"unchanged")
            self.assertEqual(offsite.object_json(c["ci_attestation"].read_bytes()),ci)
            return self.artifact
        with patch.object(h,"config",return_value=template), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda path,limit:offsite.json_bytes(ci)), \
             patch.object(ch,"remote_main"), \
             patch.object(ch,"git") as git, \
             patch.object(h,"source_plan",return_value=(self.plan,self.old,self.new)), \
             patch.object(h,"ci_and_source",return_value=(self.plan,self.old,self.new,"c"*64)), \
             patch.object(h,"load_artifact",return_value=self.artifact), \
             patch.object(h,"build_server_image",side_effect=build):
            result=h.prepare_next_request(config_path,ci_path,uid=os.getuid())
            self.assertFalse(result["deploy_authorized"])
            self.assertTrue(result["approval_required"] and result["rehearsal_required"])
            req=offsite.object_json(config_path.read_bytes())
            self.assertEqual(req["target"],self.target)
            self.assertEqual(req["ci_run"],12)
            self.assertNotIn("original_ci",req)
            self.assertEqual(events,["build"])
            git.assert_called_once_with(self.repo,"fetch","--no-tags","--no-recurse-submodules","--no-write-fetch-head",
                                       ch.URL,"refs/heads/main:refs/remotes/origin/main")
            with self.assertRaisesRegex(ValueError,"Existing staged release"):
                h.prepare_next_request(config_path,ci_path,uid=os.getuid())
            self.assertEqual(events,["build"])

    def test_prepare_next_bad_ci_or_build_failure_does_not_replace_request(self):
        from unittest.mock import Mock
        config_path=self.root/"request";config_path.write_text("unchanged")
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "lock":self.root/"lock","backup_root":self.root/"backups"}
        old["lock"].touch(mode=0o600);old["backup_root"].mkdir(mode=0o700)
        template={"repo":self.repo,"capture_config":self.root/"capture","target":self.live,
                  "ci_run":1,"artifact":self.root/"old-artifact","rehearsal":self.root/"old-rehearsal",
                  "ci_attestation":self.root/"old-ci","proxy_sha256":"a"*64}
        ci={"repository":ch.REPO,"revision":self.target,"run_id":12,"event":"push",
            "status":"completed","conclusion":"success"}
        adapter=Mock()
        with patch.object(h,"config",return_value=template), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda path,limit:offsite.json_bytes(ci)), \
             patch.object(ch,"remote_main"),patch.object(ch,"git"), \
             patch.object(h,"source_plan",return_value=(self.plan,self.old,self.new)), \
             patch.object(h,"build_server_image",side_effect=RuntimeError("fixture")) as build:
            ci["conclusion"]="failure"
            with self.assertRaises(ValueError):
                h.prepare_next_request(config_path,self.root/"next-ci",uid=os.getuid())
            build.assert_not_called()
            ci["conclusion"]="success"
            with self.assertRaises(RuntimeError):
                h.prepare_next_request(config_path,self.root/"next-ci",uid=os.getuid())
            self.assertEqual(config_path.read_text(),"unchanged")
            self.assertEqual(build.call_count,1)

    def test_supervised_reconcile_exact_or_source_only_successor(self):
        from unittest.mock import Mock
        for successor in (False,True):
            with self.subTest(successor=successor):
                root=self.root/("reconcile-next" if successor else "reconcile-exact")
                root.mkdir()
                self.git("reset","--hard",self.target)
                self.git("update-ref","refs/remotes/origin/main",self.target)
                target=self.target
                if successor:
                    self.write("ops/release_evidence.py","# neutral")
                    target=self.commit("source-only successor")
                run=13 if successor else 12
                ci=lambda rev,r: {"repository":ch.REPO,"revision":rev,"run_id":r,
                                  "event":"push","status":"completed","conclusion":"success"}
                prefix="server-"+self.target+"-12"
                original=root/(prefix+"-ci.json")
                raw=offsite.json_bytes(ci(self.target,12));original.write_bytes(raw)
                old={**self.config,"expected_revision":self.live,"expected_image":self.base,
                     "lock":root/"lock","backup_root":root/"backups"}
                old["lock"].touch(mode=0o600);old["backup_root"].mkdir(mode=0o700)
                config_path=root/"request";config_path.write_text("unchanged")
                template={"repo":self.repo,"capture_config":root/"capture","target":self.live,"ci_run":1,
                          "artifact":root/"prior-artifact","rehearsal":root/"prior-rehearsal",
                          "ci_attestation":root/"prior-ci","proxy_sha256":"a"*64}
                next_ci=root/"next";next_ci.write_bytes(offsite.json_bytes(ci(target,run)))
                binding={"format":1,"live":self.live,"old_id":old["expected_container"],
                         "base_image":self.base,"image":self.image,"build_revision":self.target,
                         "build_ci_run":12,"build_ci_sha256":hashlib.sha256(raw).hexdigest(),
                         "current_main":target,"current_ci_run":run,"deploy_authorized":False}
                recovery=root/"recovery";recovery.write_bytes(offsite.json_bytes(binding))
                adapter=Mock();adapter.c=old
                def inspect(m,ident):
                    return {"Id":self.base if ident==self.base else self.image}
                with patch.object(h,"config",return_value=template), \
                     patch.object(h.capture_host,"load_config",return_value=old), \
                     patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
                     patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:p.read_bytes()), \
                     patch.object(ch,"remote_main"),patch.object(ch,"proxy"), \
                     patch.object(ch,"image_inspect",side_effect=inspect), \
                     patch.object(ch,"git",wraps=ch.git) as git, \
                     patch.object(h,"validate_images") as validate, \
                     patch.object(h.release_evidence,"verify_image_overlay",return_value="sha256:"+"e"*64) as overlay, \
                     patch.object(h,"build_server_image") as build:
                    # Only the fixed network fetch is mocked; all actual local Git
                    # ancestry, inventory, source and artifact checks are exercised.
                    real=git._mock_wraps
                    git.side_effect=lambda repo,*a: b"" if a[0]=="fetch" else real(repo,*a)
                    def reconcile():return h.reconcile_prepared_request(config_path,next_ci,recovery,uid=os.getuid())
                    for change in ({"image":self.base},{"old_id":"9"*64},{"build_ci_sha256":"0"*64},
                                   {"current_ci_run":99},{"deploy_authorized":True}):
                        recovery.write_bytes(offsite.json_bytes({**binding,**change}))
                        with self.assertRaises(ValueError):reconcile()
                        self.assertEqual(config_path.read_text(),"unchanged")
                    recovery.write_bytes(offsite.json_bytes(binding))
                    artifact=root/(prefix+"-artifact.json")
                    with patch.object(h.release_evidence,"verify_image_overlay",side_effect=ValueError("bad overlay")):
                        with self.assertRaisesRegex(ValueError,"bad overlay"):reconcile()
                    self.assertFalse(artifact.exists())
                    self.assertEqual(config_path.read_text(),"unchanged")
                    result=reconcile()
                    self.assertFalse(result["deploy_authorized"])
                    self.assertFalse(result["original_build_iid_verified"])
                    self.assertTrue(result["rehearsal_required"] and result["approval_required"])
                    self.assertEqual(result["image"],self.image)
                    self.assertEqual(offsite.object_json(artifact.read_bytes())["target"],self.target)
                    req=offsite.object_json(config_path.read_bytes())
                    self.assertEqual(req["target"],target)
                    self.assertEqual(req.get("original_ci"),str(original) if successor else None)
                    self.assertEqual(original.read_bytes(),raw)
                    self.assertEqual(result,reconcile())
                    build.assert_not_called()
                    overlay.assert_called()
                    # Never overwrite a conflicting partial artifact.
                    artifact.write_bytes(offsite.json_bytes({"conflict":True}))
                    with self.assertRaisesRegex(ValueError,"Conflicting staged"):
                        reconcile()

    def test_auto_prepare_binds_current_ci_attempt_and_rechecks_after_build(self):
        from unittest.mock import Mock
        from ops import release_ci_host
        for stale in (False,True):
            with self.subTest(stale=stale):
                root=self.root/("stale" if stale else "fresh");root.mkdir()
                config_path=root/"request";config_path.write_text("unchanged")
                old={**self.config,"expected_revision":self.live,"expected_image":self.base,
                     "lock":root/"lock","backup_root":root/"backups"}
                old["lock"].touch(mode=0o600);old["backup_root"].mkdir(mode=0o700)
                template={"repo":self.repo,"capture_config":root/"capture","target":self.live,
                          "ci_run":1,"artifact":root/"old-artifact","rehearsal":root/"old-rehearsal",
                          "ci_attestation":root/"old-ci","proxy_sha256":"a"*64}
                ci={"repository":ch.REPO,"revision":self.target,"run_id":12,"event":"push",
                    "status":"completed","conclusion":"success"}
                proof={"ci_attempt":2,"deploy_authorized":False}
                adapter=Mock()
                def build(c,ad):
                    self.assertIs(ad,adapter)
                    self.assertEqual(config_path.read_text(),"unchanged")
                    self.assertEqual(c["ci_attempt"],2)
                    self.assertEqual(c["ci_proof_sha256"],a.digest(proof))
                    self.assertEqual(offsite.object_json(c["ci_proof"].read_bytes()),proof)
                    return self.artifact
                with patch.object(h,"config",return_value=template), \
                     patch.object(h.capture_host,"load_config",return_value=old), \
                     patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
                     patch.object(h,"refresh_capture_locked",return_value=(old,adapter,None)), \
                     patch.object(ch,"remote_main"),patch.object(ch,"git"), \
                     patch.object(h,"source_plan",return_value=(self.plan,self.old,self.new)), \
                     patch.object(h,"ci_and_source",return_value=(self.plan,self.old,self.new,"c"*64)), \
                     patch.object(h,"load_artifact",return_value=self.artifact), \
                     patch.object(h,"build_server_image",side_effect=build), \
                     patch.object(release_ci_host,"acquire",return_value=(ci,proof)) as acquire, \
                     patch.object(release_ci_host,"verify_current",
                         return_value={**proof,"ci_attempt":3} if stale else proof) as verify:
                    if stale:
                        with self.assertRaisesRegex(ValueError,"CI attempt changed"):
                            h.prepare_next_request(config_path,automatic=True,uid=os.getuid())
                        self.assertEqual(config_path.read_text(),"unchanged")
                    else:
                        result=h.prepare_next_request(config_path,automatic=True,uid=os.getuid())
                        self.assertFalse(result["deploy_authorized"])
                        request=offsite.object_json(config_path.read_bytes())
                        self.assertEqual(request["ci_attempt"],2)
                        self.assertEqual(request["ci_proof_sha256"],a.digest(proof))
                    acquire.assert_called_once_with(self.repo,self.live)
                    verify.assert_called_once()

    def test_single_delivery_stages_once_and_reuses_exact_request(self):
        from unittest.mock import Mock
        from ops import release_ci_host
        root=self.root/"delivery";root.mkdir()
        config_path=root/"request";capture_path=root/"capture"
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "lock":root/"lock","backup_root":root/"backups"}
        old["lock"].touch(mode=0o600);old["backup_root"].mkdir(mode=0o700)
        prior=root/"prior-artifact"
        prior.write_bytes(offsite.json_bytes({"target":self.live,"image":self.base}))
        template={"repo":self.repo,"capture_config":capture_path,"target":self.live,"ci_run":1,
                  "artifact":prior,"rehearsal":root/"prior-rehearsal",
                  "ci_attestation":root/"prior-ci","proxy_sha256":"a"*64}
        def put(c):
            config_path.write_bytes(offsite.json_bytes({k:str(v) if isinstance(v,Path) else v for k,v in c.items()}))
        def get(_):
            c=offsite.object_json(config_path.read_bytes())
            for key in ("repo","capture_config","artifact","rehearsal","ci_attestation","ci_proof"):
                if key in c:c[key]=Path(c[key])
            return c
        put(template)
        ci={"repository":ch.REPO,"revision":self.target,"run_id":12,"event":"push",
            "status":"completed","conclusion":"success"}
        proof={"ci_attempt":2,"delivery_scope":{"application":"changed",
               "runtime_paths":["server/app.mjs"]},"deploy_authorized":False}
        adapter=Mock()
        def build(c,ad):
            self.assertIs(ad,adapter)
            self.assertEqual(get(config_path),template)
            c["artifact"].write_bytes(offsite.json_bytes(self.artifact))
            return self.artifact
        with patch.object(h,"config",side_effect=get), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:p.read_bytes()), \
             patch.object(h,"refresh_capture_locked",return_value=(old,adapter,None)), \
             patch.object(ch,"remote_main"),patch.object(ch,"git"), \
             patch.object(h,"source_plan",return_value=(self.plan,self.old,self.new)), \
             patch.object(h,"ci_and_source",return_value=(self.plan,self.old,self.new,"c"*64)), \
             patch.object(h,"load_artifact",return_value=self.artifact), \
             patch.object(h,"validate_images") as validate, \
             patch.object(h,"build_server_image",side_effect=build) as builder, \
             patch.object(release_ci_host,"observe",return_value=(ci,proof)) as observe, \
             patch.object(release_ci_host,"verify_current",return_value=proof) as recheck:
            def stage():return h.prepare_next_request(config_path,automatic=True,delivery=True,uid=os.getuid())
            # Accepted exact live main: no CI receipt downloads or mutation.
            with patch.object(ch,"git",return_value=(self.live+"\n").encode()):
                original=prior.read_bytes()
                request_before=config_path.read_bytes()
                self.assertEqual(stage(),{"format":1,"kind":"server-delivery-idle","status":"IDLE",
                    "live":self.live,"target":self.live,"ci_checked":False,
                    "technical_switch":"NOT_REQUIRED","deploy_authorized":False})
                observe.assert_not_called()
                recheck.assert_not_called()
                builder.assert_not_called()
                self.assertEqual(config_path.read_bytes(),request_before)
                try:
                    prior.write_bytes(offsite.json_bytes({"target":self.live,"image":"wrong"}))
                    with self.assertRaisesRegex(ValueError,"Accepted idle artifact changed"):stage()
                finally:
                    prior.write_bytes(original)
                with patch.object(ch,"remote_main",side_effect=ValueError("Main advanced")):
                    with self.assertRaisesRegex(ValueError,"Main advanced"):stage()
                observe.assert_not_called()
                builder.assert_not_called()
            noop_proof={**proof,"delivery_scope":{"application":"unchanged","runtime_paths":[]}}
            observe.return_value=(ci,noop_proof)
            with patch.object(release_ci_host,"record_noop") as record:
                first_noop=stage()
                self.assertEqual(first_noop["kind"],"server-delivery-noop")
                self.assertFalse(first_noop["ci_receipts_reused"])
                record.assert_called_once_with(config_path.with_name("delivery-noop.json"),noop_proof,uid=os.getuid())
            observe.reset_mock()
            with patch.object(release_ci_host,"reuse_noop",return_value=(ci,noop_proof)) as reuse, \
                 patch.object(release_ci_host,"record_noop") as record:
                self.assertEqual(stage(),{**first_noop,"ci_receipts_reused":True})
                reuse.assert_called_once_with(self.repo,self.live,config_path.with_name("delivery-noop.json"),uid=os.getuid())
                observe.assert_not_called();record.assert_not_called();builder.assert_not_called()
                reuse.return_value=(ci,proof)
                with self.assertRaisesRegex(ValueError,"Cached no-op cannot authorize"):
                    stage()
                builder.assert_not_called()
            self.assertEqual(get(config_path),template)
            ui_proof={**proof,"delivery_scope":{"application":"changed","runtime_paths":["public/style.css"]}}
            observe.return_value=(ci,ui_proof)
            with patch.object(h,"stage_compatible_ui_locked",return_value={
                    "kind":"server-delivery-ui-prepared","deploy_authorized":False}) as ui:
                self.assertEqual(stage()["kind"],"server-delivery-ui-prepared")
                ui.assert_called_once_with(config_path,template,old,adapter,ci,ui_proof,
                    request_path=Path("/etc/velour/release-request.json"),reader=None,uid=os.getuid())
            self.assertEqual(get(config_path),template)
            observe.return_value=(ci,{**proof,"delivery_scope":{"application":"hold","runtime_paths":[]}})
            with self.assertRaises(ValueError):stage()
            builder.assert_not_called()
            observe.return_value=(ci,proof)
            observe.reset_mock()
            recheck.reset_mock()
            first=stage()
            observe.assert_called_once_with(self.repo,self.live)
            recheck.assert_called_once_with(get(config_path),self.live)
            self.assertFalse(first["reused"])
            self.assertEqual(first["target"],self.target)
            published=config_path.read_bytes()
            observe.reset_mock()
            recheck.reset_mock()
            again=stage()
            self.assertEqual(again,{**first,"reused":True})
            observe.assert_called_once_with(self.repo,self.live)
            recheck.assert_called_once_with(get(config_path),self.live)
            self.assertEqual(config_path.read_bytes(),published)
            builder.assert_called_once()
            validate.assert_called_once_with(adapter.m,self.base,self.artifact,self.old,self.new)
            recheck.return_value={**proof,"ci_attempt":3}
            with self.assertRaisesRegex(ValueError,"Prepared delivery evidence changed"):stage()
            recheck.return_value=proof
            recheck.side_effect=ValueError("CI run or attempt superseded")
            with self.assertRaisesRegex(ValueError,"superseded"):stage()
            recheck.side_effect=None
            with patch.object(ch,"remote_main",side_effect=ValueError("Main advanced")):
                with self.assertRaisesRegex(ValueError,"Main advanced"):stage()
            self.assertEqual(config_path.read_bytes(),published)
            builder.assert_called_once()
            for changed in ({**proof,"ci_attempt":3},{**proof,"ci_attempt":2,"changed":True}):
                observe.return_value=(ci,changed)
                with self.assertRaisesRegex(ValueError,"differs from current exact CI"):stage()
            observe.return_value=({**ci,"revision":"1"*40,"run_id":13},proof)
            with self.assertRaisesRegex(ValueError,"Prior server request requires reconciliation"):stage()
            self.assertEqual(config_path.read_bytes(),published)
            builder.assert_called_once()

    def test_ui_candidate_stage_reuses_exact_request_and_never_activates(self):
        from unittest.mock import Mock
        root=self.root/"ui-delivery";root.mkdir(mode=0o700)
        request=root/"compatible-request";server_request=root/"server-request"
        prior=root/"accepted-artifact"
        prior.write_bytes(offsite.json_bytes({"target":self.live,"image":self.base}))
        template={"repo":self.repo,"capture_config":root/"capture","proxy_sha256":"a"*64,
                  "target":self.live,"artifact":prior}
        old={**self.config,"expected_revision":self.live,"expected_image":self.base}
        ci={"repository":ch.REPO,"revision":self.target,"run_id":12,"event":"push",
            "status":"completed","conclusion":"success"}
        proof={"target":self.target,"live_claim":self.live,"ci_run":12,"ci_attempt":2,
               "delivery_scope":{"application":"changed","runtime_paths":["public/style.css"]},
               "deploy_authorized":False,"write_authorized":False}
        adapter=Mock()
        plan={"live":self.live,"target":self.target}
        artifact={"image":self.image,"assets":{}}
        def read_config(path):
            result=offsite.object_json(path.read_bytes())
            for key in ("repo","capture_config","artifact","ci_attestation","ci_proof"):
                result[key]=Path(result[key])
            return result
        def build(c,ad):
            self.assertIs(ad,adapter)
            self.assertFalse(request.exists())
            self.assertEqual(offsite.object_json(c["ci_attestation"].read_bytes()),ci)
            self.assertEqual(offsite.object_json(c["ci_proof"].read_bytes()),proof)
            c["artifact"].write_bytes(offsite.json_bytes(artifact))
            return artifact
        with patch.object(h,"config",return_value=template), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:p.read_bytes()), \
             patch.object(h.release_evidence,"protected_ancestors"), \
             patch.object(h.cr,"compatible_plan",return_value=plan), \
             patch.object(ch,"config",side_effect=read_config), \
             patch.object(ch,"ci_and_main",return_value=(plan,"a"*64)) as check, \
             patch.object(ch,"remote_main"), \
             patch.object(ch,"_build_image_locked",side_effect=build) as builder, \
             patch.object(ch,"load_artifact",return_value=artifact), \
             patch.object(ch,"validate_image") as validate, \
             patch.object(ch,"select_recent_ui_capture") as select:
            def stage(p=proof,t=template):
                return h.stage_compatible_ui_locked(server_request,t,old,adapter,ci,p,
                    request_path=request,reader=SimpleNamespace(pw_uid=1234))
            anchor=request.with_name("recent-ui-anchor.json")
            anchor.touch()
            select.return_value=None
            self.assertEqual(stage()["status"],"UI_RECOVERY_REQUIRED")
            self.assertFalse(request.exists())
            builder.assert_not_called()
            selected={"anchor":str(anchor),"capture_name":"offsite-capture-fixture0"}
            select.return_value=selected
            first=stage()
            self.assertEqual(first["status"],"UI_RECENT_POLICY_CONFIGURED")
            self.assertEqual(read_config(request)["recent"],selected)
            select.assert_called_with(adapter,anchor,1234,uid=0)
            self.assertFalse(first["deploy_authorized"])
            self.assertTrue(first["approval_required"])
            self.assertEqual(first["technical_switch"],"NOT_STARTED")
            self.assertFalse(first["reused"])
            raw=request.read_bytes()
            self.assertEqual(stage(),{**first,"reused":True})
            self.assertEqual(select.call_count,2)
            builder.assert_called_once()
            validate.assert_called_once()
            self.assertEqual(request.read_bytes(),raw)
            for changed in ({**proof,"ci_attempt":3},
                            {**proof,"delivery_scope":{"application":"changed","runtime_paths":["server/main.mjs"]}},
                            {**proof,"write_authorized":True}):
                with self.assertRaises(ValueError):stage(changed)
            with self.assertRaises(ValueError):stage(t={**template,"recent":{}})
            check.side_effect=ValueError("CI superseded")
            with self.assertRaisesRegex(ValueError,"CI superseded"):stage()
            self.assertEqual(request.read_bytes(),raw)
            builder.assert_called_once()

    def test_select_latest_current_epoch_capture_or_hold_without_fallback(self):
        from ops import capture_point
        root=self.root/"ui-capture-select";root.mkdir(mode=0o700)
        old={**self.config,"expected_revision":self.live,
             "backup_root":root,"export":root/"export","acks":root/"acks","signers":root/"signers"}
        adapter=SimpleNamespace(c=old)
        anchor=root/"anchor"
        observed={"schema_not_before":"2027-01-01T10:00:00Z","schema_plan_sha256":"a"*64,
                  "storage_identity_sha256":"b"*64,"epoch_ledger_sha256":"c"*64}
        now=dt.datetime(2027,1,1,12,tzinfo=dt.timezone.utc)
        inventory=("d"*64,int(dt.datetime(2027,1,1,10,30,tzinfo=dt.timezone.utc).timestamp())*10**9)
        def put(name,stamp,*,live=self.live,epoch=True,observation=observed):
            ident="snap-"+stamp.replace("-","").replace(":","")+"-abcdef123456"
            folder=root/name;folder.mkdir(mode=0o700)
            capture_point.durable_json(folder/"state.json",{"phase":"VERIFIED","revision":live,
                "old_id":old["expected_container"],"captured_at":stamp,"snapshot_id":ident})
            if epoch:
                capture_point.durable_json(folder/capture_point.CAPTURE_EPOCH,
                    capture_point.capture_epoch_record(observation,capture_name=name,revision=live,
                        old_id=old["expected_container"],captured_at=stamp,snapshot_id=ident,
                        evidence_sha256="e"*64))
        def verify(*args,**kwargs):
            e=kwargs["epoch_binding"]
            return {"snapshot_id":e["snapshot_id"],"capture_evidence_sha256":e["capture_evidence_sha256"],
                    "capture_epoch_sha256":"f"*64,"independent_restore_verified":True,"deploy_authorized":False}
        with patch.object(offsite,"utc",return_value=now), \
             patch.object(ch.capture_host,"observe_capture_epoch",return_value=observed), \
             patch.object(ch.capture_host,"epoch_release_inventory",return_value=inventory), \
             patch.object(ch.release_evidence,"verify_recent_capture",side_effect=verify) as proof:
            def select():return ch.select_recent_ui_capture(adapter,anchor,1234,uid=os.getuid())
            self.assertIsNone(select())
            put("offsite-capture-fixture0","2027-01-01T10:15:00Z")
            put("offsite-capture-fixture1","2027-01-01T11:00:00Z",epoch=False)
            put("offsite-capture-fixture2","2027-01-01T11:01:00Z",live="1"*40)
            put("offsite-capture-fixture3","2027-01-01T11:02:00Z",
                observation={**observed,"epoch_ledger_sha256":"0"*64})
            self.assertIsNone(select())
            proof.assert_not_called()
            put("offsite-capture-fixture4","2027-01-01T10:45:00Z")
            put("offsite-capture-fixture5","2027-01-01T11:15:00Z")
            self.assertEqual(select(),{"anchor":str(anchor),"capture_name":"offsite-capture-fixture5"})
            self.assertEqual(proof.call_args.args[1],"offsite-capture-fixture5")
            proof.reset_mock();proof.side_effect=ValueError("Invalid signature")
            with self.assertRaisesRegex(ValueError,"Invalid signature"):select()
            proof.assert_called_once()
            self.assertEqual(proof.call_args.args[1],"offsite-capture-fixture5")
            put("offsite-capture-fixture6","2027-01-01T11:15:00Z")
            proof.reset_mock()
            with self.assertRaisesRegex(ValueError,"Ambiguous newest UI capture"):select()
            proof.assert_not_called()

    def test_compatible_successor_baseline_and_archive_replay(self):
        from ops import capture_point
        root=self.root/"ui-successor";root.mkdir(mode=0o700)
        backup=root/"backups";backup.mkdir(mode=0o700)
        request=root/"compatible-request"
        context={"repo":self.repo,"capture_config":root/"capture","proxy_sha256":"a"*64}
        prev="1"*40;old_id="2"*64;new_id="3"*64
        template={**context,"target":self.live,"artifact":root/"server-artifact"}
        ui={**context,"target":self.target,"artifact":root/"ui-artifact"}
        old={"backup_root":backup,"expected_revision":self.target,"expected_image":self.image,
             "expected_container":new_id,"runtime_sha256":"e"*64}
        server_artifact={"live":prev,"target":self.live,"image":self.base}
        ui_artifact={"live":self.live,"target":self.target,"image":self.image}
        capture_point.durable_json(template["artifact"],server_artifact)
        capture_point.durable_json(ui["artifact"],ui_artifact)
        server=backup/"server-release-fixture0";server.mkdir(mode=0o700)
        folder=backup/"compatible-release-fixture0";folder.mkdir(mode=0o700)
        common={"phase":"ACCEPTED","snapshot_id":"snap-20270101T120000Z-abcdef123456",
                "approval":{"nonce":"a"*64,"approval_sha256":"b"*64}}
        capture_point.durable_json(server/"state.json",{**common,**server_artifact,
                 "old_id":"4"*64,"new_id":old_id})
        state={**common,**ui_artifact,"old_id":old_id,"new_id":new_id,
               "approval":{"nonce":"c"*64,"approval_sha256":"d"*64}}
        path=folder/"state.json";capture_point.durable_json(path,state)
        receipt={"format":1,"kind":"accepted-capture-successor","journal_sha256":offsite.sha(path),
                 "old_revision":self.live,"old_id":old_id,"revision":self.target,
                 "container":new_id,"image":self.image,"runtime_sha256":old["runtime_sha256"],
                 "deploy_authorized":False}
        rp=backup/("capture-successor-"+new_id+".json")
        capture_point.durable_json(rp,receipt)
        def put(c):
            capture_point.durable_json(request,{k:str(v) if isinstance(v,Path) else v for k,v in c.items()})
        def get(p):
            c=offsite.object_json(p.read_bytes())
            for k in ("repo","capture_config","artifact"):c[k]=Path(c[k])
            return c
        put(ui);raw=request.read_bytes()
        with patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:p.read_bytes()), \
             patch.object(ch,"config",side_effect=get),patch.object(ch,"git"):
            def verify():return h.delivery_baseline(template,old,request,uid=os.getuid())
            self.assertEqual(verify(),template["artifact"].read_bytes())
            h.archive_accepted_request(request,raw)
            self.assertEqual(verify(),template["artifact"].read_bytes())
            put({**ui,"target":"5"*40})
            self.assertEqual(verify(),template["artifact"].read_bytes())
            for change in ({"new_id":"6"*64},{"phase":"ROLLED_BACK"},{"approval":{}}):
                capture_point.durable_json(path,{**state,**change})
                with self.assertRaises(ValueError):verify()
            capture_point.durable_json(path,state)
            capture_point.durable_json(rp,{**receipt,"runtime_sha256":"0"*64})
            with self.assertRaisesRegex(ValueError,"successor receipt changed"):verify()
            capture_point.durable_json(rp,receipt)
            archive=next(root.glob("compatible-request.accepted-*"))
            archive.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"archive identity changed"):verify()

    def test_queued_delivery_preserves_pending_scope_and_retires_only_accepted(self):
        from unittest.mock import Mock
        from ops import release_ci_host
        root=self.root/"queued-delivery";root.mkdir(mode=0o700)
        request=root/"request"
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "lock":root/"lock","backup_root":root/"backups"}
        old["lock"].touch(mode=0o600);old["backup_root"].mkdir(mode=0o700)
        scope={k:self.artifact[k] for k in ("live","target","source_tree","runtime_delta_sha256")}
        scope["classification"]="compatible-no-schema-storage-identity-auth-topology-change"
        ci={"repository":ch.REPO,"revision":self.target,"run_id":12,"event":"push",
            "status":"completed","conclusion":"success"}
        proof={"ci_attempt":2,"delivery_scope":{"application":"changed",
               "runtime_paths":["server/app.mjs"]},"deploy_authorized":False}
        prefix="server-"+self.target+"-12"
        template={"repo":self.repo,"capture_config":root/"capture","target":self.target,
                  "ci_run":12,"ci_attestation":root/(prefix+"-ci.json"),
                  "artifact":root/(prefix+"-artifact.json"),"rehearsal":root/(prefix+"-rehearsal.json"),
                  "ci_proof":root/(prefix+"-proof.json"),"ci_attempt":2,
                  "ci_proof_sha256":a.digest(proof),"proxy_sha256":"a"*64,
                  "recent":{"anchor":str(root/"anchor"),"capture_name":"offsite-capture-fixture0","scope":scope}}
        def put(c):
            request.write_bytes(offsite.json_bytes({k:str(v) if isinstance(v,Path) else v for k,v in c.items()}))
        def get(_):
            c=offsite.object_json(request.read_bytes())
            for key in ("repo","capture_config","artifact","rehearsal","ci_attestation","ci_proof"):
                c[key]=Path(c[key])
            return c
        put(template);published=request.read_bytes()
        artifact_raw=offsite.json_bytes(self.artifact)
        template["artifact"].write_bytes(artifact_raw)
        adapter=Mock()
        next_target="1"*40
        next_artifact={**self.artifact,"live":self.target,"target":next_target,"image":"sha256:"+"4"*64}
        accepted={**old,"expected_revision":self.target,"expected_image":self.image,
                  "expected_container":"f"*64}
        def build(c,ad):
            self.assertNotIn("recent",c)
            self.assertEqual(c["target"],next_target)
            self.assertEqual(request.read_bytes(),published)
            return next_artifact
        with patch.object(h,"config",side_effect=get), \
             patch.object(h.capture_host,"load_config",return_value=old) as load, \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:p.read_bytes()), \
             patch.object(h,"refresh_capture_locked",return_value=(old,adapter,None)) as refresh, \
             patch.object(ch,"remote_main"),patch.object(ch,"git"), \
             patch.object(h,"source_plan",return_value=(self.plan,self.old,self.new)), \
             patch.object(h,"ci_and_source",return_value=(self.plan,self.old,self.new,"c"*64)), \
             patch.object(h,"load_artifact",return_value=self.artifact) as artifact, \
             patch.object(h,"validate_images"), \
             patch.object(h,"build_server_image",side_effect=build) as builder, \
             patch.object(h,"accepted_queued_request",return_value=artifact_raw) as retire, \
             patch.object(release_ci_host,"observe",return_value=(ci,proof)) as observe, \
             patch.object(release_ci_host,"verify_current",return_value=proof) as verify:
            def stage():return h.prepare_next_request(request,automatic=True,delivery=True,uid=os.getuid())
            staged=stage()
            self.assertTrue(staged["reused"])
            self.assertEqual(staged["queued_request_sha256"],a.digest(template["recent"]))
            self.assertEqual(request.read_bytes(),published)
            for altered_ci,altered_proof in (({**ci,"revision":next_target,"run_id":13},proof),
                (ci,{**proof,"ci_attempt":3}),
                (ci,{**proof,"delivery_scope":{"application":"unchanged","runtime_paths":[]}}),
                (ci,{**proof,"delivery_scope":{"application":"changed","runtime_paths":["public/style.css"]}})):
                observe.return_value=(altered_ci,altered_proof)
                with self.assertRaises(ValueError):stage()
            observe.return_value=(ci,proof)
            artifact.return_value={**self.artifact,"runtime_delta_sha256":"0"*64}
            with self.assertRaisesRegex(ValueError,"Queued review differs"):stage()
            builder.assert_not_called();retire.assert_not_called()
            self.assertEqual(request.read_bytes(),published)
            # Even an already refreshed capture identity is insufficient
            # without a protected accepted journal/receipt.
            load.return_value=accepted;refresh.return_value=(accepted,adapter,None)
            observe.return_value=({**ci,"revision":next_target,"run_id":13},proof)
            artifact.return_value=next_artifact
            retire.side_effect=ValueError("No exact accepted receipt")
            with self.assertRaisesRegex(ValueError,"No exact accepted receipt"):stage()
            builder.assert_not_called()
            retire.side_effect=None
            ui_proof={**proof,"delivery_scope":{"application":"changed","runtime_paths":["public/style.css"]}}
            ui_ci={**ci,"revision":next_target,"run_id":13}
            plain={k:v for k,v in template.items() if k!="recent"}
            observe.return_value=(ui_ci,ui_proof)
            with patch.object(h,"retire_accepted_queue_for_ui",return_value=plain) as retire_ui, \
                 patch.object(h,"stage_compatible_ui_locked",return_value={
                    "kind":"server-delivery-ui-prepared","deploy_authorized":False}) as prepare_ui:
                self.assertEqual(stage()["kind"],"server-delivery-ui-prepared")
                retire_ui.assert_called_once_with(request,template,accepted,adapter,artifact_raw,uid=os.getuid())
                prepare_ui.assert_called_once_with(request,plain,accepted,adapter,ui_ci,ui_proof,
                    request_path=Path("/etc/velour/release-request.json"),reader=None,uid=os.getuid())
                builder.assert_not_called()
            observe.return_value=(ui_ci,proof)
            result=stage()
            self.assertFalse(result["reused"])
            self.assertEqual(result["target"],next_target)
            self.assertNotIn("queued_request_sha256",result)
            self.assertNotIn("recent",get(request))
            self.assertEqual(template["artifact"].read_bytes(),artifact_raw)
            builder.assert_called_once()

    def test_accepted_queued_retirement_requires_exact_protected_receipts(self):
        from ops import capture_point
        root=self.root/"queued-accepted";root.mkdir(mode=0o700)
        backup=root/"backups";backup.mkdir(mode=0o700)
        old_id=self.config["expected_container"];new_id="f"*64
        old={"backup_root":backup,"expected_revision":self.target,
             "expected_container":new_id,"expected_image":self.image,"runtime_sha256":"e"*64}
        scope={k:self.artifact[k] for k in ("live","target","source_tree","runtime_delta_sha256")}
        scope["classification"]="compatible-no-schema-storage-identity-auth-topology-change"
        template={"target":self.target,"artifact":root/"artifact","recent":{"scope":scope}}
        capture_point.durable_json(template["artifact"],self.artifact)
        folder=backup/"server-release-fixture0";folder.mkdir(mode=0o700)
        local={"queue":{"delivery":"queued"},"independent_restore_verified":False}
        capture_point.durable_json(folder/"local-queue-receipt.json",local)
        state={"phase":"ACCEPTED","live":self.live,"target":self.target,"old_id":old_id,
               "new_id":new_id,"image":self.image,"recovery_mode":"local-verified-encrypted-queue",
               "queue_delivery":"queued","fresh_independent_restore_verified":False,
               "local_queue_sha256":a.digest(local),"approval":{"nonce":"a"*64,"approval_sha256":"b"*64}}
        path=folder/"state.json"
        capture_point.durable_json(path,state)
        receipt={"format":1,"kind":"accepted-capture-successor","journal_sha256":offsite.sha(path),
                 "old_revision":self.live,"old_id":old_id,"revision":self.target,"container":new_id,
                 "image":self.image,"runtime_sha256":old["runtime_sha256"],"deploy_authorized":False}
        receipt_path=backup/("capture-successor-"+new_id+".json")
        capture_point.durable_json(receipt_path,receipt)
        def verify():return h.accepted_queued_request(template,old,uid=os.getuid())
        with patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:p.read_bytes()):
            self.assertEqual(verify(),template["artifact"].read_bytes())
            for change in ({"container":"0"*64},{"runtime_sha256":"0"*64},
                           {"journal_sha256":"0"*64},{"deploy_authorized":True}):
                capture_point.durable_json(receipt_path,{**receipt,**change})
                with self.assertRaises(ValueError):verify()
            capture_point.durable_json(receipt_path,receipt)
            capture_point.durable_json(folder/"local-queue-receipt.json",{"changed":True})
            with self.assertRaisesRegex(ValueError,"local queue receipt changed"):verify()
            capture_point.durable_json(folder/"local-queue-receipt.json",local)
            for change in ({"phase":"ROLLED_BACK"},{"recovery_mode":"other"},{"fresh_independent_restore_verified":True}):
                capture_point.durable_json(path,{**state,**change})
                capture_point.durable_json(receipt_path,{**receipt,"journal_sha256":offsite.sha(path)})
                with self.assertRaises(ValueError):verify()
            capture_point.durable_json(path,state);capture_point.durable_json(receipt_path,receipt)
            self.assertEqual(verify(),template["artifact"].read_bytes())
            # Retire the exact completed scope without changing the image,
            # preserving the original protected request and consumed approval.
            from unittest.mock import Mock
            request=root/"server-request"
            template["capture_config"]=root/"capture"
            normalized={k:str(v) if isinstance(v,Path) else v for k,v in template.items()}
            capture_point.durable_json(request,normalized)
            original=request.read_bytes()
            artifact_raw=template["artifact"].read_bytes()
            def get(p):
                obj=offsite.object_json(p.read_bytes())
                for k in ("artifact","capture_config"):obj[k]=Path(obj[k])
                return obj
            adapter=Mock()
            with patch.object(h,"config",side_effect=get), \
                 patch.object(h.capture_host,"load_config",return_value=old):
                def retire_scope():
                    return h.retire_accepted_queue_for_ui(request,template,old,adapter,artifact_raw,
                        uid=os.getuid())
                capture_point.durable_json(path,{**state,"phase":"ROLLED_BACK"})
                with self.assertRaises(ValueError):retire_scope()
                self.assertEqual(request.read_bytes(),original)
                self.assertEqual(list(root.glob("server-request.accepted-*")),[])
                capture_point.durable_json(path,state)
                archive=request.with_name(request.name+".accepted-"+hashlib.sha256(original).hexdigest())
                h.archive_accepted_request(request,original)  # interruption before request publication
                self.assertEqual(retire_scope(),{k:v for k,v in template.items() if k!="recent"})
                self.assertEqual(archive.read_bytes(),original)
                self.assertEqual(get(request),{k:v for k,v in template.items() if k!="recent"})
                self.assertEqual(template["artifact"].read_bytes(),artifact_raw)
                with self.assertRaises(ValueError):retire_scope()
                self.assertEqual(archive.read_bytes(),original)
                self.assertEqual(offsite.object_json(path.read_bytes()),state)

    def test_explicit_automatic_preparation_holds_on_changed_attempt_after_build(self):
        from unittest.mock import Mock
        from ops import release_ci_host
        root=self.root/"explicit-auto";root.mkdir()
        request=root/"request";request.write_text("unchanged")
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "lock":root/"lock","backup_root":root/"backups"}
        old["lock"].touch(mode=0o600);old["backup_root"].mkdir(mode=0o700)
        template={"repo":self.repo,"capture_config":root/"capture","target":self.live,
                  "ci_run":1,"artifact":root/"prior-artifact",
                  "rehearsal":root/"prior-rehearsal","ci_attestation":root/"prior-ci",
                  "proxy_sha256":"a"*64}
        ci={"repository":ch.REPO,"revision":self.target,"run_id":12,"event":"push",
            "status":"completed","conclusion":"success"}
        proof={"ci_attempt":2}
        adapter=Mock()
        def build(c,ad):
            self.assertIs(ad,adapter)
            self.assertEqual(offsite.object_json(c["ci_proof"].read_bytes()),proof)
            c["artifact"].write_bytes(offsite.json_bytes(self.artifact))
            return self.artifact
        with patch.object(h,"config",return_value=template), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h,"refresh_capture_locked",return_value=(old,adapter,None)), \
             patch.object(ch,"remote_main"),patch.object(ch,"git"), \
             patch.object(h,"source_plan",return_value=(self.plan,self.old,self.new)), \
             patch.object(h,"build_server_image",side_effect=build) as builder, \
             patch.object(release_ci_host,"acquire",return_value=(ci,proof)) as acquire, \
             patch.object(release_ci_host,"verify_current",side_effect=ValueError("CI run or attempt superseded")) as verify, \
             patch.object(h,"ci_and_source") as final:
            with self.assertRaisesRegex(ValueError,"superseded"):
                h.prepare_next_request(request,automatic=True,uid=os.getuid())
            acquire.assert_called_once_with(self.repo,self.live)
            verify.assert_called_once()
            builder.assert_called_once()
            final.assert_not_called()
            self.assertEqual(request.read_text(),"unchanged")
            prefix="server-"+self.target+"-12"
            self.assertEqual(offsite.object_json((root/(prefix+"-proof.json")).read_bytes()),proof)
            self.assertEqual(offsite.object_json((root/(prefix+"-artifact.json")).read_bytes()),self.artifact)

    def test_accepted_successor_checks_actual_container_and_original_config(self):
        from unittest.mock import Mock
        root=self.root/"successor";root.mkdir()
        backup=root/"backups";backup.mkdir()
        predecessor=self.config["expected_container"];successor_id="f"*64
        restart=lambda name:{"Name":name,"MaximumRetryCount":0}
        def container(ident,image,revision,name,running,restart_name):
            return {"Id":ident,"Image":image,"Name":name,
                    "State":{"Running":running,"Restarting":False,"ExitCode":0},
                    "Config":{"User":"node","Labels":{"org.opencontainers.image.revision":revision},"Env":["NEUTRAL=1"],"Image":image},
                    "HostConfig":{"RestartPolicy":restart(restart_name),"ReadonlyRootfs":True,
                                  "Privileged":False,"AutoRemove":False},
                    "Mounts":[],"NetworkSettings":{"Networks":{}}}
        prior=container(predecessor,self.base,self.live,"/retained",False,"no")
        current=container(successor_id,self.image,self.target,"/private-universe",True,"unless-stopped")
        original=copy.deepcopy(prior);original["HostConfig"]["RestartPolicy"]=restart("unless-stopped")
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "runtime_sha256":h.capture_host.runtime_sha(original),"backup_root":backup}
        folder=backup/"server-release-fixture";folder.mkdir()
        state={"phase":"ACCEPTED","old_id":predecessor,"live":self.live,"new_id":successor_id,
               "target":self.target,"image":self.image,"rollback":"retained",
               "snapshot_id":"snap-20260101T000000Z-"+"a"*12,
               "approval":{"nonce":"a"*64,"approval_sha256":"b"*64}}
        path=folder/"state.json";path.write_bytes(offsite.json_bytes(state))
        m=Mock();m.NAME="private-universe"
        m.inspect.side_effect=lambda name:prior if name==predecessor else current
        m.rev.side_effect=lambda row:row["Config"]["Labels"]["org.opencontainers.image.revision"]
        m.running_apps.return_value={successor_id};m.nets.return_value=set();m.mountset.return_value=set()
        adapter=Mock();adapter.m=m
        new=Mock();new.identity.return_value=current
        with patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,limit:p.read_bytes()), \
             patch.object(h.capture_host,"ReviewedAdapter",return_value=new):
            derived,receipt=h.accepted_successor(old,adapter)
            self.assertEqual(derived["expected_container"],successor_id)
            self.assertEqual(derived["expected_revision"],self.target)
            self.assertEqual(derived["expected_image"],self.image)
            self.assertEqual(derived["runtime_sha256"],h.capture_host.runtime_sha(current))
            self.assertEqual(receipt["journal_sha256"],hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertFalse(receipt["deploy_authorized"])
            new.preflight.assert_called_once()
            for change in ({"phase":"SERVER_FORWARD_HOLD"},{"old_id":"9"*64},{"new_id":"8"*64},{"image":"sha256:"+"7"*64}):
                path.write_bytes(offsite.json_bytes({**state,**change}))
                with self.assertRaises(ValueError):h.accepted_successor(old,adapter)
            path.write_bytes(offsite.json_bytes(state))
            current["Config"]["Env"]=["NEUTRAL=2"]
            with self.assertRaises(ValueError):h.accepted_successor(old,adapter)
            current["Config"]["Env"]=["NEUTRAL=1"]
            prior["HostConfig"]["RestartPolicy"]=restart("unless-stopped")
            with self.assertRaises(ValueError):h.accepted_successor(old,adapter)

    def test_successor_receipt_precedes_capture_publication_and_retries(self):
        from unittest.mock import Mock
        path=self.root/"capture";path.write_text("original")
        old={"backup_root":self.root,"expected_container":"a"*64}
        updated={**old,"expected_container":"b"*64}
        receipt={"container":"b"*64,"deploy_authorized":False}
        adapter=Mock();successor=Mock()
        record=self.root/("capture-successor-"+"b"*64+".json")
        def check():
            self.assertEqual(offsite.object_json(record.read_bytes()),receipt)
            self.assertEqual(path.read_text(),"original")
        successor.preflight.side_effect=check
        with patch.object(h,"accepted_successor",return_value=(updated,receipt)), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"ReviewedAdapter",return_value=successor), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,limit:p.read_bytes()):
            with patch.object(successor,"preflight",side_effect=ValueError("drift")):
                with self.assertRaises(ValueError):h.refresh_capture_locked(path,old,adapter)
                self.assertEqual(path.read_text(),"original")
                self.assertTrue(record.is_file())
            actual,_,_=h.refresh_capture_locked(path,old,adapter)
            self.assertEqual(actual,updated)
            self.assertEqual(offsite.object_json(path.read_bytes())["expected_container"],"b"*64)
            record.write_text("{}")
            with self.assertRaisesRegex(ValueError,"Conflicting successor"):
                h.refresh_capture_locked(path,old,adapter)

    def test_exact_runtime_image_inventory_and_bytes(self):
        def run(*args,**kwargs):
            i=args.index("--entrypoint")
            self.assertIn("--network=none",args)
            self.assertIn("--user=node",args)
            if args[i+1]=="find":
                return "" if "!" in args else "\n".join("/app/"+p for p in self.new if p.startswith(("server/","public/")))
            self.assertEqual(args[i+1],"sha256sum")
            return "\n".join(self.new[p.removeprefix("/app/")]+"  "+p for p in args[i+3:])
        h.verify_runtime_image(SimpleNamespace(run=run),self.image,self.new)
        for fault in ("extra","special","hash"):
            def changed(*args,**kwargs):
                raw=run(*args,**kwargs)
                if fault=="extra" and "-print" in args and "!" not in args:return raw+"\n/app/server/extra.mjs"
                if fault=="special" and "!" in args:return "/app/server/link"
                if fault=="hash" and "sha256sum" in args:return "0"*64+raw[64:]
                return raw
            with self.assertRaises(ValueError):h.verify_runtime_image(SimpleNamespace(run=changed),self.image,self.new)

    def signed_fixture(self):
        key=self.root/"fixture-signing"
        subprocess.run(["ssh-keygen","-q","-t","ed25519","-N","","-f",str(key)],check=True)
        self.signers=self.root/"signers"
        self.signers.write_text("velour-recovery "+key.with_suffix(".pub").read_text())
        self.signers.chmod(0o644)
        self.report={"format":1,"binding":self.binding,"verified_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "checks":{k:"PASS" for k in h.CHECKS},"expected_plan":{"format":1,"operation":"check",
                "decision":"pending","expectedStateSha256":"1"*64,"schemaContractSha256":"2"*64,
                "evidenceSha256":"3"*64,"pending":[{"id":"0002-fixture","checksum":"4"*64,
                    "kind":"additive","scope":"canonical","before":"2"*64,"after":"5"*64}],
                "reconciliation":[],"writeAuthorized":False,"deployAuthorized":False},
            "expected_counts":[1,0],"target_schema_sha256":"5"*64,"evidence_sha256":"6"*64,
            "deploy_authorized":False}
        def signed(value,namespace=h.REHEARSAL_NAMESPACE):
            payload=offsite.json_bytes(value)
            sig=subprocess.check_output(["ssh-keygen","-Y","sign","-f",str(key),"-n",namespace],
                input=payload,stderr=subprocess.DEVNULL)
            return offsite.json_bytes({"payload":base64.b64encode(payload).decode(),
                "signature":base64.b64encode(sig).decode()})
        return signed

    def test_signed_rehearsal_rejects_wrong_image_plan_age_namespace_or_missing_checks(self):
        sign=self.signed_fixture()
        def verify(raw,expected=self.binding):
            return h.verify_rehearsal(raw,self.signers,expected,uid=os.getuid())
        self.assertEqual(verify(sign(self.report)),self.report)
        self.assertRaises(ValueError,verify,sign(self.report),{**self.binding,"image":self.base})
        self.assertRaises(ValueError,verify,sign(self.report,"velour-offsite-v1"))
        for changes in ({"verified_at":"2000-01-01T00:00:00Z"},{"expected_counts":[2,0]},
                        {"deploy_authorized":True},{"checks":{}},{"evidence_sha256":"missing"}):
            with self.subTest(changes=changes):
                self.assertRaises(ValueError,verify,sign({**self.report,**changes}))
        self.signers.chmod(0o666)
        self.assertRaises(ValueError,verify,sign(self.report))

    def test_noop_signature_and_catalog_are_separate_from_migration(self):
        sign=self.signed_fixture()
        report=copy.deepcopy(self.report)
        report["expected_plan"].update(decision="no-op",pending=[],reconciliation=[])
        report["expected_counts"]=[0,0]
        report["target_schema_sha256"]=report["expected_plan"]["schemaContractSha256"]
        report["checks"]={k:"PASS" for k in h.NOOP_CHECKS}
        def verify(value,namespace=h.NOOP_NAMESPACE):
            return h.verify_rehearsal(sign(value,namespace),self.signers,self.binding,uid=os.getuid())
        self.assertEqual(verify(report),report)
        self.assertEqual(h.rehearsal_policy(report),h.NOOP_POLICY)
        with self.assertRaises(ValueError):verify(report,h.REHEARSAL_NAMESPACE)
        for changes in ({"expected_counts":[1,0]},{"expected_counts":[False,0]},
                        {"target_schema_sha256":"0"*64},{"checks":{k:"PASS" for k in h.CHECKS}},
                        {"checks":{k:"PASS" for k in h.NOOP_CHECKS if k!="postwrite-authorization"}},
                        {"binding":{**self.binding,"image":self.base}},
                        {"verified_at":"2000-01-01T00:00:00Z"}):
            with self.subTest(changes=changes),self.assertRaises(ValueError):
                verify({**report,**changes})
        baseline={"id":"0001-fixture","checksum":"7"*64,"kind":"baseline",
                  "scope":"database","before":None,"after":"2"*64}
        h.validate_catalog([baseline],report)
        with self.assertRaises(ValueError):
            h.validate_catalog([baseline,*self.report["expected_plan"]["pending"]],report)

    def test_forward_noop_requires_distinct_signed_policy_and_checks(self):
        sign=self.signed_fixture()
        report=copy.deepcopy(self.report)
        report["expected_plan"].update(decision="no-op",pending=[],reconciliation=[])
        report["expected_counts"]=[0,0]
        report["target_schema_sha256"]=report["expected_plan"]["schemaContractSha256"]
        report["checks"]={k:"PASS" for k in h.FORWARD_NOOP_CHECKS}
        def verify(value,namespace=h.FORWARD_NOOP_NAMESPACE):
            return h.verify_rehearsal(sign(value,namespace),self.signers,self.binding,uid=os.getuid())
        self.assertEqual(verify(report),report)
        self.assertEqual(h.rehearsal_policy(report),h.FORWARD_NOOP_POLICY)
        for namespace in (h.NOOP_NAMESPACE,h.REHEARSAL_NAMESPACE):
            with self.assertRaises(ValueError):verify(report,namespace)
        for checks in (h.NOOP_CHECKS,h.FORWARD_NOOP_CHECKS-{"forward-hold"},
                       h.FORWARD_NOOP_CHECKS-{"target-postwrite-restart"}):
            with self.assertRaises(ValueError):verify({**report,"checks":{k:"PASS" for k in checks}})
        with self.assertRaises(ValueError):verify({**report,"expected_counts":[1,0]})

    def test_noop_host_requires_both_observations_and_never_advances(self):
        self.signed_fixture()
        plan={**self.report["expected_plan"],"decision":"no-op","pending":[]}
        report={**self.report,"expected_plan":plan}
        host=h.ServerHost({"target":self.target},SimpleNamespace(c={**self.config,
             "expected_image":self.base},m=SimpleNamespace()),self.artifact,self.plan,report)
        with patch.object(host,"paired_schema_plan",return_value=(plan,plan)), \
             patch.object(host,"server_schema_plan") as migration:
            self.assertEqual(host.schema_plan(),plan)
            migration.assert_not_called()
        with patch.object(host,"paired_schema_plan",return_value=(plan,{**plan,"evidenceSha256":"a"*64})):
            with self.assertRaises(ValueError):host.schema_plan()
        with self.assertRaises(ValueError):host.advance_schema(plan,(0,0),None,None)

    def test_image_catalog_binds_counts_and_target_schema_before_mutation(self):
        self.signed_fixture()
        baseline={"id":"0001-fixture","checksum":"7"*64,"kind":"baseline",
                  "scope":"database","before":None,"after":"2"*64}
        catalog=[baseline,*self.report["expected_plan"]["pending"]]
        h.validate_catalog(catalog,self.report)
        for changes in ({"target_schema_sha256":"0"*64},{"expected_counts":[0,1]}):
            with self.assertRaises(ValueError):h.validate_catalog(catalog,{**self.report,**changes})
        invalid=copy.deepcopy(catalog);invalid[1]["checksum"]="8"*64
        with self.assertRaises(ValueError):h.validate_catalog(invalid,self.report)
        legacy={**self.report,"expected_counts":[1,1],
                "expected_plan":{**self.report["expected_plan"],"decision":"reconciliation-required",
                                 "pending":[],"reconciliation":[baseline]}}
        h.validate_catalog(catalog,legacy)
        with self.assertRaises(ValueError):h.validate_catalog(catalog,{**legacy,"expected_counts":[0,1]})

    def test_protected_binding_rechecks_signed_report_artifact_and_plan(self):
        sign=self.signed_fixture()
        old={**self.config,"signers":self.signers}
        cfg={"ci_run":12,"capture_config":self.root/"capture","artifact":self.root/"image",
             "ci_attestation":self.root/"ci","rehearsal":self.root/"rehearsal"}
        raw_ci=b"fixture exact main CI"
        self.artifact["ci_sha256"]=hashlib.sha256(raw_ci).hexdigest()
        self.report["binding"]=h.rehearsal_binding(old,self.artifact,self.plan)
        report=self.report
        context={"live":self.live,"target":self.target,"old_id":old["expected_container"],
            "image":self.image,"ci_sha256":self.artifact["ci_sha256"],
            "artifact_sha256":a.digest(self.artifact),"compatibility_sha256":a.digest(report),
            "deploy_authorized":False,"policy":h.SERVER_POLICY,
            "migration_plan":report["expected_plan"],"expected_counts":report["expected_counts"]}
        raw_rehearsal=sign(report)
        def read(path,limit):
            return {cfg["artifact"]:offsite.json_bytes(self.artifact),cfg["ci_attestation"]:raw_ci,
                    cfg["rehearsal"]:raw_rehearsal}[path]
        verify=h.verify_rehearsal
        with patch.object(h,"config",return_value=cfg), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"protected_bytes",side_effect=read), \
             patch.object(h,"verify_rehearsal",side_effect=lambda raw,signers,expected:
                 verify(raw,signers,expected,uid=os.getuid())):
            result=h.exact_binding(self.root/"request",cfg,old,self.artifact,report,context)
            self.assertEqual(result["policy"],h.SERVER_POLICY)
            self.assertEqual(result["plan_sha256"],a.digest(context))
            self.assertEqual(result["artifact_sha256"],a.digest(self.artifact))
            with self.assertRaises(ValueError):
                h.exact_binding(self.root/"request",cfg,old,self.artifact,report,
                    {**context,"expected_counts":[2,0]})
            with self.assertRaises(ValueError):
                h.exact_binding(self.root/"request",cfg,old,self.artifact,report,
                    {**context,"policy":"compatible-fresh-schema-v2"})
            with patch.object(h,"config",return_value={**cfg,"ci_run":13}):
                with self.assertRaises(ValueError):
                    h.exact_binding(self.root/"request",cfg,old,self.artifact,report,context)

    def test_queued_host_config_is_opt_in_and_exact_target_bound(self):
        scope={k:self.artifact[k] for k in ("live","target","source_tree","runtime_delta_sha256")}
        scope["classification"]="compatible-no-schema-storage-identity-auth-topology-change"
        cfg={k:str(self.root/k) for k in h.PATHS}
        cfg.update(target=self.target,ci_run=12,proxy_sha256="a"*64)
        recent={"anchor":str(self.root/"anchor"),"capture_name":"offsite-capture-fixture0","scope":scope}
        def parse(value):
            with patch.object(h.capture_host,"protected_bytes",return_value=offsite.json_bytes(value)), \
                 patch.object(h.release_evidence,"protected_ancestors") as ancestors, \
                 patch.object(ch,"protected_dir"):
                result=h.config(self.root/"request")
                if "recent" in value:ancestors.assert_any_call(self.root/"anchor")
                return result
        self.assertNotIn("recent",parse(cfg))
        self.assertEqual(parse({**cfg,"recent":recent})["recent"],recent)
        for changed in ({**recent,"unknown":True},{**recent,"capture_name":"../fixture"},
                        {**recent,"scope":{**scope,"target":"0"*40}},
                        {**recent,"scope":{**scope,"classification":"unknown"}},
                        {**recent,"anchor":str(self.root)+"/../anchor"}):
            # Canonical parent checking is independently tested by the existing
            # protected-path helper; do not mock away that check for traversal.
            if ".." in changed["anchor"]:
                with patch.object(h.capture_host,"protected_bytes",return_value=offsite.json_bytes({**cfg,"recent":changed})):
                    with self.assertRaises(ValueError):h.config(self.root/"request")
            else:
                with self.assertRaises(ValueError):parse({**cfg,"recent":changed})

    def test_queued_host_scope_and_exact_signed_binding(self):
        sign=self.signed_fixture()
        old={**self.config,"signers":self.signers}
        cfg={"ci_run":12,"capture_config":self.root/"capture","artifact":self.root/"image",
             "ci_attestation":self.root/"ci","rehearsal":self.root/"rehearsal"}
        raw_ci=b"fixture exact main CI"
        self.artifact["ci_sha256"]=hashlib.sha256(raw_ci).hexdigest()
        report=copy.deepcopy(self.report)
        report["binding"]=h.rehearsal_binding(old,self.artifact,self.plan)
        report["expected_plan"].update(decision="no-op",pending=[],reconciliation=[])
        report["expected_counts"]=[0,0]
        report["target_schema_sha256"]=report["expected_plan"]["schemaContractSha256"]
        report["checks"]={k:"PASS" for k in h.NOOP_CHECKS}
        scope={k:self.artifact[k] for k in ("live","target","source_tree","runtime_delta_sha256")}
        scope["classification"]="compatible-no-schema-storage-identity-auth-topology-change"
        cfg["recent"]={"anchor":str(self.root/"anchor"),"capture_name":"offsite-capture-fixture0","scope":scope}
        self.assertEqual(h.release_policy(cfg,report,self.artifact),h.QUEUED_POLICY)
        for key in ("live","target","source_tree","runtime_delta_sha256","classification"):
            with self.subTest(key=key):
                changed=copy.deepcopy(cfg);changed["recent"]["scope"][key]="0"*len(scope[key])
                with self.assertRaises(ValueError):h.release_policy(changed,report,self.artifact)
        for checks in (h.FORWARD_NOOP_CHECKS,h.CHECKS):
            with self.assertRaises(ValueError):
                h.release_policy(cfg,{**report,"checks":{k:"PASS" for k in checks}},self.artifact)
        epoch={"format":1,"live":self.live,"old_id":old["expected_container"],
            "capture_name":cfg["recent"]["capture_name"],"schema_not_before":"2026-01-01T00:00:00Z",
            "snapshot_id":"snap-"+offsite.utc().strftime("%Y%m%dT%H%M%SZ")+"-"+"a"*12,
            "capture_evidence_sha256":"a"*64,"schema_plan_sha256":a.digest(report["expected_plan"]),
            "storage_identity_sha256":"b"*64,"epoch_ledger_sha256":"c"*64}
        prior={k:epoch[k] for k in ("live","old_id","snapshot_id","capture_evidence_sha256","schema_not_before")}
        prior.update(epoch_binding=epoch,capture_epoch_sha256="d"*64,signed_ack_sha256="e"*64,
                     independent_restore_verified=True,deploy_authorized=False)
        context={"live":self.live,"target":self.target,"old_id":old["expected_container"],
            "image":self.image,"ci_sha256":self.artifact["ci_sha256"],
            "artifact_sha256":a.digest(self.artifact),"compatibility_sha256":a.digest(report),
            "deploy_authorized":False,"policy":h.QUEUED_POLICY,
            "migration_plan":report["expected_plan"],"expected_counts":[0,0],"recent_recovery":prior}
        raw_rehearsal=sign(report,h.NOOP_NAMESPACE)
        def read(path,limit):
            return {cfg["artifact"]:offsite.json_bytes(self.artifact),cfg["ci_attestation"]:raw_ci,
                    cfg["rehearsal"]:raw_rehearsal}[path]
        verify=h.verify_rehearsal
        with patch.object(h,"config",return_value=cfg), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"protected_bytes",side_effect=read), \
             patch.object(h,"verify_rehearsal",side_effect=lambda raw,signers,expected:
                 verify(raw,signers,expected,uid=os.getuid())):
            result=h.exact_binding(self.root/"request",cfg,old,self.artifact,report,context)
            self.assertEqual(result["policy"],h.QUEUED_POLICY)
            self.assertEqual(result["plan_sha256"],a.digest(context))
            for changes in ({"independent_restore_verified":False},{"snapshot_id":"other"},
                            {"signed_ack_sha256":"bad"},{"epoch_binding":{**epoch,"schema_plan_sha256":"0"*64}}):
                with self.assertRaises(ValueError):
                    h.exact_binding(self.root/"request",cfg,old,self.artifact,report,
                        {**context,"recent_recovery":{**prior,**changes}})
            with self.assertRaises(ValueError):
                h.exact_binding(self.root/"request",cfg,old,self.artifact,report,
                    {**context,"policy":h.NOOP_POLICY})
            changed={**context,"recent_recovery":{**prior,"signed_ack_sha256":"f"*64}}
            self.assertNotEqual(h.exact_binding(self.root/"request",cfg,old,self.artifact,report,changed),result)

    def test_queued_host_dispatch_uses_fixed_existing_modes_without_fallback(self):
        self.signed_fixture()
        report=copy.deepcopy(self.report)
        report["expected_plan"].update(decision="no-op",pending=[],reconciliation=[])
        report["expected_counts"]=[0,0]
        report["checks"]={k:"PASS" for k in h.NOOP_CHECKS}
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "backup_root":self.root/"backups","lock":self.root/"lock",
             "export":self.root/"export","acks":self.root/"acks","signers":self.signers}
        scope={k:self.artifact[k] for k in ("live","target","source_tree","runtime_delta_sha256")}
        scope["classification"]="compatible-no-schema-storage-identity-auth-topology-change"
        cfg={"target":self.target,"recent":{"anchor":str(self.root/"anchor"),
              "capture_name":"offsite-capture-fixture0","scope":scope}}
        host=h.ServerHost(cfg,SimpleNamespace(m=SimpleNamespace(),c=old),self.artifact,self.plan,report)
        reader=SimpleNamespace(pw_uid=1001,pw_gid=1002)
        def release(adapter,backup,lock,**kw):
            self.assertIs(adapter,host)
            self.assertEqual((backup,lock),(old["backup_root"],old["lock"]))
            self.assertEqual((kw["reader_uid"],kw["reader_gid"]),(1001,1002))
            self.assertEqual(kw["capture_name"],cfg["recent"]["capture_name"])
            self.assertEqual(kw["attest_schema_epoch"],host.recent_epoch)
            self.assertEqual(kw["expected_counts"],(0,0))
            self.assertNotIn("publish_and_verify",kw)
            if kw["describe_only"]:
                return {"fixture":"context"}
            self.assertEqual(kw["approval_check"]({"fixture":"context"}),"approval")
            return {"technical_switch":"PASS"}
        with patch.object(h,"prepare",return_value=(cfg,old,host,reader)), \
             patch.object(h,"exact_binding",return_value={"fixture":"binding"}) as binding, \
             patch.object(ch,"approval_from_file",return_value="approval") as approve, \
             patch.object(h.cr,"locked_server_queued_noop_release",side_effect=release) as queue, \
             patch.object(h.cr,"locked_server_noop_release",side_effect=AssertionError("fallback")), \
             patch.object(h.cr,"locked_server_forward_noop_release",side_effect=AssertionError("fallback")), \
             patch.object(h.cr,"locked_server_release",side_effect=AssertionError("fallback")):
            self.assertEqual(h.describe(self.root/"request"),{"fixture":"binding"})
            approve.assert_not_called()
            self.assertEqual(h.activate(self.root/"request",self.root/"approval"),{"technical_switch":"PASS"})
            approve.assert_called_once_with(self.root/"approval",{"fixture":"binding"})
            self.assertEqual(queue.call_count,2)
            with self.assertRaisesRegex(ValueError,"Delivery approval context changed"):
                h.activate(self.root/"request",self.root/"approval",expected_binding={"stale":True})
            with patch.object(h,"config",return_value=cfg), \
                 patch.object(h.capture_host,"load_config",side_effect=AssertionError("prepare")):
                with self.assertRaisesRegex(ValueError,"not request replacement"):
                    h.prepare_next_request(self.root/"request")
                with self.assertRaisesRegex(ValueError,"not request replacement"):
                    h.reconcile_prepared_request(self.root/"request",self.root/"ci",self.root/"recovery")

    def test_activation_delegates_to_protected_ordered_release_and_recovery(self):
        self.signed_fixture()
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "backup_root":self.root/"backups","lock":self.root/"lock",
             "export":self.root/"export","acks":self.root/"acks","signers":self.signers}
        cfg={"ci_run":12}
        adapter=SimpleNamespace(m=SimpleNamespace(),c=old)
        host=h.ServerHost({"target":self.target},adapter,self.artifact,self.plan,self.report)
        reader=SimpleNamespace(pw_uid=1001,pw_gid=1002)
        config_path=self.root/"config";approval_path=self.root/"approval"
        def release(adapter,backup,lock,**kw):
            self.assertIs(adapter,host)
            self.assertEqual((backup,lock),(old["backup_root"],old["lock"]))
            self.assertEqual(kw["expected_plan"],self.report["expected_plan"])
            self.assertEqual(kw["expected_counts"],(1,0))
            self.assertEqual(kw["approve_target"],self.target)
            self.assertEqual(kw["approval_check"]({"fixture":True}),"approval")
            self.assertEqual(kw["publish_and_verify"](self.root,"timestamp"),"published")
            self.assertEqual(kw["verify_recovery"](self.root,"timestamp"),"verified")
            return {"technical_switch":"PASS"}
        with patch.object(h,"prepare",return_value=(cfg,old,host,reader)), \
             patch.object(h,"exact_binding",return_value={"fixture":True}), \
             patch.object(ch,"approval_from_file",return_value="approval") as approval, \
             patch.object(h.release_evidence,"publish_and_wait",return_value="published"), \
             patch.object(h.release_evidence,"verify_quiesced_capture",return_value="verified"), \
             patch.object(h.cr,"locked_server_release",side_effect=release):
            self.assertEqual(h.activate(config_path,approval_path),{"technical_switch":"PASS"})
            approval.assert_called_once_with(approval_path,{"fixture":True})
            approval.reset_mock()
            with self.assertRaisesRegex(ValueError,"Delivery approval context changed"):
                h.activate(config_path,approval_path,expected_binding={"fixture":False})
            approval.assert_not_called()
            self.assertEqual(h.activate(config_path,approval_path,expected_binding={"fixture":True}),
                             {"technical_switch":"PASS"})
            approval.assert_called_once_with(approval_path,{"fixture":True})


class DeliveryStatusProjection(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2027,1,1,12,0,tzinfo=dt.timezone.utc)
        self.binding={
            "live":"a"*40,"target":"b"*40,"image":"sha256:"+"c"*64,
            "ci_run":12,"policy":"compatible-fresh-schema-v2",
            **{name:"d"*64 for name in a.DIGEST_FIELDS},
        }
        self.result={
            "format":1,"kind":"compatible-ui-delivery","status":"APPROVAL_REQUIRED",
            "technical_switch":"NOT_STARTED","deploy_authorized":False,
            **{k:self.binding[k] for k in ("live","target","image","ci_run")},
            "ci_attempt":2,"approval_binding":self.binding,
            "private_path":"/fixture/private","nonce":"do-not-publish",
            "snapshot_id":"fixture-secret","extra":{"token":"not-public"},
        }

    def test_only_allowlisted_approval_metadata(self):
        view=h.delivery_status(self.result,now=self.now)
        self.assertEqual(view,{
            "format":1,"kind":"delivery-status","status":"APPROVAL_REQUIRED",
            "observed_at":"2027-01-01T12:00:00Z","deploy_authorized":False,
            "technical_switch":"NOT_STARTED","live":"a"*40,"target":"b"*40,
            "image":"sha256:"+"c"*64,"ci_run":12,"ci_attempt":2,
            "policy":"compatible-fresh-schema-v2",
            "approval_binding_sha256":a.digest(self.binding),
        })
        raw=offsite.json_bytes(view)
        for secret in (b"/fixture/private",b"do-not-publish",b"fixture-secret",
                       b"not-public",b"old_id",b"config_sha256"):
            self.assertNotIn(secret,raw)

    def test_wrong_binding_and_untrusted_status_rejected(self):
        for changed in (
            {"target":"e"*40},{"image":"invalid"},{"ci_run":True},
            {"status":"private exception"},{"kind":"unknown"},
            {"deploy_authorized":True},{"approval_binding":{"secret":"fixture"}},
        ):
            with self.subTest(changed=changed), self.assertRaises((ValueError,TypeError)):
                h.delivery_status({**self.result,**changed},now=self.now)

    def test_running_hold_and_success_are_distinct(self):
        running=h.delivery_status(now=self.now)
        hold=h.delivery_status(failure="OPERATOR_HOLD",now=self.now)
        self.assertEqual(running["status"],"RUNNING")
        self.assertEqual(hold["status"],"HOLD")
        self.assertEqual(hold["failure_code"],"OPERATOR_HOLD")
        with self.assertRaises(ValueError):
            h.delivery_status(failure="private exception",now=self.now)
        switched=h.delivery_status({
            "kind":"compatible-ui-delivery","status":"TECHNICAL_SWITCH_PASS",
            "revision":"b"*40,"technical_switch":"PASS",
            "client_acceptance":"PENDING","deploy_authorized":False,
            "container":"private fixture","snapshot_id":"private fixture",
        },now=self.now)
        self.assertEqual(switched["revision"],"b"*40)
        self.assertEqual(switched["client_acceptance"],"PENDING")
        self.assertNotIn("container",switched)
        self.assertNotIn("snapshot_id",switched)
        self.assertNotIn("approval_binding_sha256",switched)
        for kind,status in (("server-delivery-idle","IDLE"),
                            ("server-delivery-noop","NOT_REQUIRED")):
            result={"kind":kind,"technical_switch":"NOT_REQUIRED",
                    "live":"a"*40,"target":"a"*40,"deploy_authorized":False}
            if kind.endswith("idle"):
                result["status"]=status
            self.assertEqual(h.delivery_status(result,now=self.now)["status"],status)

    def test_atomic_status_replacement_rejects_symlink_and_wrong_mode(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/"status.json"
            uid=os.geteuid()
            with patch.object(h.release_evidence,"protected_ancestors") as ancestors:
                running=h.delivery_status(now=self.now)
                h.write_delivery_status(running,p,uid=uid)
                self.assertEqual(p.read_bytes(),offsite.json_bytes(running))
                self.assertEqual(p.stat().st_mode & 0o777,0o644)
                hold=h.delivery_status(failure="OPERATOR_HOLD",now=self.now)
                h.write_delivery_status(hold,p,uid=uid)
                self.assertEqual(p.read_bytes(),offsite.json_bytes(hold))
                self.assertEqual(list(Path(td).iterdir()),[p])
                p.chmod(0o666)
                with self.assertRaises(ValueError):
                    h.write_delivery_status(running,p,uid=uid)
                p.unlink()
                victim=Path(td)/"private"
                victim.write_text("unchanged")
                p.symlink_to(victim)
                with self.assertRaises(ValueError):
                    h.write_delivery_status(running,p,uid=uid)
                self.assertEqual(victim.read_text(),"unchanged")
                ancestors.assert_called_with(p)

    def test_status_failure_does_not_change_transaction_outcome(self):
        with patch.object(h,"write_delivery_status",side_effect=OSError("private detail")), \
             patch("builtins.print") as printed:
            self.assertIsNone(h.publish_delivery_status(self.result))
            printed.assert_called_once_with("DELIVERY_STATUS_UNAVAILABLE",file=h.sys.stderr)


class OwnerUIApproval(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2027,1,1,12,10,tzinfo=dt.timezone.utc)
        self.binding={
            "live":"a"*40,"target":"b"*40,"image":"sha256:"+"c"*64,
            "ci_run":12,"policy":"compatible-fresh-schema-v2",
            **{name:"d"*64 for name in a.DIGEST_FIELDS},
        }
        self.owner=42
        url="https://api.github.com/repos/"+ch.REPO+"/issues/"
        self.comment={"id":123,"body":"VELOUR-APPROVE "+self.binding["target"]+" "+a.digest(self.binding),
                      "user":{"id":self.owner,"type":"User"},"author_association":"OWNER",
                      "performed_via_github_app":None,"issue_url":url+"326",
                      "url":url+"comments/123","created_at":"2027-01-01T12:00:00Z",
                      "updated_at":"2027-01-01T12:00:00Z"}

    def test_exact_owner_comment_has_stable_one_shot_identity_and_expiry(self):
        v=h.owner_comment_approval(self.comment,self.binding,self.owner,self.now)
        self.assertIsNotNone(v)
        self.assertEqual(v["issued_at"],"2027-01-01T12:00:00Z")
        self.assertEqual(v["expires_at"],"2027-01-01T12:45:00Z")
        self.assertEqual(v,h.owner_comment_approval(self.comment,self.binding,self.owner,
                                                   self.now+dt.timedelta(minutes=1)))
        self.assertIsNone(h.owner_comment_approval(self.comment,self.binding,self.owner,
                                                   self.now+dt.timedelta(minutes=35)))
        other={**self.binding,"policy":"server-fresh-compatible-noop-v1"}
        with self.assertRaises(ValueError):
            h.owner_comment_approval(self.comment,other,self.owner,self.now)

    def test_untrusted_or_changed_comment_never_approves(self):
        for change in (
            {"body":self.comment["body"]+"\n"},
            {"body":"VELOUR-APPROVE "+"b"*40+" "+"e"*64},
            {"user":{"id":43,"type":"User"}},{"user":{"id":42,"type":"Bot"}},
            {"author_association":"MEMBER"},{"performed_via_github_app":{"id":1}},
            {"issue_url":self.comment["issue_url"]+"0"},{"url":"https://example.invalid"},
            {"updated_at":"2027-01-01T12:01:00Z"},{"id":True},
            {"created_at":"bad","updated_at":"bad"},
            {"created_at":"2027-01-01T12:11:00Z","updated_at":"2027-01-01T12:11:00Z"},
        ):
            with self.subTest(change=change):
                self.assertIsNone(h.owner_comment_approval({**self.comment,**change},
                                                        self.binding,self.owner,self.now))
        self.assertIsNone(h.owner_comment_approval(self.comment,{**self.binding,"ci_run":13},
                                                  self.owner,self.now))

    def test_bounded_listing_and_exact_confirmation(self):
        calls=[]
        def get(endpoint):
            calls.append(endpoint)
            return offsite.json_bytes([self.comment] if endpoint.startswith("issues/326/") else self.comment)
        self.assertIsNotNone(h.find_owner_ui_approval(get,self.binding,self.owner,now=self.now))
        self.assertEqual(calls,["issues/326/comments?per_page=100&since=2027-01-01T11:25:00Z",
                                "issues/comments/123"])
        for rows in ([self.comment]*2,[{}]*100):
            with self.assertRaises(ValueError):
                h.find_owner_ui_approval(lambda _:offsite.json_bytes(rows),
                                         self.binding,self.owner,now=self.now)
        with self.assertRaises(ValueError):
            h.find_owner_ui_approval(lambda ep:offsite.json_bytes(
                [self.comment] if ep.startswith("issues/326/") else {**self.comment,"body":"changed"}),
                self.binding,self.owner,now=self.now)
        self.assertIsNone(h.find_owner_ui_approval(lambda _:b"[]",self.binding,self.owner,now=self.now))

    def test_opt_out_and_valid_manual_approval_precedence(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/"manual.json"
            with patch.object(h.capture_host,"protected_bytes") as read:
                self.assertIsNone(h.materialize_owner_ui_approval(p,p,self.binding,uid=os.geteuid()))
                read.assert_not_called()
            p.write_bytes(b"fixture")
            with patch.object(ch,"approval_from_file") as manual, \
                 patch.object(h,"materialize_owner_ui_approval") as remote:
                self.assertEqual(h.resolve_ui_approval(p,p,self.binding,uid=os.geteuid()),(p,False))
                manual.assert_called_once_with(p,self.binding);remote.assert_not_called()
                manual.side_effect=ValueError("expired")
                remote.return_value=None
                self.assertEqual(h.resolve_ui_approval(p,p,self.binding,uid=os.geteuid()),(None,True))
                self.assertEqual(p.read_bytes(),b"fixture")

    def test_enrollment_exact_and_private_materialization(self):
        from ops import release_ci_host
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/"manual.json"
            request=Path(td)/"ui.json"
            lock=Path(td)/"lock"
            lock.touch(mode=0o600)
            enrollment=p.with_name(h.OWNER_UI_ENROLLMENT.name)
            owner={"format":1,"repository":ch.REPO,"repository_id":1506122186,
                   "issue":326,"owner_id":self.owner,"enabled":True}
            for change in ({"enabled":False},{"owner_id":True},{"repository_id":1},{"issue":327}):
                with self.assertRaises(ValueError):
                    h.owner_ui_enrollment(offsite.json_bytes({**owner,**change}))
            enrollment.write_bytes(offsite.json_bytes(owner))
            c={"capture_config":Path(td)/"capture","target":self.binding["target"],"ci_run":12}
            old={"expected_revision":self.binding["live"],"lock":lock}
            normalize=lambda v:{k:str(x) if isinstance(x,Path) else x for k,x in v.items()}
            binding={**self.binding,"config_sha256":a.digest(normalize(c)),
                     "capture_config_sha256":a.digest(normalize(old))}
            comment={**self.comment,"body":"VELOUR-APPROVE "+binding["target"]+" "+a.digest(binding)}
            approval=h.owner_comment_approval(comment,binding,self.owner,self.now)
            p.write_bytes(b"existing manual")
            with patch.object(ch,"config",return_value=c), \
                 patch.object(h.capture_host,"load_config",return_value=old), \
                 patch.object(h.capture_host,"protected_bytes",side_effect=lambda path,*_:path.read_bytes()), \
                 patch.object(release_ci_host,"protected_get"), \
                 patch.object(h,"find_owner_ui_approval",return_value=approval), \
                 patch.object(h.offsite,"utc",return_value=self.now):
                dest=h.materialize_owner_ui_approval(request,p,binding,uid=os.geteuid())
                self.assertEqual(dest.name,"owner-ui-approval-"+approval["nonce"]+".json")
                self.assertEqual(dest.stat().st_mode&0o777,0o600)
                self.assertEqual(dest.read_bytes(),offsite.json_bytes(approval))
                self.assertEqual(p.read_bytes(),b"existing manual")
                self.assertEqual(h.materialize_owner_ui_approval(request,p,binding,uid=os.geteuid()),dest)
                dest.write_bytes(b"tampered")
                with self.assertRaises(ValueError):
                    h.materialize_owner_ui_approval(request,p,binding,uid=os.geteuid())
                self.assertEqual(dest.read_bytes(),b"tampered")


class PeriodicCheckpointDispatch(unittest.TestCase):
    def test_absent_enrollment_noop_does_not_open_capture_or_create_authority(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/"server-release-request.json"
            staged={"kind":"server-delivery-noop","technical_switch":"NOT_REQUIRED",
                    "deploy_authorized":False}
            with patch.object(h,"config") as config, patch.object(ch,"refresh_ui_checkpoint") as refresh:
                self.assertIs(h.periodic_ui_checkpoint(p,staged,uid=os.geteuid()),staged)
                config.assert_not_called();refresh.assert_not_called()

    def test_periodic_permit_cooldown_and_pending_request_gate(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/"server-release-request.json"
            permit_path=p.with_name("recent-ui-refresh.json")
            ui_path=p.with_name("release-request.json")
            now=dt.datetime(2027,1,1,12,0,tzinfo=dt.timezone.utc)
            anchor_raw=b"fixture-anchor";scope_raw=b"fixture-scope";tree=b"fixture-tree"
            digest=lambda v:hashlib.sha256(v).hexdigest()
            permit={"format":1,"kind":"periodic-ui-checkpoint-v1","enabled":True,
                    "anchor_sha256":digest(anchor_raw),"scope_sha256":digest(scope_raw),
                    "runtime_tree_sha256":digest(tree),"minimum_free_bytes":30*1024**3}
            for invalid in ({"enabled":False},{"minimum_free_bytes":1},{"scope_sha256":"bad"}):
                with self.assertRaises(ValueError):
                    h.refresh_permit(offsite.json_bytes({**permit,**invalid}))
            permit_path.write_bytes(offsite.json_bytes(permit))
            c={"repo":Path(td)/"repo","capture_config":Path(td)/"capture.json"}
            old={"expected_revision":"a"*40}
            staged={"kind":"server-delivery-noop","technical_switch":"NOT_REQUIRED",
                    "deploy_authorized":False,"live":"a"*40,"target":"b"*40}
            def do_check(adapter,reader,anchor_path,tree_digest,*,precheck,minimum_free_bytes,uid):
                self.assertEqual(tree_digest,digest(tree))
                self.assertEqual(minimum_free_bytes,permit["minimum_free_bytes"])
                self.assertTrue(precheck())
                return None
            with patch.object(h.capture_host,"protected_bytes",side_effect=lambda path,*_:path.read_bytes()), \
                 patch.object(h.offsite,"utc",return_value=now), \
                 patch.object(h,"config",return_value=c), \
                 patch.object(h.capture_host,"load_config",return_value=old), \
                 patch.object(h.capture_host,"prepare",return_value=(object(),object())), \
                 patch.object(h.capture_host,"read_epoch_anchor",return_value=({},anchor_raw,())), \
                 patch.object(h.capture_host,"read_continuity_scope",return_value=({},scope_raw,())), \
                 patch.object(h.cr,"runtime_tree",return_value=tree), \
                 patch.object(h,"accepted_request_history") as accepted, \
                 patch.object(h,"delivery_baseline"), \
                 patch.object(h.release_gate,"plan",return_value={"delivery_scope":{"application":"unchanged"}}) as plan, \
                 patch.object(ch,"remote_main"), \
                 patch.object(ch,"refresh_ui_checkpoint",side_effect=do_check) as refresh:
                result=h.periodic_ui_checkpoint(p,staged,uid=os.geteuid())
                self.assertEqual(result["checkpoint_refresh"],"NOT_DUE")
                self.assertEqual(refresh.call_count,1)
                attempt=p.with_name("recent-ui-refresh-attempt.json")
                saved=attempt.read_bytes()
                self.assertEqual(h.periodic_ui_checkpoint(p,staged,uid=os.geteuid())["checkpoint_refresh"],"DEFERRED")
                self.assertEqual(refresh.call_count,1)
                self.assertEqual(attempt.read_bytes(),saved)
                h.offsite.utc.return_value=now+dt.timedelta(hours=1)
                ui_path.touch()
                with patch.object(ch,"config",return_value={"fixture":"pending"}):
                    accepted.side_effect=[None,ValueError("pending UI request")]
                    with self.assertRaisesRegex(ValueError,"pending UI"):
                        h.periodic_ui_checkpoint(p,staged,uid=os.geteuid())
                self.assertEqual(h.periodic_ui_checkpoint(p,staged,uid=os.geteuid())["checkpoint_refresh"],"DEFERRED")
                self.assertEqual(refresh.call_count,2)
                with self.assertRaises(ValueError):
                    h.periodic_ui_checkpoint(p,{**staged,"kind":"server-request-prepared"},uid=os.geteuid())
