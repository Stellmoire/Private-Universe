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

    def test_exact_metadata_matches_only(self):
        self.assertTrue(d.matches(self.deb,self.metadata))
        for bad in (self.metadata.replace("amd64","arm64"),
                    self.metadata.replace("1.2-3","1.2-4"),
                    self.metadata.replace(f"Size: {self.deb.stat().st_size}","Size: 1"),
                    self.metadata.replace(hashlib.sha256(self.deb.read_bytes()).hexdigest(),"0"*64),
                    self.metadata+"\n"+self.metadata.replace(hashlib.sha256(self.deb.read_bytes()).hexdigest(),"1"*64)):
            self.assertFalse(d.matches(self.deb,bad))
        self.deb.write_bytes(b"tampered")
        self.assertFalse(d.matches(self.deb,self.metadata))

    def test_links_and_malformed_names_rejected(self):
        link=self.root/"fixture_1.2-3_all.deb"
        link.symlink_to(self.deb)
        self.assertFalse(d.matches(link,self.metadata))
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

    def test_cache_selection_ignores_invalid_bytes_and_links(self):
        (self.root/"fixture_1.2-4_amd64.deb").write_bytes(b"fixture package bytes")
        (self.root/"other_1_all.deb").symlink_to(self.deb)
        with patch.object(d,"archive_metadata",return_value=self.metadata):
            self.assertEqual([p for p,_ in d.archives(self.root)],[self.deb])
        with patch.object(d,"archive_metadata",return_value=""):
            self.assertEqual(list(d.archives(self.root)),[])
