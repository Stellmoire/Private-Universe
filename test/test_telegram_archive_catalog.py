"""Synthetic-only catalog preflight fixtures; no network or live acceptance."""
import base64
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from ops import offsite, telegram_archive as ta, telegram_archive_catalog as catalog
import test_telegram_archive as fixtures


class Catalog(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.Archive.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.Archive.tearDownClass()

    def setUp(self):
        f=self.fx=fixtures.Archive()
        f.setUp()
        self.addCleanup(f.doCleanups)
        self.receipt=f.archive()
        self.now=offsite.utc()+dt.timedelta(seconds=10)
        self.scope=f.t.scope
        with patch.object(offsite,"utc",return_value=self.now):
            new=offsite.signed_restore(f.export,f.ident,
                f.export/f.ident/"restore-receipt.json",f.signing_key)
        self.seed={"format":catalog.SEED_FORMAT,"id":f.ident,"scope":self.scope,
                   "index_sha256":self.receipt["index_sha256"],
                   "origin":"operator-attested-telegram-retrieval",
                   "retrieval_proof":base64.b64encode(new).decode()}
        # Both signed receipts here are synthetic fixtures. No actual
        # Telegram retrieval or independent live restore is claimed.
        self.proofs={}

    def plan(self,**kw):
        f=self.fx
        return catalog.plan(f.export,f.state,f.signers,offsite.json_bytes(self.seed),
            self.scope,self.proofs.get,now=self.now,**kw)

    def write(self,path,value):
        self.fx.write(path,offsite.json_bytes(value))

    def candidate(self):
        f=self.fx
        p=f.source/"recovery.cms"
        subprocess.run(["openssl","cms","-encrypt","-binary","-aes-256-cbc",
            "-in",str(f.cert.parent/"plain"),"-outform","DER","-recip",str(f.cert),
            "-out",str(p)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        p.chmod(0o600)
        evidence=dict(f.e,encrypted_sha256=offsite.sha(p))
        self.write(f.source/"backup-evidence.json",evidence)
        when=self.now-dt.timedelta(seconds=2)
        with patch.object(offsite,"utc",return_value=self.now),patch.object(offsite,"RESERVE",0):
            ident=offsite.publish(f.source,f.export,os.getgid(),
                       captured_at=when.strftime("%Y-%m-%dT%H:%M:%SZ"),uid=f.uid)
        root=f.export/ident
        root.chmod(0o700)
        for file in root.iterdir():file.chmod(0o600)
        r=root/"restore-receipt.json"
        self.write(r,{**{k:evidence[k] for k in offsite.BOUND},
                      "independent_restore":"operator-verified-pass"})
        with patch.object(offsite,"utc",return_value=self.now):
            proof=offsite.signed_restore(f.export,ident,r,f.signing_key)
        return ident,proof

    def test_seed_valid_idle_and_read_only(self):
        f=self.fx
        before={str(p.relative_to(f.state)):p.read_bytes() for p in f.state.rglob("*") if p.is_file()}
        self.assertEqual(self.plan()["reason"],"NO_NEW_SNAPSHOT")
        after={str(p.relative_to(f.state)):p.read_bytes() for p in f.state.rglob("*") if p.is_file()}
        self.assertEqual(before,after)

    def test_prior_proof_replay_holds(self):
        self.seed["retrieval_proof"]=base64.b64encode(self.fx.proof).decode()
        with self.assertRaisesRegex(ValueError,"Replayed"):
            self.plan()

    def test_seed_wrong_index_and_invalid_signature(self):
        self.seed["index_sha256"]="0"*64
        with self.assertRaisesRegex(ValueError,"Seed index"):
            self.plan()
        self.seed["index_sha256"]=self.receipt["index_sha256"]
        self.seed["retrieval_proof"]=base64.b64encode(b"{}").decode()
        with self.assertRaises(ValueError):
            self.plan()

    def test_candidate_wait_then_ready_and_bad_signature(self):
        ident,proof=self.candidate()
        self.assertEqual(self.plan(),{"status":"IDLE","reason":"INDEPENDENT_PROOF_PENDING","id":ident})
        self.proofs[ident]=b"{}"
        with self.assertRaises(ValueError):
            self.plan()
        self.proofs[ident]=proof
        self.assertEqual(self.plan(),{"status":"READY","reason":"SIGNED_CANDIDATE","id":ident})

    def test_ambiguous_journal_blocks(self):
        ident,_=self.candidate()
        folder=self.fx.state/ident
        folder.mkdir(mode=0o700)
        self.write(folder/"state.json",{"id":ident,"scope":self.scope,
                  "parts":[],"phase":"SEND_INTENT","pending":{"number":1}})
        self.assertEqual(self.plan()["reason"],"UNRECONCILED_SEND")

    def test_tampered_receipt_and_source_cipher(self):
        f=self.fx
        p=f.state/f.ident/"receipt.json"
        wrong=dict(self.receipt,index_sha256="0"*64)
        self.write(p,wrong)
        with self.assertRaisesRegex(ValueError,"receipt mismatch"):
            self.plan()
        self.write(p,self.receipt)
        f.write(f.export/f.ident/"recovery.cms",b"x"+f.cipher[1:])
        with self.assertRaisesRegex(ValueError,"Published archive mismatch"):
            self.plan()

    def test_missing_source_unknown_entry_and_budget(self):
        with self.assertRaisesRegex(ValueError,"byte budget"):
            self.plan(verify_bytes=1)
        f=self.fx
        (f.state/"unknown").mkdir(mode=0o700)
        with self.assertRaisesRegex(ValueError,"Unknown or unfinished"):
            self.plan()
        (f.state/"unknown").rmdir()
        (f.export/f.ident).rename(f.source/"retained-fixture")
        with self.assertRaisesRegex(ValueError,"source retention boundary"):
            self.plan()

    def test_missing_lock_fails_without_creating(self):
        lock=self.fx.state/".telegram-archive.lock"
        lock.unlink()
        with self.assertRaises(FileNotFoundError):
            self.plan()
        self.assertFalse(lock.exists())


if __name__=="__main__":
    unittest.main()
