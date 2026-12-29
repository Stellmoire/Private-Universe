"""Neutral end-to-end release ordering; no Docker, real host or DB calls."""
import copy
import os
import unittest
from unittest.mock import patch

from ops import compatible_release as cr, offsite
from test_compatible_release import CompatibleRelease as Fixture


class ServerRelease(Fixture):
    # Reuse the existing neutral capture/restore/rollback adapter. Expose
    # only our new tests, rather than inheriting the entire old suite.
    def setUp(self):
        super().setUp()
        self.before=self.schema_report(decision="pending",pending=[{
            "id":"0002-fixture","checksum":"1"*64,"kind":"additive","scope":"canonical",
            "before":"b"*64,"after":"d"*64}])
        self.after=self.schema_report(expectedStateSha256="e"*64,schemaContractSha256="d"*64)
        self.current=self.before
        self.contexts=[]
        self.receipt={"nonce":"9"*64,"approval_sha256":"8"*64}
        self.proof_value=None

    def server_evidence(self):
        return {"live":self.live,"target":self.target,"old_id":self.old,"image":self.image,
                "ci_sha256":"1"*64,"artifact_sha256":"2"*64,
                "compatibility_sha256":"3"*64,"deploy_authorized":False}

    def server_preflight(self,*args):
        self.events.append("server-preflight")
        self.assertEqual(args,(self.live,self.target,self.old,self.image))
        return self.server_evidence()

    def schema_plan(self):
        self.assertIsNone(self.running)
        self.events.append("schema-plan")
        return self.current

    def advance_schema(self,expected,counts,work,approved):
        self.assertEqual(work.parent,self.backups)
        self.assertEqual(approved,self.receipt)
        self.assertEqual(counts,(1,0))
        self.assertEqual(expected,self.before)
        self.assertEqual(self.phases(),["MIGRATION_INTENT"])
        self.assertIsNone(self.running)
        self.events.append("advance")
        self.current=self.after
        if self.failure=="lost":
            raise TimeoutError("fixture lost response")
        return {"format":1,"operation":"advance","before":self.before,"after":self.after,
                "applied":1,"reconciled":0,"writeAuthorized":False,"deployAuthorized":False}

    def approved_context(self,value):
        self.contexts.append(copy.deepcopy(value))
        return self.receipt

    def fresh_proof(self,*args):
        self.proof_value=self.proof(*args)
        return self.proof_value

    def verify_again(self,*args):
        self.events.append("verify-again")
        self.assertIsNone(self.running)
        if self.failure=="recovery-changed":
            return {}
        return self.proof_value

    def hold_after_mutation(self,*args):
        self.events.append("hold")
        self.running=None

    def server(self,**changes):
        args=dict(live=self.live,target=self.target,old_id=self.old,expected_image=self.image,
                  approve_target=self.target,expected_plan=self.before,expected_counts=(1,0),
                  publish_and_verify=self.fresh_proof,verify_recovery=self.verify_again,
                  approval_check=self.approved_context,uid=os.getuid())
        return cr.locked_server_release(self,self.backups,self.lock,**{**args,**changes})

    def test_server_success_preserves_receipt_and_order(self):
        result=self.server()
        self.assertEqual(result["technical_switch"],"PASS")
        self.assertEqual(self.phases(),["ACCEPTED"])
        self.assertEqual(self.running,"new")
        self.assertLess(self.events.index("proof"),self.events.index("verify-again"))
        self.assertLess(self.events.index("verify-again"),self.events.index("advance"))
        self.assertLess(self.events.index("advance"),self.events.index("switch"))
        self.assertEqual(self.events.count("advance"),1)
        self.assertTrue(all(c==self.contexts[0] for c in self.contexts))
        self.assertEqual(self.contexts[0]["migration_plan"],self.before)
        self.assertEqual(self.contexts[0]["expected_counts"],[1,0])
        self.assertEqual(self.contexts[0]["policy"],"server-fresh-ordered-migration-v1")
        state=offsite.object_json(next(self.backups.glob("*/state.json")).read_bytes())
        self.assertRegex(state["migration_receipt_sha256"],r"^[a-f0-9]{64}$")
        self.assertEqual(state["schema_state_sha256"],self.after["expectedStateSha256"])

    def test_server_pre_mutation_failure_rolls_back_old(self):
        self.failure="proof"
        with self.assertRaises(RuntimeError):self.server()
        self.assertEqual(self.running,"old")
        self.assertEqual(self.phases(),["ROLLED_BACK"])
        self.assertNotIn("advance",self.events)

    def test_server_uncertain_and_post_commit_failures_hold(self):
        for fault in ("lost","smoke","recovery-changed"):
            with self.subTest(fault=fault):
                self.backups=self.root/fault
                self.backups.mkdir(mode=0o700)
                self.running="old";self.current=self.before;self.events.clear();self.failure=fault
                with self.assertRaises((ValueError,RuntimeError,TimeoutError)):self.server()
                self.assertEqual(self.phases(),["SERVER_MUTATION_HOLD"])
                self.assertIsNone(self.running)
                self.assertNotIn(("rollback",self.new),self.events)
                self.assertIn("hold",self.events)
                count=self.events.count("advance")
                with self.assertRaisesRegex(ValueError,"Unreconciled prior release"):self.server()
                with self.assertRaisesRegex(ValueError,"Unreconciled prior release"):self.invoke()
                self.assertEqual(self.events.count("advance"),count)

    def test_server_requires_exact_approved_plan_before_capture(self):
        self.current=self.after
        with self.assertRaisesRegex(ValueError,"Exact approved schema plan changed"):self.server()
        self.assertEqual(self.running,"old")
        self.assertNotIn("snapshot",self.events)
        self.assertNotIn("advance",self.events)

    def test_server_rejects_mismatched_counts_before_creating_candidate(self):
        with self.assertRaises(ValueError):self.server(expected_counts=(2,0))
        self.assertEqual(self.events,[])
        self.assertEqual(self.phases(),[])

    def test_server_proof_revoked_after_commit_never_switches(self):
        def changed(*args):
            proof=self.verify_again(*args)
            return {} if self.current == self.after else proof
        with self.assertRaisesRegex(ValueError,"proof changed after mutation"):
            self.server(verify_recovery=changed)
        self.assertEqual(self.phases(),["SERVER_MUTATION_HOLD"])
        self.assertIsNone(self.running)
        self.assertNotIn("switch",self.events)
        self.assertEqual(self.events.count("advance"),1)

    def test_server_approval_callback_cannot_mutate_bound_plan(self):
        def check(value):
            receipt=self.approved_context(value)
            value["migration_plan"]["expectedStateSha256"]="0"*64
            value["compatibility_sha256"]="0"*64
            return receipt
        self.assertEqual(self.server(approval_check=check)["technical_switch"],"PASS")
        self.assertTrue(all(c==self.contexts[0] for c in self.contexts))

    def test_server_rejects_noop_or_unapproved_before_side_effect(self):
        for changes in ({"expected_plan":self.after,"expected_counts":(0,0)},
                        {"approval_check":None}):
            with self.assertRaises(ValueError):self.server(**changes)
        self.assertEqual(self.events,[])
        self.assertEqual(self.phases(),[])


# Do not rerun or alter the inherited compatible test cases in this file.
def load_tests(loader, tests, pattern):
    return unittest.TestSuite(ServerRelease(name) for name in
                              ServerRelease.__dict__ if name.startswith("test_server_"))
