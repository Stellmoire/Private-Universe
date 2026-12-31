"""Neutral saved archive fixtures: build IID must bind to actual verified content."""
import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

from ops import release_evidence as e


def digest(raw):
    return "sha256:"+hashlib.sha256(raw).hexdigest()


def encode(value):
    return json.dumps(value,sort_keys=True,separators=(",",":")).encode()


def add(t,name,raw):
    f=tarfile.TarInfo(name)
    f.size=len(raw); f.mode=0o644; f.uid=0; f.gid=0
    t.addfile(f,io.BytesIO(raw))


class BuildIdentity(unittest.TestCase):
    def fixture(self,root,oci):
        content=b"neutral overlay"
        layer=io.BytesIO()
        with tarfile.open(fileobj=layer,mode="w") as t:
            add(t,"app/server/neutral.mjs",content)
        layer=layer.getvalue()
        diff=digest(layer)
        config={"config":{"Labels":{"revision":"fixture"}},"architecture":"amd64","os":"linux",
                "rootfs":{"type":"layers","diff_ids":[diff]}}
        raw=encode(config); config_id=digest(raw)
        def descriptor(data,kind):
            return {"mediaType":kind,"digest":digest(data),"size":len(data)}
        cd=descriptor(raw,"application/vnd.oci.image.config.v1+json")
        ld=descriptor(layer,"application/vnd.oci.image.layer.v1.tar")
        md="application/vnd.oci.image.manifest.v1+json"
        manifest=encode({"schemaVersion":2,"mediaType":md,"config":cd,"layers":[ld]})
        selected=descriptor(manifest,md)
        def blob(d):return "blobs/sha256/"+d["digest"][7:]
        archive=root/"image.tar"
        with tarfile.open(archive,mode="w") as t:
            cn,ln=(blob(cd),blob(ld)) if oci else ("config.json","layer.tar")
            add(t,"manifest.json",encode([{"Config":cn,"Layers":[ln]}]))
            add(t,cn,raw);add(t,ln,layer)
            if oci:
                add(t,"index.json",encode({"schemaVersion":2,"manifests":[selected]}))
                add(t,blob(selected),manifest)
        info={"Id":selected["digest"] if oci else config_id,
              "Config":config["config"],"Architecture":"amd64","Os":"linux",
              "RootFS":{"Layers":[diff]}}
        if oci:
            # Deliberately misleading annotation must not establish identity.
            info["Descriptor"]={**selected,"annotations":{"config.digest":"sha256:"+"f"*64}}
        return archive,{"RootFS":{"Layers":[]}},info,{"app/server/neutral.mjs":digest(content)[7:]},config_id,diff

    def test_classic_and_oci_bind_iid_to_verified_archive(self):
        for oci in (False,True):
            with self.subTest(oci=oci),tempfile.TemporaryDirectory() as folder:
                archive,base,info,delta,config_id,diff=self.fixture(Path(folder),oci)
                for iid in (None,info["Id"],config_id):
                    self.assertEqual(e.verify_image_overlay(archive,base,info,delta,build_iid=iid),diff)
                for iid in ("sha256:"+"f"*64,"sha256:"+"0"*64,"invalid",diff):
                    with self.assertRaisesRegex(ValueError,"Build IID"):
                        e.verify_image_overlay(archive,base,info,delta,build_iid=iid)
                wrong={**info,"Id":"sha256:"+"f"*64}
                with self.assertRaises(ValueError):
                    e.verify_image_overlay(archive,base,wrong,delta,build_iid=config_id)

    def test_correct_iid_does_not_waive_overlay_validation(self):
        with tempfile.TemporaryDirectory() as folder:
            archive,base,info,delta,config_id,_=self.fixture(Path(folder),True)
            with self.assertRaisesRegex(ValueError,"Overlay file bytes"):
                e.verify_image_overlay(archive,base,info,{p:"0"*64 for p in delta},build_iid=config_id)
