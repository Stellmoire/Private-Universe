"""Neutral native startup dependency observation contracts."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from ops import ci_browser_runtime as r, ci_browser_inputs as b


class NativeRuntime(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.binary = self.root / "browser"
        self.binary.write_bytes(b"fixture executable")
        self.lib = self.root / "libfixture.so"
        self.lib.write_bytes(b"fixture library")
        self.output = ("linux-vdso.so.1 (0x1234)\n"
                       "libfixture.so => /usr/lib/libfixture.so (0x1235)\n"
                       f"{r.LOADER} (0x1236)\n")

    def test_strict_loader_listing(self):
        self.assertEqual(r.parse_loader(self.output)[0], {
            "libfixture.so": Path("/usr/lib/libfixture.so"),
            "ELF_LOADER": Path(r.LOADER)})
        for bad in (self.output.replace("/usr/lib/libfixture.so (0x1235)", "not found"),
                    self.output + self.output,
                    self.output.replace(r.LOADER, "/other/loader"),
                    self.output.splitlines()[1], self.output + "unexpected line"):
            with self.assertRaises(ValueError):
                r.parse_loader(bad)

    def test_loader_aliases_must_resolve_to_same_system_loader(self):
        alias = "/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2"
        with patch.object(r, "is_loader_alias", side_effect=lambda path: path in (r.LOADER, alias)):
            for line in (alias + " (0x1236)", r.LOADER + " => " + alias + " (0x1236)"):
                value = self.output.replace(r.LOADER + " (0x1236)", line)
                self.assertEqual(r.parse_loader(value)[0]["ELF_LOADER"], Path(r.LOADER))
            with self.assertRaises(ValueError):
                r.parse_loader(self.output.replace(r.LOADER + " (0x1236)",
                    "/tmp/other => " + alias + " (0x1236)"))
        self.assertIn("ELF_LOADER", r.parse_loader(self.output.replace(
            "linux-vdso.so.1 (", "linux-vdso.so.1 => ("))[0])

    def test_whitespace_is_not_a_dependency(self):
        listing = "\n\t" + self.output.replace(" => ", "\t=>   ").replace(" (0x", "\t(0x") + "\n  \n"
        self.assertEqual(r.parse_loader(listing), r.parse_loader(self.output))
        with self.assertRaisesRegex(ValueError, "shape="):
            r.parse_loader(self.output + "warning: unexpected")
        with self.assertRaises(ValueError):
            r.parse_loader(self.output.replace("/usr/lib/libfixture.so (0x1235)", "not found"))

    def test_unnamed_mapping_is_distinct_and_not_a_missing_library(self):
        listing = self.output.replace("linux-vdso.so.1 (0x1234)", "(0x1234)")
        paths, mapping = r.parse_loader(listing)
        self.assertEqual(mapping, "anonymous-0-1")
        self.assertEqual(paths, r.parse_loader(self.output)[0])
        self.assertEqual(r.parse_loader(listing + "(0x1237)\n")[1], "anonymous-0-2")
        self.assertEqual(r.parse_loader(self.output + "(0x1237)\n")[1], "anonymous-1-1")
        self.assertEqual(r.parse_loader("(0x1237)\n" + self.output)[1], "anonymous-1-1")
        for bad in (listing + "(0x1237)\n"*4,
                    self.output + "linux-vdso.so.1 (0x1237)\n",
                    listing.replace("/usr/lib/libfixture.so (0x1235)", "not found")):
            with self.assertRaises(ValueError):
                r.parse_loader(bad)
        with patch.object(r, "dependency_paths", return_value=({"libfixture.so": self.lib}, "anonymous-1-1")):
            with patch.object(r, "run", return_value="(NEEDED) Shared library: [libfixture.so]"):
                self.assertEqual(r.observed_closure(self.binary, (self.root,), {})["memory_mapping"], "anonymous-1-1")
            with patch.object(r, "run", return_value="(NEEDED) Shared library: [missing.so]"):
                with self.assertRaisesRegex(ValueError, "Unresolved named"):
                    r.observed_closure(self.binary, (self.root,), {})

    def test_fixed_interpreter_and_static_helper(self):
        with patch.object(r, "run", side_effect=[
                f"[Requesting program interpreter: {r.LOADER}]", self.output]) as run:
            self.assertIn("ELF_LOADER", r.dependency_paths(self.binary)[0])
            self.assertEqual(run.call_args.args, (r.LOADER, "--list", str(self.binary)))
        with patch.object(r, "run", side_effect=["", "There is no dynamic section in this file."]):
            self.assertEqual(r.dependency_paths(self.binary), ({}, "none"))
        for responses in (["[Requesting program interpreter: /unknown/loader]"],
                          ["", "(NEEDED) libfixture.so"]):
            with patch.object(r, "run", side_effect=responses), self.assertRaises(ValueError):
                r.dependency_paths(self.binary)

    def test_content_changes_with_same_filename(self):
        with patch.object(r, "dependency_paths", return_value=({"libfixture.so": self.lib}, "none")):
            first = r.observed_closure(self.binary, (self.root,), {})
            self.assertEqual(first["files"], 2)
            self.lib.write_bytes(b"changed library")
            self.assertNotEqual(first, r.observed_closure(self.binary, (self.root,), {}))
            with patch.object(r, "MAX_BYTES", 1), self.assertRaises(ValueError):
                r.observed_closure(self.binary, (self.root,), {})
        with patch.object(r, "dependency_paths") as probe, self.assertRaises(ValueError):
            r.observed_closure(self.binary, (), {})
        probe.assert_not_called()

    def test_rejects_library_outside_scope(self):
        with tempfile.TemporaryDirectory() as external:
            outside = Path(external) / "outside.so"
            outside.write_bytes(b"outside")
            with patch.object(r, "dependency_paths", return_value=({"outside.so": outside}, "none")):
                with self.assertRaises(ValueError):
                    r.observed_closure(self.binary, (self.root,), {})

    def test_complete_native_receipt_and_source_version(self):
        item = {"sha256": "a" * 64, "files": 1, "bytes": 42, "memory_mapping": "none"}
        native = {target: item.copy() for target in r.TARGETS}
        self.assertTrue(r.verify(native))
        for bad in ({k: v for k, v in native.items() if k != "node"},
                    {**native, "node": {**item, "bytes": True}},
                    {**native, "node": {**item, "files": 0}}):
            with self.assertRaises(ValueError):
                r.verify(bad)
        expected = {"schema": 2, "source_tree": "a" * 40, "workflow_sha256": "b" * 64,
                    "lock_sha256": "c" * 64, "policy_sha256": "d" * 64,
                    "runtime_policy_sha256": "f" * 64}
        proof = {**expected, "shell_revision": "chromium_headless_shell-1260",
                 "helper_revision": "ffmpeg-1013", "shell": {k:v for k,v in item.items() if k != "memory_mapping"},
                 "helper": {k:v for k,v in item.items() if k != "memory_mapping"},
                 "shell_binary_sha256": "e" * 64, "native_runtime": b.native_comparison(native,native)}
        with patch.object(b, "static", return_value=expected):
            self.assertTrue(b.verify(".", {}, proof, "e" * 64))
            changed = {**native, "node": {**item, "memory_mapping": "anonymous-1-2"}}
            comparison = b.native_comparison(native, changed)
            self.assertEqual(comparison["status"], "different")
            self.assertEqual(comparison["differences"], {"node": ["memory_mapping"]})
            self.assertTrue(b.verify(".", {}, {**proof, "native_runtime": comparison}, "e" * 64))
            with self.assertRaises(ValueError):
                b.verify(".", {}, {**proof, "native_runtime": {**comparison,"status":"match"}}, "e" * 64)
            with self.assertRaises(ValueError):
                b.verify(".", {}, {**proof, "native_runtime": {**comparison,"differences":{}}}, "e" * 64)
            for bad in ({**proof, "schema": 1}, {**proof, "runtime_policy_sha256": "0"*64},
                        {k:v for k,v in proof.items() if k != "native_runtime"}):
                with self.assertRaises(ValueError):
                    b.verify(".", {}, bad, "e" * 64)
