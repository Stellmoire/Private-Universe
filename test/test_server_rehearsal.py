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
import shutil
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


class NoopExercise(unittest.TestCase):
    def test_exact_paired_noop_and_old_readback_no_migration_dispatch(self):
        plan={"format":1,"operation":"check","decision":"no-op",
              "expectedStateSha256":"a"*64,"schemaContractSha256":"b"*64,
              "evidenceSha256":"c"*64,"pending":[],"reconciliation":[],
              "writeAuthorized":False,"deployAuthorized":False}
        catalog=[{"id":"0001-fixture","checksum":"d"*64,"kind":"baseline",
                  "scope":"database","before":None,"after":"b"*64}]
        for fault in ("none","readback","paired","editorial","editorial-missing"):
            with self.subTest(fault=fault), tempfile.TemporaryDirectory() as folder:
                root=Path(folder);events=[];written=False;exported=[]
                old=root/"old";new=root/"new"
                def run(src,args,extra,expect):
                    nonlocal written
                    self.assertEqual(expect,0)
                    if args[0]=="server/postgres-import.mjs":
                        events.append(("import",src));return b""
                    if args[0]=="server/postgres-backup.mjs":
                        exported.append(Path(extra["BACKUP_DIR"]))
                        return b""
                    if args[0]=="server/postgres-migration-plan-cli.mjs":
                        value=({**plan,"evidenceSha256":"f"*64} if
                            fault=="paired" and src==old else
                            {**plan,"expectedStateSha256":"e"*64} if written else plan)
                        return offsite.json_bytes(value)
                    if args[-1]==r.server_host.CATALOG_PROGRAM:
                        return offsite.json_bytes(catalog)
                    self.assertEqual(args[2],r.RUNTIME_PROGRAM,"No migration program may run")
                    mode=args[-1] if args[-1] in ("personal-acl","personal-readback",
                        "editorial-fixture-write","editorial-fixture-legacy","editorial-fixture-readback") else "baseline"
                    events.append((mode,src))
                    if mode=="personal-acl":written=True
                    return offsite.json_bytes({"health":True,"aiOff":True,"anonymousDenied":True,
                        "canonicalRoleGate":True,"currentRoleRevocation":True,
                        "restrictedAlbumChecked":True,"personalWorkspaceChecked":mode.startswith("personal-"),
                        **({"neutralEditorial":mode} if mode.startswith("editorial-") and fault!="editorial-missing" else {}),
                        **({"personalReadback":fault!="readback"} if mode=="personal-readback" else {}),
                        "layout":{"workspaces":2 if written else 0}})
                with patch.object(r.restore_snapshot,"one_bundle",side_effect=lambda p:p), \
                     patch.object(r.restore_snapshot,"verify_tree"), \
                     patch.object(r.restore_snapshot,"verify_media"), \
                     patch.object(r.restore_snapshot,"relay_hash",return_value="relay"), \
                     patch.object(r.restore_snapshot,"tree",return_value="tree"), \
                     patch.object(r,"compare_exports",return_value={"tables":1,"media_objects":0,"sequences_preserved":True}), \
                     patch.object(r,"verify_personal_probe_preservation") as preserve:
                    kwargs=dict(old=old,target=new,run_node=run,bundle=root/"bundle",media=root/"media",
                                relay=root/"relay",evidence={"relay_logical_sha256":"relay"},work=root,
                                neutral_editorial_fixture=fault.startswith("editorial"))
                    if fault not in ("none","editorial"):
                        with self.assertRaises(ValueError):r.exercise(**kwargs)
                        continue
                    report=r.exercise(**kwargs)
                    self.assertEqual((report["applied"],report["reconciled"]),(0,0))
                    self.assertTrue(report["old_runtime_postwrite_readback"])
                    self.assertFalse(report["release_specific_postwrite_authorization_verified"])
                    expected=[("import",old),("baseline",old),("baseline",new),
                        ("personal-acl",new),("personal-readback",old),("personal-readback",new)]
                    if fault=="editorial":
                        expected += [("editorial-fixture-write",new),("editorial-fixture-legacy",old),
                                     ("editorial-fixture-readback",new)]
                        self.assertEqual(report["neutral_editorial_postwrite_probe"],
                            "target-publish-legacy-exposure-target-reopen")
                        self.assertIs(report["neutral_editorial_native_parity"],True)
                    else:self.assertNotIn("neutral_editorial_postwrite_probe",report)
                    self.assertEqual(events,expected)
                    preserve.assert_called_once()
                    self.assertEqual(len(exported),6 if fault=="editorial" else 5)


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
        self.assertIs(r.request(offsite.json_bytes(value))["neutral_editorial_fixture"],False)
        self.assertIs(r.request(offsite.json_bytes({**value,"neutral_editorial_fixture":True}))["neutral_editorial_fixture"],True)
        with self.assertRaises(ValueError):
            r.request(offsite.json_bytes({**value,"neutral_editorial_fixture":"true"}))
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

    def test_personal_probe_preserves_old_scopes_and_history(self):
        before=self.root/"pre-acl";native_bundle(before,3)
        m=json.loads((before/"manifest.json").read_bytes())
        key="a"*64;scope=before/"personal"/key
        shutil.copytree(before/"canonical",scope)
        sm=json.loads((scope/"manifest.json").read_bytes());sm["personal"]=True
        write(scope/"manifest.json",offsite.json_bytes(sm))
        m["workspaces"]=[{"key":key,**m["canonical"],"manifest":describe(scope/"manifest.json")}]
        m["totals"]={k:2*v for k,v in m["totals"].items()}
        history={"ledger":[],"attestation":{"schemaContractSha256":"a"*64}}
        write(before/"migration-history.json",offsite.json_bytes(history))
        m["migrationHistory"]=describe(before/"migration-history.json")
        write(before/"manifest.json",offsite.json_bytes(m))
        after=self.root/"post-acl";shutil.copytree(before,after)
        for k in sorted(r.PERSONAL_PROBE_KEYS):
            space=after/"personal"/k;space.mkdir(mode=0o700)
            manifest=space/"manifest.json"
            write(manifest,offsite.json_bytes({"neutral_fixture":True}))
            m["workspaces"].append({"key":k,"mediaCount":0,"mediaBytes":0,
                "metadataRows":1,"manifest":describe(manifest)})
        m["totals"]["metadataRows"]+=2
        write(after/"manifest.json",offsite.json_bytes(m))
        r.verify_personal_probe_preservation(before,after)
        table=after/"personal"/key/"tables"/"phones.jsonl";raw=table.read_bytes()
        write(table,b"changed")
        with self.assertRaises(ValueError):r.verify_personal_probe_preservation(before,after)
        write(table,raw)
        history["ledger"]=[{"fixture":"changed"}]
        write(after/"migration-history.json",offsite.json_bytes(history))
        with self.assertRaises(ValueError):r.verify_personal_probe_preservation(before,after)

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

    def oci_archive(self,root,*,fault=None):
        data=b"neutral overlay"
        tar=io.BytesIO()
        with tarfile.open(fileobj=tar,mode="w") as t:
            for name in ("app","app/server"):
                member=tarfile.TarInfo(name);member.type=tarfile.DIRTYPE;member.mode=0o755;t.addfile(member)
            member=tarfile.TarInfo("app/server/new.mjs");member.mode=0o644
            member.size=len(data);t.addfile(member,io.BytesIO(data))
        overlay=tar.getvalue()
        base_blob=b"neutral base descriptor fixture"
        def desc(raw,media):
            return {"digest":"sha256:"+hashlib.sha256(raw).hexdigest(),
                    "size":len(raw),"mediaType":media}
        def name(d):return "blobs/"+d["digest"].replace(":","/")
        layers=[desc(base_blob,"application/vnd.oci.image.layer.v1.tar"),
                desc(overlay,"application/vnd.oci.image.layer.v1.tar")]
        diff_ids=[x["digest"] for x in layers]
        config={"architecture":"amd64","os":"linux","config":{"User":"node"},
                "rootfs":{"type":"layers","diff_ids":diff_ids}}
        craw=offsite.json_bytes(config)
        cdesc=desc(craw,"application/vnd.oci.image.config.v1+json")
        mdoc={"schemaVersion":2,"mediaType":"application/vnd.oci.image.manifest.v1+json",
              "config":cdesc,"layers":layers}
        mraw=offsite.json_bytes(mdoc);mdesc=desc(mraw,mdoc["mediaType"])
        index=offsite.json_bytes({"schemaVersion":2,"manifests":[mdesc]})
        legacy={"Config":name(cdesc),"Layers":[name(x) for x in layers]}
        if fault=="mapping":legacy["Layers"].reverse()
        if fault=="index":index=offsite.json_bytes({"schemaVersion":2,"manifests":[{**mdesc,"digest":"sha256:"+"f"*64}]})
        entries=[("manifest.json",offsite.json_bytes([legacy])),
                 ("index.json",index),(name(mdesc),mraw),(name(cdesc),craw),
                 (name(layers[0]),base_blob),(name(layers[1]),overlay)]
        if fault in ("config","manifest","base","overlay"):
            pos={"manifest":2,"config":3,"base":4,"overlay":5}[fault]
            n,v=entries[pos];entries[pos]=(n,bytes([v[0]^1])+v[1:])
        if fault=="duplicate":entries.append(entries[-1])
        path=root/"oci-image.tar"
        with tarfile.open(path,"w") as t:
            for n,v in entries:
                member=tarfile.TarInfo(n);member.size=len(v);t.addfile(member,io.BytesIO(v))
        base={"RootFS":{"Layers":diff_ids[:-1]}}
        image={"Id":mdesc["digest"],"Descriptor":mdesc,"Config":config["config"],
               "Architecture":"amd64","Os":"linux","RootFS":{"Layers":diff_ids}}
        return path,base,image,{"app/server/new.mjs":hashlib.sha256(data).hexdigest()}

    def test_oci_manifest_id_is_not_config_id(self):
        with tempfile.TemporaryDirectory() as td:
            args=self.oci_archive(Path(td))
            self.assertEqual(r.verify_layer(*args),args[2]["RootFS"]["Layers"][-1])
            with self.assertRaises(ValueError):
                r.verify_layer(args[0],args[1],{**args[2],"Id":"sha256:"+"f"*64},args[3])
            with self.assertRaises(ValueError):
                r.verify_layer(args[0],args[1],{**args[2],"Config":{"User":"other"}},args[3])

    def test_oci_rejects_bad_digests_mappings_and_duplicate(self):
        with tempfile.TemporaryDirectory() as td:
            for fault in ("config","manifest","base","overlay","mapping","index","duplicate"):
                with self.subTest(fault=fault),self.assertRaises(ValueError):
                    r.verify_layer(*self.oci_archive(Path(td),fault=fault))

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


