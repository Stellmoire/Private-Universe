"""Neutral hosted verifier fixtures and permission boundary contract."""
import json
from collections import Counter
from datetime import datetime, timezone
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

    def test_one_download_per_archive_with_independent_fresh_metadata(self):
        calls = Counter()
        def lookup(endpoint):
            calls[endpoint] += 1
            return self.lookup(endpoint)
        now = lambda: datetime(2026,1,1,0,3,tzinfo=timezone.utc)
        result = h.observe(self.f.repo,self.env,lookup,lambda repo:self.f.target,now=now)
        self.assertEqual(result["decision"],"parallel-auto-source-verified")
        self.assertEqual(result["verified_archives"],6)
        downloads = {k:v for k,v in calls.items() if k.endswith("/zip")}
        self.assertEqual(len(downloads),6)
        self.assertTrue(all(v==1 for v in downloads.values()))
        self.assertTrue(all(calls[k[:-4]]>=2 for k in downloads))
        for key in ("skip_authorized","deploy_authorized","immutable_runtime_inputs_verified"):
            self.assertIs(result[key],False)

    def test_ineligible_change_never_reacquires(self):
        calls = Counter()
        def lookup(endpoint):
            calls[endpoint] += 1
            return self.lookup(endpoint)
        with patch.object(h.inspector,"markdown_scope",side_effect=ValueError("Not Markdown")), \
             patch.object(h.discovery,"auto_preflight") as preflight:
            result = h.observe(self.f.repo,self.env,lookup,lambda repo:self.f.target)
        preflight.assert_not_called()
        self.assertEqual(result["decision"],"full-check")
        self.assertEqual(result["verified_archives"],6)
        self.assertEqual(sum(v for k,v in calls.items() if k.endswith("/zip")),6)

    def test_cached_bytes_cannot_mask_changed_metadata(self):
        calls = Counter()
        def lookup(endpoint):
            calls[endpoint] += 1
            raw = self.lookup(endpoint)
            if endpoint.startswith("actions/artifacts/") and not endpoint.endswith("/zip") and calls[endpoint]>1:
                return json.dumps({**json.loads(raw),"expired":True}).encode()
            return raw
        now = lambda: datetime(2026,1,1,0,3,tzinfo=timezone.utc)
        result = h.observe(self.f.repo,self.env,lookup,lambda repo:self.f.target,now=now)
        self.assertEqual(result["decision"],"full-check")
        self.assertIs(result["skip_authorized"],False)
        self.assertIs(result["deploy_authorized"],False)

    def test_archive_cache_is_bounded_and_invocation_local(self):
        calls = Counter()
        def lookup(endpoint):
            calls[endpoint] += 1
            return b"fixture"
        read = h.one_invocation_archive_reads(lookup)
        for i in range(1,7):
            endpoint = f"actions/artifacts/{i}/zip"
            self.assertEqual(read(endpoint),read(endpoint))
            self.assertEqual(calls[endpoint],1)
        with self.assertRaises(ValueError):
            read("actions/artifacts/7/zip")
        new = h.one_invocation_archive_reads(lookup)
        new("actions/artifacts/1/zip")
        self.assertEqual(calls["actions/artifacts/1/zip"],2)
        with self.assertRaises(ValueError):
            h.one_invocation_archive_reads(lambda path: b"x"*(c.LIMIT+1))("actions/artifacts/1/zip")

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
