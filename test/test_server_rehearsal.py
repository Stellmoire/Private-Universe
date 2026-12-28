"""Neutral handoff and evidence tests; no production archives or credentials."""
import base64
from contextlib import closing
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from ops import offsite, restore_snapshot, server_rehearsal as r


def write(path,raw):
    path.write_bytes(raw)
    path.chmod(0o600)


def describe(path):
    return {"bytes":path.stat().st_size,"sha256":offsite.sha(path)}


def native_bundle(root,version=2,extra=None):
    root.mkdir(mode=0o700)
    for name in ("canonical","personal","canonical/tables","canonical/media"):
        (root/name).mkdir(mode=0o700)
    scope=root/"canonical"
    table=scope/"tables"/"phones.jsonl"
    write(table,b'{"id":1,"name":"neutral"}\n')
    tables=[{"name":"phones","columns":["id","name"],"rows":1,**describe(table)}]
    if extra:
        p=scope/"tables"/(extra+".jsonl");write(p,b"")
        tables.append({"name":extra,"columns":["id"],"rows":0,**describe(p)})
    write(scope/"media"/"neutral.original",b"fixture-media")
    totals={"mediaCount":1,"mediaBytes":13,"metadataRows":1}
    manifest={"format":2,"personal":False,"tables":tables,
              "sequences":{"phones":{"lastValue":"2","isCalled":True}},**totals}
    write(scope/"manifest.json",offsite.json_bytes(manifest))
    m={"format":version,"canonical":{**totals,"manifest":describe(scope/"manifest.json")},
       "workspaces":[],"totals":totals}
    if version==3:
        write(root/"migration-history.json",offsite.json_bytes({"neutral_fixture":True}))
        m["migrationHistory"]=describe(root/"migration-history.json")
    write(root/"manifest.json",offsite.json_bytes(m))
    return m


