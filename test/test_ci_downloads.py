"""Neutral archive-cache and browser-path fixtures; no network or sudo."""
import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from ops import ci_downloads as d, ci_provenance as c


class Downloads(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.deb=self.root/"fixture_1.2-3_amd64.deb"
        self.deb.write_bytes(b"fixture package bytes")
        self.metadata=("Package: fixture\nVersion: 1.2-3\nArchitecture: amd64\n"
            f"Size: {self.deb.stat().st_size}\nSHA256: {hashlib.sha256(self.deb.read_bytes()).hexdigest()}\n")

    def test_links_and_malformed_names_rejected(self):
        link=self.root/"fixture_1.2-3_all.deb"
        link.symlink_to(self.deb)
        plan={link.name:{"size":self.deb.stat().st_size,"sha256":hashlib.sha256(self.deb.read_bytes()).hexdigest()}}
        self.assertFalse(d.matches_selected(link,plan))
        self.assertIsNone(d.identity(self.root/"-o_1_amd64.deb"))
        self.assertEqual(d.identity(self.root/"ffmpeg_7%3a6.1_amd64.deb"),("ffmpeg","7:6.1","amd64"))

    def test_shell_path_is_unique_and_hashes_actual_binary(self):
        folder=self.root/"chromium_headless_shell-1260"
        binary=folder/"chrome-headless-shell-linux64"/"chrome-headless-shell"
        binary.parent.mkdir(parents=True)
        binary.write_bytes(b"headless binary")
        binary.chmod(0o700)
        output=f"Chrome Headless Shell 161.0.0.0 (playwright chromium-headless-shell v1260)\n  Install location:    {folder}\n\nFFmpeg (playwright ffmpeg v1013)\n  Install location:    {self.root}/ffmpeg-1013\n"
        self.assertEqual(d.shell_binary(output),binary)
        with patch.object(c,"command",return_value=output.encode()):
            self.assertEqual(c.headless_browser_digest("."),hashlib.sha256(binary.read_bytes()).hexdigest())
        with self.assertRaises(ValueError):d.shell_binary(output+output)
        binary.unlink()
        with self.assertRaises(ValueError):d.shell_binary(output)

    def test_selected_archive_plan_uses_exact_sha256(self):
        digest=hashlib.sha256(self.deb.read_bytes()).hexdigest()
        line=f"'http://fixture.invalid/pool/fixture.deb' {self.deb.name} {self.deb.stat().st_size} SHA256:{digest}\n"
        plan=d.selected_plan("Reading package lists...\n"+line)
        self.assertEqual(plan,{self.deb.name:{"size":self.deb.stat().st_size,"sha256":digest}})
        self.assertTrue(d.matches_selected(self.deb,plan))
        self.assertFalse(d.matches_selected(self.deb,{}))
        for bad in (line+line,line.replace("SHA256:","MD5Sum:"),line.replace(self.deb.name,"../evil.deb"),line.replace(str(self.deb.stat().st_size)+" SHA256:","0 SHA256:")):
            with self.assertRaises(ValueError):d.selected_plan(bad)
        self.deb.write_bytes(b"tampered")
        self.assertFalse(d.matches_selected(self.deb,plan))

    def test_collect_requires_complete_selected_coverage(self):
        cache=self.root/"cache"
        cache.mkdir()
        plan={self.deb.name:{"size":self.deb.stat().st_size,"sha256":hashlib.sha256(self.deb.read_bytes()).hexdigest()}}
        (self.root/"velour-apt-plan.json").write_bytes(d.plan_bytes(plan))
        with patch.object(d,"ARCHIVES",self.root):
            d.collect(cache)
            self.assertEqual((cache/self.deb.name).read_bytes(),self.deb.read_bytes())
            self.deb.write_bytes(b"tampered")
            with self.assertRaises(ValueError):d.collect(cache)
            self.assertEqual(d.file_digest(cache/self.deb.name),plan[self.deb.name]["sha256"])

    def test_browser_missing_report_is_bounded_and_not_a_shell_command(self):
        text="Missing system dependencies (2):\n  fonts-freefont-ttf\n  libpango-1.0-0\n"
        self.assertEqual(d.browser_missing(text,1),("fonts-freefont-ttf","libpango-1.0-0"))
        self.assertEqual(d.browser_missing("All system dependencies are installed.\n",0),())
        for bad in (text.replace("(2)","(3)"),text.replace("libpango-1.0-0","-o"),
                    text.replace("libpango-1.0-0","fonts-freefont-ttf"),
                    text.replace("libpango-1.0-0","fixture; echo bad"),"warning\n"+text):
            with self.subTest(bad=bad),self.assertRaises(ValueError):
                d.browser_missing(bad,1)
        with self.assertRaises(ValueError):d.browser_missing(text,0)

    def test_browser_plan_separate_from_ffmpeg_and_warning_fallback(self):
        root=self.root/"velour-browser-apt-debs"
        root.mkdir()
        original=self.root/"velour-apt-plan.json"
        original.write_bytes(b"fixture ffmpeg plan")
        from types import SimpleNamespace
        with patch.object(d.subprocess,"run",return_value=SimpleNamespace(
                stdout="Missing system dependencies (1):\n  fixture\n",
                stderr="unexpected warning",returncode=1)) as run:
            d.browser_plan(root)
            self.assertEqual(run.call_count,1)
        self.assertEqual(d.read_plan(root),{})
        self.assertEqual(original.read_bytes(),b"fixture ffmpeg plan")

    def test_browser_collection_needs_nonempty_verified_plan(self):
        root=self.root/"velour-browser-apt-debs"
        root.mkdir()
        d.browser_packages(root).write_text('["fixture"]',encoding="utf-8")
        d.plan_path(root).write_bytes(d.plan_bytes({}))
        with patch.object(d.subprocess,"run") as run:
            with self.assertRaises(ValueError):d.browser_collect(root)
            run.assert_not_called()
