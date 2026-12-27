"""Synthetic fixtures only, never actual credentials or Telegram calls."""
import datetime as dt
import os
import unittest
from unittest.mock import Mock

from ops import offsite, telegram_archive as ta, telegram_archive_catalog as catalog
from ops import telegram_archive_recurring as worker
import test_telegram_archive_catalog as fixtures


class Recurring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.Catalog.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.Catalog.tearDownClass()

    def setUp(self):
        f=self.f=fixtures.Catalog()
        f.setUp()
        self.addCleanup(f.doCleanups)
        x=f.fx
        self.raw=offsite.json_bytes({
            "source_root":str(x.export),"state_root":str(x.state),
            "signers":str(x.signers),"seed_acceptance":str(x.source/"seed"),
            "proof_root":str(x.export),"proof_mode":"local",
            "proof_user":"fixture","scope":f.scope,
            "token_file":str(x.source/"never-read-token"),
            "activation_file":str(x.source/"activation")})
        self.c=catalog.settings(self.raw,extra_paths=("token_file","activation_file"))
        self.seed=offsite.json_bytes(f.seed)
        fmt=lambda v:v.strftime("%Y-%m-%dT%H:%M:%SZ")
        self.grant={"format":worker.FORMAT,"scope":f.scope,
            "config_sha256":ta.digest(self.raw),"seed_sha256":ta.digest(self.seed),
            "accepted_seed":x.ident,"not_before":fmt(f.now-dt.timedelta(seconds=5)),
            "expires_at":fmt(f.now+dt.timedelta(days=1))}
        self.factory=Mock(return_value=x.t)
        self.initial_sends=len(x.t.sends)

    def run_pass(self,**kw):
        return worker.run_once(self.c,self.raw,self.seed,offsite.json_bytes(self.grant),
            self.f.proofs.get,self.factory,clock=lambda:self.f.now,**kw)

    def test_idle_without_transport(self):
        self.assertEqual(self.run_pass()["status"],"IDLE")
        self.factory.assert_not_called()

    def test_one_verified_send_then_idle(self):
        ident,proof=self.f.candidate()
        self.f.proofs[ident]=proof
        self.assertEqual(self.run_pass(),{"status":"ARCHIVED","reason":"REMOTE_BYTES_VERIFIED",
            "id":ident,"telegram_restore":"pending-independent-restore"})
        self.factory.assert_called_once()
        sends=len(self.f.fx.t.sends)
        self.assertGreater(sends,self.initial_sends)
        self.assertEqual(self.run_pass()["status"],"IDLE")
        self.assertEqual(len(self.f.fx.t.sends),sends)

    def test_missing_proof_waits(self):
        ident,_=self.f.candidate()
        self.assertEqual(self.run_pass()["id"],ident)
        self.factory.assert_not_called()

    def test_ambiguous_prior_send_holds(self):
        ident,proof=self.f.candidate()
        self.f.proofs[ident]=proof
        folder=self.f.fx.state/ident
        folder.mkdir(mode=0o700)
        self.f.write(folder/"state.json",{"id":ident,"scope":self.f.scope,
            "parts":[],"phase":"SEND_INTENT","pending":{"number":1}})
        self.assertEqual(self.run_pass()["reason"],"UNRECONCILED_SEND")
        self.factory.assert_not_called()

    def test_activation_exact_hashes_and_expiry(self):
        original=dict(self.grant)
        for key,value in (("config_sha256","0"*64),("seed_sha256","0"*64),
                          ("accepted_seed","snap-20260101T000000Z-"+"a"*12),
                          ("expires_at","2000-01-01T00:00:00Z"),
                          ("expires_at","2099-01-01T00:00:00Z"),
                          ("scope",{**self.f.scope,"thread":43})):
            self.grant={**original,key:value}
            with self.assertRaises(ValueError):
                self.run_pass()
        self.factory.assert_not_called()

    def test_changed_parsed_config_rejected(self):
        self.c["scope"]={**self.f.scope,"thread":43}
        with self.assertRaisesRegex(ValueError,"Parsed configuration"):
            self.run_pass()
        self.factory.assert_not_called()

    def test_exclusive_lock_held_during_transport(self):
        ident,proof=self.f.candidate()
        self.f.proofs[ident]=proof
        def factory():
            with self.assertRaises(BlockingIOError):
                with catalog.existing_lock(self.f.fx.state,os.getuid()):
                    self.fail("competing planner acquired lock")
            return self.f.fx.t
        self.factory.side_effect=factory
        self.assertEqual(self.run_pass()["status"],"ARCHIVED")

    def test_competing_lock_rejects_without_transport(self):
        with catalog.existing_lock(self.f.fx.state,os.getuid(),exclusive=True):
            with self.assertRaises(BlockingIOError):
                self.run_pass()
        self.factory.assert_not_called()

    def test_transport_scope_mismatch(self):
        ident,proof=self.f.candidate()
        self.f.proofs[ident]=proof
        self.factory.return_value=Mock(scope={**self.f.scope,"thread":43})
        with self.assertRaisesRegex(ValueError,"Transport scope changed"):
            self.run_pass()
        self.assertEqual(len(self.f.fx.t.sends),self.initial_sends)


if __name__=="__main__":
    unittest.main()
