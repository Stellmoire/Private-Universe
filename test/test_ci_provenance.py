"""Neutral local Git and artifact fixtures; no network, credentials, or real runs."""
import copy
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

from ops import ci_provenance as ci
from ops import ci_shadow as shadow


class Provenance(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        self.git("init", "-b", "main")
        self.git("config", "user.email", "fixture@example.invalid")
        self.git("config", "user.name", "Fixture")
        self.write(ci.WORKFLOW, "name: fixture\n")
        self.write("ops/ci_provenance.py", "# neutral policy\n")
        self.write("package-lock.json", "{}\n")
        self.write("public/style.css", "a{}\n")
        self.git("add", ".")
        self.git("commit", "-m", "baseline")
        self.base = self.git("rev-parse", "HEAD")
        self.git("switch", "-c", "change")
        self.write("public/style.css", "b{}\n")
        self.git("add", ".")
        self.git("commit", "-m", "presentation")
        self.head = self.git("rev-parse", "HEAD")
        self.tree = self.git("rev-parse", "HEAD^{tree}")
        self.tested = self.git("commit-tree", self.tree, "-p", self.base, "-p", self.head, "-m", "fixture merge")
        self.target = self.git("commit-tree", self.tree, "-p", self.base, "-m", "fixture squash")
        self.git("update-ref", "refs/remotes/origin/main", self.target)
        self.merged = {"number": 7, "merged": True, "merge_commit_sha": self.target,
                       "head": {"sha": self.head, "repo": {"id": ci.REPO_ID}},
                       "base": {"sha": self.base, "ref": "main", "repo": {"id": ci.REPO_ID}}}
        self.toolchain = {"RUNNER_OS": "Linux", "RUNNER_ARCH": "X64",
                          "ImageOS": "fixture", "ImageVersion": "1"}
        self.toolchain.update({k: ci.sha(k.encode()) for k in
                               ("node", "npm", "python", "ffmpeg", "docker", "packages", "browser")})
        self.pr = self.evidence("pull_request", self.tested, self.head, 101)
        self.push = self.evidence("push", self.target, self.target, 102)

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args],
                                       stderr=subprocess.DEVNULL).decode().strip()

    def write(self, name, content):
        path = self.repo/name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)

    def evidence(self, event, revision, head, run_id):
        run = {"id": run_id, "run_attempt": 1, "event": event, "status": "completed",
               "conclusion": "success", "head_sha": head, "head_branch": "main" if event == "push" else "change",
               "repository": {"id": ci.REPO_ID, "full_name": ci.REPO},
               "head_repository": {"id": ci.REPO_ID}, "workflow_id": ci.WORKFLOW_ID, "path": ci.WORKFLOW,
               "pull_requests": [{"number": 7, "base": {"sha": self.base}, "head": {"sha": self.head}}]}
        jobs = {"total_count": 1, "jobs": [{"name": "checks", "run_id": run_id, "run_attempt": 1,
                 "status": "completed", "conclusion": "success",
                 "started_at": "2026-01-01T00:00:00Z", "completed_at": "2026-01-01T00:05:00Z",
                 "steps": [{"name": k, "status": "completed", "conclusion": "success"} for k in sorted(ci.CORE_STEPS)]}]}
        s = {"repository": ci.REPO, "repository_id": ci.REPO_ID, "run_id": run_id, "attempt": 1,
             "event": event, "ref": "refs/heads/main" if event == "push" else "refs/pull/7/merge",
             "workflow_commit": revision, "checkout": ci.commit(self.repo, revision),
             "workflow_sha256": ci.blob_digest(self.repo, revision, ci.WORKFLOW),
             "lock_sha256": ci.blob_digest(self.repo, revision, "package-lock.json")}
        receipt = {"schema": 1, "kind": "full-ci-observation", "source": s,
                   "toolchain": copy.deepcopy(self.toolchain)}
        artifact = {"id": run_id+100, "expired": False, "name": f"ci-provenance-{run_id}-1",
                    "workflow_run": {"id": run_id, "repository_id": ci.REPO_ID,
                    "head_repository_id": ci.REPO_ID, "head_sha": head}}
        evidence = {"run": run, "jobs": jobs, "artifact": artifact}
        self.archive(evidence, receipt)
        return evidence

    def archive(self, e, receipt, extra=None):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr(ci.RECEIPT, json.dumps(receipt))
            if extra:
                z.writestr(extra, "unexpected")
        e["archive"] = stream.getvalue()
        e["artifact"]["digest"] = "sha256:"+ci.sha(e["archive"])

    def mutate_receipt(self, e, callback):
        r = ci.receipt_from_archive(e["archive"], e["artifact"], e["run"])
        callback(r)
        self.archive(e, r)

    def decision(self, pr=None, push=None, merged=None):
        return ci.compare(self.repo, self.pr if pr is None else pr,
                          self.push if push is None else push,
                          self.merged if merged is None else merged)

    def full(self, **kw):
        r = self.decision(**kw)
        self.assertEqual(r["decision"], "full-check", r)
        self.assertIs(r["skip_authorized"], False)
        self.assertIs(r["deploy_authorized"], False)

    def test_exact_squash_tree_is_only_shadow_candidate(self):
        r = self.decision()
        self.assertEqual(r["decision"], "same-tree-shadow-candidate", r)
        self.assertEqual(r["tested_tree"], self.tree)
        self.assertEqual(r["observed_push_job_seconds"], 300)
        self.assertIs(r["skip_authorized"], False)
        self.assertIs(r["deploy_authorized"], False)

    def test_source_receipt_binds_actual_checkout(self):
        self.git("checkout", "--detach", self.tested)
        env = {"GITHUB_REPOSITORY": ci.REPO, "GITHUB_REPOSITORY_ID": str(ci.REPO_ID),
               "GITHUB_JOB": "checks", "RUNNER_ENVIRONMENT": "github-hosted",
               "GITHUB_SHA": self.tested, "GITHUB_EVENT_NAME": "pull_request",
               "GITHUB_REF": "refs/pull/7/merge", "GITHUB_WORKFLOW_REF": ci.REPO+"/"+ci.WORKFLOW+"@refs/pull/7/merge",
               "GITHUB_WORKFLOW_SHA": self.tested, "GITHUB_RUN_ID": "101", "GITHUB_RUN_ATTEMPT": "1"}
        r = ci.source(self.repo, env)
        self.assertEqual(r["checkout"]["parents"], [self.base, self.head])
        self.assertEqual(r["checkout"]["tree"], self.tree)
        self.write("public/style.css", "dirty")
        with self.assertRaises(ValueError):
            ci.source(self.repo, env)
        with self.assertRaises(ValueError):
            ci.source(self.repo, {**env, "GITHUB_SHA": self.head})

    def test_bad_run_metadata_falls_back(self):
        for key, value in [("conclusion", "failure"), ("status", "in_progress"),
                           ("workflow_id", -1), ("path", ".github/workflows/other.yml"),
                           ("event", "push"), ("head_sha", self.base),
                           ("head_repository", {"id": -1}), ("pull_requests", []),
                           ("run_attempt", 2)]:
            with self.subTest(key=key):
                e = copy.deepcopy(self.pr)
                e["run"][key] = value
                self.full(pr=e)

    def test_bad_job_or_missing_steps(self):
        for change in ("missing", "failed", "skipped", "attempt", "duplicate", "extra-job"):
            with self.subTest(change=change):
                e = copy.deepcopy(self.push)
                j = e["jobs"]["jobs"][0]
                if change == "missing":
                    j["steps"].pop()
                elif change == "failed":
                    j["steps"][0]["conclusion"] = "failure"
                elif change == "skipped":
                    j["steps"][0]["conclusion"] = "skipped"
                elif change == "attempt":
                    j["run_attempt"] = 2
                elif change == "duplicate":
                    j["steps"].append(copy.deepcopy(j["steps"][0]))
                else:
                    e["jobs"]["jobs"].append(j)
                self.full(push=e)

    def test_artifact_digest_identity_and_contents(self):
        for change in ("expired", "digest", "name", "binding", "extra", "bad-zip"):
            with self.subTest(change=change):
                e = copy.deepcopy(self.pr)
                if change == "expired":
                    e["artifact"]["expired"] = True
                elif change == "digest":
                    e["archive"] += b"x"
                elif change == "name":
                    e["artifact"]["name"] = "wrong"
                elif change == "binding":
                    e["artifact"]["workflow_run"]["id"] = 1
                elif change == "extra":
                    r = ci.receipt_from_archive(e["archive"], e["artifact"], e["run"])
                    self.archive(e, r, "../unexpected")
                else:
                    e["archive"] = b"invalid"
                    e["artifact"]["digest"] = "sha256:"+ci.sha(e["archive"])
                self.full(pr=e)

    def test_receipt_mutations(self):
        for key, value in [("workflow_sha256", "0"*64), ("lock_sha256", "0"*64),
                           ("workflow_commit", "0"*40), ("attempt", 2), ("ref", "refs/heads/main"),
                           ("checkout", {"commit": self.tested, "tree": "0"*40, "parents": [self.base, self.head]})]:
            with self.subTest(key=key):
                e = copy.deepcopy(self.pr)
                self.mutate_receipt(e, lambda r: r["source"].update({key:value}))
                self.full(pr=e)
        e = copy.deepcopy(self.pr)
        self.mutate_receipt(e, lambda r: r["toolchain"].update({"ImageVersion":"2"}))
        self.full(pr=e)

    def test_unauthorized_relationship_or_main_drift(self):
        for key,value in [("merged",False), ("merge_commit_sha",self.head), ("number", 8)]:
            with self.subTest(key=key):
                m = {**self.merged, key:value}
                self.full(merged=m)
        self.git("update-ref", "refs/remotes/origin/main", self.base)
        self.full()

    def test_equal_but_nonpresentation_tree_requires_full(self):
        self.write("server/app.mjs", "export const value = 1;\n")
        self.git("add", ".")
        self.git("commit", "-m", "server")
        self.head = self.git("rev-parse", "HEAD")
        tree = self.git("rev-parse", "HEAD^{tree}")
        self.tested = self.git("commit-tree", tree, "-p", self.base, "-p", self.head, "-m", "merge")
        self.target = self.git("commit-tree", tree, "-p", self.base, "-m", "squash")
        self.git("update-ref", "refs/remotes/origin/main", self.target)
        self.merged["head"]["sha"] = self.head
        self.merged["merge_commit_sha"] = self.target
        self.pr = self.evidence("pull_request", self.tested, self.head, 101)
        self.push = self.evidence("push", self.target, self.target, 102)
        self.full()

    def test_different_tree_requires_full(self):
        self.write("public/style.css", "c{}\n")
        self.git("commit", "-am", "another change")
        tree = self.git("rev-parse", "HEAD^{tree}")
        target = self.git("commit-tree", tree, "-p", self.base, "-m", "different squash")
        self.git("update-ref", "refs/remotes/origin/main", target)
        self.merged["merge_commit_sha"] = target
        self.push = self.evidence("push", target, target, 102)
        self.full()

    def acquisition(self, evidence, transform=None):
        e=copy.deepcopy(evidence)
        run=e["run"]
        run["updated_at"]="2026-01-01T00:05:01Z"
        artifact=e["artifact"]
        artifact["size_in_bytes"]=len(e["archive"])
        path=f"actions/runs/{run['id']}"
        ap=f"actions/artifacts/{artifact['id']}"
        responses={
            path:run,
            f"{path}/attempts/1/jobs?per_page=100":e["jobs"],
            f"{path}/artifacts?per_page=100":{"total_count":1,"artifacts":[artifact]},
            ap:artifact,
            ap+"/zip":e["archive"],
        }
        seen=[]
        def get(endpoint):
            seen.append(endpoint)
            value=copy.deepcopy(responses[endpoint])
            if transform:value=transform(endpoint,value,seen)
            return value if isinstance(value,bytes) else json.dumps(value).encode()
        return get,seen

    def test_read_only_acquisition_accepts_exact_attempt(self):
        get,seen=self.acquisition(self.pr)
        out=shadow.inspect_run(self.repo,101,"pull_request",get)
        self.assertEqual(out["decision"],"receipt-verified")
        self.assertEqual(out["checkout"]["tree"],self.tree)
        self.assertEqual(out["job_seconds"],300)
        self.assertIs(out["skip_authorized"],False)
        self.assertIs(out["deploy_authorized"],False)
        self.assertEqual(seen.count("actions/runs/101"),2)

    def test_acquisition_rejects_drift_missing_and_ambiguous_evidence(self):
        for fault in ("attempt","pagination","duplicate","size","metadata","rerun"):
            with self.subTest(fault=fault):
                def change(endpoint,value,seen):
                    if fault=="attempt" and endpoint=="actions/runs/101":value["run_attempt"]=0
                    elif fault=="pagination" and endpoint.endswith("artifacts?per_page=100"):value["total_count"]=2
                    elif fault=="duplicate" and endpoint.endswith("artifacts?per_page=100"):
                        value["total_count"]=2;value["artifacts"].append(copy.deepcopy(value["artifacts"][0]))
                    elif fault=="size" and endpoint.endswith("/zip"):value+=b"x"
                    elif fault=="metadata" and endpoint=="actions/artifacts/201":value["expired"]=True
                    elif fault=="rerun" and endpoint=="actions/runs/101" and seen.count(endpoint)>1:value["run_attempt"]=2
                    return value
                get,_=self.acquisition(self.pr,change)
                with self.assertRaises((ValueError,KeyError)):
                    shadow.acquire(101,"pull_request",get)
        for bad in (0,-1,True,"101"):
            with self.assertRaises(ValueError):shadow.acquire(bad,"pull_request",lambda _:self.fail("unexpected request"))

    def test_acquired_pair_measures_but_never_skips(self):
        pr,_=self.acquisition(self.pr)
        push,_=self.acquisition(self.push)
        def get(endpoint):
            if endpoint=="pulls/7":return json.dumps(self.merged).encode()
            if "runs/101" in endpoint or "artifacts/201" in endpoint:return pr(endpoint)
            return push(endpoint)
        out=shadow.shadow(self.repo,7,101,102,get,lambda _:self.target)
        self.assertEqual(out["decision"],"same-tree-shadow-candidate")
        self.assertEqual(out["observed_push_job_seconds"],300)
        self.assertEqual(out["measured_savings_seconds"],0)
        self.assertIs(out["skip_authorized"],False)
        values=iter([self.target,self.base])
        with self.assertRaises(ValueError):
            shadow.shadow(self.repo,7,101,102,get,lambda _:next(values))

    def test_duplicate_json_and_oversize_rejected(self):
        with self.assertRaises(ValueError):
            ci.decode(b'{"x":1,"x":2}')
        with self.assertRaises(ValueError):
            ci.decode(b" "*(ci.LIMIT+1))


if __name__ == "__main__":
    unittest.main()
