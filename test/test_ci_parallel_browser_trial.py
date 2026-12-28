"""Neutral contract tests for the bounded offline browser trial."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from ops import ci_browser_trial as t


class BrowserRuntimeTrial(unittest.TestCase):
    def test_locked_packages_only(self):
        item = {"resolved": "https://registry.npmjs.org/fixture/-/fixture-1.0.tgz",
                "integrity": "sha512-" + "A" * 86 + "=="}
        lock = {"lockfileVersion": 3, "packages": {"": {}, "node_modules/fixture": item}}
        self.assertEqual(t.lock_policy(json.dumps(lock).encode()), 1)
        for change in ({"resolved": "https://other.invalid/fixture.tgz"},
                       {"integrity": "sha1-other"}, {"link": True}):
            broken = {**lock, "packages": {"": {}, "node_modules/fixture": {**item, **change}}}
            with self.assertRaises(ValueError):
                t.lock_policy(json.dumps(broken).encode())

    def test_test_container_no_host_mount_network_or_secrets(self):
        ident = "sha256:" + "a" * 64
        command = t.container_command(ident, t.ARGS)
        self.assertIn("--read-only", command)
        self.assertEqual(command[command.index("--network") + 1], "none")
        self.assertEqual(command[command.index("--user") + 1], "1000:1000")
        self.assertEqual(command[command.index("--cap-drop") + 1], "ALL")
        self.assertNotIn("--mount", command)
        self.assertNotIn("--privileged", command)
        self.assertNotIn("--env-file", command)
        self.assertEqual(command[-len(t.ARGS):], list(t.ARGS))
        with self.assertRaises(ValueError):
            t.container_command("latest", t.ARGS)

    def test_exact_responsive_count(self):
        output = "# tests 8\n# pass 8\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n"
        self.assertEqual(t.count_cases(output), 8)
        for bad in (output.replace("pass 8", "pass 7"),
                    output.replace("skipped 0", "skipped 1"), output + output):
            with self.assertRaises(ValueError):
                t.count_cases(bad)

    def test_rejects_nonregular_or_traversal_source(self):
        for line in (b"120000 blob " + b"a"*40 + b" 4\tserver/link\0",
                     b"100644 blob " + b"a"*40 + b" 4\tserver/../escape\0"):
            with patch.object(t.c, "git", return_value=line), self.assertRaises(ValueError):
                t.input_records(".", "a"*40)
