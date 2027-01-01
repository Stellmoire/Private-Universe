"""Synthetic fixture-only tests; no production hosts or credentials."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from ops import offsite, release_gate


class ReleaseGate(unittest.TestCase):
    def test_unknown_and_mixed_fail_closed(self):
        for p in ["server/app.mjs", "server/postgres-schema.mjs", "public/app.js",
                  "public/index.html", "package-lock.json", "ops/offsite.py",
                  ".github/workflows/ci.yml", "unrecognized"]:
            self.assertEqual(release_gate.classify(["public/style.css", p]), "high")
        self.assertEqual(release_gate.classify(["public/style.css", "docs/note.md"]), "presentation")
        self.assertEqual(release_gate.classify(["test/fixture.mjs"]), "no-runtime-change")

    def observation(self, decision="no-op"):
        item={"id":"0002-neutral","checksum":"a"*64,"kind":"additive",
              "scope":"canonical","before":"b"*64,"after":"c"*64}
        return {"format":1,"operation":"check","decision":decision,
                "expectedStateSha256":"d"*64,"schemaContractSha256":"b"*64,
                "evidenceSha256":"e"*64,
                "pending":[item] if decision=="pending" else [],
                "reconciliation":[{**item,"id":"0001-baseline","kind":"baseline",
                    "scope":"database","before":None}] if decision=="reconciliation-required" else [],
                "writeAuthorized":False,"deployAuthorized":False}

    def test_source_only_needs_no_application_artifact_or_migration(self):
        for paths in ([],["docs/note.md","test/fixture.mjs"],
                      ["ops/server_rehearsal.py","ops/release_gate.py"],
                      [".github/workflows/ci.yml","scripts/check-public.mjs","README.md"]):
            with self.subTest(paths=paths):
                scope=release_gate.delivery_scope(paths)
                route=release_gate.delivery_route(scope)
                self.assertEqual((route["route"],route["build"],route["migration"]),
                                 ("source-only","none","not-applicable"))
                self.assertFalse(route["deploy_authorized"])
                self.assertFalse(route["write_authorized"])

    def test_ui_and_server_logic_need_observation_not_automatic_migration(self):
        for paths in (["public/style.css"],["public/app.js","public/index.html"],
                      ["server/app.mjs","server/postgres-dialogue-storage.mjs"],
                      ["server/postgres-repository.mjs","ops/README.md"],
                      ["server/postgres-migration-catalog.mjs"]):
            with self.subTest(paths=paths):
                scope=release_gate.delivery_scope(paths)
                self.assertEqual(release_gate.delivery_route(scope)["migration"],"check-required")
                old=self.observation();new=self.observation()
                route=release_gate.delivery_route(scope,old_observation=old,target_observation=new)
                self.assertEqual((route["route"],route["migration"]),("compatible-candidate","none"))
                self.assertFalse(route["deploy_authorized"])
                self.assertFalse(route["write_authorized"])

    def test_real_pending_or_reconciliation_is_separate_from_risk(self):
        # Pending catalog work is real even on a UI-only commit if the live
        # baseline has not yet advanced. Do not ignore earlier schema debt.
        scope=release_gate.delivery_scope(["public/app.js"])
        for decision in ("pending","reconciliation-required"):
            route=release_gate.delivery_route(scope,target_observation=self.observation(decision))
            self.assertEqual((route["route"],route["migration"]),("migration-candidate","required"))
            self.assertFalse(route["deploy_authorized"])

    def test_drift_missing_evidence_and_unrecognized_paths_hold(self):
        scope=release_gate.delivery_scope(["server/app.mjs"])
        old=self.observation()
        for bad in (None,{"decision":"no-op"},
                    {**old,"schemaContractSha256":"f"*64},
                    {**old,"expectedStateSha256":"f"*64},
                    {**old,"evidenceSha256":"f"*64},
                    {**old,"writeAuthorized":True},
                    {**old,"decision":"hold"}):
            with self.subTest(bad=bad):
                route=release_gate.delivery_route(scope,old_observation=old,target_observation=bad)
                self.assertEqual(route["route"],"hold")
        self.assertEqual(release_gate.delivery_route(scope,target_observation=old)["route"],"hold")
        for path in ("deploy/runtime.yaml","compose.example.yaml","unknown",
                     "public/new.js","server/unknown.sh"):
            mixed=release_gate.delivery_scope(["public/app.js",path])
            self.assertEqual(release_gate.delivery_route(mixed,old_observation=old,
                target_observation=old)["route"],"hold")

    def test_only_reviewed_standalone_prototype_is_source_only(self):
        path="prototypes/historical-archive.html"
        scope=release_gate.delivery_scope([path])
        self.assertEqual(scope["source_only_paths"],[path])
        self.assertEqual(release_gate.delivery_route(scope)["route"],"source-only")
        mixed=release_gate.delivery_scope(["server/app.mjs",path])
        self.assertEqual(mixed["runtime_paths"],["server/app.mjs"])
        self.assertEqual(mixed["unclassified_paths"],[])
        route=release_gate.delivery_route(mixed)
        self.assertEqual(route["route"],"schema-check")
        self.assertFalse(route["deploy_authorized"])
        self.assertEqual(release_gate.classify(["public/style.css",path]),"high")
        for other in ("prototypes/other.html","prototypes/historical-archive.js",
                      "public/prototypes/historical-archive.html"):
            with self.subTest(other=other):
                scope=release_gate.delivery_scope([path,other])
                self.assertEqual(scope["unclassified_paths"],[other])
                self.assertEqual(release_gate.delivery_route(scope)["route"],"hold")
        # A changed build contract remains an application input, never a
        # source-only release or reduced-risk upgrade.
        for build in ("Dockerfile",".dockerignore","package-lock.json"):
            self.assertEqual(release_gate.delivery_route(
                release_gate.delivery_scope([path,build]))["route"],"schema-check")
            self.assertEqual(release_gate.classify([path,build]),"high")

    def test_build_inputs_require_artifact_even_with_noop_schema(self):
        for path in release_gate.BUILD:
            scope=release_gate.delivery_scope([path])
            self.assertEqual(release_gate.delivery_route(scope)["build"],"required")
            route=release_gate.delivery_route(scope,old_observation=self.observation(),
                                             target_observation=self.observation())
            self.assertEqual(route["migration"],"none")
            # This is not lower-risk approval for a dependency/build change.
            self.assertFalse(route["deploy_authorized"])
            self.assertEqual(release_gate.classify([path]),"high")

    def test_prepared_content_equivalence_is_not_deploy_authorization(self):
        with tempfile.TemporaryDirectory() as td:
            def git(*args):
                return subprocess.check_output(["git","-C",td,*args],stderr=subprocess.DEVNULL).decode().strip()
            git("init","-b","main");git("config","user.email","fixture@example.invalid")
            git("config","user.name","Fixture")
            root=Path(td)
            for name in release_gate.BUILD|release_gate.PUBLIC|{"server/main.mjs"}:
                path=root/name;path.parent.mkdir(parents=True,exist_ok=True)
                path.write_text("neutral "+name)
            def commit(msg):
                git("add","-A");git("commit","-m",msg)
                rev=git("rev-parse","HEAD");git("update-ref","refs/remotes/origin/main",rev)
                return rev
            live=commit("live")
            (root/"public/app.js").write_text("new ui");prepared=commit("prepare")
            (root/"ops").mkdir();(root/"ops/tool.py").write_text("# fixture")
            target=commit("tooling")
            p=release_gate.plan(td,live,target,prepared=prepared)
            proof=p["prepared_content"]
            self.assertTrue(proof["runtime_equivalent"])
            self.assertTrue(proof["build_reuse_candidate"])
            self.assertEqual(proof["prepared_inputs_sha256"],proof["target_inputs_sha256"])
            self.assertTrue(proof["requires_verified_artifact_and_exact_provenance"])
            self.assertFalse(proof["deploy_authorized"])
            self.assertNotEqual(proof["prepared_revision"],proof["target_revision"])
            (root/"server/main.mjs").write_text("changed backend")
            target=commit("runtime")
            self.assertFalse(release_gate.plan(td,live,target,prepared=prepared)["prepared_content"]["runtime_equivalent"])
            (root/"public/style.css").unlink()
            (root/"public/style.css").symlink_to("app.js")
            target=commit("symlink")
            with self.assertRaises(ValueError):release_gate.plan(td,live,target,prepared=prepared)

    def test_exact_main_and_ancestor(self):
        with tempfile.TemporaryDirectory() as td:
            def git(*args):
                return subprocess.check_output(["git", "-C", td, *args], stderr=subprocess.DEVNULL).decode().strip()
            git("init", "-b", "main")
            git("config", "user.email", "fixture@example.invalid")
            git("config", "user.name", "Fixture")
            p = Path(td)/"public"
            p.mkdir()
            (p/"style.css").write_text("a{}")
            git("add", ".")
            git("commit", "-m", "baseline")
            live = git("rev-parse", "HEAD")
            (p/"style.css").write_text("b{}")
            git("commit", "-am", "change")
            target = git("rev-parse", "HEAD")
            git("update-ref", "refs/remotes/origin/main", target)
            result = release_gate.plan(td, live, target)
            self.assertEqual(result["risk"], "presentation")
            self.assertFalse(result["deploy_authorized"])
            self.assertIn("recent-independent-restore", result["required"])
            self.assertEqual(result["delivery"]["route"],"schema-check")
            with self.assertRaises(ValueError):
                release_gate.plan(td, target, live)
            git("update-ref", "refs/remotes/origin/main", live)
            with self.assertRaises(subprocess.CalledProcessError):
                release_gate.plan(td, target, live)

            # A tooling-only successor to the UI revision needs neither a
            # new app build nor a migration, while exact-main CI remains.
            (Path(td)/"ops").mkdir()
            (Path(td)/"ops"/"server_rehearsal.py").write_text("# neutral")
            git("add",".");git("commit","-m","tooling")
            next_head=git("rev-parse","HEAD")
            git("update-ref","refs/remotes/origin/main",next_head)
            result=release_gate.plan(td,target,next_head)
            self.assertEqual(result["delivery"]["route"],"source-only")
            self.assertEqual(result["required"],["exact-target-green-ci","source-review"])
            self.assertEqual(result["delivery_scope"]["runtime_paths"],[])
            # Against the still-live original, the UI delta remains real.
            self.assertEqual(release_gate.plan(td,live,next_head)["delivery"]["route"],"schema-check")



class RecoveryUnits(unittest.TestCase):
    def config(self):
        from ops import recovery_units
        base = "/srv/fixture/recovery"
        return {**{k:base+"/trusted/"+k for k in recovery_units.PATH_KEYS},
                "root":base+"/state/archives", "work-root":base+"/state/work",
                "account":"fixture-recovery", "user":"fixture-reader",
                "host":"192.0.2.1"}

    def test_supervision_and_literal_paths(self):
        from ops import recovery_units
        c = self.config()
        units = recovery_units.render(c)
        service = units[recovery_units.UNIT]
        timer = units["velour-offsite-recovery.timer"]
        for s in ("Type=oneshot", "User=fixture-recovery", "KillMode=control-group",
                  "TimeoutStartSec=45min", "TimeoutStopSec=120s", "MemoryMax=2G",
                  "CPUQuota=100%", "NoNewPrivileges=yes", "ProtectSystem=strict",
                  "ReadWritePaths="+c["root"]+" "+c["work-root"],
                  "IPAddressDeny=any", "IPAddressAllow=192.0.2.1/32",
                  "/usr/bin/python3 -B -E -s "+c["ops"]+"/recover_once.py",
                  "--max-age 86400"):
            self.assertIn(s, service)
        self.assertIn("OnUnitInactiveSec=2min", timer)
        self.assertNotIn("--id ", service)
        self.assertNotIn("/bin/sh", service)

    def test_source_map_units_require_exactly_one_mode(self):
        from ops import recovery_units
        c = self.config()
        source = c.pop("source")
        c["source-map"] = "/etc/fixture/reviewed-sources.json"
        service = recovery_units.render(c)[recovery_units.UNIT]
        self.assertIn("--source-map "+c["source-map"], service)
        self.assertNotIn("--source ", service)
        with self.assertRaises(ValueError):
            recovery_units.render({**c, "source":source})
        with self.assertRaises(ValueError):
            recovery_units.render({**c, "source-map":c["root"]+"/map.json"})
        del c["source-map"]
        with self.assertRaises(ValueError):
            recovery_units.render(c)

    def test_reject_injection_and_overlapping_state(self):
        from ops import recovery_units
        cases = [{"account":"root"}, {"account":"nobody"}, {"account":"name\nExecStart=/bin/sh"},
                 {"host":"example.invalid"}, {"host":"192.0.2.1/24"},
                 {"node":"/tmp/path %i"}, {"node":"/tmp/path/$HOME"},
                 {"node":"/tmp/a/../b"}, {"node":"/tmp/a//b"},
                 {"root":"/srv/fixture"},
                 {"work-root":"/srv/fixture/recovery/state/archives/work"},
                 {"identity":"/srv/fixture/recovery/state/work/key"},
                 {"root":"/srv/fixture/recovery/trusted"}, {"extra":"ignored"}]
        for invalid in cases:
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    recovery_units.render({**self.config(), **invalid})


class Transfer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = tempfile.TemporaryDirectory()
        p = Path(cls.fixture.name)
        cls.cert, cls.key = p/"cert", p/"cert-secret"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-subj", "/CN=synthetic-fixture", "-days", "1",
                        "-keyout", str(cls.key), "-out", str(cls.cert)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        (p/"plain").write_bytes(b"synthetic backup\n")
        subprocess.run(["openssl", "cms", "-encrypt", "-binary", "-aes-256-cbc",
                        "-in", str(p/"plain"), "-outform", "DER", "-recip", str(cls.cert),
                        "-out", str(p/"cipher")], check=True)
        cls.cipher = (p/"cipher").read_bytes()
        cls.signing_key = p/"fixture-signing"
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(cls.signing_key)], check=True)
        cls.signers = p/"signers"
        cls.signers.write_text("velour-recovery "+cls.signing_key.with_suffix(".pub").read_text())
        cls.signers.chmod(0o644)

    @classmethod
    def tearDownClass(cls):
        cls.fixture.cleanup()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.source, self.export, self.recovery = [root/x for x in ("source", "export", "recovery")]
        for p in (self.source, self.export, self.recovery):
            p.mkdir(mode=0o700)
        self.uid, self.gid = os.getuid(), os.getgid()
        self.e = {"revision": "a"*40, "old_id": "b"*64,
                  "encrypted_sha256": hashlib.sha256(self.cipher).hexdigest(),
                  "native_tree_sha256": "c"*64, "relay_logical_sha256": "d"*64,
                  "workspaces": 1, "totals": {"mediaCount": 1, "mediaBytes": 12, "metadataRows": 3}}
        self.captured_at = offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ")
        self.write_source()

    def write_source(self, cipher=None):
        for name, raw in (("recovery.cms", self.cipher if cipher is None else cipher),
                          ("backup-evidence.json", offsite.json_bytes(self.e))):
            p = self.source/name
            p.write_bytes(raw)
            p.chmod(0o600)

    def publish(self):
        with patch.object(offsite, "RESERVE", 0):
            return offsite.publish(self.source, self.export, self.gid, captured_at=self.captured_at, uid=self.uid)

    def fetch(self, req, limit, out):
        data = io.BytesIO()
        offsite.serve(self.export, req, data, self.uid)
        self.assertLessEqual(len(data.getvalue()), limit)
        out.write(data.getvalue())

    def test_publish_pull_decrypt_and_idempotency(self):
        ident = self.publish()
        self.assertEqual(self.publish(), ident)
        data = io.BytesIO()
        offsite.serve(self.export, "list", data, self.uid)
        self.assertEqual(json.loads(data.getvalue()), [ident])
        path = offsite.pull(self.recovery, ident, self.fetch, reserve=0)
        self.assertEqual(offsite.pull(self.recovery, ident, self.fetch, reserve=0), path)
        self.assertEqual((path/"recovery.cms").read_bytes(), self.cipher)
        self.assertEqual(set(x.name for x in path.iterdir()), set(offsite.FILES))
        plain = subprocess.check_output(["openssl", "cms", "-decrypt", "-binary", "-inform", "DER",
                                         "-in", str(path/"recovery.cms"), "-recip", str(self.cert),
                                         "-inkey", str(self.key)])
        self.assertEqual(plain, b"synthetic backup\n")

    def test_encrypted_queue_admission_and_readonly_recheck_without_ack(self):
        from ops import release_evidence as re
        args=dict(captured_at=self.captured_at,expected_revision=self.e["revision"],
                  expected_container=self.e["old_id"],uid=self.uid)
        def queue(**kw):
            with patch.object(offsite,"RESERVE",0):
                return re.queue_quiesced_capture(self.source,self.export,self.gid,**{**args,**kw})
        def verify(**kw):
            return re.verify_queued_capture(self.source,self.export,**{**args,**kw})
        with patch.object(re,"wait_verified",side_effect=AssertionError("wait")):
            first=queue()
            ident=first["snapshot_id"]
            self.assertEqual(queue(),first)
            self.assertEqual(verify(),first)
            self.assertEqual(first["delivery"],"queued")
            self.assertIs(first["independent_restore_verified"],False)
            self.assertIs(first["deploy_authorized"],False)
            self.assertNotIn("restore",first)
            self.assertEqual(first["manifest_sha256"],offsite.sha(self.export/ident/"manifest.json"))
            self.assertEqual(first["capture_evidence_sha256"],offsite.sha(self.source/"backup-evidence.json"))
            self.assertEqual(first["archive_bytes"],len(self.cipher))
            self.assertEqual(first["encrypted_sha256"],hashlib.sha256(self.cipher).hexdigest())
            self.assertEqual(first["captured_at"],self.captured_at)
            path=offsite.pull(self.recovery,ident,self.fetch,reserve=0)
            self.assertEqual((path/"recovery.cms").read_bytes(),self.cipher)
            self.assertEqual(set(x.name for x in path.iterdir()),set(offsite.FILES))
            self.assertEqual(verify(),first)
        # Rechecking must not republish, repair or overwrite corrupt objects.
        with patch.object(offsite,"publish",side_effect=AssertionError("publish")):
            for field,value in (("expected_revision","0"*40),("expected_container","0"*64),
                                ("max_age",0),("max_age",3601),("max_age",True)):
                with self.subTest(field=field,value=value),self.assertRaises(ValueError):
                    verify(**{field:value})
            archive=self.export/ident/"recovery.cms"
            archive.write_bytes(self.cipher[:-1])
            with self.assertRaises(ValueError):verify()
            self.assertEqual(archive.read_bytes(),self.cipher[:-1])
            archive.write_bytes(self.cipher)
            archive.chmod(0o666)
            with self.assertRaises(ValueError):verify()
            archive.chmod(0o640)
            manifest=self.export/ident/"manifest.json"
            original=manifest.read_bytes()
            manifest.write_bytes(offsite.json_bytes({**json.loads(original),"archive_bytes":1}))
            with self.assertRaises(ValueError):verify()
            manifest.write_bytes(original)
            source=self.source/"recovery.cms"
            source.write_bytes(self.cipher[:-1])
            with self.assertRaisesRegex(ValueError,"Source ciphertext mismatch"):verify()
            source.write_bytes(self.cipher)
            self.assertEqual(verify(),first)
        # An existing immutable object cannot be given a new capture time.
        import datetime as dt
        alternate=(dt.datetime.strptime(self.captured_at,"%Y-%m-%dT%H:%M:%SZ")
                   -dt.timedelta(seconds=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        with self.assertRaisesRegex(ValueError,"Conflicting publication"):
            queue(captured_at=alternate)
        with patch.object(offsite,"utc",return_value=offsite.utc()+dt.timedelta(hours=2)):
            with self.assertRaisesRegex(ValueError,"freshness"):verify()
        self.assertEqual(len(list(self.export.glob("snap-*"))),1)

    def test_local_native_capture_and_queue_are_bound_and_rechecked(self):
        from ops import release_evidence as re, restore_snapshot as rs
        import sqlite3
        from contextlib import closing
        native=self.source.parent/"native";native.mkdir(mode=0o700)
        bundle=native/"bundle-fixture";bundle.mkdir(mode=0o700)
        manifest=bundle/"manifest.json"
        manifest.write_bytes(offsite.json_bytes({"format":3,"workspaces":[{"fixture":True}],
                                                "totals":self.e["totals"]}))
        manifest.chmod(0o600)
        payload=bundle/"neutral.json";payload.write_bytes(b"synthetic data\n");payload.chmod(0o600)
        relay=native/"relay.sqlite"
        with closing(sqlite3.connect(relay)) as db, db:
            db.execute("CREATE TABLE fixture(id INTEGER PRIMARY KEY)")
            db.execute("INSERT INTO fixture VALUES(1)")
        relay.chmod(0o600)
        self.e.update(native_tree_sha256=rs.tree(bundle),relay_logical_sha256=rs.relay_hash(relay))
        self.write_source()
        args=dict(captured_at=self.captured_at,expected_revision=self.e["revision"],
                  expected_container=self.e["old_id"],uid=self.uid)
        def admit():
            with patch.object(offsite,"RESERVE",0):
                return re.local_capture_and_queue(native,self.source,self.export,self.gid,**args)
        def verify():return re.verify_local_capture_queue(native,self.source,self.export,**args)
        # Native drift is rejected before the queue is touched.
        original=payload.read_bytes()
        payload.write_bytes(b"tampered")
        with patch.object(offsite,"publish",side_effect=AssertionError("publish")):
            with self.assertRaisesRegex(ValueError,"Native tree digest mismatch"):admit()
        payload.write_bytes(original)
        self.assertEqual(list(self.export.iterdir()),[])
        with patch.object(re,"wait_verified",side_effect=AssertionError("wait")):
            first=admit()
        self.assertEqual(first,verify())
        self.assertEqual(first,admit())
        self.assertEqual(first["local_capture"]["snapshot_id"],first["queue"]["snapshot_id"])
        self.assertEqual(first["local_capture"]["capture_evidence_sha256"],
                         first["queue"]["capture_evidence_sha256"])
        self.assertEqual(first["local_capture"]["native_entries"],4)
        self.assertEqual(first["local_capture"]["native_bytes"],
                         sum(p.stat().st_size for p in (manifest,payload,relay)))
        self.assertFalse(first["deploy_authorized"])
        self.assertFalse(first["independent_restore_verified"])
        self.assertFalse(first["local_capture"]["independent_restore_verified"])
        self.assertEqual(first["queue"]["delivery"],"queued")
        with patch.object(offsite,"publish",side_effect=AssertionError("republish")):
            for name in ("permissions","symlink","hardlink","sidecar","relay","bounds"):
                with self.subTest(name=name):
                    if name=="permissions":
                        payload.chmod(0o644)
                    elif name=="symlink":
                        payload.unlink();payload.symlink_to(manifest)
                    elif name=="hardlink":
                        os.link(payload,self.source.parent/"extra-link")
                    elif name=="sidecar":
                        (native/"relay.sqlite-wal").touch(mode=0o600)
                    elif name=="relay":
                        with closing(sqlite3.connect(relay)) as db, db:db.execute("INSERT INTO fixture VALUES(2)")
                    try:
                        with patch.object(rs,"MAX_UNPACKED",1 if name=="bounds" else 10*1024**3):
                            with self.assertRaises(ValueError):verify()
                    finally:
                        if name=="permissions":payload.chmod(0o600)
                        elif name=="symlink":
                            payload.unlink();payload.write_bytes(original);payload.chmod(0o600)
                        elif name=="hardlink":(self.source.parent/"extra-link").unlink()
                        elif name=="sidecar":(native/"relay.sqlite-wal").unlink()
                        elif name=="relay":
                            with closing(sqlite3.connect(relay)) as db, db:db.execute("DELETE FROM fixture WHERE id=2")
            self.assertEqual(verify(),first)
        # Queue publication succeeded but the local snapshot was modified
        # before the second observation: no usable composite evidence.
        publish=offsite.publish
        def drift(*a,**kw):
            value=publish(*a,**kw)
            payload.write_bytes(b"changed after publication")
            return value
        with patch.object(offsite,"publish",side_effect=drift):
            with self.assertRaisesRegex(ValueError,"Native tree digest mismatch"):admit()
        payload.write_bytes(original)
        self.assertEqual(verify(),first)
        self.assertEqual(len(list(self.export.glob("snap-*"))),1)

    def test_export_rejects_non_cms_even_when_manifest_and_digest_match(self):
        ident=self.publish()
        folder=self.export/ident
        # Construct a second, internally consistent but plaintext export.
        # The hash-first diagnostic must not turn into a CMS validation bypass.
        raw=b"neutral plaintext fixture, not a CMS envelope"
        digest=hashlib.sha256(raw).hexdigest()
        wrong_id=ident[:-12]+digest[:12]
        evidence=offsite.json_bytes({**self.e,"encrypted_sha256":digest})
        manifest=offsite.json_bytes({"id":wrong_id,"archive_bytes":len(raw),
            "archive_sha256":digest,"evidence_sha256":hashlib.sha256(evidence).hexdigest()})
        bad=self.export/wrong_id
        bad.mkdir(mode=0o700)
        for name,value in (("manifest.json",manifest),("backup-evidence.json",evidence),
                           ("recovery.cms",raw)):
            p=bad/name;p.write_bytes(value);p.chmod(0o600)
        with self.assertRaisesRegex(ValueError,"Not a CMS envelope"):
            offsite.verified_export(self.export,wrong_id,self.uid)
        # Existing callers retain the archive-mismatch diagnostic on corruption.
        (folder/"recovery.cms").write_bytes(b"x"+self.cipher[1:])
        with self.assertRaisesRegex(ValueError,"Published archive mismatch"):
            offsite.verified_export(self.export,ident,self.uid)

    def test_queue_rejects_stale_or_wrong_identity_before_publication(self):
        from ops import release_evidence as re
        import datetime as dt
        args=dict(captured_at=self.captured_at,expected_revision=self.e["revision"],
                  expected_container=self.e["old_id"],uid=self.uid)
        stale=(offsite.utc()-dt.timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        for changed in ({"captured_at":stale},{"expected_revision":"0"*40},
                        {"expected_container":"0"*64}):
            with patch.object(offsite,"publish",side_effect=AssertionError("publish")):
                with self.assertRaises(ValueError):
                    re.queue_quiesced_capture(self.source,self.export,self.gid,**{**args,**changed})
        self.assertEqual(list(self.export.iterdir()),[])

    def test_reject_commands_symlinks_plaintext_and_wrong_hash(self):
        ident = self.publish()
        for req in ("get ../.. recovery.cms", "get "+ident+" ../recovery.cms",
                    "get "+ident+" recovery.cms;whoami", "get "+ident+" relay.sqlite",
                    "list extra", "ack "+ident):
            with self.assertRaises(ValueError):
                offsite.serve(self.export, req, io.BytesIO(), self.uid)
        p = self.export/ident/"recovery.cms"
        p.unlink()
        p.symlink_to(self.source/"recovery.cms")
        with self.assertRaises(OSError):
            offsite.serve(self.export, "get "+ident+" recovery.cms", io.BytesIO(), self.uid)
        self.write_source(b"unencrypted plaintext")
        with self.assertRaises(ValueError):
            self.publish()
        self.e["encrypted_sha256"] = "e"*64
        self.write_source()
        with self.assertRaises(ValueError):
            self.publish()

    def test_corruption_and_partial_transfer_do_not_publish(self):
        ident = self.publish()
        def bad(req, limit, out):
            if req.endswith("recovery.cms"):
                out.write(self.cipher[:-1])
            else:
                self.fetch(req, limit, out)
        with self.assertRaises(ValueError):
            offsite.pull(self.recovery, ident, bad, reserve=0)
        self.assertFalse((self.recovery/ident).exists())
        self.assertFalse(list(self.recovery.glob(".pull-*")))
        path = offsite.pull(self.recovery, ident, self.fetch, reserve=0)
        (path/"recovery.cms").write_bytes(b"corrupt")
        with self.assertRaises(ValueError):
            offsite.pull(self.recovery, ident, self.fetch, reserve=0)

    def signed(self, value):
        raw = offsite.json_bytes(value)
        sig = subprocess.check_output(["ssh-keygen", "-Y", "sign", "-f", str(self.signing_key),
                                       "-n", "velour-offsite-v1"], input=raw, stderr=subprocess.DEVNULL)
        return offsite.json_bytes({"payload": base64.b64encode(raw).decode(),
                                   "signature": base64.b64encode(sig).decode()})

    def test_signed_receipt_binds_archive_and_native_tree(self):
        ident = self.publish()
        raw = (self.export/ident/"manifest.json").read_bytes()
        value = {"id": ident, "manifest_sha256": hashlib.sha256(raw).hexdigest(),
                 "verified_at": offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
                 "restore": {**{k: self.e[k] for k in offsite.BOUND},
                             "independent_restore": "operator-verified-pass"}}
        signed = self.signed(value)
        result = offsite.verify_receipt(self.export, ident, signed,
                                        self.signers, 3600, self.uid)
        self.assertEqual(result, value)
        acks = self.export.parent/"acks"
        acks.mkdir(mode=0o700)
        offsite.acknowledge(self.export, acks, ident, signed, self.signers, 3600, self.uid)
        offsite.acknowledge(self.export, acks, ident, signed, self.signers, 3600, self.uid)
        self.assertEqual((acks/(ident+".json")).read_bytes(), signed)
        path = offsite.pull(self.recovery, ident, self.fetch, reserve=0)
        receipt = path/"restore-receipt.json"
        receipt.write_bytes(offsite.json_bytes(value["restore"]))
        receipt.chmod(0o600)
        envelope = offsite.signed_restore(self.recovery, ident, receipt, self.signing_key)
        self.assertEqual(offsite.verify_receipt(self.export, ident, envelope, self.signers, 3600, self.uid)["restore"], value["restore"])
        receipt.write_text("{}")
        with self.assertRaises(ValueError):
            offsite.signed_restore(self.recovery, ident, receipt, self.signing_key)
        value["restore"]["native_tree_sha256"] = "f"*64
        with self.assertRaises(ValueError):
            offsite.verify_receipt(self.export, ident, self.signed(value), self.signers, 3600, self.uid)
        with self.assertRaises(ValueError):
            offsite.verify_receipt(self.export, ident, b"{}", self.signers, 3600, self.uid)


    def test_release_handoff_exact_capture_and_signed_ack(self):
        from ops import release_evidence
        ident = self.publish()
        acks = self.export.parent/"acks"
        acks.mkdir(mode=0o700)
        raw = (self.export/ident/"manifest.json").read_bytes()
        value = {"id": ident, "manifest_sha256": hashlib.sha256(raw).hexdigest(),
                 "verified_at": offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
                 "restore": {**{k:self.e[k] for k in offsite.BOUND},
                             "independent_restore":"operator-verified-pass"}}
        offsite.acknowledge(self.export, acks, ident, self.signed(value),
                            self.signers, 3600, self.uid)
        def gate(**overrides):
            args = dict(captured_at=self.captured_at,
                        expected_revision=self.e["revision"],
                        expected_container=self.e["old_id"], wait_seconds=2, uid=self.uid)
            args.update(overrides)
            with patch.object(offsite, "RESERVE", 0):
                return release_evidence.publish_and_wait(
                    self.source, self.export, acks, self.signers, self.uid, self.gid, **args)
        result = gate()
        self.assertEqual(result["snapshot_id"], ident)
        self.assertEqual(result["restore"], value["restore"])
        self.assertEqual(result["old_id"], self.e["old_id"])
        self.assertEqual(result["capture_evidence_sha256"],
                         hashlib.sha256((self.source/"backup-evidence.json").read_bytes()).hexdigest())
        self.assertFalse(result["deploy_authorized"])
        def recheck(**overrides):
            args=dict(captured_at=self.captured_at,expected_revision=self.e["revision"],
                      expected_container=self.e["old_id"],uid=self.uid)
            args.update(overrides)
            return release_evidence.verify_quiesced_capture(self.source,self.export,acks,
                        self.signers,self.uid,**args)
        with patch.object(offsite,"publish",side_effect=AssertionError("must not publish")):
            self.assertEqual(recheck(),result)
        for override in ({"expected_revision":"e"*40},{"expected_container":"f"*64},
                         {"captured_at":"2000-01-01T00:00:00Z"},{"max_age":3601}):
            with self.assertRaises(ValueError):recheck(**override)
        ack_file=acks/(ident+".json")
        saved_ack=ack_file.read_bytes()
        ack_file.write_bytes(b"{}")
        with self.assertRaises(ValueError):recheck()
        ack_file.write_bytes(saved_ack)
        archive=self.export/ident/"recovery.cms"
        archive.chmod(0o600)
        original_archive=archive.read_bytes()
        archive.write_bytes(b"changed")
        with self.assertRaises(ValueError):recheck()
        archive.write_bytes(original_archive);archive.chmod(0o640)
        self.assertEqual(recheck(),result)
        for override in ({"expected_revision":"e"*40}, {"expected_container":"f"*64},
                         {"wait_seconds":0}, {"max_age":3601}):
            with self.assertRaises(ValueError):
                gate(**override)
        ack = acks/(ident+".json")
        ack.write_bytes(b"{}")
        with self.assertRaises(ValueError):
            gate()
        ack.unlink()
        ack.symlink_to(self.source/"backup-evidence.json")
        with self.assertRaises(OSError):
            gate()
        ack.unlink()
        os.mkfifo(ack, 0o600)
        with self.assertRaises(ValueError):
            gate()
        ack.unlink()
        self.assertIsNone(release_evidence.read_ack(acks, ident, self.uid))
        with self.assertRaisesRegex(ValueError, "timed out"):
            gate(wait_seconds=1)

    def recent_fixture(self, *, age_seconds=60):
        import datetime as dt
        from ops import capture_point, release_evidence
        self.captured_at=(offsite.utc()-dt.timedelta(seconds=age_seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ident=self.publish()
        root=self.export.parent/"captures"
        root.mkdir(mode=0o700)
        name="offsite-capture-fixture0"
        folder=root/name
        folder.mkdir(mode=0o700)
        sealed=folder/"sealed"
        sealed.mkdir(mode=0o700)
        state={"revision":self.e["revision"],"old_id":self.e["old_id"],"phase":"VERIFIED",
               "captured_at":self.captured_at,"snapshot_id":ident}
        capture_point.durable_json(folder/"state.json",state)
        capture_point.durable_json(sealed/"backup-evidence.json",self.e)
        acks=self.export.parent/"acks"
        acks.mkdir(mode=0o700)
        value={"id":ident,"manifest_sha256":hashlib.sha256((self.export/ident/"manifest.json").read_bytes()).hexdigest(),
               "verified_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
               "restore":{**{k:self.e[k] for k in offsite.BOUND},"independent_restore":"operator-verified-pass"}}
        ack=acks/(ident+".json")
        ack.write_bytes(self.signed(value));ack.chmod(0o600)
        epoch=(offsite.utc()-dt.timedelta(seconds=age_seconds+60)).strftime("%Y-%m-%dT%H:%M:%SZ")
        def verify(**overrides):
            args=dict(expected_revision=self.e["revision"],expected_container=self.e["old_id"],
                      schema_not_before=epoch,journal_not_before_ns=0,uid=self.uid)
            args.update(overrides)
            return release_evidence.verify_recent_capture(root,name,self.export,acks,self.signers,
                                                           self.uid,**args)
        return verify,state,folder,ack

    def test_recent_capture_requires_signed_exact_current_epoch_and_identity(self):
        verify,state,folder,ack=self.recent_fixture()
        proof=verify()
        self.assertEqual(proof["snapshot_id"],state["snapshot_id"])
        self.assertTrue(proof["independent_restore_verified"])
        self.assertFalse(proof["deploy_authorized"])
        self.assertEqual(proof["signed_ack_sha256"],hashlib.sha256(ack.read_bytes()).hexdigest())
        self.assertEqual(verify(),proof)
        for override in ({"journal_not_before_ns":int(offsite.utc().timestamp())*10**9},
                         {"journal_not_before_ns":-1},
                         {"schema_not_before":state["captured_at"]},
                         {"schema_not_before":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ")},
                         {"schema_not_before":""},{"expected_revision":"0"*40},
                         {"expected_container":"0"*64}):
            with self.subTest(override=override),self.assertRaises(ValueError):
                verify(**override)
        from ops import capture_point
        for phase in ("SEALED","PUBLISHED","FAILED_RESUMED","NATIVE_CAPTURED"):
            capture_point.durable_json(folder/"state.json",{**state,"phase":phase})
            with self.assertRaises(ValueError):verify()
        capture_point.durable_json(folder/"state.json",state)
        original=ack.read_bytes()
        ack.write_bytes(b"{}")
        with self.assertRaises(ValueError):verify()
        ack.write_bytes(original)
        (self.export/state["snapshot_id"]/"recovery.cms").write_bytes(b"bad")
        with self.assertRaises(ValueError):verify()

    def test_recent_capture_rejects_stale_and_fresh_receipt_cannot_extend_age(self):
        from ops import release_evidence
        verify,state,folder,ack=self.recent_fixture(age_seconds=release_evidence.PRESENTATION_MAX_AGE+60)
        with self.assertRaisesRegex(ValueError,"freshness"):
            verify()

    def test_recent_capture_rejects_unprotected_or_changed_evidence(self):
        verify,state,folder,ack=self.recent_fixture()
        from ops import capture_point
        e=folder/"sealed/backup-evidence.json"
        capture_point.durable_json(e,{**self.e,"native_tree_sha256":"0"*64})
        with self.assertRaisesRegex(ValueError,"drift"):verify()
        capture_point.durable_json(e,self.e)
        e.chmod(0o666)
        with self.assertRaises(ValueError):verify()
        e.chmod(0o600)
        ack.unlink()
        with self.assertRaisesRegex(ValueError,"restore missing"):verify()
        ack.symlink_to(e)
        with self.assertRaises(OSError):verify()

    def test_release_handoff_rejects_stale_capture_before_publish(self):
        import datetime as dt
        from ops import release_evidence
        acks = self.export.parent/"acks"
        acks.mkdir(mode=0o700)
        stale = (offsite.utc()-dt.timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        with patch.object(offsite, "RESERVE", 0):
            with self.assertRaisesRegex(ValueError, "freshness"):
                release_evidence.publish_and_wait(
                    self.source, self.export, acks, self.signers, self.uid, self.gid,
                    captured_at=stale, expected_revision=self.e["revision"],
                    expected_container=self.e["old_id"], uid=self.uid)
        self.assertFalse(list(self.export.iterdir()))


    def checkpoint_fixture(self, *, reject_new=False):
        import datetime as dt
        from types import SimpleNamespace
        from ops import capture_host as cap, capture_point as cp, compatible_host as ch, release_approval as a, release_evidence as re
        _,state,folder,ack=self.recent_fixture(age_seconds=13*3600)
        root=folder.parent
        lock=root.parent/"deploy.lock";lock.touch(mode=0o600)
        storage=root.parent/"storage";storage.mkdir()
        image="sha256:"+"e"*64
        app={"Config":{"Image":image,"User":"node","Labels":{"org.opencontainers.image.revision":self.e["revision"]}},
             "HostConfig":{"RestartPolicy":{"Name":"unless-stopped","MaximumRetryCount":0},"ReadonlyRootfs":True},
             "Mounts":[{"Source":str(storage),"Destination":"/app/storage","Type":"bind","RW":True}],
             "NetworkSettings":{"Networks":{"fixture":{}}}}
        schema={"format":1,"operation":"check","decision":"no-op",
                "expectedStateSha256":"a"*64,"schemaContractSha256":"b"*64,
                "evidenceSha256":"c"*64,"pending":[],"reconciliation":[],
                "writeAuthorized":False,"deployAuthorized":False}
        origin=a.timestamp(state["captured_at"])
        stamp=(origin-dt.timedelta(seconds=60)).strftime("%Y-%m-%dT%H:%M:%SZ")
        ai=(1,2,int(a.timestamp(stamp).timestamp())*10**9)
        si=(1,3,ai[2]+1,ai[2]+1)
        anchor={"format":1,"live":self.e["revision"],"old_id":self.e["old_id"],
                "runtime_sha256":cap.runtime_sha(app),"schema_plan_sha256":a.digest(schema),
                "storage_identity_sha256":cap.epoch_storage_identity(app),
                "release_inventory_sha256":a.digest([]),"coverage_sha256":"a"*64}
        araw=offsite.json_bytes(anchor)
        scope={"format":1,"kind":"compatible-ui-continuity-v1",
               "anchor_sha256":hashlib.sha256(araw).hexdigest(),
               "coverage_sha256":anchor["coverage_sha256"],
               "storage_scope_sha256":cap.continuity_storage_identity(app)}
        sraw=offsite.json_bytes(scope)
        anchor_path=root.parent/"recent-ui-anchor.json"
        scope_path=root.parent/"recent-ui-continuity.json"
        cp.durable_json(anchor_path,anchor);cp.durable_json(scope_path,scope)
        epoch=cp.capture_epoch_record({"schema_not_before":stamp,"schema_plan_sha256":anchor["schema_plan_sha256"],
            "storage_identity_sha256":anchor["storage_identity_sha256"],
            "epoch_ledger_sha256":a.digest({"anchor_sha256":scope["anchor_sha256"],
                "anchor_identity":list(ai),"release_inventory_sha256":anchor["release_inventory_sha256"]})},
            capture_name=folder.name,revision=self.e["revision"],old_id=self.e["old_id"],
            captured_at=state["captured_at"],snapshot_id=state["snapshot_id"],
            evidence_sha256=hashlib.sha256((folder/"sealed/backup-evidence.json").read_bytes()).hexdigest())
        cp.durable_json(folder/cp.CAPTURE_EPOCH,epoch)
        old={"expected_revision":self.e["revision"],"expected_container":self.e["old_id"],
             "expected_image":image,"backup_root":root,"lock":lock,
             "export":self.export,"acks":ack.parent,"signers":self.signers}
        fixture=self
        cipher_path=root.parent/"checkpoint.cms"
        subprocess.run(["openssl","cms","-encrypt","-binary","-aes-256-cbc",
            "-in",str(Path(self.fixture.name)/"plain"),"-outform","DER",
            "-recip",str(self.cert),"-out",str(cipher_path)],check=True)
        cipher=cipher_path.read_bytes()
        new_e={**self.e,"encrypted_sha256":hashlib.sha256(cipher).hexdigest()}
        self.assertNotEqual(new_e["encrypted_sha256"],self.e["encrypted_sha256"])
        class Adapter:
            c=old
            m=SimpleNamespace(run=lambda *args:None)
            running=True
            def __init__(self):self.events=[]
            def attest(self,revision,ident,*,running):
                fixture.assertEqual((revision,ident,running),(old["expected_revision"],old["expected_container"],self.running))
            def identity(self):return app
            def preflight(self):fixture.assertTrue(self.running)
            def stop(self):self.events.append("stop");self.running=False
            def resume(self):self.events.append("resume");self.running=True
            def snapshot(self,path,stamp):
                fixture.assertFalse(self.running);self.events.append("snapshot")
                path.mkdir()
                return {k:fixture.e[k] for k in ("native_tree_sha256","relay_logical_sha256","totals","workspaces")}
            def encrypt(self,path,output):
                fixture.assertTrue(self.running);self.events.append("encrypt")
                output.write_bytes(cipher);output.chmod(0o600)
                return new_e["encrypted_sha256"]
        adapter=Adapter()
        real_wait=re.wait_verified
        def wait(root_path,acks,ident,signers,reader_uid,**kwargs):
            self.assertTrue(adapter.running);adapter.events.append("independent-wait")
            if reject_new:raise ValueError("fixture invalid independent signature")
            value={"id":ident,"manifest_sha256":hashlib.sha256((root_path/ident/"manifest.json").read_bytes()).hexdigest(),
                   "verified_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
                   "restore":{**{k:new_e[k] for k in offsite.BOUND},"independent_restore":"operator-verified-pass"}}
            dest=acks/(ident+".json");dest.write_bytes(self.signed(value));dest.chmod(0o600)
            return real_wait(root_path,acks,ident,signers,reader_uid,**{**kwargs,"wait_seconds":2})
        reader=SimpleNamespace(pw_uid=self.uid,pw_gid=self.gid)
        with patch.object(cap.release_evidence,"protected_ancestors"), \
             patch.object(cap,"read_epoch_anchor",return_value=(anchor,araw,ai)), \
             patch.object(cap,"read_continuity_scope",return_value=(scope,sraw,si)), \
             patch.object(cap.release_schema_probe,"read",return_value=schema), \
             patch.object(re,"wait_verified",side_effect=wait), \
             patch.object(offsite,"RESERVE",0), \
             patch.object(ch.shutil,"disk_usage",return_value=SimpleNamespace(free=100*1024**3)):
            def refresh():
                return ch.refresh_ui_checkpoint(adapter,reader,anchor_path,"f"*64,
                    precheck=lambda:True,minimum_free_bytes=20*1024**3,uid=self.uid)
            if reject_new:
                with self.assertRaisesRegex(ValueError,"invalid independent signature"):refresh()
                self.assertIsNone(cap.read_ui_checkpoint(anchor_path,root,uid=self.uid))
                self.assertTrue(adapter.running)
                self.assertEqual(adapter.events,["stop","snapshot","resume","encrypt","independent-wait"])
                return
            result=refresh()
            self.assertTrue(adapter.running)
            self.assertEqual(adapter.events,["stop","snapshot","resume","encrypt","independent-wait"])
            self.assertNotEqual(result["snapshot_id"],state["snapshot_id"])
            checkpoint,raw=cap.read_ui_checkpoint(anchor_path,root,uid=self.uid)
            self.assertEqual(checkpoint["base"]["prior_snapshot_id"],state["snapshot_id"])
            self.assertEqual(checkpoint["snapshot_id"],result["snapshot_id"])
            self.assertEqual(anchor_path.read_bytes(),araw)
            self.assertEqual(scope_path.read_bytes(),sraw)
            self.assertTrue(folder.exists())
            selected=ch.select_continuity_ui_capture(adapter,anchor_path,self.uid,"f"*64,uid=self.uid)
            self.assertEqual(selected["checkpoint_sha256"],hashlib.sha256(raw).hexdigest())
            self.assertEqual(selected["capture_name"],checkpoint["capture_name"])
            with self.assertRaisesRegex(ValueError,"Exact staged checkpoint differs"):
                cap.observe_ui_continuity(adapter,anchor_path,scope_path,folder.name,self.uid,
                                          "f"*64,running=True,uid=self.uid)
            adapter.events.clear()
            self.assertIsNone(refresh())
            self.assertEqual(adapter.events,[])
            current=root/checkpoint["capture_name"]/cap.UI_CHECKPOINT
            current.write_bytes(raw+b" ")
            with self.assertRaisesRegex(ValueError,"Immutable checkpoint receipt differs"):
                ch.select_continuity_ui_capture(adapter,anchor_path,self.uid,"f"*64,uid=self.uid)

    def test_periodic_checkpoint_requires_new_signed_receipt_and_keeps_original_audit(self):
        self.checkpoint_fixture()

    def test_periodic_checkpoint_rejected_signature_does_not_publish_or_extend_origin(self):
        self.checkpoint_fixture(reject_new=True)

    def test_capture_orchestration_resumes_before_sealing_and_signed_proof(self):
        from ops import capture_point, release_evidence
        root = self.export.parent/"captures"
        root.mkdir(mode=0o700)
        lock = self.export.parent/"deploy.lock"
        lock.touch(mode=0o600)
        acks = self.export.parent/"acks"
        acks.mkdir(mode=0o700)
        fixture = self
        class Adapter:
            def __init__(self):
                self.running = True
                self.events = []
                self.fail = None
            def attest(self, revision, ident, *, running):
                fixture.assertEqual((revision, ident), (fixture.e["revision"], fixture.e["old_id"]))
                fixture.assertEqual(self.running, running)
                self.events.append(("attest", running))
            def stop(self):
                self.events.append("stop")
                self.running = False
                if self.fail == "stop":
                    raise RuntimeError("stop failed")
            def snapshot(self, folder, stamp):
                self.events.append("snapshot")
                fixture.assertFalse(self.running)
                if self.fail == "snapshot":
                    raise RuntimeError("snapshot failed")
                folder.mkdir(mode=0o700)
                return {k:fixture.e[k] for k in ("native_tree_sha256","relay_logical_sha256","totals","workspaces")}
            def resume(self):
                self.events.append("resume")
                if self.fail == "resume":
                    raise RuntimeError("resume failed")
                self.running = True
            def encrypt(self, folder, output):
                self.events.append("encrypt")
                fixture.assertTrue(self.running)
                output.write_bytes(fixture.cipher)
                output.chmod(0o600)
                return fixture.e["encrypted_sha256"]
        adapter = Adapter()
        def publish(source, captured_at):
            self.assertTrue(adapter.running)
            adapter.events.append("publish")
            with patch.object(offsite,"RESERVE",0):
                return offsite.publish(source,self.export,self.gid,captured_at=captured_at,uid=self.uid)
        def wait(ident):
            self.assertTrue(adapter.running)
            adapter.events.append("wait")
            raw = (self.export/ident/"manifest.json").read_bytes()
            value = {"id":ident,"manifest_sha256":hashlib.sha256(raw).hexdigest(),
                     "verified_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
                     "restore":{**{k:self.e[k] for k in offsite.BOUND},
                                "independent_restore":"operator-verified-pass"}}
            offsite.acknowledge(self.export,acks,ident,self.signed(value),self.signers,3600,self.uid)
            return release_evidence.wait_verified(self.export,acks,ident,self.signers,self.uid,
                                                   max_age=3600,wait_seconds=2,uid=self.uid)
        def run(publisher=publish, waiter=wait, observe=None):
            return capture_point.capture(adapter,root,lock,expected_revision=self.e["revision"],
                 expected_container=self.e["old_id"],publish=publisher,wait=waiter,uid=self.uid,
                 observe_epoch=observe)
        def state_files():
            return [json.loads(p.read_bytes()) for p in root.glob("*/state.json")]
        observation={"schema_not_before":"2026-01-01T00:00:00Z",
            "schema_plan_sha256":"a"*64,"storage_identity_sha256":"b"*64,"epoch_ledger_sha256":"c"*64}
        def observe():
            self.assertFalse(adapter.running)
            adapter.events.append("epoch")
            return dict(observation)
        result = run(observe=observe)
        self.assertFalse(result["deploy_authorized"])
        self.assertTrue(adapter.running)
        self.assertEqual(adapter.events,[("attest",True),"stop",("attest",False),"epoch",
            "snapshot",("attest",False),"epoch",("attest",False),"resume",("attest",True),"encrypt",
            ("attest",True),"publish","wait",("attest",True)])
        self.assertEqual(state_files()[0]["phase"],"VERIFIED")
        self.assertEqual(state_files()[0]["snapshot_id"],result["snapshot_id"])
        self.assertTrue((self.export/result["snapshot_id"]/"recovery.cms").exists())
        folder=next(root.glob("offsite-capture-*"))
        record_path=folder/capture_point.CAPTURE_EPOCH
        record_raw=record_path.read_bytes()
        record=json.loads(record_raw)
        self.assertEqual(record,capture_point.capture_epoch_record(observation,
            capture_name=folder.name,revision=self.e["revision"],old_id=self.e["old_id"],
            captured_at=result["captured_at"],snapshot_id=result["snapshot_id"],
            evidence_sha256=hashlib.sha256((folder/"sealed/backup-evidence.json").read_bytes()).hexdigest()))
        def verify(binding=record):
            return release_evidence.verify_recent_capture(root,folder.name,self.export,acks,self.signers,
                self.uid,expected_revision=self.e["revision"],expected_container=self.e["old_id"],
                schema_not_before=observation["schema_not_before"],journal_not_before_ns=0,
                uid=self.uid,epoch_binding=binding)
        proof=verify()
        self.assertEqual(proof["capture_epoch_sha256"],hashlib.sha256(record_raw).hexdigest())
        self.assertFalse(proof["deploy_authorized"])
        for field in ("schema_plan_sha256","storage_identity_sha256","epoch_ledger_sha256","capture_evidence_sha256"):
            with self.subTest(field=field),self.assertRaises(ValueError):
                verify({**record,field:"0"*64})
        record_path.unlink()
        with self.assertRaises(FileNotFoundError):verify()
        self.assertNotIn("capture_epoch_sha256",verify(None))
        record_path.write_bytes(record_raw);record_path.chmod(0o644)
        with self.assertRaises(ValueError):verify()
        record_path.chmod(0o600)
        record_path.write_bytes(record_raw+b" ")
        with self.assertRaises(ValueError):verify()
        record_path.write_bytes(record_raw)
        self.assertEqual(verify(),proof)
        adapter.events.clear()
        observations=iter([observation,{**observation,"epoch_ledger_sha256":"f"*64}])
        with self.assertRaisesRegex(ValueError,"epoch changed"):
            run(observe=lambda:next(observations))
        self.assertTrue(adapter.running)
        self.assertNotIn("encrypt",adapter.events)
        self.assertEqual(len(list(root.glob("*/capture-epoch.json"))),1)
        for failure in ("stop","snapshot"):
            adapter.events.clear()
            adapter.fail = failure
            with self.assertRaises(RuntimeError):
                run()
            self.assertTrue(adapter.running)
            self.assertIn("resume",adapter.events)
            self.assertNotIn("encrypt",adapter.events)
        adapter.fail = None
        adapter.events.clear()
        import fcntl
        with lock.open("r+") as locked:
            fcntl.flock(locked,fcntl.LOCK_EX|fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                run()
        self.assertEqual(adapter.events,[])
        adapter.fail = "resume"
        with self.assertRaisesRegex(RuntimeError,"resume failed"):
            run()
        self.assertFalse(adapter.running)
        self.assertIn("NATIVE_CAPTURED",{s["phase"] for s in state_files()})
        adapter.running = True
        adapter.fail = None
        adapter.events.clear()
        with self.assertRaisesRegex(ValueError,"Prior incomplete capture"):
            run()
        self.assertEqual(adapter.events,[])

    def test_protected_capture_epoch_observer_uses_actual_host_and_noop_schema_inputs(self):
        from ops import capture_host as ch, capture_point, release_approval, release_schema_probe
        import copy, socket, types
        root=self.export.parent
        backups=root/"epoch-backups";backups.mkdir(mode=0o700)
        journal=backups/"compatible-release-fixture0";journal.mkdir(mode=0o700)
        capture_point.durable_json(journal/"state.json",{"phase":"ACCEPTED"})
        sockets=root/"pg-sockets";sockets.mkdir(mode=0o700)
        password=root/"fixture-password";password.write_text("synthetic-not-a-secret")
        password.chmod(0o600)
        media=root/"media";media.mkdir(mode=0o700)
        with socket.socket(socket.AF_UNIX) as sock:
            # Unix-domain paths are limited to ~108 bytes. Use the actual
            # fixture directory if it fits, otherwise a short private temp.
            sock.bind(str(sockets/".s.PGSQL.5432"))
            app={"Id":self.e["old_id"],"Image":"sha256:"+"a"*64,
                 "Config":{"User":"node","Labels":{"revision":self.e["revision"]},
                    "Env":["PGHOST=/fixture/socket","PGDATABASE=velour","PGUSER=velour_fixture",
                           "PGPASSWORD_FILE=/fixture/password"]},
                 "HostConfig":{"ReadonlyRootfs":True,"Privileged":False,"AutoRemove":False,
                               "RestartPolicy":{"Name":"unless-stopped","MaximumRetryCount":0}},
                 "Mounts":[{"Type":"bind","Source":str(sockets),"Destination":"/fixture/socket"},
                           {"Type":"bind","Source":str(password),"Destination":"/fixture/password"},
                           {"Type":"bind","Source":str(media),"Destination":"/fixture/media"}],
                 "NetworkSettings":{"Networks":{}},
                 "State":{"Running":False,"ExitCode":0}}
            report={"format":1,"operation":"check","decision":"no-op",
                "expectedStateSha256":"a"*64,"schemaContractSha256":"b"*64,
                "evidenceSha256":"c"*64,"pending":[],"reconciliation":[],
                "writeAuthorized":False,"deployAuthorized":False}
            calls=[]
            def run(*args,timeout):
                calls.append(args)
                self.assertEqual(args,release_schema_probe.command(app,app["Image"]))
                self.assertIn("--network=none",args)
                self.assertIn("--read-only",args)
                self.assertEqual(args[-1],"--check")
                self.assertNotIn("synthetic-not-a-secret",args)
                self.assertEqual(timeout,120)
                return json.dumps(report)
            m=types.SimpleNamespace(run=run)
            class Adapter:
                c={"expected_revision":app["Config"]["Labels"]["revision"],
                   "expected_container":app["Id"],"expected_image":app["Image"],
                   "backup_root":backups}
                def __init__(self):self.m=m
                def attest(self,revision,ident,*,running):
                    self_outer.assertEqual((revision,ident,running),
                        (self.c["expected_revision"],self.c["expected_container"],app["State"]["Running"]))
                def identity(self):return copy.deepcopy(app)
            self_outer=self
            adapter=Adapter()
            anchor_path=root/"epoch-anchor.json"
            inventory=ch.epoch_release_inventory(backups,self.uid)
            anchor={"format":1,"live":adapter.c["expected_revision"],"old_id":app["Id"],
                "runtime_sha256":ch.runtime_sha(app),
                "schema_plan_sha256":release_approval.digest(report),
                "storage_identity_sha256":ch.epoch_storage_identity(app),
                "release_inventory_sha256":inventory[0],"coverage_sha256":"d"*64}
            capture_point.durable_json(anchor_path,anchor)
            # Exercise real protected relative opens/modes, fixture UID only;
            # production root-owned ancestor requirement is not relaxed.
            with patch.object(ch.release_evidence,"protected_ancestors",return_value=None):
                def observe():return ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid)
                first=observe()
                self.assertEqual(first,observe())
                self.assertEqual(first["schema_plan_sha256"],anchor["schema_plan_sha256"])
                self.assertEqual(first["storage_identity_sha256"],anchor["storage_identity_sha256"])
                self.assertEqual(len(calls),2)
                app["State"]["Running"]=True
                self.assertEqual(ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid,running=True),first)
                self.assertEqual(len(calls),2) # no offline DB probe while running
                from ops import compatible_host
                name="offsite-capture-fixture0"
                folder=backups/name;folder.mkdir(mode=0o700)
                record={"format":1,"live":anchor["live"],"old_id":anchor["old_id"],"capture_name":name,
                        "snapshot_id":"snap-"+offsite.utc().strftime("%Y%m%dT%H%M%SZ")+"-"+"a"*12,
                        "capture_evidence_sha256":"a"*64,**first}
                record_path=folder/capture_point.CAPTURE_EPOCH
                capture_point.durable_json(record_path,record)
                host=types.SimpleNamespace(c={"recent":{"anchor":str(anchor_path),"capture_name":name}},
                    adapter=adapter,old=adapter.c,old_id=anchor["old_id"])
                def bound(running=True,active=None):
                    return compatible_host.Host.recent_epoch(host,running=running,active=active,uid=self.uid)
                self.assertEqual(bound(),record)
                self.assertEqual(len(calls),2)
                capture_point.durable_json(record_path,{**record,"epoch_ledger_sha256":"0"*64})
                with self.assertRaisesRegex(ValueError,"differs from current host observation"):bound()
                capture_point.durable_json(record_path,record)
                app["State"]["Running"]=False
                self.assertEqual(bound(False),record)
                work=backups/"compatible-release-fixture1";work.mkdir(mode=0o700)
                state={"phase":"RECENT_RECOVERY_RECHECK_INTENT","live":anchor["live"],"old_id":anchor["old_id"]}
                capture_point.durable_json(work/"state.json",state)
                active=(work.name,offsite.json_bytes(state))
                self.assertEqual(ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid,active=active),first)
                with self.assertRaisesRegex(ValueError,"Incomplete release history"):observe()
                with self.assertRaisesRegex(ValueError,"Active release journal changed"):
                    ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid,active=(work.name,b"{}"))
                with self.assertRaisesRegex(ValueError,"Invalid exact active release journal"):
                    ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid,active=("compatible-release-missing0",b"{}"))
                other=backups/"server-release-fixture2";other.mkdir(mode=0o700)
                capture_point.durable_json(other/"state.json",{"phase":"HOLD"})
                with self.assertRaisesRegex(ValueError,"Incomplete release history"):
                    ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid,active=active)
                (work/"state.json").unlink();work.rmdir()
                with self.assertRaisesRegex(ValueError,"Active release journal changed"):
                    ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid,
                        active=(other.name,offsite.json_bytes({"phase":"HOLD"})))
                queued={**state,"recovery_mode":"local-verified-encrypted-queue",
                        "fresh_independent_restore_verified":False,"queue_delivery":"queued",
                        "local_queue_sha256":"a"*64}
                capture_point.durable_json(other/"state.json",queued)
                self.assertEqual(ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid,
                    active=(other.name,offsite.json_bytes(queued))),first)
                for changed in ({"fresh_independent_restore_verified":True},
                                {"queue_delivery":"restored"},{"phase":"SCHEMA_RECHECK_INTENT"}):
                    value={**queued,**changed}
                    capture_point.durable_json(other/"state.json",value)
                    with self.assertRaisesRegex(ValueError,"Active release journal changed"):
                        ch.observe_capture_epoch(adapter,anchor_path,uid=self.uid,
                            active=(other.name,offsite.json_bytes(value)))
                (other/"state.json").unlink();other.rmdir()
                self.assertNotIn(str(root),json.dumps(first))
                self.assertNotIn("coverage_sha256",first)
                self.assertLessEqual(release_approval.timestamp(first["schema_not_before"]),offsite.utc())
                for field in ("runtime_sha256","schema_plan_sha256","storage_identity_sha256","release_inventory_sha256"):
                    with self.subTest(field=field):
                        capture_point.durable_json(anchor_path,{**anchor,field:"0"*64})
                        with self.assertRaisesRegex(ValueError,"differs from reviewed anchor"):observe()
                capture_point.durable_json(anchor_path,anchor)
                # Same pathname, different actual mount identity.
                media.rename(root/"old-media");media.mkdir(mode=0o700)
                with self.assertRaisesRegex(ValueError,"differs from reviewed anchor"):observe()
                media.rmdir();(root/"old-media").rename(media)
                report["expectedStateSha256"]="e"*64
                with self.assertRaisesRegex(ValueError,"differs from reviewed anchor"):observe()
                report["expectedStateSha256"]="a"*64
                report["decision"]="pending"
                with self.assertRaisesRegex(ValueError,"no-op schema plan"):observe()
                report["decision"]="no-op"
                capture_point.durable_json(journal/"state.json",{"phase":"HOLD"})
                with self.assertRaisesRegex(ValueError,"Incomplete release history"):observe()
                capture_point.durable_json(journal/"state.json",{"phase":"ACCEPTED"})
                with self.assertRaisesRegex(ValueError,"differs from reviewed anchor"):observe()
                # Changed timestamp alone invalidates prior inventory. Reanchor
                # only in this synthetic test; no public minting path exists.
                anchor["release_inventory_sha256"]=ch.epoch_release_inventory(backups,self.uid)[0]
                capture_point.durable_json(anchor_path,anchor)
                self.assertNotEqual(observe()["epoch_ledger_sha256"],first["epoch_ledger_sha256"])
                anchor_path.chmod(0o644)
                with self.assertRaisesRegex(ValueError,"Unprotected"):observe()
                anchor_path.chmod(0o600)
                raw=anchor_path.read_bytes()
                anchor_path.write_bytes(raw+b" ")
                with self.assertRaisesRegex(ValueError,"Invalid reviewed epoch anchor"):observe()
                anchor_path.unlink()
                with self.assertRaises(FileNotFoundError):observe()
                capture_point.durable_json(anchor_path,anchor)
                before=anchor_path.read_bytes()
                actual=ch.release_schema_probe.read
                def replace_anchor(*args):
                    value=actual(*args)
                    capture_point.durable_json(anchor_path,anchor)
                    return value
                with patch.object(ch.release_schema_probe,"read",side_effect=replace_anchor):
                    with self.assertRaisesRegex(ValueError,"changed during observation"):observe()
                self.assertEqual(anchor_path.read_bytes(),before)
                app["State"]["Running"]=True
                with self.assertRaises(AssertionError):observe()

    def test_capture_host_config_fingerprint_and_resume_does_not_depend_on_healthy_deps(self):
        from ops import capture_host
        import copy, types
        app = {"Id":self.e["old_id"], "Image":"sha256:"+"a"*64,
               "Config":{"User":"node","Labels":{"revision":self.e["revision"]}},
               "HostConfig":{"ReadonlyRootfs":True,"Privileged":False,"AutoRemove":False,
                             "RestartPolicy":{"Name":"unless-stopped","MaximumRetryCount":0}},
               "Mounts":[{"Destination":"/app"}],
               "NetworkSettings":{"Networks":{"bridge":{"NetworkID":"a","EndpointID":"old"}}},
               "State":{"Running":False,"ExitCode":0}}
        changed = copy.deepcopy(app)
        changed["NetworkSettings"]["Networks"]["bridge"]["EndpointID"]="new"
        changed["NetworkSettings"]["Networks"]["bridge"]["NetworkID"]=""
        self.assertEqual(capture_host.runtime_sha(app),capture_host.runtime_sha(changed))
        changed["HostConfig"]["Privileged"]=True
        self.assertNotEqual(capture_host.runtime_sha(app),capture_host.runtime_sha(changed))
        root = self.export.parent
        calls=[]
        def deps():
            raise RuntimeError("dependency unhealthy")
        def resume():
            calls.append("resume")
        helper=types.SimpleNamespace(ROOT=root,NAME="private-universe",
            inspect=lambda _:app,rev=lambda x:x["Config"]["Labels"]["revision"],
            running_apps=lambda:set(),deps=deps,resume_old=resume)
        config={"backup_root":root/"backups","lock":root/"deploy.lock",
                "expected_container":app["Id"],"expected_image":app["Image"],
                "expected_revision":self.e["revision"],"recipient":root/"cert",
                "runtime_sha256":capture_host.runtime_sha(app)}
        adapter=capture_host.ReviewedAdapter(config,helper,None)
        adapter.resume()
        self.assertEqual(calls,["resume"])
        app["Id"]="f"*64
        with self.assertRaisesRegex(ValueError,"identity changed"):
            adapter.resume()
        self.assertEqual(calls,["resume"])


    def test_historical_replacement_reconciliation_requires_real_signed_ack_and_preserves_journal(self):
        from ops import capture_host as ch, capture_point as cp, restore_snapshot as rs
        import copy, sqlite3, types
        root=self.export.parent
        backups=root/"backups";backups.mkdir(mode=0o700)
        journal=backups/"offsite-capture-fixture1";journal.mkdir(mode=0o700)
        native=journal/"native";native.mkdir(mode=0o700)
        bundle=native/"bundle-fixture";bundle.mkdir(mode=0o700)
        (bundle/"manifest.json").write_bytes(offsite.json_bytes({
            "format":2,"workspaces":[{}],"totals":self.e["totals"]}))
        db=sqlite3.connect(native/"relay.sqlite")
        db.execute("CREATE TABLE fixture (id INTEGER)");db.commit();db.close()
        self.e["native_tree_sha256"]=rs.tree(bundle)
        self.e["relay_logical_sha256"]=rs.relay_hash(native/"relay.sqlite")
        self.write_source()
        ident=self.publish()
        state={"revision":self.e["revision"],"old_id":self.e["old_id"],
               "phase":"NATIVE_CAPTURED","captured_at":self.captured_at}
        cp.durable_json(journal/"state.json",state)
        raw=(journal/"state.json").read_bytes()
        proof={"id":ident,"manifest_sha256":hashlib.sha256((self.export/ident/"manifest.json").read_bytes()).hexdigest(),
               "verified_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
               "restore":{**{k:self.e[k] for k in offsite.BOUND},"independent_restore":"operator-verified-pass"}}
        ack=self.signed(proof)
        acks=root/"acks";acks.mkdir(mode=0o700)
        offsite.acknowledge(self.export,acks,ident,ack,self.signers,3600,self.uid)
        old={"Id":self.e["old_id"],"Image":"sha256:"+"a"*64,
             "Config":{"Env":["VELOUR_AI_MODE=pilot"],"User":"node","Image":"old-tag"},
             "HostConfig":{"RestartPolicy":{"Name":"no","MaximumRetryCount":0},"ReadonlyRootfs":True},
             "Mounts":[{"Destination":"/app"}],"NetworkSettings":{"Networks":{}},
             "State":{"Running":False}}
        live=copy.deepcopy(old);live["Id"]="f"*64;live["Config"]["Env"]=["VELOUR_AI_MODE=off"]
        live["Config"]["Image"]="new-tag";live["HostConfig"]["RestartPolicy"]["Name"]="unless-stopped"
        live["State"]["Running"]=True
        receipt={"classification":"historical-reconciliation","original_state_sha256":hashlib.sha256(raw).hexdigest(),
                 "signed_ack_sha256":hashlib.sha256(ack).hexdigest(),"snapshot_id":ident,
                 "original_container":old["Id"],"recovered_container":live["Id"],
                 "independent_restore_verified":True,"proof":proof,"deploy_authorized":False}
        rp=journal/"reconciliation-receipt.json";cp.durable_json(rp,receipt)
        lock=root/"lock";lock.touch(mode=0o600)
        c={"backup_root":backups,"lock":lock,"expected_container":live["Id"],
           "expected_revision":self.e["revision"],"export":self.export,"acks":acks,"signers":self.signers}
        adapter=types.SimpleNamespace(c=c,preflight=lambda:None,identity=lambda:live,
            m=types.SimpleNamespace(inspect=lambda _:old,rev=lambda _:self.e["revision"]))
        reader=types.SimpleNamespace(pw_uid=self.uid)
        # Only ownership plumbing is adapted to the non-root fixture UID.
        # Signature, native/relay checks and journal binding are real.
        real_dir=offsite.dir_fd
        def private(p,limit):
            fd=real_dir(p.parent,self.uid,0o077)
            try:
                with offsite.open_at(fd,p.name,limit,self.uid,0o077) as f:return f.read()
            finally:os.close(fd)
        def run():
            with patch.object(ch,"protected_bytes",side_effect=private):
                return ch.reconcile_replacement(adapter,reader,journal.name,live["Id"],uid=self.uid)
        with self.assertRaisesRegex(ValueError,"Prior incomplete capture"):
            cp.check_prior_captures(backups,self.uid)
        old["State"]["Running"]=True
        with self.assertRaises(ValueError):run()
        old["State"]["Running"]=False
        live["Config"]["Env"].append("UNREVIEWED=1")
        with self.assertRaises(ValueError):run()
        live["Config"]["Env"].pop()
        cp.durable_json(rp,{**receipt,"signed_ack_sha256":"0"*64})
        with self.assertRaises(ValueError):run()
        bad_ack=offsite.json_bytes({"payload":"e30=","signature":"eA=="})
        ap=acks/(ident+".json")
        ap.write_bytes(bad_ack)
        cp.durable_json(rp,{**receipt,"signed_ack_sha256":hashlib.sha256(bad_ack).hexdigest()})
        with self.assertRaises(ValueError):run()
        ap.write_bytes(ack)
        cp.durable_json(rp,receipt)
        original=(bundle/"manifest.json").read_bytes()
        (bundle/"manifest.json").write_bytes(original+b" ")
        with self.assertRaises(ValueError):run()
        (bundle/"manifest.json").write_bytes(original)
        self.assertFalse((journal/cp.RECONCILED).exists())
        self.assertEqual(run(),run())
        cp.check_prior_captures(backups,self.uid)
        self.assertEqual((journal/"state.json").read_bytes(),raw)
        cp.durable_json(rp,{**receipt,"deploy_authorized":True})
        with self.assertRaises(ValueError):cp.check_prior_captures(backups,self.uid)

    def test_capture_time_cannot_be_refreshed_by_republishing(self):
        import datetime as dt
        from ops import recover_once
        original = (offsite.utc()-dt.timedelta(days=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.captured_at = original
        ident = self.publish()
        self.assertIn(original.replace("-", "").replace(":", ""), ident)
        with self.assertRaises(ValueError):
            recover_once.fresh(ident, 86400)
        self.captured_at = offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ")
        with self.assertRaises(ValueError):
            self.publish()
        self.captured_at = (offsite.utc()+dt.timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        with self.assertRaises(ValueError):
            self.publish()

    def test_ack_input_bounded_and_complete(self):
        r,w = os.pipe()
        try:
            os.write(w, b"fixture")
            with os.fdopen(r, "rb", closefd=False) as f:
                with self.assertRaises(ValueError):
                    offsite.bounded_ack_input(f, timeout=0.01)
            os.close(w)
            w = None
            with os.fdopen(r, "rb", closefd=False) as f:
                self.assertEqual(offsite.bounded_ack_input(f), b"")
        finally:
            os.close(r)
            if w is not None:
                os.close(w)
        with tempfile.TemporaryFile() as f:
            f.write(b"x"*(offsite.MAX_META+1))
            f.seek(0)
            with self.assertRaises(ValueError):
                offsite.bounded_ack_input(f)

    def test_worker_retry_ack_without_repeating_restore(self):
        from ops import recover_once
        source = self.export.parent/"reviewed-source"
        source.mkdir()
        def git(*args):
            return subprocess.check_output(["git", "-C", str(source), *args],
                                           stderr=subprocess.DEVNULL).decode().strip()
        git("init", "-b", "main")
        git("config", "user.email", "fixture@example.invalid")
        git("config", "user.name", "Fixture")
        git("commit", "--allow-empty", "-m", "fixture")
        self.e["revision"] = git("rev-parse", "HEAD")
        self.write_source()
        ident = self.publish()
        calls, attempts = [], []
        acks = self.export.parent/"acks"
        acks.mkdir(mode=0o700)
        def restore(snapshot, source, **kwargs):
            calls.append(snapshot)
            p = snapshot/"restore-receipt.json"
            p.write_bytes(offsite.json_bytes({**{k:self.e[k] for k in offsite.BOUND},
                                              "independent_restore":"operator-verified-pass"}))
            p.chmod(0o600)
        def send(req, cap, out, raw):
            attempts.append(raw)
            offsite.acknowledge(self.export, acks, req.split()[1], raw, self.signers, 3600, self.uid)
            if len(attempts) == 1:
                raise ValueError("synthetic lost ACK")
            out.write(b"ACK_ACCEPTED\n")
        def pull(root, ident, fetch):
            return offsite.pull(root, ident, fetch, reserve=0)
        def invoke():
            return recover_once.recover(self.recovery, self.fetch, send, source,
                                        self.signing_key, restore=restore, pull=pull)
        with self.assertRaises(ValueError):
            invoke()
        self.assertEqual(invoke(), ident)
        self.assertEqual(len(calls), 1)
        self.assertEqual(len(attempts), 2)
        self.assertEqual(attempts[0], attempts[1])
        git("commit", "--allow-empty", "-m", "unreviewed revision")
        with self.assertRaises(ValueError):
            invoke()
        self.assertEqual(len(attempts), 2)

    def test_two_reviewed_revisions_and_dirty_or_unknown_source_hold(self):
        from ops import recover_once
        import datetime as dt
        base = self.export.parent
        def checkout(name):
            src=base/name
            src.mkdir()
            def git(*args):
                return subprocess.check_output(["git","-C",str(src),*args],
                                               stderr=subprocess.DEVNULL).decode().strip()
            git("init","-b","main")
            git("config","user.email","fixture@example.invalid")
            git("config","user.name","Fixture")
            (src/"server").mkdir()
            (src/"server"/"main.mjs").write_text(name)
            git("add","server")
            git("commit","-m",name)
            return git("rev-parse","HEAD"),src
        old,old_src=checkout("old-source")
        new,new_src=checkout("new-source")
        sources={old:old_src,new:new_src}
        calls=[]
        def restore(snapshot,source,**kwargs):
            calls.append(source)
            e=offsite.evidence((snapshot/"backup-evidence.json").read_bytes())
            receipt=snapshot/"restore-receipt.json"
            receipt.write_bytes(offsite.json_bytes({**{k:e[k] for k in offsite.BOUND},
                                                    "independent_restore":"operator-verified-pass"}))
            receipt.chmod(0o600)
        acks=base/"acks"
        acks.mkdir(mode=0o700)
        def send(req,cap,out,raw):
            offsite.acknowledge(self.export,acks,req.split()[1],raw,self.signers,3600,self.uid)
            out.write(b"ACK_ACCEPTED\n")
        def pull(root,ident,fetch):
            return offsite.pull(root,ident,fetch,reserve=0)
        def invoke(ident, allowlist=sources):
            return recover_once.recover(self.recovery,self.fetch,send,allowlist,self.signing_key,
                                       ident=ident,restore=restore,pull=pull)
        ids=[]
        for i,revision in enumerate((old,new)):
            self.e["revision"]=revision
            self.captured_at=(offsite.utc()-dt.timedelta(seconds=3-i)).strftime("%Y-%m-%dT%H:%M:%SZ")
            # A new capture has its own encrypted envelope even for identical
            # plaintext; the publisher intentionally rejects ciphertext reuse
            # with different revision/capture evidence.
            cipher=subprocess.run(["openssl","cms","-encrypt","-binary","-aes-256-cbc",
                                   "-outform","DER","-recip",str(self.cert)],
                                  input=b"synthetic backup\n",check=True,stdout=subprocess.PIPE).stdout
            self.e["encrypted_sha256"]=hashlib.sha256(cipher).hexdigest()
            self.write_source(cipher)
            ids.append(self.publish())
            self.assertEqual(invoke(ids[-1]),ids[-1])
        self.assertEqual(calls,[old_src,new_src])
        self.assertEqual(invoke(ids[0]),ids[0])
        self.assertEqual(len(calls),2)
        with self.assertRaisesRegex(ValueError,"not provisioned"):
            invoke(ids[1],{old:old_src})
        (new_src/"server"/"main.mjs").write_text("dirty")
        with self.assertRaisesRegex(ValueError,"source changed"):
            invoke(ids[1])
        self.assertEqual(len(calls),2)
        with self.assertRaisesRegex(ValueError,"overlaps"):
            recover_once.reviewed_source({old:self.recovery},old,self.recovery)
        alias=base/"alias"
        alias.symlink_to(old_src)
        with self.assertRaisesRegex(ValueError,"noncanonical"):
            recover_once.reviewed_source({old:alias},old,self.recovery)

    def test_recovery_reuses_only_registered_identical_restore_inputs(self):
        from ops import recover_once,restore_snapshot
        source=self.export.parent/"reviewed-equivalent"
        source.mkdir()
        def git(*args):
            return subprocess.check_output(["git","-C",str(source),*args],
                stderr=subprocess.DEVNULL).decode().strip()
        git("init","-b","main")
        git("config","user.email","fixture@example.invalid")
        git("config","user.name","Fixture")
        for name in (*restore_snapshot.RECOVERY_INPUTS[1:],
                     "server/postgres-import.mjs","server/postgres-backup.mjs",
                     "public/app.js"):
            path=source/name
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_text("neutral "+name)
        def commit(msg):
            git("add","-A");git("commit","-m",msg);return git("rev-parse","HEAD")
        approved=commit("reviewed")
        (source/"public/app.js").write_text("neutral UI update")
        ui=commit("ui")
        (source/"ops").mkdir();(source/"ops/tool.py").write_text("# neutral")
        tooling=commit("tooling")
        (source/"server/postgres-backup.mjs").write_text("different recovery code")
        changed=commit("backend")
        git("revert","--no-edit",changed)
        (source/"unknown-runtime").write_text("unknown")
        unknown=commit("unknown path")
        git("checkout","--detach",approved)
        allow={approved:source}
        def resolve(rev):
            return recover_once.recovery_source(allow,rev,self.recovery)
        self.assertEqual(resolve(approved),(source,None))
        for rev in (ui,tooling):
            self.assertEqual(resolve(rev),(source,approved))
            proof=restore_snapshot.source_equivalence(source,approved,rev)
            self.assertEqual(proof["reviewed_revision"],approved)
            self.assertEqual(proof["snapshot_revision"],rev)
            self.assertFalse(proof["deploy_authorized"])
        for rev in (changed,unknown,"0"*40):
            with self.subTest(rev=rev),self.assertRaisesRegex(ValueError,"not provisioned"):
                resolve(rev)
        # Exact entries do not silently fall back if the registered source
        # itself is wrong. The explicit rehearsal resolver remains exact.
        with self.assertRaises(ValueError):
            recover_once.recovery_source({**allow,ui:source},ui,self.recovery)
        with self.assertRaises(ValueError):
            recover_once.reviewed_source(allow,ui,self.recovery)
        self.assertEqual(git("rev-parse","HEAD"),approved)
        self.assertEqual(git("status","--porcelain"),"")
        # Dispatch only to the registered code; the snapshot's identity is
        # preserved. This uses a neutral metadata fixture, no real restore.
        ident="snap-"+offsite.utc().strftime("%Y%m%dT%H%M%SZ")+"-"+self.e["encrypted_sha256"][:12]
        snapshot=self.recovery/ident;snapshot.mkdir(mode=0o700)
        evidence=snapshot/"backup-evidence.json"
        evidence.write_bytes(offsite.json_bytes({**self.e,"revision":ui}));evidence.chmod(0o600)
        with patch.object(offsite,"send_receipt") as send_receipt, \
             patch.object(restore_snapshot,"source_equivalence",wraps=restore_snapshot.source_equivalence) as proof:
            from unittest.mock import Mock
            worker=Mock()
            self.assertEqual(recover_once.recover(self.recovery,None,None,allow,None,
                ident=ident,restore=worker,pull=lambda *_:snapshot),ident)
            worker.assert_called_once_with(snapshot=snapshot,source=source,reviewed_revision=approved)
            proof.assert_called_once_with(source,approved,ui)
            send_receipt.assert_called_once()
        (source/"server/postgres-import.mjs").write_text("dirty")
        with self.assertRaises(ValueError):resolve(ui)

    def test_source_map_strict_and_protected(self):
        from ops import recover_once
        # The fixture directory lives under /tmp, so simulate only the ancestor
        # ownership check; real root path protection is tested independently.
        p=self.export.parent/"reviewed-sources.json"
        data={"a"*40:"/srv/fixture/old","b"*40:"/srv/fixture/new"}
        p.write_bytes(offsite.json_bytes(data))
        p.chmod(0o600)
        with self.assertRaisesRegex(ValueError,"ancestor"):
            recover_once.trusted_sources(p,uid=self.uid)
        original=Path.lstat
        def parent_stat(path):
            result=original(path)
            if path in p.parents:
                fields=list(result)
                fields[0]=stat.S_IFDIR|0o755
                fields[4]=self.uid
                return os.stat_result(fields)
            return result
        import stat
        with patch.object(Path,"lstat",parent_stat):
            self.assertEqual(recover_once.trusted_sources(p,uid=self.uid),
                             {k:Path(v) for k,v in data.items()})
            for raw in (b'{"x":1}',b'{}',b'{"x":1,"x":2}',
                        offsite.json_bytes({"a"*40:"/srv/../bad"}),
                        offsite.json_bytes({"a"*40:"/srv/fixture/old","b"*40:"/srv/fixture/old"}),
                        offsite.json_bytes({"a"*40:"/srv/fixture/%i"})):
                p.write_bytes(raw)
                with self.assertRaises(ValueError):
                    recover_once.trusted_sources(p,uid=self.uid)
            p.write_bytes(offsite.json_bytes(data))
            p.chmod(0o666)
            with self.assertRaises(ValueError):
                recover_once.trusted_sources(p,uid=self.uid)

    def test_reject_bad_evidence(self):
        for key, value in (("workspaces", True), ("encrypted_sha256", "../secret"),
                           ("totals", {"mediaCount": -1})):
            with self.assertRaises(ValueError):
                offsite.evidence(offsite.json_bytes({**self.e, key: value}))
        with self.assertRaises(ValueError):
            offsite.object_json(b'{"x":1,"x":2}')

# These tests exercise the verification side of restore without a live cluster.
class RestoreVerification(unittest.TestCase):
    def test_extract_tree_and_reject_links_or_traversal(self):
        import tarfile
        from ops import restore_snapshot as r
        with tempfile.TemporaryDirectory() as td:
            p = Path(td)
            src = p/"tree"
            src.mkdir()
            b = src/"bundle-fixture"
            b.mkdir()
            (b/"manifest.json").write_text('{"format":2,"workspaces":[],"totals":{"mediaCount":0,"mediaBytes":0,"metadataRows":0}}')
            db = __import__("sqlite3").connect(src/"relay.sqlite")
            db.execute("CREATE TABLE fixture (id INTEGER)")
            db.commit()
            db.close()
            with tarfile.open(p/"good.tar", "w") as t:
                t.add(src, arcname=".")
            r.extract(p/"good.tar", p/"raw")
            self.assertEqual(r.tree(b), r.tree(p/"raw"/"bundle-fixture"))
            self.assertEqual(r.relay_hash(src/"relay.sqlite"), r.relay_hash(p/"raw"/"relay.sqlite"))
            e = {"native_tree_sha256":r.tree(b),"workspaces":0,
                 "totals":{"mediaCount":0,"mediaBytes":0,"metadataRows":0}}
            r.verify_tree(p/"raw"/"bundle-fixture",e)
            for i, name in enumerate(("../escape", "bundle-fixture/link", "/absolute", "plaintext")):
                tar = p/("bad"+str(i)+".tar")
                with tarfile.open(tar, "w") as t:
                    m = tarfile.TarInfo(name)
                    if i == 1:
                        m.type = tarfile.SYMTYPE
                        m.linkname = "/etc/passwd"
                    else:
                        m.size = 1
                    t.addfile(m, io.BytesIO(b"x") if i != 1 else None)
                with self.assertRaises(ValueError):
                    r.extract(tar, p/("bad"+str(i)))
            self.assertFalse((p/"escape").exists())

if __name__ == "__main__":
    unittest.main()


class HistoricalReleaseInventory(unittest.TestCase):
    def test_wallpaper_journal_is_terminal_history_not_an_active_exemption(self):
        from ops import capture_host as cap, capture_point as cp
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)
            uid=os.getuid()
            ordinary=root/"compatible-release-fixture0"
            legacy=root/"server-release-wallpaper-fixture1"
            for folder in (ordinary,legacy):
                folder.mkdir(mode=0o700)
                cp.durable_json(folder/"state.json",{"phase":"ACCEPTED"})
            digest,boundary,rows,states=cap.epoch_release_inventory(root,uid,include_rows=True)
            self.assertEqual([r[0] for r in rows],[ordinary.name,legacy.name])
            self.assertEqual(set(states),{ordinary.name,legacy.name})
            self.assertEqual(digest,hashlib.sha256(offsite.json_bytes(rows)).hexdigest())
            self.assertEqual(boundary,max((folder/"state.json").stat().st_mtime_ns
                                          for folder in (ordinary,legacy)))
            raw=(legacy/"state.json").read_bytes()
            self.assertEqual(rows[1][1],hashlib.sha256(raw).hexdigest())
            self.assertEqual(rows[1][2],rows[1][1])
            self.assertEqual(cap.epoch_release_inventory(root,uid),(digest,boundary))
            with self.assertRaisesRegex(ValueError,"Invalid exact active release journal"):
                cap.epoch_release_inventory(root,uid,active=(legacy.name,raw))
            cp.durable_json(legacy/"state.json",{"phase":"ROLLED_BACK"})
            self.assertNotEqual(cap.epoch_release_inventory(root,uid)[0],digest)
            cp.durable_json(legacy/"state.json",{"phase":"HOLD"})
            with self.assertRaisesRegex(ValueError,"Incomplete release history"):
                cap.epoch_release_inventory(root,uid)
            cp.durable_json(legacy/"state.json",{"phase":"ACCEPTED"})
            for name in ("server-release-unknown-fixture2",
                         "server-release-wallpaper-short",
                         "compatible-release-wallpaper-fixture2"):
                bad=root/name
                bad.mkdir(mode=0o700)
                cp.durable_json(bad/"state.json",{"phase":"ACCEPTED"})
                with self.subTest(name=name),self.assertRaisesRegex(ValueError,"Unexpected release journal name"):
                    cap.epoch_release_inventory(root,uid)
                (bad/"state.json").unlink()
                bad.rmdir()
            linked=root/"server-release-wallpaper-fixture3"
            linked.symlink_to(legacy,target_is_directory=True)
            with self.assertRaises(OSError):
                cap.epoch_release_inventory(root,uid)