class Handoff(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.handoff=self.root/"handoff";self.handoff.mkdir(mode=0o700)
        native=self.handoff/"native";native.mkdir(mode=0o700)
        self.bundle=native/"bundle-Neutral"
        m=native_bundle(self.bundle)
        relay=native/"relay.sqlite"
        with closing(sqlite3.connect(relay)) as db, db:
            db.execute("CREATE TABLE fixture (id INTEGER PRIMARY KEY)")
            db.execute("INSERT INTO fixture VALUES (1)")
        relay.chmod(0o600)
        self.key=self.root/"fixture-signing"
        subprocess.run(["ssh-keygen","-q","-t","ed25519","-N","","-f",str(self.key)],check=True)
        self.signers=self.root/"signers"
        write(self.signers,("velour-recovery "+self.key.with_suffix(".pub").read_text()).encode())
        self.now=offsite.utc().replace(microsecond=0)
        self.ident="snap-"+self.now.strftime("%Y%m%dT%H%M%SZ")+"-"+"a"*12
        self.e={"revision":"b"*40,"old_id":"c"*64,"encrypted_sha256":"a"*64,
            "native_tree_sha256":restore_snapshot.tree(self.bundle),
            "relay_logical_sha256":restore_snapshot.relay_hash(relay),
            "workspaces":0,"totals":m["totals"]}
        eraw=offsite.json_bytes(self.e)
        write(self.handoff/"backup-evidence.json",eraw)
        self.mraw=offsite.json_bytes({"id":self.ident,"archive_bytes":1,
            "archive_sha256":"a"*64,"evidence_sha256":hashlib.sha256(eraw).hexdigest()})
        write(self.handoff/"manifest.json",self.mraw)
        self.receipt={"id":self.ident,"manifest_sha256":hashlib.sha256(self.mraw).hexdigest(),
            "verified_at":self.now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "restore":{**{k:self.e[k] for k in offsite.BOUND},
                       "independent_restore":"operator-verified-pass"}}
        self.sign()

    def sign(self,namespace="velour-offsite-v1"):
        payload=offsite.json_bytes(self.receipt)
        sig=subprocess.check_output(["ssh-keygen","-Y","sign","-f",str(self.key),
            "-n",namespace],input=payload,stderr=subprocess.DEVNULL,timeout=10)
        write(self.handoff/"signed-restore.json",offsite.json_bytes({
            "payload":base64.b64encode(payload).decode(),"signature":base64.b64encode(sig).decode()}))

    def verify(self,now=None):
        # Only the filesystem trust check is substituted for this temporary
        # fixture key. Real SSH signature verification is exercised.
        with patch.object(r,"public_signers",side_effect=lambda p,uid=0:self.assertEqual(p,self.signers)):
            return r.verify_handoff(self.handoff,self.signers,now=now or self.now)

    def test_detached_signed_handoff_without_ciphertext(self):
        e,ident,bundle,total=self.verify()
        self.assertEqual((e,ident,bundle),(self.e,self.ident,self.bundle))
        self.assertGreater(total,0)
        self.assertFalse((self.handoff/"recovery.cms").exists())
        with self.assertRaises(ValueError):
            r.public_signers(self.signers)

    def test_reject_bad_signature_namespace_and_age(self):
        self.sign("velour-server-rehearsal-v1")
        with self.assertRaises(ValueError):self.verify()
        self.sign()
        with self.assertRaises(ValueError):self.verify(self.now+dt.timedelta(days=2))
        self.receipt["restore"]["revision"]="d"*40;self.sign()
        with self.assertRaises(ValueError):self.verify()

    def test_reject_native_and_relay_drift(self):
        p=self.bundle/"canonical/tables/phones.jsonl"
        raw=p.read_bytes();write(p,b"changed")
        with self.assertRaises(ValueError):self.verify()
        write(p,raw)
        with closing(sqlite3.connect(self.handoff/"native/relay.sqlite")) as db, db:
            db.execute("INSERT INTO fixture VALUES (2)")
        with self.assertRaises(ValueError):self.verify()

    def test_reject_symlink_hardlink_or_extra_file(self):
        native=self.handoff/"native"
        f=native/"unexpected";f.symlink_to(self.bundle/"manifest.json")
        with self.assertRaises(ValueError):self.verify()
        f.unlink();os.link(self.bundle/"manifest.json",f)
        with self.assertRaises(ValueError):self.verify()
        f.unlink();write(self.handoff/"recovery.cms",b"must never read")
        with self.assertRaises(ValueError):self.verify()

    def test_existing_stopped_restore_handoff_only_reads_metadata_and_native_tree(self):
        snap=self.root/self.ident
        self.handoff.rename(snap)
        work=self.root/"r-Neutral"
        work.mkdir(mode=0o700)
        native=work/"raw"
        (snap/"native").rename(native)
        # Opaque dummy file is intentionally unreadable and never accessed.
        write(snap/"recovery.cms",b"not a real archive")
        (snap/"recovery.cms").chmod(0)
        with patch.object(r,"public_signers",side_effect=lambda p,uid=0:self.assertEqual(p,self.signers)):
            e,ident,bundle,total=r.verify_handoff(snap,self.signers,native_root=native,now=self.now)
            self.assertEqual((e,ident,bundle),(self.e,self.ident,native/self.bundle.name))
            (work/"pg").mkdir(mode=0o700);write(work/"pg/postmaster.pid",b"synthetic active marker")
            with self.assertRaises(ValueError):
                r.verify_handoff(snap,self.signers,native_root=native,now=self.now)

    def test_protected_request_rejects_unknown_fields_and_relative_paths(self):
        value={"format":1,"target":"a"*40,**{k:"/fixture/"+k for k in r.REQUEST_PATHS},
               **{k:None for k in r.OPTIONAL_PATHS}}
        self.assertEqual(r.request(offsite.json_bytes(value))["target"],"a"*40)
        for changes in ({"node":"node"},{"work_root":"/a/../b"},{"work_root":"/a space"},
                        {"key":"/fixture/secret"},{"image_artifact":"/fixture/image"},
                        {"target":"main"},{"format":True}):
            with self.subTest(changes=changes),self.assertRaises(ValueError):
                r.request(offsite.json_bytes({**value,**changes}))

    def test_compare_existing_rows_media_and_sequences(self):
        after=self.root/"after"
        native_bundle(after,3,"ai_access_policy_versions")
        self.assertEqual(r.compare_exports(self.bundle,after),
                         {"tables":1,"media_objects":1,"sequences_preserved":True})
        p=after/"canonical/tables/phones.jsonl";raw=p.read_bytes();write(p,b"changed")
        with self.assertRaises(ValueError):r.compare_exports(self.bundle,after)
        write(p,raw)
        p=after/"canonical/media/neutral.original";raw=p.read_bytes();write(p,b"changed")
        with self.assertRaises(ValueError):r.compare_exports(self.bundle,after)
        write(p,raw)
        sm=after/"canonical/manifest.json";v=json.loads(sm.read_bytes())
        v["sequences"]["phones"]["lastValue"]="99";write(sm,offsite.json_bytes(v))
        root=after/"manifest.json";v=json.loads(root.read_bytes());v["canonical"]["manifest"]=describe(sm)
        write(root,offsite.json_bytes(v))
        with self.assertRaises(ValueError):r.compare_exports(self.bundle,after)

    def test_reject_unexpected_new_table(self):
        after=self.root/"after";native_bundle(after,3,"unexpected")
        with self.assertRaises(ValueError):r.compare_exports(self.bundle,after)


class Layer(unittest.TestCase):
    def archive(self,root,*,extra=False,symlink=False,mode=0o644):
        content=b"neutral overlay"
        layer=io.BytesIO()
        with tarfile.open(fileobj=layer,mode="w") as t:
            for name in ("app","app/server"):
                entry=tarfile.TarInfo(name);entry.type=tarfile.DIRTYPE;entry.mode=0o755;t.addfile(entry)
            entry=tarfile.TarInfo("app/server/new.mjs")
            entry.mode=mode
            if symlink:entry.type=tarfile.SYMTYPE;entry.linkname="elsewhere";t.addfile(entry)
            else:entry.size=len(content);t.addfile(entry,io.BytesIO(content))
            if extra:
                entry=tarfile.TarInfo("app/unreviewed");entry.size=1;t.addfile(entry,io.BytesIO(b"x"))
        raw=layer.getvalue()
        base={"RootFS":{"Layers":["sha256:"+"a"*64]}}
        layers=base["RootFS"]["Layers"]+["sha256:"+hashlib.sha256(raw).hexdigest()]
        config=offsite.json_bytes({"rootfs":{"diff_ids":layers}})
        image={"Id":"sha256:"+hashlib.sha256(config).hexdigest(),"RootFS":{"Layers":layers}}
        manifest=offsite.json_bytes([{"Config":"config.json","Layers":["base.tar","top.tar"]}])
        path=root/"image.tar"
        with tarfile.open(path,"w") as t:
            for name,data in (("manifest.json",manifest),("config.json",config),("top.tar",raw)):
                entry=tarfile.TarInfo(name);entry.size=len(data);t.addfile(entry,io.BytesIO(data))
        return path,base,image,{"app/server/new.mjs":hashlib.sha256(content).hexdigest()}

    def test_exact_overlay_and_wrong_config_or_file(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)
            args=self.archive(root)
            self.assertEqual(r.verify_layer(*args),args[2]["RootFS"]["Layers"][-1])
            with self.assertRaises(ValueError):
                r.verify_layer(args[0],args[1],{**args[2],"Id":"sha256:"+"0"*64},args[3])
            for kw in ({"extra":True},{"symlink":True},{"mode":0o666}):
                with self.subTest(kw=kw),self.assertRaises(ValueError):
                    r.verify_layer(*self.archive(root,**kw))


if __name__=="__main__":
    unittest.main()
