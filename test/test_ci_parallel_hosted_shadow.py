"""Neutral hosted verifier fixtures and permission boundary contract."""
import json
import unittest
from pathlib import Path
from unittest.mock import patch
from ops import ci_hosted_shadow as h, ci_provenance as c
import test_ci_parallel_inspect


class HostedShadow(unittest.TestCase):
    def setUp(self):
        fixture=test_ci_parallel_inspect.ParallelInspect()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.run,self.artifacts,self.get=fixture.docs_preflight_fixture()
        self.f=fixture.fixture
        self.env={"GITHUB_EVENT_NAME":"push","GITHUB_REF":"refs/heads/main",
                  "GITHUB_REPOSITORY":c.REPO,"GITHUB_REPOSITORY_ID":str(c.REPO_ID),
                  "GITHUB_JOB":"verify-source","RUNNER_ENVIRONMENT":"github-hosted",
                  "GITHUB_SHA":self.f.target}
        self.f.git("checkout","--detach",self.f.target)

    def lookup(self,endpoint):
        if endpoint==f"commits/{self.f.target}/pulls?per_page=100":
            return json.dumps([self.f.merged]).encode()
        if endpoint==f"actions/runs?event=pull_request&head_sha={self.f.head}&per_page=100":
            return json.dumps({"total_count":1,"workflow_runs":[self.run]}).encode()
        if endpoint.startswith("actions/runs/102"):
            self.fail("Verifier must not require main CI")
        return self.get(endpoint)

    def observe(self,env=None):
        return h.observe(self.f.repo,env or self.env,self.lookup,lambda repo:self.f.target)

    def test_six_verified_archives_never_authorize_skip(self):
        result=self.observe()
        self.assertEqual(result["verified_archives"],6)
        self.assertIs(result["artifact_integrity_verified"],True)
        for key in ("skip_authorized","deploy_authorized","immutable_runtime_inputs_verified"):
            self.assertIs(result[key],False)

    def test_wrong_event_repo_job_and_sha_rejected(self):
        for key,value in (("GITHUB_EVENT_NAME","pull_request"),
                          ("GITHUB_REPOSITORY","other/repo"),
                          ("GITHUB_JOB","unit"),("GITHUB_SHA",self.f.base)):
            with self.subTest(key=key),self.assertRaises(ValueError):
                self.observe({**self.env,key:value})

    def test_missing_archive_fails_closed(self):
        self.artifacts.pop()
        with self.assertRaises(ValueError):self.observe()

    def test_wrong_object_before_fetch(self):
        candidate=h.discovery.discover(self.f.repo,self.lookup,lambda repo:self.f.target)
        def acquire(repo,run,event,get,*,ensure_object):
            ensure_object({"commit":"a"*40,"parents":[candidate["base"],candidate["head"]],
                           "tree":"b"*40})
        with patch.object(h.inspector,"acquire",side_effect=acquire):
            with self.assertRaisesRegex(ValueError,"Unexpected tested merge object"):
                self.observe()

    def test_workflow_permission_scope(self):
        workflow=(Path(__file__).resolve().parents[1]/".github/workflows/ci-shadow.yml").read_text()
        self.assertIn("  push:\n    branches: [main]",workflow)
        self.assertNotIn("pull_request",workflow)
        self.assertNotIn("workflow_dispatch",workflow)
        self.assertEqual(workflow.count("actions: read"),1)
        self.assertIn("    permissions:\n      contents: read\n      actions: read",workflow)
        self.assertNotIn(": write",workflow)
        self.assertNotIn("secrets.",workflow)
        self.assertIn("persist-credentials: false",workflow)
