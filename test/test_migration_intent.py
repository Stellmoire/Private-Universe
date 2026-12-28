import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from ops import migration_intent as m, capture_point, offsite


class MigrationIntent(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)/"server-release-fixture"
        self.work.mkdir(mode=0o700)
        self.approved = {"nonce":"1"*64,"approval_sha256":"2"*64}
        ident = "snap-"+offsite.utc().strftime("%Y%m%dT%H%M%SZ")+"-"+"3"*12
        self.state = {"phase":"RECOVERY_VERIFIED","live":"a"*40,"target":"b"*40,
                      "old_id":"c"*64,"approval":self.approved,"snapshot_id":ident}
        capture_point.durable_json(self.work/"state.json",self.state)
        self.recovery = {"old_id":"c"*64,"snapshot_id":ident,
                         "capture_evidence_sha256":"4"*64,"deploy_authorized":False,
                         "restore":{"revision":"a"*40,"independent_restore":"operator-verified-pass"}}
        self.before = {"format":1,"operation":"check","decision":"pending",
                       "expectedStateSha256":"a"*64,"schemaContractSha256":"b"*64,
                       "evidenceSha256":"c"*64,"pending":[{"id":"0002-fixture","checksum":"d"*64,
                        "kind":"additive","scope":"canonical","before":"b"*64,"after":"e"*64}],
                       "reconciliation":[],"writeAuthorized":False,"deployAuthorized":False}
        self.after = {**self.before,"decision":"no-op","pending":[],"expectedStateSha256":"f"*64,
                      "schemaContractSha256":"e"*64}
        self.receipt = {"format":1,"operation":"advance","before":self.before,"after":self.after,
                        "applied":1,"reconciled":0,"writeAuthorized":False,"deployAuthorized":False}
        self.current=self.before
        self.calls=0

    def phase(self):
        return offsite.object_json((self.work/"state.json").read_bytes())["phase"]

    def advance(self,expected):
        self.assertEqual(self.phase(),"MIGRATION_INTENT")
        self.assertEqual(expected,self.before)
        self.calls+=1
        self.current=self.after
        return self.receipt

    def execute(self,**changes):
        args=dict(expected=self.before,counts=(1,0),approved=self.approved,
                  recovery=self.recovery,verify_recovery=lambda:self.recovery,
                  recheck_approval=lambda:self.approved,attest_quiesced=lambda:None,
                  read_plan=lambda:self.current,advance=self.advance,uid=os.getuid())
        return m.execute(self.work,**{**args,**changes})

    def test_verified_commit_still_blocks_retry(self):
        self.assertEqual(self.execute(),self.receipt)
        self.assertEqual(self.phase(),"MIGRATION_VERIFIED")
        with self.assertRaises(ValueError):self.execute()
        self.assertEqual(self.calls,1)

    def test_lost_response_after_write_is_hold(self):
        def lost(expected):
            self.advance(expected)
            raise TimeoutError("fixture response lost")
        with self.assertRaises(TimeoutError):self.execute(advance=lost)
        self.assertEqual(self.phase(),"MIGRATION_OUTCOME_HOLD")
        with self.assertRaises(ValueError):self.execute()
        self.assertEqual(self.calls,1)

    def test_changed_proof_approval_or_plan_never_writes(self):
        for changes in ({"verify_recovery":lambda:{}},
                        {"recheck_approval":lambda:{"nonce":"5"*64,"approval_sha256":"6"*64}},
                        {"read_plan":lambda:self.after}):
            with self.assertRaises(ValueError):self.execute(**changes)
            self.assertEqual(self.phase(),"RECOVERY_VERIFIED")
            self.assertEqual(self.calls,0)

    def test_mismatched_receipt_and_failed_readback_hold(self):
        def bad(expected):
            return {**self.advance(expected),"applied":2}
        with self.assertRaises(ValueError):self.execute(advance=bad)
        self.assertEqual(self.phase(),"MIGRATION_OUTCOME_HOLD")
        self.assertEqual(self.calls,1)

    def test_failed_intent_write_never_executes(self):
        with patch.object(m.capture_point,"durable_json",side_effect=OSError("fixture disk")):
            with self.assertRaises(OSError):self.execute()
        self.assertEqual(self.calls,0)
        self.assertEqual(self.phase(),"RECOVERY_VERIFIED")

    def test_failed_post_write_journal_retains_nonterminal_intent(self):
        original=capture_point.durable_json
        def fail(path,state):
            if state["phase"]!="MIGRATION_INTENT":raise OSError("fixture disk")
            original(path,state)
        with patch.object(m.capture_point,"durable_json",side_effect=fail):
            with self.assertRaises(OSError):self.execute()
        self.assertEqual(self.phase(),"MIGRATION_INTENT")
        self.assertEqual(self.calls,1)
        with self.assertRaises(ValueError):self.execute()
