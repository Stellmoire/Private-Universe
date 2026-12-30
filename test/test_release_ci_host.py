"""Protected producer fixtures; no real token, network or host writes."""
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from pathlib import Path

from ops import release_ci_host as h, release_candidate as r, ci_provenance as c, release_approval as a, offsite


class ProtectedCI(unittest.TestCase):
    def setUp(self):
        self.live="a"*40;self.target="b"*40
        self.run={"id":12,"run_number":7,"run_attempt":2,"head_sha":self.target,
                  "head_branch":"main","event":"push","workflow_id":c.WORKFLOW_ID,
                  "path":c.WORKFLOW,"status":"completed","conclusion":"success",
                  "updated_at":"2026-01-01T00:00:00Z",
                  "repository":{"id":c.REPO_ID,"full_name":c.REPO},
                  "head_repository":{"id":c.REPO_ID}}
        self.proof={"kind":"unprivileged-release-proposal","repository":c.REPO,
                    "live_claim":self.live,"target":self.target,"ci_run":12,"ci_attempt":2,
                    "ci_run_identity":r.run_identity(self.run),
                    "delivery_scope":{"application":"changed"},
                    "deploy_authorized":False,"write_authorized":False}
        self.config={"ci_proof":Path("/fixture/proof"),"ci_proof_sha256":a.digest(self.proof),
                     "target":self.target,"ci_run":12,"ci_attempt":2}

    def listing(self,run=None):
        return offsite.json_bytes({"total_count":1,"workflow_runs":[run or self.run]})

    def test_fixed_read_only_endpoints_no_credential_argument(self):
        fixture="neutral_fixture_credential_1234"
        with patch.object(h.capture_host,"protected_bytes",return_value=fixture.encode()), \
             patch.object(h.subprocess,"run",return_value=SimpleNamespace(stdout=b"{}")) as run:
            get=h.protected_get()
            valid=[f"actions/workflows/{c.WORKFLOW_ID}/runs?branch=main&event=push&head_sha={self.target}&per_page=100",
                   "actions/runs/12","actions/runs/12/attempts/2/jobs?per_page=100",
                   "actions/runs/12/artifacts?per_page=100","actions/artifacts/3","actions/artifacts/3/zip"]
            for endpoint in valid:
                self.assertEqual(get(endpoint),b"{}")
                args,kwargs=run.call_args
                self.assertEqual(args[0],[h.GH,"api","--hostname","github.com","--method","GET",h.s.PREFIX+endpoint])
                self.assertNotIn(fixture," ".join(args[0]))
                self.assertEqual(kwargs["env"]["GH_TOKEN"],fixture)
            for endpoint in ("https://example.invalid","actions/runs/0","actions/runs/12/cancel",
                             "actions/workflows/999/runs?branch=main&event=push&head_sha="+self.target+"&per_page=100",
                             "actions/artifacts/3/zip?secret=1"):
                with self.assertRaises(ValueError):get(endpoint)
            self.assertEqual(run.call_count,len(valid))
        with patch.object(h.capture_host,"protected_bytes",return_value=b"short"):
            with self.assertRaises(ValueError):h.protected_get()

    def test_producer_reuses_canonical_proposal_never_authorizes(self):
        with patch.object(r,"proposal",return_value=self.proof) as proposal:
            ci,proof=h.acquire("/fixture",self.live,get=lambda _:b"{}")
            self.assertEqual(ci,{"repository":c.REPO,"revision":self.target,"run_id":12,
                                 "event":"push","status":"completed","conclusion":"success"})
            self.assertIs(proof,self.proof)
            proposal.assert_called_once()
        for change in ({"write_authorized":True},{"deploy_authorized":True},
                       {"live_claim":self.target},{"delivery_scope":{"application":"unchanged"}}):
            with patch.object(r,"proposal",return_value={**self.proof,**change}):
                with self.assertRaises(ValueError):h.acquire("/fixture",self.live,get=lambda _:b"{}")

    def test_observe_verified_source_only_without_promoting_to_candidate(self):
        for scope in ("unchanged","hold"):
            value={**self.proof,"delivery_scope":{"application":scope}}
            with patch.object(r,"proposal",return_value=value):
                ci,proof=h.observe("/fixture",self.live,get=lambda _:b"{}")
                self.assertEqual(ci["revision"],self.target)
                self.assertEqual(proof,value)
                with self.assertRaises(ValueError):h.acquire("/fixture",self.live,get=lambda _:b"{}")

    def test_current_attempt_revalidation_fails_closed(self):
        with patch.object(h.capture_host,"protected_bytes",return_value=offsite.json_bytes(self.proof)):
            self.assertEqual(h.verify_current(self.config,self.live,get=lambda _:self.listing()),self.proof)
            for changes in ({"run_attempt":3},{"id":13},{"conclusion":"failure"},
                            {"status":"in_progress"},{"updated_at":"2026-01-02T00:00:00Z"}):
                with self.subTest(changes=changes),self.assertRaises(ValueError):
                    h.verify_current(self.config,self.live,get=lambda _:self.listing({**self.run,**changes}))
            with self.assertRaises(ValueError):
                h.verify_current({**self.config,"ci_proof_sha256":"0"*64},self.live,get=lambda _:self.listing())
