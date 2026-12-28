"""Neutral hermetic input, execution and receipt contracts."""
import copy
import json
from pathlib import Path
import tempfile
import unittest

from ops import ci_hermetic_unit as h, ci_provenance as c


class HermeticUnit(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo = Path(temp.name)
        self.git("init", "-b", "main")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        for path in (*h.FILES, h.POLICY, c.WORKFLOW):
            dest = self.repo / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text("neutral fixture\n")
        self.git("add", ".")
        self.git("commit", "-m", "fixture")
        self.revision = self.git("rev-parse", "HEAD")

    def git(self, *args):
        return c.git(self.repo, *args).decode().strip()

    def proof(self):
        return {**h.descriptor(self.repo, self.revision),
                "execution": "executed", "image_id": "sha256:" + "a"*64,
                "test_count": h.MIN_CASES,
                "host": {"kernel": "6.14.0", "machine": "x86_64", "docker": "29.0.0",
                         "runner_os": "Linux", "runner_arch": "X64",
                         "image_os": "ubuntu26", "image_version": "fixture"}}

    def test_exact_partition(self):
        files = [*h.TESTS, "test/other.test.mjs", "test/another.test.mjs"]
        self.assertEqual(h.partition(files), ["test/another.test.mjs", "test/other.test.mjs"])
        for bad in (files[1:], files + [files[0]], files + ["test/nested/a.test.mjs"]):
            with self.assertRaises(ValueError):
                h.partition(bad)
        self.assertEqual(h.IMAGE, (Path(__file__).resolve().parents[1] /
                         "Dockerfile").read_text().splitlines()[0].removeprefix("FROM "))

    def test_git_blobs_not_dirty_host_files_and_symlink_rejected(self):
        original = h.descriptor(self.repo, self.revision)
        changed = self.repo / h.TESTS[0]
        changed.write_text("untracked runtime mutation")
        self.assertEqual(h.descriptor(self.repo, self.revision), original)
        changed.unlink()
        changed.symlink_to("../package.json")
        self.git("add", ".")
        self.git("commit", "-m", "invalid link")
        with self.assertRaises(ValueError):
            h.input_files(self.repo, self.git("rev-parse", "HEAD"))

    def test_image_identity_and_isolation(self):
        ident = "sha256:" + "a"*64
        image = {"Id": ident, "Os": "linux", "Architecture": "amd64",
                 "RepoDigests": ["node@" + h.IMAGE.split("@")[1]]}
        self.assertEqual(h.image_id(json.dumps([image]).encode()), ident)
        for key, value in (("Architecture", "arm64"), ("RepoDigests", []), ("Id", "tag")):
            with self.assertRaises(ValueError):
                h.image_id(json.dumps([{**image, key: value}]).encode())
        command = h.docker_command(self.repo, ident, h.ARGS)
        self.assertIn("--read-only", command)
        self.assertIn("--network", command)
        self.assertEqual(command[command.index("--network")+1], "none")
        self.assertEqual(command[command.index("--pull")+1], "never")
        self.assertIn("type=bind,source="+str(self.repo)+",target=/src,readonly", command)
        self.assertEqual(tuple(command[-len(h.TESTS):]), h.TESTS)
        self.assertNotIn("--privileged", command)

    def test_tap_requires_actual_success_without_skip(self):
        output = ("# tests 43\n# pass 43\n# fail 0\n# cancelled 0\n"
                  "# skipped 0\n# todo 0\n")
        self.assertEqual(h.count_cases(output), 43)
        for bad in (output.replace("# skipped 0", "# skipped 1"),
                    output.replace("# pass 43", "# pass 42"),
                    output.replace("# tests 43", "# tests 42"),
                    output + "# tests 43\n"):
            with self.assertRaises(ValueError):
                h.count_cases(bad)

    def test_receipt_recomputes_inputs_and_rejects_reuse_or_host_drift(self):
        source = {"checkout": c.commit(self.repo, self.revision)}
        proof = self.proof()
        self.assertTrue(h.verify_receipt(self.repo, source, proof))
        for key, value in (("execution", "reused"), ("files_sha256", "0"*64),
                           ("policy_sha256", "0"*64), ("source_tree", "0"*40),
                           ("test_count", 42), ("image", "node:latest"),
                           ("host", {**proof["host"], "runner_arch": "ARM64"})):
            with self.subTest(key=key), self.assertRaises(ValueError):
                h.verify_receipt(self.repo, source, {**proof, key: value})
