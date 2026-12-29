"""Neutral tests for narrow interrupted empty capture reconciliation."""
import copy
import fcntl
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock

from ops import capture_host as ch, capture_point as cp, offsite


class EmptyCapture(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.uid = os.getuid()
        self.dir = self.root/"offsite-capture-abcd1234"
        self.dir.mkdir(mode=0o700)
        self.lock = self.root/"lock"
        self.lock.touch(mode=0o600)
        self.state = {"revision":"a"*40,"old_id":"b"*64,"phase":"QUIESCED",
                      "captured_at":"2020-01-01T00:00:00Z"}
        self.raw = offsite.json_bytes(self.state)
        (self.dir/"state.json").write_bytes(self.raw)
        (self.dir/"state.json").chmod(0o600)
        self.live = {"Id":"b"*64,"State":{"Running":True,"Restarting":False,"ExitCode":0,
                    "FinishedAt":"2020-01-01T00:00:01.123456789Z",
                    "StartedAt":"2020-01-01T00:00:02.123456789Z"},
                    "Config":{}, "HostConfig":{}, "Mounts":[], "NetworkSettings":{"Networks":{}}}
        self.adapter = Mock()
        self.adapter.c = {"backup_root":self.root, "lock":self.lock,"expected_container":"b"*64,
                          "expected_revision":"a"*40,"runtime_sha256":ch.runtime_sha(self.live)}
        self.adapter.identity.return_value = self.live
        self.adapter.m.run.return_value = "unrelated-worker"
        # Test fixture ancestors are not production root-owned. Keep the
        # actual protected journal reader in check_prior_captures.
        self.reader = patch.object(ch,"protected_bytes",side_effect=lambda path,*a:path.read_bytes())
        self.reader.start()
        self.addCleanup(self.reader.stop)

    def reconcile(self):
        return ch.reconcile_empty_capture(self.adapter,self.dir.name,"b"*64,uid=self.uid)

    def test_exact_empty_reconciliation_preserves_original(self):
        with self.assertRaises(ValueError):
            cp.check_prior_captures(self.root,self.uid)
        v = self.reconcile()
        self.assertFalse(v["backup_verified"])
        self.assertFalse(v["deploy_authorized"])
        self.assertEqual(v["original_state_sha256"],hashlib.sha256(self.raw).hexdigest())
        self.assertEqual((self.dir/"state.json").read_bytes(),self.raw)
        cp.check_prior_captures(self.root,self.uid)
        self.assertEqual(self.reconcile(),v)
        self.adapter.stop.assert_not_called()
        self.adapter.resume.assert_not_called()
        self.adapter.snapshot.assert_not_called()

    def test_partial_or_worker_holds(self):
        (self.dir/"native").mkdir()
        with self.assertRaises(ValueError): self.reconcile()
        (self.dir/"native").rmdir()
        self.adapter.m.run.return_value = "backup-"+self.dir.name
        with self.assertRaises(ValueError): self.reconcile()
        self.assertFalse((self.dir/cp.ABANDONED).exists())

    def test_invalid_identity_time_or_phase_holds(self):
        for key, value in (("old_id","c"*64),("revision","c"*40),("phase","NATIVE_CAPTURED"),
                           ("captured_at","2020-01-01T00:00:03Z")):
            (self.dir/"state.json").write_bytes(offsite.json_bytes({**self.state,key:value}))
            with self.assertRaises(ValueError): self.reconcile()
        (self.dir/"state.json").write_bytes(self.raw)
        self.live["State"]["Running"] = False
        with self.assertRaises(ValueError): self.reconcile()
        self.assertFalse((self.dir/cp.ABANDONED).exists())

    def test_lock_and_live_change_hold(self):
        fd = os.open(self.lock, os.O_RDWR)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError): self.reconcile()
        finally:
            os.close(fd)
        other = copy.deepcopy(self.live)
        other["State"]["StartedAt"] = "2020-01-01T00:00:04Z"
        self.adapter.identity.side_effect = [self.live, other]
        with self.assertRaises(ValueError): self.reconcile()
        self.assertFalse((self.dir/cp.ABANDONED).exists())

    def test_wrong_expected_container_runtime_and_late_worker_hold(self):
        with self.assertRaises(ValueError):
            ch.reconcile_empty_capture(self.adapter,self.dir.name,"c"*64,uid=self.uid)
        original = self.adapter.c["runtime_sha256"]
        self.adapter.c["runtime_sha256"] = "f"*64
        with self.assertRaises(ValueError): self.reconcile()
        self.adapter.c["runtime_sha256"] = original
        self.adapter.m.run.side_effect = ["", "backup-"+self.dir.name]
        with self.assertRaises(ValueError): self.reconcile()
        self.assertFalse((self.dir/cp.ABANDONED).exists())

    def test_tampered_marker_or_added_entry_holds(self):
        self.reconcile()
        f = self.dir/cp.ABANDONED
        original = f.read_bytes()
        f.write_bytes(offsite.json_bytes({**json.loads(original),"backup_verified":True}))
        with self.assertRaises(ValueError): cp.check_prior_captures(self.root,self.uid)
        f.write_bytes(original)
        (self.dir/"sealed").mkdir()
        with self.assertRaises(ValueError): cp.check_prior_captures(self.root,self.uid)

if __name__ == "__main__":
    unittest.main()
