"""Neutral browser distribution content and receipt contract tests."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from ops import ci_browser_inputs as b


class BrowserInputs(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.shell = self.root / "chromium_headless_shell-1260"
        self.binary = self.shell / "chrome-headless-shell-linux64" / "chrome-headless-shell"
        self.binary.parent.mkdir(parents=True)
        self.binary.write_bytes(b"synthetic executable")
        self.binary.chmod(0o755)
        self.asset = self.binary.parent / "resource.pak"
        self.asset.write_bytes(b"synthetic resource")
        self.helper = self.root / "ffmpeg-1013"
        self.helper.mkdir()
        (self.helper / "ffmpeg-linux").write_bytes(b"synthetic helper")
        (self.helper / "ffmpeg-linux").chmod(0o755)
        self.output = (f"Chrome Headless Shell (playwright chromium-headless-shell v1260)\n"
                       f"  Install location:    {self.shell}\n"
                       f"FFmpeg (playwright ffmpeg v1013)\n"
                       f"  Install location:    {self.helper}\n")

    def test_selected_exact_shell_and_helper(self):
        self.assertEqual(b.selected_roots(self.output), (self.shell, self.helper, self.binary))
        for bad in (self.output + self.output,
                    self.output.replace("ffmpeg v1013", "ffmpeg v9999"),
                    self.output.replace(str(self.helper), str(self.root / "missing"))):
            with self.assertRaises(ValueError):
                b.selected_roots(bad)

    def test_assets_and_executable_permissions_change_digest(self):
        first = b.files_digest(self.shell)
        self.assertEqual(first, b.files_digest(self.shell))
        self.assertEqual(first["files"], 2)
        self.asset.write_bytes(b"changed resource")
        second = b.files_digest(self.shell)
        self.assertNotEqual(first, second)
        self.binary.chmod(0o644)
        self.assertNotEqual(second, b.files_digest(self.shell))

    def test_symlink_hardlink_and_bounds_fail_closed(self):
        link = self.shell / "external"
        link.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(ValueError):
            b.files_digest(self.shell)
        link.unlink()
        link.hardlink_to(self.asset)
        with self.assertRaises(ValueError):
            b.files_digest(self.shell)
        link.unlink()
        with patch.object(b, "MAX_BYTES", 1), self.assertRaises(ValueError):
            b.files_digest(self.shell)
        with patch.object(b, "MAX_FILES", 1), self.assertRaises(ValueError):
            b.files_digest(self.shell)

    def test_receipt_requires_source_and_binary_binding(self):
        source = {"checkout": {"tree": "a" * 40}}
        static = {"schema": 1, "source_tree": "a" * 40,
                  "workflow_sha256": "b" * 64, "lock_sha256": "c" * 64,
                  "policy_sha256": "d" * 64}
        proof = {**static, "shell_revision": self.shell.name,
                 "helper_revision": self.helper.name,
                 "shell": b.files_digest(self.shell),
                 "helper": b.files_digest(self.helper),
                 "shell_binary_sha256": "e" * 64}
        with patch.object(b, "static", return_value=static):
            self.assertTrue(b.verify(".", source, proof, "e" * 64))
            for bad in ({**proof, "source_tree": "f" * 40},
                        {**proof, "helper": {**proof["helper"], "files": 0}},
                        {**proof, "shell_revision": "../outside"}):
                with self.assertRaises(ValueError):
                    b.verify(".", source, bad, "e" * 64)
            with self.assertRaises(ValueError):
                b.verify(".", source, proof, "f" * 64)

    def test_finish_rejects_runtime_mutation(self):
        receipt = self.root / "velour-browser-inputs.json"
        receipt.write_text('{"same":true}')
        env = {"RUNNER_TEMP": str(self.root)}
        with patch.object(b, "observe", return_value={"same": False}):
            with self.assertRaisesRegex(ValueError, "changed during tests"):
                b.finish(".", env, {}, "a" * 64)

    def test_native_drift_is_reported_without_claiming_equal_distribution(self):
        item = {"sha256":"a"*64,"files":1,"bytes":42,"memory_mapping":"none"}
        native = {target:item.copy() for target in b.runtime.TARGETS}
        before = {"schema":2, "shell":{"sha256":"b"*64}, "native_runtime":native}
        changed = {**native,"node":{**item,"sha256":"c"*64}}
        path = self.root / "velour-browser-inputs.json"
        path.write_text(json.dumps(before))
        env = {"RUNNER_TEMP":str(self.root)}
        after = {**before,"native_runtime":changed}
        with patch.object(b,"observe",return_value=after.copy()), patch.object(b,"verify"):
            proof = b.finish(".",env,{},"a"*64)
            self.assertEqual(proof["native_runtime"]["status"],"different")
            self.assertEqual(proof["native_runtime"]["differences"],{"node":["sha256"]})
        with patch.object(b,"observe",return_value={**after,"shell":{"sha256":"d"*64}}), patch.object(b,"verify"):
            with self.assertRaisesRegex(ValueError,"Browser distribution changed"):
                b.finish(".",env,{},"a"*64)
