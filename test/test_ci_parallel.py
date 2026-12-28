"""Contract tests for the parallel gate and neutral lane receipt."""
import copy
import unittest
from ops import ci_parallel as p
from ops import ci_provenance as c


class ParallelCI(unittest.TestCase):
    def results(self):
        return {lane: {"result": "success", "outputs": {}} for lane in p.LANES}

    def test_exact_six_successes_required(self):
        self.assertEqual(set(p.LANES), {"contracts", "unit", "postgres", "browser-core", "browser-extended", "container"})
        self.assertTrue(p.gate(self.results()))

    def test_missing_extra_or_nonsuccess_lane_rejected(self):
        for fault in ("missing", "extra", "failure", "cancelled", "skipped", "pending", "malformed"):
            with self.subTest(fault=fault):
                values = self.results()
                if fault == "missing":
                    del values["postgres"]
                elif fault == "extra":
                    values["surprise"] = {"result": "success"}
                elif fault == "malformed":
                    values["browser-core"] = None
                else:
                    values["browser-core"]["result"] = fault
                with self.assertRaises(ValueError):
                    p.gate(values)

    def test_receipt_requires_same_source_and_lane(self):
        source = {"run_id": 101, "attempt": 1, "checkout": {"tree": "a"*40}}
        before = {"lane": "browser-core", "source": source}
        toolchain = {"node": "b"*64}
        result = p.receipt(before, copy.deepcopy(before), toolchain)
        self.assertEqual(result["schema"], 2)
        self.assertEqual(result["lane"], "browser-core")
        self.assertEqual(result["source"], source)
        self.assertEqual(result["toolchain"], toolchain)
        for change in ({"lane": "unit", "source": source},
                       {"lane": "browser-core", "source": {**source, "attempt": 2}}):
            with self.assertRaises(ValueError):
                p.receipt(before, change, toolchain)
        with self.assertRaises(ValueError):
            p.receipt({"lane": "unknown", "source": source}, {"lane": "unknown", "source": source}, toolchain)

    def test_legacy_verifier_rejects_multiple_jobs(self):
        with self.assertRaises(ValueError):
            c.checked_run({"repository":{"id":c.REPO_ID,"full_name":c.REPO},
                           "head_repository":{"id":c.REPO_ID},"workflow_id":c.WORKFLOW_ID,
                           "path":c.WORKFLOW,"event":"push","status":"completed",
                           "conclusion":"success","id":101,"run_attempt":1},
                          {"total_count":6,"jobs":[{}]*6},"push")
