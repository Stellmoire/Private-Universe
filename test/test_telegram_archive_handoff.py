"""Synthetic-only transport fixtures; no live SSH or restore execution."""
import io
import os
import unittest

from ops import telegram_handoff as h, offsite
import test_telegram_archive as fixtures


class Handoff(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.Archive.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.Archive.tearDownClass()

    def setUp(self):
        f=self.f=fixtures.Archive()
        f.setUp()
        self.addCleanup(f.doCleanups)
        self.r=f.archive()
        f.retrieve()
        self.export=f.source.parent/"handoff"
        self.recv=f.source.parent/"recv"
        for p in (self.export,self.recv):p.mkdir(mode=0o700)
        self.pin=(f.ident,self.r["index_sha256"],f.t.scope)

    def publish(self):
        f=self.f
        return h.publish(f.download,f.state,self.export,*self.pin,f.signers,
                         os.getgid(),uid=f.uid,reserve=0)

    def fetch(self,request,cap,out):
        i,d,s=self.pin
        return h.serve(self.export,request,out,ident=i,index_sha=d,scope=s,uid=self.f.uid)

    def pull(self,fetch=None):
        return h.pull(self.recv,*self.pin,self.f.signers,fetch or self.fetch,reserve=0)

    def test_roundtrip_new_tree(self):
        self.publish()
        p=self.pull()
        self.assertEqual((p/"recovery.cms").read_bytes(),self.f.cipher)
        self.assertEqual((p/"prior-signed-restore.json").read_bytes(),self.f.proof)
        self.assertEqual(set(x.name for x in p.iterdir()),set(h.FILES))
        self.assertFalse((p/"restore-receipt.json").exists())
        with self.assertRaises(ValueError):self.pull()
        with self.assertRaises(ValueError):self.publish()

    def test_scope_and_request_are_exact(self):
        self.publish()
        i,d,s=self.pin
        for req in ("list","get "+i+" recovery.cms",
                    "telegram-get "+i+" "+d+" ../token",
                    "telegram-get "+i+" "+d+" token",
                    "telegram-get "+i+" "+"0"*64+" recovery.cms",
                    "telegram-get snap-20260101T000000Z-"+"a"*12+" "+d+" recovery.cms",
                    "telegram-get "+i+" "+d+" recovery.cms extra"):
            with self.assertRaises(ValueError):self.fetch(req,100,io.BytesIO())
        with self.assertRaises(ValueError):
            h.serve(self.export,"telegram-get "+i+" "+d+" index.json",io.BytesIO(),
                    ident=i,index_sha=d,scope={**s,"thread":43},uid=self.f.uid)

    def test_corrupted_transfer_holds(self):
        self.publish()
        def bad(req,cap,out):
            if req.endswith("recovery.cms"):
                out.write(b"x"+self.f.cipher[1:])
            else:self.fetch(req,cap,out)
        with self.assertRaises(ValueError):self.pull(bad)
        self.assertFalse((self.recv/self.f.ident).exists())
        self.assertTrue((self.export/self.f.ident/"recovery.cms").exists())

    def test_missing_retrieval_cannot_use_original(self):
        p=self.f.download/self.f.ident/"prior-signed-restore.json"
        p.unlink()
        with self.assertRaises((ValueError,FileNotFoundError)):self.publish()
        self.assertFalse((self.export/self.f.ident).exists())

    def test_tampered_index_and_incomplete_send(self):
        p=self.f.state/self.f.ident/"index.json"
        raw=p.read_bytes()
        self.f.write(p,b"{}")
        with self.assertRaises(ValueError):self.publish()
        self.f.write(p,raw)
        j=self.f.state_json()
        j["phase"]="SEND_INTENT"
        self.f.write(self.f.state/self.f.ident/"state.json",offsite.json_bytes(j))
        with self.assertRaises(ValueError):self.publish()

    def test_overlapping_export_and_missing_proof(self):
        with self.assertRaises(ValueError):
            h.publish(self.f.download,self.f.state,self.f.download,*self.pin,
                      self.f.signers,os.getgid(),uid=self.f.uid,reserve=0)
        self.publish()
        (self.export/self.f.ident/"prior-signed-restore.json").unlink()
        with self.assertRaises(FileNotFoundError):self.pull()
        self.assertFalse((self.recv/self.f.ident).exists())

    def test_symlink_rejected(self):
        self.publish()
        p=self.export/self.f.ident/"recovery.cms"
        p.unlink()
        p.symlink_to(self.f.export/self.f.ident/"recovery.cms")
        with self.assertRaises(OSError):self.pull()


if __name__=="__main__":
    unittest.main()