class ImageWorkerEnvironment(unittest.TestCase):
    def setUp(self):
        self.local={"PGHOST":"/fixture/socket","PGPORT":"56557","PGDATABASE":"velour",
                    "PGUSER":"velour_restore","PGPASSWORD_FILE":"/fixture/password",
                    "PATH":"/usr/bin:/bin","HOME":"/fixture/home","LANG":"C.UTF-8",
                    "DOCKER_HOST":"fixture","UNRELATED":"fixture"}

    def test_image_uses_its_own_path_and_only_disposable_connection(self):
        extra={"MIGRATION_BUNDLE_ROOT":"/fixture/native",
               "MIGRATION_MEDIA_ROOT":"/fixture/media",
               "MIGRATION_IMPORT_CONFIRM":"empty-dedicated-velour"}
        actual=r.image_worker_environment(self.local,extra)
        self.assertEqual(actual,{**{k:self.local[k] for k in r.IMAGE_CONNECTION_ENV},
                                 **extra,"HOME":"/tmp","LANG":"C.UTF-8"})
        self.assertNotIn("PATH",actual)
        self.assertNotIn("DOCKER_HOST",actual)
        self.assertNotIn("UNRELATED",actual)

    def test_image_mounts_include_only_fixed_disposable_exports(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td).resolve();work=root/"work";work.mkdir()
            sock,password,copied,media=(work/n for n in ("s","password","native","media"))
            for p in (sock,copied,media,work/"sqlite-unused"):p.mkdir()
            password.touch()
            expected={"prewrite","rejected-prewrite","postwrite","post-personal-acl",
                      "noop-prewrite","noop-personal-written","noop-old-readback","noop-target-readback","noop-editorial-readback"}
            self.assertEqual(r.EXPORT_NAMES,expected)
            for name in sorted(expected):
                dest=work/name;dest.mkdir()
                self.assertEqual(r.image_worker_mounts(work,sock,password,copied,media,
                    {"BACKUP_DIR":str(dest),"VELOUR_MEDIA_ROOT":str(media)}),
                    {sock:True,password:True,dest:False,media:True})
            other=work/"other";other.mkdir()
            outside=root/"post-personal-acl";outside.mkdir()
            nested=other/"post-personal-acl";nested.mkdir()
            similar=work/"noop-unreviewed";similar.mkdir()
            for dest in (other,outside,nested,similar,work/"post-personal-acl"/".."/"postwrite"):
                with self.subTest(dest=dest),self.assertRaises(ValueError):
                    r.image_worker_mounts(work,sock,password,copied,media,{"BACKUP_DIR":str(dest)})
            # No symlink substitution even for an otherwise valid fixed name.
            dest=work/"post-personal-acl";dest.rmdir();dest.symlink_to(outside,target_is_directory=True)
            with self.assertRaises(ValueError):
                r.image_worker_mounts(work,sock,password,copied,media,{"BACKUP_DIR":str(dest)})
            with self.assertRaises(ValueError):
                r.image_worker_mounts(work,sock,password,copied,media,{"DATA_DIR":str(other)})

    def test_rejects_extra_path_connection_or_unreviewed_variables(self):
        for key in ("PATH","PGHOST","PGPASSWORD","HOME","LD_PRELOAD","DOCKER_HOST"):
            with self.subTest(key=key),self.assertRaises(ValueError):
                r.image_worker_environment(self.local,{key:"fixture"})
        with self.assertRaises(ValueError):
            r.image_worker_environment({}, {})


