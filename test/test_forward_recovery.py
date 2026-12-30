"""Neutral transaction fixtures: real locks and journals, no live adapter."""
import hashlib
import os
from pathlib import Path
import tempfile
import unittest

from ops import compatible_release as cr, capture_point, offsite, release_approval


class ForwardRecovery(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.backup=self.root/"backups";self.backup.mkdir(mode=0o700)
        self.lock=self.root/"deploy.lock";self.lock.touch(mode=0o600)
        self.held=self.backup/"server-release-fixture_";self.held.mkdir(mode=0o700)
        self.old="a"*64;self.new="b"*64;self.live="c"*40;self.target="d"*40
        self.image="sha256:"+"e"*64
        self.historical_id="snap-20260101T000000Z-"+"1"*12
        self.original={"phase":"SERVER_FORWARD_HOLD","failed_phase":"CANDIDATE_SMOKE",
            "failure_code":"CANDIDATE_HEALTH","old_runtime_resume_allowed":False,
            "live":self.live,"target":self.target,"old_id":self.old,"new_id":self.new,
            "image":self.image,"snapshot_id":self.historical_id,
            "schema_plan_sha256":"2"*64,"migration_applied":0,"migration_reconciled":0,
            "approval":{"nonce":"3"*64,"approval_sha256":"4"*64}}
        capture_point.durable_json(self.held/"state.json",self.original)
        self.original_raw=(self.held/"state.json").read_bytes()
        self.report={"classification":"forward-noop-health-hold","journal":self.held.name,
            "old_revision":self.live,"target_revision":self.target,
            "old_container":self.old,"target_container":self.new,"target_image":self.image,
            "snapshot_id":self.historical_id,"schema_plan_sha256":"2"*64,
            "old_runtime_resume_allowed":False,"fresh_current_recovery_required":True,
            "deploy_authorized":False,"original_state_sha256":hashlib.sha256(self.original_raw).hexdigest(),
            "target_runtime_sha256":"5"*64,"historical_evidence_sha256":"6"*64,
            "historical_ack_sha256":"7"*64,"historical_restore_verified":True,
            "current_data_verified":False,"relay_identity_preflight_required":True,
            "target_state_sha256":"a"*64,"protected_inputs_sha256":"b"*64}
        self.data={"native_tree_sha256":"8"*64,"relay_logical_sha256":"9"*64,
                   "workspaces":1,"totals":{"mediaCount":1,"mediaBytes":5,"metadataRows":2}}
        self.approval={"nonce":"a"*64,"approval_sha256":"b"*64}
        self.events=[];self.running=False;self.fail=None
        self.attempt=self.held/"forward-recovery"

    def review_held(self):
        self.assertFalse(self.running)
        self.events.append("review")
        return dict(self.report)

    def relay_preflight(self):
        self.assertFalse(self.running)
        self.events.append("relay")
        if self.fail=="relay":raise ValueError("fixture relay")

    def snapshot_current(self,folder,stamp):
        self.assertFalse(self.running)
        self.events.append("snapshot")
        folder.mkdir(mode=0o700)
        if self.fail=="drift" and stamp.startswith("recheck"):
            return {**self.data,"native_tree_sha256":"0"*64}
        return dict(self.data)

    def encrypt(self,folder,output):
        self.events.append("encrypt")
        output.write_bytes(b"fixture-current")
        output.chmod(0o600)
        return hashlib.sha256(b"fixture-current").hexdigest()

    def proof(self,sealed,captured_at):
        self.events.append("proof")
        e=offsite.evidence((sealed/"backup-evidence.json").read_bytes())
        stamp=captured_at.replace("-","").replace(":","")
        ident="snap-"+stamp+"-"+e["encrypted_sha256"][:12]
        result={"snapshot_id":ident,"capture_evidence_sha256":hashlib.sha256(offsite.json_bytes(e)).hexdigest(),
                "old_id":e["old_id"],"verified_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
                "restore":{**{k:e[k] for k in offsite.BOUND},
                           "independent_restore":"operator-verified-pass"},"deploy_authorized":False}
        if self.fail=="wrong-proof":result["old_id"]=self.old
        if self.fail=="old-proof":result["snapshot_id"]=self.historical_id
        return result

    def verify_proof(self,sealed,captured_at):
        self.events.append("verify")
        result=self.proof(sealed,captured_at)
        # Re-read should yield the identical signed result, not a new timestamp.
        return {**result,"verified_at":self.prepared["proof"]["verified_at"]} if hasattr(self,"prepared") else result

    def check_approval(self,binding):
        self.events.append("approval")
        self.assertEqual(binding["target_container"],self.new)
        self.assertEqual(binding["snapshot_id"],self.prepared["proof"]["snapshot_id"])
        self.assertNotEqual(binding["snapshot_id"],self.historical_id)
        return dict(self.approval)

    def resume_exact(self,new):
        self.assertEqual(new,self.new)
        self.assertFalse(self.running)
        self.assertEqual(self.state()["phase"],"START_INTENT")
        self.events.append("start");self.running=True
        if self.fail=="start":raise RuntimeError("lost start response")

    def smoke(self,new,target):
        self.assertEqual((new,target),(self.new,self.target))
        self.assertTrue(self.running)
        self.events.append("smoke")
        if self.fail=="smoke" or self.fail=="postcommit" and "commit" in self.events:
            raise cr.ReleaseHold("CANDIDATE_HEALTH")

    def commit(self,new):
        self.assertEqual(new,self.new);self.assertTrue(self.running)
        self.events.append("commit")

    def hold_after_mutation(self,new,candidate,rollback):
        self.assertEqual(new,self.new)
        self.events.append("contain")
        self.running=False

    def prepare(self):
        result=cr.prepare_forward_recovery(self,self.backup,self.lock,
            publish_and_verify=self.proof,uid=os.getuid())
        self.prepared=self.state()
        return result

    def activate(self):
        return cr.activate_forward_recovery(self,self.backup,self.lock,
            verify_recovery=self.verify_proof,approval_check=self.check_approval,uid=os.getuid())

    def state(self):
        return offsite.object_json((self.attempt/"state.json").read_bytes())

    def unchanged(self):
        self.assertEqual((self.held/"state.json").read_bytes(),self.original_raw)

    def test_exact_fresh_target_then_separate_approved_resume(self):
        result=self.prepare()
        self.assertFalse(self.running)
        self.assertEqual(self.state()["phase"],"RECOVERY_PREPARED")
        self.assertFalse(result["deploy_authorized"])
        self.assertNotIn("start",self.events)
        e=offsite.evidence((self.attempt/"sealed"/"backup-evidence.json").read_bytes())
        self.assertEqual((e["revision"],e["old_id"]),(self.target,self.new))
        self.assertEqual(result["snapshot_id"],self.prepared["proof"]["snapshot_id"])
        self.unchanged()
        final=self.activate()
        self.assertTrue(self.running)
        self.assertEqual(final["technical_switch"],"PASS")
        self.assertEqual(final["client_acceptance"],"PENDING")
        self.assertEqual(self.state()["phase"],"RESUME_VERIFIED")
        self.assertEqual(self.events[-4:],["start","smoke","commit","smoke"])
        self.unchanged()

    def reconciled_marker(self):
        raw=(self.attempt/"state.json").read_bytes()
        binding=cr.forward_reconciliation_binding(self.held,self.original_raw,raw,"c"*64)
        return {"format":1,"kind":"forward-recovery-reconciled","binding":binding,
                "approval":{"nonce":"d"*64,"approval_sha256":"e"*64},
                "completed_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
                "client_acceptance":"PENDING","deploy_authorized":False}

    def effective(self):
        return cr.effective_release_journal(self.held,(self.held/"state.json").read_bytes(),os.getuid())

    def test_verified_resume_needs_append_only_reconciliation_to_unblock(self):
        self.prepare();self.activate()
        self.assertEqual(self.effective()[0]["phase"],"SERVER_FORWARD_HOLD")
        receipt=self.reconciled_marker()
        marker=self.attempt/cr.FORWARD_RECONCILED
        before=(self.attempt/"state.json").read_bytes()
        capture_point.durable_json(marker,receipt)
        state,raw,nonces,completed_ns=self.effective()
        self.assertEqual(state["phase"],"ACCEPTED")
        self.assertEqual(state["snapshot_id"],self.state()["proof"]["snapshot_id"])
        self.assertEqual(state["forward_reconciled_runtime_sha256"],"c"*64)
        self.assertEqual(nonces,{"3"*64,"a"*64,"d"*64})
        self.assertEqual(raw,marker.read_bytes())
        self.assertEqual(completed_ns,marker.stat().st_mtime_ns)
        self.assertEqual((self.attempt/"state.json").read_bytes(),before)
        self.unchanged()

    def test_reconciled_receipt_rejects_reuse_drift_and_nonterminal_resume(self):
        self.prepare();self.activate()
        marker=self.attempt/cr.FORWARD_RECONCILED
        receipt=self.reconciled_marker()
        for changes in ({"approval":self.approval},{"client_acceptance":"PASS"},
                        {"deploy_authorized":True},
                        {"binding":{**receipt["binding"],"resume_state_sha256":"0"*64}},
                        {"binding":{**receipt["binding"],"target_container":self.old}}):
            capture_point.durable_json(marker,{**receipt,**changes})
            with self.assertRaises(ValueError):self.effective()
        capture_point.durable_json(marker,receipt)
        state=self.state()
        for change in ({"phase":"RESUME_HOLD"},{"phase":"START_INTENT"},
                       {"approval":self.original["approval"]}):
            capture_point.durable_json(self.attempt/"state.json",{**state,**change})
            with self.assertRaises(ValueError):self.effective()
        capture_point.durable_json(self.attempt/"state.json",state)
        capture_point.durable_json(self.held/"state.json",{**self.original,"failure_code":"OPERATOR_HOLD"})
        with self.assertRaises(ValueError):self.effective()
        capture_point.durable_json(self.held/"state.json",self.original)
        marker.chmod(0o644)
        with self.assertRaises(ValueError):self.effective()

    def test_ordinary_release_gate_consumes_all_forward_receipt_nonces(self):
        from unittest.mock import Mock
        self.prepare();self.activate()
        adapter=Mock()
        target="6"*40
        adapter.preflight.return_value={"live":self.target,"target":target,
             "unchanged_runtime_tree_sha256":"7"*64,"migration_allowed":False,"deploy_authorized":False}
        def attempt(check):
            return cr.locked_release(adapter,self.backup,self.lock,live=self.target,target=target,
                old_id=self.new,expected_image="sha256:"+"8"*64,approve_target=target,
                publish_and_verify=self.proof,approval_check=check,uid=os.getuid())
        with self.assertRaisesRegex(ValueError,"Unreconciled prior release"):
            attempt(lambda _:self.approval)
        adapter.preflight.assert_not_called()
        capture_point.durable_json(self.attempt/cr.FORWARD_RECONCILED,self.reconciled_marker())
        for nonce in ("3"*64,"a"*64,"d"*64):
            with self.assertRaisesRegex(ValueError,"already consumed"):
                attempt(lambda _:{"nonce":nonce,"approval_sha256":"7"*64})
        # The existing gate can reach a fresh approval, but this fixture
        # deliberately declines it before a new release journal is created.
        def decline(_):raise RuntimeError("fresh approval gate reached")
        with self.assertRaisesRegex(RuntimeError,"fresh approval gate reached"):attempt(decline)
        adapter.create_candidate.assert_not_called()
        self.assertEqual(list(self.backup.iterdir()),[self.held])
        self.unchanged()

    def test_expired_proof_is_auditable_but_never_new_activation(self):
        import datetime as dt
        from unittest.mock import patch
        self.prepare();self.activate()
        s=self.state();future=offsite.utc()+dt.timedelta(hours=2)
        with patch.object(offsite,"utc",return_value=future):
            self.assertEqual(cr.historical_forward_recovery_proof(self.attempt/"sealed",
                s["captured_at"],self.report,s["proof"],os.getuid()),self.data)
            with self.assertRaises(ValueError):cr.forward_recovery_proof(self.attempt/"sealed",
                s["captured_at"],self.report,s["proof"],os.getuid())
            capture_point.durable_json(self.attempt/cr.FORWARD_RECONCILED,self.reconciled_marker())
            self.assertEqual(self.effective()[0]["phase"],"ACCEPTED")
        self.unchanged()

    def test_reconcile_live_successor_and_recover_interrupted_capture_refresh(self):
        import copy
        import datetime as dt
        from types import SimpleNamespace
        from unittest.mock import Mock,patch
        from ops import capture_host as cap,server_host as host
        uid=os.getuid()
        request=self.root/"request.json";capture=self.root/"capture.json"
        artifact_path=self.root/"artifact.json"
        request.write_bytes(b"neutral request");capture.write_bytes(b"neutral capture")
        base="sha256:"+"f"*64
        restart=lambda name:{"Name":name,"MaximumRetryCount":0}
        def row(ident,image,revision,name,running,mode):
            return {"Id":ident,"Image":image,"Name":name,
                "State":{"Running":running,"Restarting":False,"ExitCode":0},
                "Config":{"User":"node","Labels":{"org.opencontainers.image.revision":revision},
                          "Env":["NEUTRAL=1"],"Image":image},
                "HostConfig":{"RestartPolicy":restart(mode),"ReadonlyRootfs":True,
                              "Privileged":False,"AutoRemove":False},
                "Mounts":[],"NetworkSettings":{"Networks":{}}}
        self.original.update(candidate="private-universe-next-"+self.held.name,
                             rollback="private-universe-old-"+self.held.name)
        capture_point.durable_json(self.held/"state.json",self.original)
        self.original_raw=(self.held/"state.json").read_bytes()
        prior=row(self.old,base,self.live,"/"+self.original["rollback"],False,"no")
        current=row(self.new,self.image,self.target,"/private-universe",True,"unless-stopped")
        normalized=copy.deepcopy(prior)
        normalized["HostConfig"]["RestartPolicy"]=restart("unless-stopped")
        target_stopped=copy.deepcopy(current)
        target_stopped["HostConfig"]["RestartPolicy"]=restart("no")
        files={"public/index.html":b"neutral"}
        artifact={"live":self.live,"base_image":base,"target":self.target,"image":self.image,
                  "assets":{k:hashlib.sha256(v).hexdigest() for k,v in files.items()}}
        artifact_path.write_bytes(offsite.json_bytes(artifact))
        c={"capture_config":capture,"artifact":artifact_path,"repo":self.root,"target":self.target}
        old={"backup_root":self.backup,"lock":self.lock,"expected_container":self.old,
             "expected_revision":self.live,"expected_image":base,
             "runtime_sha256":cap.runtime_sha(normalized),"export":self.root/"export",
             "acks":self.root/"acks","signers":self.root/"signers"}
        old["export"].mkdir(mode=0o700)
        historical={**self.data,"revision":self.live,"old_id":self.old,"encrypted_sha256":"1"*64}
        sealed=self.held/"sealed";sealed.mkdir(mode=0o700)
        capture_point.durable_json(sealed/"backup-evidence.json",historical)
        ack=b"neutral signed historical fixture"
        self.report.update(original_state_sha256=hashlib.sha256(self.original_raw).hexdigest(),
            target_runtime_sha256=cap.runtime_sha(target_stopped),
            historical_evidence_sha256=hashlib.sha256((sealed/"backup-evidence.json").read_bytes()).hexdigest(),
            historical_ack_sha256=hashlib.sha256(ack).hexdigest(),
            protected_inputs_sha256=release_approval.digest({
                "server":hashlib.sha256(request.read_bytes()).hexdigest(),
                "capture":hashlib.sha256(capture.read_bytes()).hexdigest(),
                "artifact":hashlib.sha256(artifact_path.read_bytes()).hexdigest()}))
        self.prepare();self.activate()
        resumed_raw=(self.attempt/"state.json").read_bytes()
        proof=self.state()["proof"]
        for ident,source in ((self.historical_id,sealed),(proof["snapshot_id"],self.attempt/"sealed")):
            folder=old["export"]/ident;folder.mkdir(mode=0o700)
            capture_point.durable_json(folder/"backup-evidence.json",
                offsite.object_json((source/"backup-evidence.json").read_bytes()))
        def signed(root,ident,raw,signers,*,max_age,uid):
            self.assertIsNone(max_age)
            self.assertEqual(raw,ack if ident==self.historical_id else b"neutral fresh fixture")
            if ident==self.historical_id:
                return {"restore":{**{k:historical[k] for k in offsite.BOUND},
                        "independent_restore":"operator-verified-pass"},"verified_at":"2026-01-01T00:00:01Z"}
            self.assertEqual(ident,proof["snapshot_id"])
            return {"restore":proof["restore"],"verified_at":proof["verified_at"]}
        m=Mock();m.NAME="private-universe"
        m.inspect.side_effect=lambda ident:prior if ident==self.old else current
        m.rev.side_effect=lambda v:v["Config"]["Labels"]["org.opencontainers.image.revision"]
        m.running_apps.return_value={self.new};m.nets.return_value=set();m.mountset.return_value=set()
        adapter=SimpleNamespace(m=m,guard=Mock(),c=old)
        reader=SimpleNamespace(pw_uid=uid)
        runtime=Mock()
        successor=Mock();successor.identity.return_value=current
        marker=self.attempt/cr.FORWARD_RECONCILED
        approval_path=self.root/"reconcile-approval.json"
        with patch.object(host,"config",return_value=c), \
             patch.object(cap,"load_config",return_value=old), \
             patch.object(cap,"prepare",return_value=(adapter,reader)), \
             patch.object(cap,"protected_bytes",side_effect=lambda path,limit:path.read_bytes()), \
             patch.object(cap,"ReviewedAdapter",return_value=successor), \
             patch.object(host.ch,"Host",return_value=runtime), \
             patch.object(host.ch,"assets",return_value=files), \
             patch.object(host,"held_entry_art",return_value=True), \
             patch.object(host.release_evidence,"read_ack",side_effect=lambda a,i,u:ack if i==self.historical_id else b"neutral fresh fixture"), \
             patch.object(offsite,"verify_receipt",side_effect=signed):
            binding=host.reconcile_forward_resume(request,uid=uid)
            self.assertFalse(marker.exists())
            self.assertEqual(binding["target_container"],self.new)
            self.assertEqual(binding["runtime_sha256"],cap.runtime_sha(current))
            runtime.smoke.assert_called_with(self.new,self.target)
            now=offsite.utc()
            approval={"format":1,"nonce":"d"*64,"binding":binding,
                      "issued_at":now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                      "expires_at":(now+dt.timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%SZ")}
            capture_point.durable_json(approval_path,approval)
            current["Config"]["Env"]=["NEUTRAL=2"]
            with self.assertRaises(ValueError):host.reconcile_forward_resume(request,approval_path,uid=uid)
            current["Config"]["Env"]=["NEUTRAL=1"]
            capture_point.durable_json(approval_path,{**approval,"nonce":self.approval["nonce"]})
            with self.assertRaisesRegex(ValueError,"already consumed"):
                host.reconcile_forward_resume(request,approval_path,uid=uid)
            self.assertFalse(marker.exists())
            capture_point.durable_json(approval_path,approval)
            with patch.object(host,"refresh_capture_locked",side_effect=RuntimeError("interrupted refresh")):
                with self.assertRaisesRegex(RuntimeError,"interrupted refresh"):
                    host.reconcile_forward_resume(request,approval_path,uid=uid)
            self.assertEqual(capture.read_bytes(),b"neutral capture")
            self.assertTrue(marker.exists())
            self.assertEqual(self.effective()[0]["phase"],"ACCEPTED")
            receipt_before=marker.read_bytes()
            # No resume replay. Ordinary capture-refresh completes the single
            # already accepted successor with the original protected receipt.
            result=host.refresh_accepted_capture(request,uid=uid)
            self.assertEqual(result["container"],self.new)
            self.assertTrue(result["advanced"])
            self.assertEqual(offsite.object_json(capture.read_bytes())["expected_container"],self.new)
            self.assertEqual(marker.read_bytes(),receipt_before)
            self.assertEqual((self.attempt/"state.json").read_bytes(),resumed_raw)
            m.run.assert_not_called()
            self.unchanged()

    def test_wrong_or_historical_proof_never_authorizes_resume(self):
        self.fail="wrong-proof"
        with self.assertRaises(ValueError):self.prepare()
        self.assertFalse(self.running);self.assertNotIn("start",self.events)
        self.assertEqual(self.state()["phase"],"RECOVERY_PREPARE_HOLD")
        self.unchanged()

    def test_historical_snapshot_id_rejected(self):
        self.fail="old-proof"
        with self.assertRaises(ValueError):self.prepare()
        self.assertNotIn("start",self.events);self.unchanged()

    def test_changed_independent_proof_blocks_resume(self):
        self.prepare()
        self.fail="wrong-proof"
        with self.assertRaises(ValueError):self.activate()
        self.assertNotIn("start",self.events);self.unchanged()

    def test_tampered_sealed_ciphertext_blocks_resume(self):
        self.prepare()
        (self.attempt/"sealed"/"recovery.cms").write_bytes(b"fixture-tampered")
        with self.assertRaisesRegex(ValueError,"Sealed recovery archive changed"):self.activate()
        self.assertNotIn("start",self.events);self.unchanged()

    def test_expired_fresh_snapshot_blocks_resume(self):
        import datetime as dt
        from unittest.mock import patch
        self.prepare()
        later=offsite.utc()+dt.timedelta(hours=2)
        with patch.object(offsite,"utc",return_value=later):
            with self.assertRaises(ValueError):self.activate()
        self.assertNotIn("start",self.events);self.unchanged()

    def test_failed_first_smoke_never_commits(self):
        self.prepare();self.fail="smoke"
        with self.assertRaises(cr.ReleaseHold):self.activate()
        self.assertFalse(self.running)
        self.assertNotIn("commit",self.events)
        self.assertEqual(self.state()["phase"],"RESUME_HOLD")
        self.unchanged()

    def test_existing_attempt_blocks_blind_prepare_retry(self):
        self.prepare()
        with self.assertRaises(ValueError):self.prepare()
        self.assertEqual(self.state()["phase"],"RECOVERY_PREPARED")
        self.unchanged()

    def test_data_drift_prevents_start(self):
        self.prepare();self.fail="drift"
        with self.assertRaises(ValueError):self.activate()
        self.assertFalse(self.running);self.assertNotIn("start",self.events)
        self.unchanged()

    def test_changed_review_prevents_start(self):
        self.prepare();self.report["target_runtime_sha256"]="0"*64
        with self.assertRaises(ValueError):self.activate()
        self.assertNotIn("start",self.events);self.unchanged()

    def test_consumed_original_approval_cannot_resume(self):
        self.prepare();self.approval=self.original["approval"]
        with self.assertRaises(ValueError):self.activate()
        self.assertNotIn("start",self.events);self.unchanged()

    def test_lost_start_response_contained_and_never_replayed(self):
        self.prepare();self.fail="start"
        with self.assertRaises(RuntimeError):self.activate()
        self.assertFalse(self.running)
        self.assertEqual(self.state()["phase"],"RESUME_HOLD")
        self.assertEqual(self.events[-2:],["start","contain"])
        self.fail=None
        with self.assertRaises(ValueError):self.activate()
        self.assertEqual(self.events.count("start"),1)
        self.unchanged()

    def test_postcommit_failure_is_contained(self):
        self.prepare();self.fail="postcommit"
        with self.assertRaises(cr.ReleaseHold):self.activate()
        self.assertFalse(self.running)
        self.assertEqual(self.state()["phase"],"RESUME_HOLD")
        self.assertEqual(self.state()["failure_code"],"CANDIDATE_HEALTH")
        self.assertEqual(self.events[-1],"contain")
        self.unchanged()

    def test_relay_failure_does_not_create_attempt(self):
        self.fail="relay"
        with self.assertRaises(ValueError):self.prepare()
        self.assertFalse(self.attempt.exists())
        self.unchanged()

    def test_other_nonterminal_release_blocks_prepare(self):
        d=self.backup/"server-release-other___";d.mkdir(mode=0o700)
        capture_point.durable_json(d/"state.json",{"phase":"PREPARED"})
        with self.assertRaises(ValueError):self.prepare()
        self.assertFalse(self.attempt.exists());self.unchanged()

    def test_lock_contention_blocks_prepare(self):
        import fcntl
        with self.lock.open("rb+") as f:
            fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):self.prepare()
        self.assertFalse(self.attempt.exists())
        self.unchanged()


if __name__=="__main__":
    unittest.main()
