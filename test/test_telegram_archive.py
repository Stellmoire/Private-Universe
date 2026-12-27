"""Synthetic fixtures only, including real fixture CMS and SSH signatures."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from ops import offsite, telegram_archive as ta


class FakeTelegram:
    scope = {"bot":12345,"chat":-10012345,"thread":42}

    def __init__(self):
        self.items = {}
        self.sends = []
        self.downloads = []
        self.verified = 0
        self.fail_send = None
        self.corrupt = None

    def verify_identity(self):
        self.verified += 1

    def send(self,name,data,caption):
        i = len(self.sends)+1
        ref = {"message":i,"file_id":"fixture_"+str(i),"size":len(data)}
        self.sends.append((name,caption,ref))
        self.items[ref["file_id"]] = data
        if self.fail_send == i:
            raise TimeoutError("fixture lost accepted response")
        return ref

    def download(self,ref):
        self.downloads.append(ref["file_id"])
        data = self.items[ref["file_id"]]
        if self.corrupt == ref["file_id"]:
            return b"x"+data[1:]
        return data


class Archive(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = tempfile.TemporaryDirectory()
        p = Path(cls.fixture.name)
        cls.cert, cls.key = p/"cert", p/"cert-secret"
        def run(*a):
            subprocess.run(a,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        run("openssl","req","-x509","-newkey","rsa:2048","-nodes","-subj","/CN=synthetic-fixture",
            "-days","1","-keyout",str(cls.key),"-out",str(cls.cert))
        (p/"plain").write_bytes(b"synthetic backup\n"*100)
        run("openssl","cms","-encrypt","-binary","-aes-256-cbc","-in",str(p/"plain"),
            "-outform","DER","-recip",str(cls.cert),"-out",str(p/"cipher"))
        cls.cipher = (p/"cipher").read_bytes()
        cls.signing_key = p/"fixture-signing"
        run("ssh-keygen","-q","-t","ed25519","-N","","-f",str(cls.signing_key))
        cls.signers = p/"signers"
        cls.signers.write_text("velour-recovery "+cls.signing_key.with_suffix(".pub").read_text())

    @classmethod
    def tearDownClass(cls):
        cls.fixture.cleanup()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        p = Path(tmp.name)
        self.source,self.export,self.state,self.download = [p/x for x in ("source","export","state","download")]
        for d in (self.source,self.export,self.state,self.download):
            d.mkdir(mode=0o700)
        self.uid = os.getuid()
        self.e = {"revision":"a"*40,"old_id":"b"*64,"encrypted_sha256":ta.digest(self.cipher),
                  "native_tree_sha256":"c"*64,"relay_logical_sha256":"d"*64,
                  "workspaces":1,"totals":{"mediaCount":0,"mediaBytes":0,"metadataRows":1}}
        self.write(self.source/"recovery.cms",self.cipher)
        self.write(self.source/"backup-evidence.json",offsite.json_bytes(self.e))
        with patch.object(offsite,"RESERVE",0):
            self.ident = offsite.publish(self.source,self.export,os.getgid(),
                captured_at=offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),uid=self.uid)
        # Simulate the recovery host's owner-private pulled snapshot.
        (self.export/self.ident).chmod(0o700)
        for f in (self.export/self.ident).iterdir():
            f.chmod(0o600)
        receipt = self.export/self.ident/"restore-receipt.json"
        # This is explicitly synthetic signed evidence, not a live restore.
        self.write(receipt,offsite.json_bytes({**{k:self.e[k] for k in offsite.BOUND},
                   "independent_restore":"operator-verified-pass"}))
        self.proof = offsite.signed_restore(self.export,self.ident,receipt,self.signing_key)
        self.t = FakeTelegram()
        p = patch.object(ta,"PART_BYTES",512)
        p.start()
        self.addCleanup(p.stop)

    def write(self,path,raw):
        path.write_bytes(raw)
        path.chmod(0o600)

    def archive(self,proof=None):
        return ta.archive(self.export,self.state,self.ident,
                          self.proof if proof is None else proof,self.signers,self.t)

    def index(self):
        return (self.state/self.ident/"index.json").read_bytes()

    def retrieve(self,raw=None,sha=None):
        raw = self.index() if raw is None else raw
        return ta.retrieve(self.download,self.ident,raw,ta.digest(raw) if sha is None else sha,
                           self.signers,self.t,reserve=0)

    def state_json(self):
        return json.loads((self.state/self.ident/"state.json").read_bytes())

    def test_roundtrip_exact_encrypted_bytes_and_original_proof(self):
        result = self.archive()
        self.assertEqual(result["remote_archive"],"byte-verified")
        self.assertEqual(result["telegram_restore"],"pending-independent-restore")
        self.assertGreater(len(self.t.sends),2)
        self.assertTrue(self.t.sends[-1][0].endswith(".index.json"))
        self.assertEqual(self.t.downloads,[x[2]["file_id"] for x in self.t.sends])
        self.assertEqual(result["index_sha256"],ta.digest(self.index()))
        self.assertEqual(self.state_json()["phase"],"VERIFIED")
        restored = self.retrieve()
        self.assertEqual((restored/"recovery.cms").read_bytes(),self.cipher)
        self.assertEqual((restored/"prior-signed-restore.json").read_bytes(),self.proof)
        self.assertFalse((restored/"restore-receipt.json").exists())
        self.assertEqual((self.export/self.ident/"recovery.cms").read_bytes(),self.cipher)
        with self.assertRaises(FileExistsError):
            self.archive()
        self.assertEqual(len(self.t.sends),len(self.t.items))
        with self.assertRaises(ValueError):
            self.retrieve()

    def test_invalid_prior_signature_no_send(self):
        proof = json.loads(self.proof)
        proof["signature"] = "AAAA"
        with self.assertRaises(ValueError):
            self.archive(offsite.json_bytes(proof))
        self.assertEqual(self.t.sends,[])
        self.assertFalse((self.state/self.ident).exists())

    def test_accepted_but_lost_response_never_retried(self):
        self.t.fail_send = 2
        with self.assertRaises(TimeoutError):
            self.archive()
        state = self.state_json()
        self.assertEqual(state["phase"],"SEND_INTENT")
        self.assertEqual(state["pending"]["number"],2)
        self.assertEqual(len(state["parts"]),1)
        self.assertEqual(len(self.t.sends),2)
        with self.assertRaises(FileExistsError):
            self.archive()
        self.assertEqual(len(self.t.sends),2)
        self.assertFalse((self.state/self.ident/"receipt.json").exists())
        self.assertEqual((self.export/self.ident/"recovery.cms").read_bytes(),self.cipher)

    def test_corrupt_readback_holds_before_index(self):
        self.t.corrupt = "fixture_1"
        with self.assertRaisesRegex(ValueError,"part digest"):
            self.archive()
        self.assertEqual(self.state_json()["phase"],"PART_ACCEPTED")
        self.assertEqual(len(self.t.sends),1)
        self.assertFalse((self.state/self.ident/"receipt.json").exists())

    def test_wrong_index_hash_scope_order_and_duplicate_receipts(self):
        self.archive()
        n = len(self.t.downloads)
        with self.assertRaisesRegex(ValueError,"Untrusted index"):
            self.retrieve(sha="0"*64)
        for modify in (
            lambda x:x["scope"].update(thread=43),
            lambda x:x["parts"].reverse(),
            lambda x:x["parts"][1]["ref"].update(message=x["parts"][0]["ref"]["message"]),
            lambda x:x["parts"].pop(),
            lambda x:x["parts"][0]["ref"].update(size=9999999),
            lambda x:x.update(id="snap-20000101T000000Z-"+"0"*12),
        ):
            index = json.loads(self.index())
            modify(index)
            with self.assertRaises(ValueError):
                self.retrieve(offsite.json_bytes(index))
        self.assertEqual(len(self.t.downloads),n)
        self.assertFalse((self.download/self.ident).exists())

    def test_retrieval_corruption_no_published_destination(self):
        self.archive()
        self.t.corrupt = "fixture_2"
        with self.assertRaisesRegex(ValueError,"Downloaded part mismatch"):
            self.retrieve()
        self.assertFalse((self.download/self.ident).exists())
        self.assertEqual((self.export/self.ident/"recovery.cms").read_bytes(),self.cipher)


class Transport(unittest.TestCase):
    def setUp(self):
        self.scope = {"bot":12345,"chat":-10012345,"thread":42}
        self.t = ta.CloudTelegram("12345:"+"f"*35,self.scope)
        self.raw = b"fixture"
        self.ref = {"message":4,"file_id":"fixture_file","size":len(self.raw)}

    def test_private_forum_and_exact_bot(self):
        me = {"id":12345,"is_bot":True}
        chat = {"id":-10012345,"type":"supergroup","is_forum":True}
        with patch.object(self.t,"_api",side_effect=[me,chat]):
            self.t.verify_identity()
        for bad in (dict(chat,username="public_fixture"),dict(chat,is_forum=False),dict(chat,id=-1)):
            with patch.object(self.t,"_api",side_effect=[me,bad]):
                with self.assertRaises(ValueError):
                    self.t.verify_identity()
        with patch.object(self.t,"_api",return_value=dict(me,id=12346)):
            with self.assertRaises(ValueError):
                self.t.verify_identity()

    def test_send_scope_and_no_retries(self):
        response = {"message_id":4,"message_thread_id":42,"chat":{"id":-10012345},
                    "document":{"file_name":"fixture.cms","file_id":"fixture_file","file_size":len(self.raw)}}
        with patch.object(self.t,"_api",return_value=response) as api,patch.object(ta.time,"sleep"):
            self.assertEqual(self.t.send("fixture.cms",self.raw,"fixture"),self.ref)
            self.assertEqual(api.call_count,1)
            body = api.call_args.args[1]
            self.assertIn(b'name="message_thread_id"\r\n\r\n42',body)
        for bad in (dict(response,message_thread_id=43),dict(response,chat={"id":-1})):
            with patch.object(self.t,"_api",return_value=bad) as api,patch.object(ta.time,"sleep"):
                with self.assertRaises(ValueError):
                    self.t.send("fixture.cms",self.raw,"fixture")
                self.assertEqual(api.call_count,1)
        with patch.object(self.t,"_api",side_effect=TimeoutError) as api,patch.object(ta.time,"sleep"):
            with self.assertRaises(TimeoutError):
                self.t.send("fixture.cms",self.raw,"fixture")
            self.assertEqual(api.call_count,1)

    def test_download_path_not_url_or_traversal(self):
        for path in ("../secret","documents/../../secret","https://example.invalid/path",
                     "documents/a?token=x","/documents/a","documents/%2e%2e"):
            with patch.object(self.t,"_api",return_value={"file_path":path,"file_size":len(self.raw)}), \
                 patch.object(self.t,"_request") as req:
                with self.assertRaises(ValueError):
                    self.t.download(self.ref)
                req.assert_not_called()
        with patch.object(self.t,"_api",return_value={"file_path":"documents/file.bin","file_size":len(self.raw)}), \
             patch.object(self.t,"_request",return_value=self.raw) as req:
            self.assertEqual(self.t.download(self.ref),self.raw)
            self.assertEqual(req.call_args.args[0],"GET")
            self.assertEqual(req.call_args.kwargs["exact"],len(self.raw))

    def test_transport_redacts_untrusted_error(self):
        with patch.object(self.t,"_connection",side_effect=OSError("private fixture")):
            with self.assertRaisesRegex(ValueError,"TELEGRAM_REQUEST_HOLD"):
                self.t._request("GET","/fixture",None,{},10)
        class Broken:
            def request(self,*a,**k):
                raise OSError("private fixture")
            def close(self):
                pass
        with patch.object(self.t,"_connection",return_value=Broken()):
            with self.assertRaisesRegex(ValueError,"TELEGRAM_REQUEST_HOLD") as err:
                self.t._request("GET","/fixture",None,{},10)
            self.assertNotIn("private fixture",str(err.exception))


if __name__ == "__main__":
    unittest.main()
