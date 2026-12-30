"""Crash-only capture boundary, using neutral native and SQLite fixtures."""
import copy
import os
from pathlib import Path
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from ops import capture_host as c, offsite, restore_snapshot

class FailedTargetCapture(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.folder=self.root/"native"
        self.target={"Id":"a"*64,"Name":"/private-universe","Image":"sha256:"+"b"*64,
            "Config":{"User":"node","Labels":{"org.opencontainers.image.revision":"c"*40}},
            "HostConfig":{"ReadonlyRootfs":True,"Privileged":False,"AutoRemove":False,
                          "RestartPolicy":{"Name":"no","MaximumRetryCount":0}},
            "Mounts":[],"NetworkSettings":{"Networks":{}},
            "State":{"Running":False,"Restarting":False,"ExitCode":1,"OOMKilled":False,
                     "StartedAt":"fixture-start","FinishedAt":"fixture-finish"}}
        self.report={"target_container":self.target["Id"],"target_revision":"c"*40,
            "target_image":self.target["Image"],"target_runtime_sha256":c.runtime_sha(self.target)}
        self.m=SimpleNamespace(NAME="private-universe",running_apps=lambda:set(),
            rev=lambda x:x["Config"]["Labels"]["org.opencontainers.image.revision"],
            attest_failed_target_quiescent=Mock(side_effect=self.quiescence),
            snapshot_failed_target=Mock(side_effect=self.write_snapshot),
            snapshot=Mock(),resume_old=Mock())
        self.adapter=SimpleNamespace(m=self.m,capture_dependencies=Mock())
        self.attest=Mock(side_effect=lambda:copy.deepcopy(self.target))

    def quiescence(self,target):
        return {"container":target["Id"],"revision":self.m.rev(target),
                "runtime_sha256":c.runtime_sha(target),"postgres_writers_quiesced":True,
                "relay_writers_quiesced":True,"read_only":True}

    def write_snapshot(self,target,folder,stamp):
        self.assertEqual(target,self.target)
        folder.mkdir(mode=0o700)
        bundle=folder/"bundle-fixture";bundle.mkdir(mode=0o700)
        totals={"mediaCount":0,"mediaBytes":0,"metadataRows":1}
        (bundle/"manifest.json").write_bytes(offsite.json_bytes({
            "format":3,"workspaces":[{"fixture":True}],"totals":totals}))
        (bundle/"manifest.json").chmod(0o600)
        db=sqlite3.connect(folder/"relay.sqlite")
        try:
            db.execute("CREATE TABLE fixture(id INTEGER PRIMARY KEY)")
            db.execute("INSERT INTO fixture VALUES(1)")
            db.commit()
        finally:db.close()
        (folder/"relay.sqlite").chmod(0o600)
        return {"native_tree_sha256":restore_snapshot.tree(bundle),
                "relay_logical_sha256":restore_snapshot.relay_hash(folder/"relay.sqlite"),
                "workspaces":1,"totals":totals}

    def capture(self):
        return c.failed_target_snapshot(self.adapter,self.report,self.attest,
                                        self.folder,"fixture",uid=os.getuid())

    def test_exact_failed_runtime_and_actual_native_relay_evidence(self):
        result=self.capture()
        self.assertEqual(result["native_tree_sha256"],restore_snapshot.tree(self.folder/"bundle-fixture"))
        self.assertEqual(result["relay_logical_sha256"],restore_snapshot.relay_hash(self.folder/"relay.sqlite"))
        self.assertEqual(self.m.attest_failed_target_quiescent.call_count,2)
        self.m.snapshot.assert_not_called()
        self.m.resume_old.assert_not_called()
        self.assertEqual(self.target["State"]["ExitCode"],1)

    def test_missing_explicit_crash_capability_never_falls_back(self):
        self.m.snapshot_failed_target=None
        with self.assertRaises(ValueError):self.capture()
        self.m.snapshot.assert_not_called();self.assertFalse(self.folder.exists())

    def test_uncertain_writers_fail_before_copy(self):
        self.m.attest_failed_target_quiescent.side_effect=lambda t:{
            **self.quiescence(t),"relay_writers_quiesced":False}
        with self.assertRaises(ValueError):self.capture()
        self.m.snapshot_failed_target.assert_not_called()

    def test_target_running_oom_or_config_drift_fails(self):
        original=copy.deepcopy(self.target)
        for key,value in (("Running",True),("OOMKilled",True),("ExitCode",0)):
            self.target["State"][key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):self.capture()
            self.target=copy.deepcopy(original)
        self.target["HostConfig"]["Privileged"]=True
        with self.assertRaises(ValueError):self.capture()
        self.m.snapshot_failed_target.assert_not_called()

    def test_runtime_changes_during_copy_are_not_accepted(self):
        def changed(target,folder,stamp):
            result=self.write_snapshot(target,folder,stamp)
            self.target["State"]["StartedAt"]="unexpected"
            return result
        self.m.snapshot_failed_target.side_effect=changed
        with self.assertRaises(ValueError):self.capture()
        self.m.resume_old.assert_not_called()

    def test_actual_evidence_mismatch_is_not_accepted(self):
        def mismatch(target,folder,stamp):
            return {**self.write_snapshot(target,folder,stamp),"relay_logical_sha256":"0"*64}
        self.m.snapshot_failed_target.side_effect=mismatch
        with self.assertRaises(ValueError):self.capture()

    def test_unexpected_journal_sidecar_is_not_accepted(self):
        def sidecar(target,folder,stamp):
            result=self.write_snapshot(target,folder,stamp)
            (folder/"relay.sqlite-wal").touch()
            return result
        self.m.snapshot_failed_target.side_effect=sidecar
        with self.assertRaises(ValueError):self.capture()

if __name__=="__main__":
    unittest.main()
