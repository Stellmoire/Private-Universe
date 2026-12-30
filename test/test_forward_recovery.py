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
