"""No host writes, actual network or production credentials."""
import copy
import unittest
from unittest.mock import patch

from ops import release_candidate as r, ci_provenance as c, offsite


class Candidate(unittest.TestCase):
    def setUp(self):
        self.target="a"*40
        self.live="b"*40
        self.run={"id":100,"run_number":10,"run_attempt":2,"head_sha":self.target,
            "head_branch":"main","event":"push","workflow_id":c.WORKFLOW_ID,
            "repository":{"id":c.REPO_ID,"full_name":c.REPO},
            "head_repository":{"id":c.REPO_ID},"path":c.WORKFLOW,
            "status":"completed","conclusion":"success"}
        self.checkout={"commit":self.target,"tree":"d"*40,"parents":[self.live]}
        self.plan={"delivery":{"route":"schema-check"},"delivery_scope":{"application":"changed"}}
        self.evidence={"run":self.run,"source":{"checkout":self.checkout},
            "report":{"decision":"parallel-receipts-verified","deploy_authorized":False,"artifacts":{"unit":{"id":4}}}}

    def get(self,endpoint):
        self.assertIn("head_sha="+self.target,endpoint)
        return offsite.json_bytes({"total_count":1,"workflow_runs":[self.run]})

    def test_newest_attempt_must_be_green_and_exact(self):
        self.assertEqual(r.latest_push(self.target,self.get),self.run)
        for changes in ({"head_sha":self.live},{"conclusion":"failure"},{"status":"queued"},
                        {"workflow_id":999},{"head_repository":{"id":999}}):
            older=copy.deepcopy(self.run);older.update(id=99,run_number=9)
            newest={**self.run,**changes}
            with self.subTest(changes=changes),self.assertRaises(ValueError):
                r.latest_push(self.target,lambda _:offsite.json_bytes({
                    "total_count":2,"workflow_runs":[older,newest]}))
        with self.assertRaises(ValueError):
            r.latest_push(self.target,lambda _:offsite.json_bytes({
                "total_count":101,"workflow_runs":[self.run]}))

    def test_proposal_never_grants_write_or_deploy(self):
        def acquire(repo,ident,event,get):
            self.assertEqual((ident,event),(100,"push"));return self.evidence
        with patch.object(c,"commit",return_value=self.checkout), \
             patch.object(r.release_gate,"plan",return_value=self.plan):
            result=r.proposal("/fixture",self.live,self.get,lambda _:self.target,acquire)
            self.assertEqual(result["target"],self.target)
            self.assertEqual(result["ci_attempt"],2)
            self.assertFalse(result["deploy_authorized"])
            self.assertFalse(result["write_authorized"])
            self.assertTrue(result["protected_request_required"])
            with patch.object(r,"latest_push",side_effect=[self.run,{**self.run,"run_attempt":3}]):
                with self.assertRaises(ValueError):
                    r.proposal("/fixture",self.live,self.get,lambda _:self.target,acquire)
            targets=iter([self.target,self.live])
            with self.assertRaises(ValueError):
                r.proposal("/fixture",self.live,self.get,lambda _:next(targets),acquire)
