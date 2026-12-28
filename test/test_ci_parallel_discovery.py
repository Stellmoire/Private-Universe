"""Neutral discovery fixtures: no network or credentials."""
import copy
import json
import unittest

from ops import ci_pr_discovery as discovery, ci_provenance as c
import test_ci_provenance


class CandidateDiscovery(unittest.TestCase):
    def setUp(self):
        f = test_ci_provenance.Provenance('test_exact_squash_tree_is_only_shadow_candidate')
        f.setUp()
        self.addCleanup(f.doCleanups)
        self.f = f
        self.pr = copy.deepcopy(f.merged)
        self.pr["merged_at"] = "2026-01-01T00:02:05Z"
        self.pr["head"]["ref"] = "fixture"
        self.run = copy.deepcopy(f.pr["run"])
        self.run.update(head_branch="fixture", updated_at="2026-01-01T00:02:00Z")
        self.associations = [copy.deepcopy(self.pr)]
        self.listing = {"total_count": 1, "workflow_runs": [copy.deepcopy(self.run)]}
        self.ap = f"commits/{f.target}/pulls?per_page=100"
        self.rp = f"actions/runs?event=pull_request&head_sha={f.head}&per_page=100"

    def get(self, endpoint):
        values = {self.ap:self.associations, "pulls/7":self.pr, self.rp:self.listing,
                  "actions/runs/101":self.run}
        return json.dumps(values[endpoint]).encode()

    def discover(self, get=None, main=None):
        return discovery.discover(self.f.repo, get or self.get, main or (lambda repo:self.f.target))

    def test_exact_discovery_never_authorizes_skip(self):
        result = self.discover()
        self.assertEqual(result["decision"], "parallel-pr-candidate-discovered")
        self.assertEqual((result["pr"],result["pr_run"],result["attempt"]),(7,101,1))
        self.assertEqual(result["target"],self.f.target)
        for key in ("skip_authorized","deploy_authorized","artifact_integrity_verified",
                    "immutable_runtime_inputs_verified"):
            self.assertIs(result[key],False)

    def test_missing_ambiguous_or_inconsistent_pr(self):
        original = copy.deepcopy(self.associations)
        for bad in ([],original*2,[{**original[0],"merge_commit_sha":self.f.base}]):
            self.associations = bad
            with self.assertRaises(ValueError):self.discover()
        self.associations=original
        self.pr["merged"]=False
        with self.assertRaises(ValueError):self.discover()

    def test_ambiguous_incomplete_or_failed_run(self):
        original=copy.deepcopy(self.listing)
        for bad in ({"total_count":2,"workflow_runs":original["workflow_runs"]},
                    {"total_count":2,"workflow_runs":original["workflow_runs"]*2},
                    {"total_count":0,"workflow_runs":[]}):
            self.listing=bad
            with self.assertRaises(ValueError):self.discover()
        self.listing=original
        self.run["conclusion"]="failure"
        self.listing["workflow_runs"][0]["conclusion"]="failure"
        with self.assertRaises(ValueError):self.discover()

    def test_changed_current_main(self):
        targets=iter([self.f.target,self.f.base])
        with self.assertRaisesRegex(ValueError,"Discovery changed"):
            self.discover(main=lambda repo:next(targets))

    def test_concurrent_rerun_or_new_candidate(self):
        calls={}
        def changing(endpoint):
            calls[endpoint]=calls.get(endpoint,0)+1
            if endpoint==self.rp and calls[endpoint]==2:
                return json.dumps({"total_count":2,"workflow_runs":self.listing["workflow_runs"]*2}).encode()
            return self.get(endpoint)
        with self.assertRaisesRegex(ValueError,"Discovery changed"):
            self.discover(get=changing)
        calls.clear()
        def rerun(endpoint):
            calls[endpoint]=calls.get(endpoint,0)+1
            if endpoint=="actions/runs/101" and calls[endpoint]==2:
                return json.dumps({**self.run,"run_attempt":2}).encode()
            return self.get(endpoint)
        with self.assertRaisesRegex(ValueError,"Discovery changed"):
            self.discover(get=rerun)

    def test_foreign_repo_wrong_branch_or_wrong_workflow(self):
        for field,value in (("head_repository",{"id":999}),("head_branch","other"),
                            ("path",".github/workflows/other.yml"),("event","push")):
            original=copy.deepcopy(self.run)
            self.run[field]=value
            self.listing["workflow_runs"]=[copy.deepcopy(self.run)]
            with self.assertRaises(ValueError):self.discover()
            self.run=original
            self.listing["workflow_runs"]=[copy.deepcopy(original)]