class WorkerLifecycle(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup);self.work=Path(tmp.name)
        self.image="sha256:"+"a"*64;self.ident="b"*64
        self.args=["--network=none","--read-only","--cap-drop=ALL",
            "--security-opt=no-new-privileges","--entrypoint","node",self.image,"-e","neutral"]
        self.info=None;self.calls=[];self.exit=0;self.fault=None

    def invoke(self,argv,budget):
        self.calls.append(argv)
        def done(raw=b"",rc=0):
            return subprocess.CompletedProcess(argv,rc,raw,b"")
        if argv[0]=="create":
            name=argv[argv.index("--name")+1]
            token=argv[argv.index("--label")+1].split("=",1)[1]
            if self.fault=="create-before":
                raise subprocess.TimeoutExpired(argv,budget)
            self.info={"Id":self.ident,"Name":"/"+name,"Image":self.image,
                "Config":{"Labels":{r.WORKER_LABEL:token},"User":"node"},
                "HostConfig":{"NetworkMode":"none","ReadonlyRootfs":True,
                    "Privileged":False,"RestartPolicy":{"Name":"no"},"PortBindings":None,
                    "CapDrop":["ALL"],"SecurityOpt":["no-new-privileges"]},
                "Mounts":[],"State":{"Status":"created","Running":False,"ExitCode":0}}
            if self.fault=="create-after":
                raise subprocess.TimeoutExpired(argv,budget)
            if self.fault=="wrong-identity":
                self.info["Config"]["Labels"][r.WORKER_LABEL]="foreign"
            return done((self.ident+"\n").encode())
        if argv[:2]==["container","inspect"]:
            return done(offsite.json_bytes([self.info]))
        if argv[0]=="start":
            if self.fault=="start-timeout":
                self.info["State"].update(Status="running",Running=True)
                raise subprocess.TimeoutExpired(argv,budget)
            self.info["State"].update(Status="exited",Running=False,ExitCode=self.exit)
            return done(b"neutral\n",self.exit)
        if argv[0]=="ps":
            return done(b"" if self.info is None else
                (self.ident+" "+self.info["Name"][1:]+"\n").encode())
        if argv[0]=="rm":
            self.assertEqual(argv,["rm","-f",self.ident])
            if self.fault=="remove-failed":return done(rc=1)
            self.info=None;return done()
        raise AssertionError(argv)

    def state(self):
        files=list(self.work.glob("velour-rehearsal-*.json"))
        self.assertEqual(len(files),1)
        return json.loads(files[0].read_bytes())

    def run_worker(self,expect=0):
        return r.managed_docker_worker(self.invoke,self.work,self.args,expect=expect)

    def test_success_and_expected_negative_exit(self):
        self.exit=3
        self.assertEqual(self.run_worker(expect=3),b"neutral")
        self.assertIsNone(self.info);self.assertEqual(self.state()["phase"],"CLEANED")
        self.assertFalse(self.state()["deploy_authorized"])
        self.assertEqual(self.state()["id"],self.ident)

    def test_unexpected_exit_cannot_pass_even_after_cleanup(self):
        self.exit=1
        with self.assertRaises(ValueError):self.run_worker()
        self.assertIsNone(self.info);self.assertEqual(self.state()["phase"],"HOLD_RECONCILE")

    def test_start_timeout_removes_exact_worker(self):
        self.fault="start-timeout"
        with self.assertRaises(subprocess.TimeoutExpired):self.run_worker()
        self.assertIsNone(self.info);self.assertEqual(self.state()["phase"],"HOLD_RECONCILE")

    def test_create_timeout_before_and_after_daemon_commit(self):
        for fault in ("create-before","create-after"):
            with self.subTest(fault=fault),tempfile.TemporaryDirectory() as td:
                self.work=Path(td);self.info=None;self.calls=[];self.fault=fault
                with self.assertRaises(subprocess.TimeoutExpired):self.run_worker()
                self.assertIsNone(self.info)
                self.assertEqual(self.state()["phase"],"HOLD_RECONCILE")
                self.assertFalse(any(c[0]=="start" for c in self.calls))

    def test_identity_conflict_never_removes_foreign_container(self):
        self.fault="wrong-identity"
        with self.assertRaises(ValueError):self.run_worker()
        self.assertIsNotNone(self.info);self.assertEqual(self.state()["phase"],"HOLD_CLEANUP")
        self.assertFalse(any(c[0] in ("start","rm") for c in self.calls))

    def test_cleanup_failure_retains_identity_and_hold(self):
        self.fault="remove-failed"
        with self.assertRaises(ValueError):self.run_worker()
        self.assertIsNotNone(self.info);self.assertEqual(self.state()["phase"],"HOLD_CLEANUP")
        self.assertEqual(self.state()["id"],self.ident)


if __name__=="__main__":
    unittest.main()
