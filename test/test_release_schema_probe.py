"""Neutral host probe fixtures: no Docker daemon or database access."""
import copy
import os
from pathlib import Path
import socket
import tempfile
import unittest

from ops import release_schema_probe as p, capture_point, offsite, migration_intent, release_approval


class SchemaProbe(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root=Path(self.temp.name)
        self.socket=root/"socket"
        self.socket.mkdir(mode=0o700)
        sock=socket.socket(socket.AF_UNIX)
        self.addCleanup(sock.close)
        sock.bind(str(self.socket/".s.PGSQL.5432"))
        self.password=root/"password"
        self.password.write_text("synthetic-fixture-only")
        self.password.chmod(0o600)
        self.image="sha256:"+"a"*64
        self.container={
            "State":{"Running":False,"ExitCode":0},
            "Config":{"User":"node","Env":["PGHOST=/fixture/socket","PGPORT=5432",
                "PGDATABASE=velour","PGUSER=velour_fixture","PGPASSWORD_FILE=/fixture/password",
                "OTHER_FIXTURE=not-forwarded"]},
            "Mounts":[{"Type":"bind","Source":str(self.socket),"Destination":"/fixture/socket"},
                      {"Type":"bind","Source":str(self.password),"Destination":"/fixture/password"}]}
        self.report={"format":1,"operation":"check","decision":"no-op",
            "expectedStateSha256":"a"*64,"schemaContractSha256":"b"*64,"evidenceSha256":"c"*64,
            "pending":[],"reconciliation":[],"writeAuthorized":False,"deployAuthorized":False}

    def test_only_exact_read_only_mounts_and_fixed_entrypoint(self):
        args=p.command(self.container,self.image)
        self.assertIn("--network=none",args)
        self.assertIn("--read-only",args)
        self.assertIn("--pull=never",args)
        self.assertIn("--user=node",args)
        self.assertIn("--no-healthcheck",args)
        self.assertEqual(args[-3:],(self.image,"/app/server/postgres-migration-plan-cli.mjs","--check"))
        self.assertEqual(sum(x.startswith("type=bind,") for x in args),2)
        self.assertTrue(all(x.endswith(",readonly") for x in args if x.startswith("type=bind,")))
        self.assertNotIn("OTHER_FIXTURE",str(args))
        self.assertNotIn("synthetic-fixture-only",str(args))

    def test_reject_running_ambient_credentials_and_ambiguous_mount(self):
        for fault in ("running","password","duplicate","remote","mount","overlap","image","symlink"):
            with self.subTest(fault=fault):
                c=copy.deepcopy(self.container)
                image=self.image
                if fault=="running":c["State"]["Running"]=True
                elif fault=="password":c["Config"]["Env"].append("PGPASSWORD=secret")
                elif fault=="duplicate":c["Config"]["Env"].append("PGUSER=velour_other")
                elif fault=="remote":c["Config"]["Env"][0]="PGHOST=remote"
                elif fault=="mount":c["Mounts"][0]["Type"]="volume"
                elif fault=="overlap":c["Mounts"].append({"Type":"bind","Source":str(self.socket),"Destination":"/fixture"})
                elif fault=="image":image="latest"
                else:
                    link=self.password.parent/"link"
                    link.symlink_to(self.password)
                    c["Mounts"][1]["Source"]=str(link)
                with self.assertRaises((ValueError,OSError)):p.command(c,image)

    def test_exact_noop_only_and_no_untrusted_fields(self):
        self.assertEqual(p.noop(self.report),self.report)
        for change in ({"decision":"pending"},{"decision":"reconciliation-required"},
                       {"decision":"hold"},{"pending":[{}]},{"writeAuthorized":True},
                       {"deployAuthorized":True},{"format":True},{"extra":"unknown"},
                       {"expectedStateSha256":"bad"}):
            with self.subTest(change=change):
                with self.assertRaises(ValueError):p.noop({**self.report,**change})


    def test_legacy_read_report_is_distinct_and_fixed(self):
        report={"format":1,"operation":"legacy-ui-check","decision":"compatible-runtime",
            "legacyLayoutSha256":sorted(p.LEGACY_LAYOUTS)[0],"evidenceSha256":"c"*64,
            "versionedLedgerPresent":False,"writeAuthorized":False,"deployAuthorized":False}
        calls=[]
        def run(*args,**kwargs):
            calls.append(args)
            self.assertEqual(args[-4:],(self.image,"--input-type=module","-e",p.LEGACY_UI_PROGRAM))
            self.assertIn("--network=none",args);self.assertIn("--read-only",args)
            self.assertNotIn("OTHER_FIXTURE",str(args))
            return offsite.json_bytes(report).decode()
        self.assertEqual(p.read_legacy_ui(run,self.container,self.image),report)
        self.assertEqual(len(calls),1)
        with self.assertRaises(ValueError):p.noop(report)
        with self.assertRaises(ValueError):p.legacy_ui_report(self.report)
        for changes in ({"versionedLedgerPresent":True},{"writeAuthorized":True},
                        {"legacyLayoutSha256":"0"*64},{"format":True},{"extra":1}):
            with self.assertRaises(ValueError):p.legacy_ui_report({**report,**changes})

    def dispatch_fixture(self):
        self.container["Id"]="d"*64
        self.container["Config"]["Labels"]={"org.opencontainers.image.revision":"e"*40}
        self.work=self.password.parent/"server-release-fixture"
        self.work.mkdir(mode=0o700)
        self.before={**self.report,"decision":"pending","pending":[{
            "id":"0002-fixture","checksum":"1"*64,"kind":"additive","scope":"canonical",
            "before":"b"*64,"after":"f"*64}]}
        self.after={**self.report,"expectedStateSha256":"2"*64,"schemaContractSha256":"f"*64}
        self.approved={"nonce":"3"*64,"approval_sha256":"4"*64}
        self.state={"phase":"MIGRATION_INTENT","live":"e"*40,"target":"f"*40,
            "old_id":"d"*64,"image":self.image,"approval":self.approved,
            "migration_plan_sha256":release_approval.digest(self.before),
            "expected_applied":1,"expected_reconciled":0,"recovery_proof_sha256":"5"*64,
            "snapshot_id":"snap-"+offsite.utc().strftime("%Y%m%dT%H%M%SZ")+"-"+"6"*12,
            "migration_worker":migration_intent.worker_name(self.work,"d"*64)}
        self.receipt={"format":1,"operation":"advance","before":self.before,"after":self.after,
            "applied":1,"reconciled":0,"writeAuthorized":False,"deployAuthorized":False}
        capture_point.durable_json(self.work/"state.json",self.state)
        self.calls=[]
        return dict(work=self.work,backup_root=self.work.parent,expected=self.before,
                    counts=(1,0),approved=self.approved,target="f"*40,uid=os.getuid())

    def run_advance(self,*args,**kwargs):
        self.calls.append(args)
        state=offsite.object_json((self.work/"state.json").read_bytes())
        self.assertEqual(state["phase"],"MIGRATION_DISPATCHED")
        self.assertEqual(args[-4:-1],("--input-type=module","-e",p.ADVANCE_PROGRAM))
        self.assertEqual(offsite.object_json(args[-1]),{"expectedPlan":self.before,"expectedCounts":[1,0]})
        self.assertIn(state["migration_worker"],args)
        self.assertIn("--network=none",args)
        self.assertIn("--restart=no",args)
        self.assertIn("--read-only",args)
        self.assertEqual(sum(a.startswith("type=bind,") for a in args),2)
        self.assertNotIn("OTHER_FIXTURE",str(args))
        self.assertNotIn("synthetic-fixture-only",str(args))
        return offsite.json_bytes(self.receipt).decode()

    def test_server_plan_reader_does_not_weaken_compatible_noop(self):
        self.dispatch_fixture()
        read=lambda *a,**k:offsite.json_bytes(self.before).decode()
        self.assertEqual(p.read_server_plan(read,self.container,self.image),self.before)
        with self.assertRaises(ValueError):p.read(read,self.container,self.image)

    def test_exact_durable_dispatch_is_single_use_and_fixed(self):
        args=self.dispatch_fixture()
        self.assertEqual(p.advance(self.run_advance,self.container,self.image,**args),self.receipt)
        with self.assertRaises(ValueError):p.advance(self.run_advance,self.container,self.image,**args)
        self.assertEqual(len(self.calls),1)

    def test_dispatch_rejects_journal_drift_before_worker(self):
        args=self.dispatch_fixture()
        for change in ({"phase":"RECOVERY_VERIFIED"},{"target":"0"*40},{"image":"sha256:"+"0"*64},
                       {"old_id":"0"*64},{"migration_plan_sha256":"0"*64},
                       {"expected_applied":2},{"expected_applied":True},
                       {"approval":{}},{"recovery_proof_sha256":None},
                       {"migration_worker":"wrong"},{"snapshot_id":"snap-20000101T000000Z-"+"0"*12}):
            with self.subTest(change=change):
                capture_point.durable_json(self.work/"state.json",{**self.state,**change})
                with self.assertRaises(ValueError):p.advance(self.run_advance,self.container,self.image,**args)
        capture_point.durable_json(self.work/"state.json",self.state)
        self.container["State"]["Running"]=True
        with self.assertRaises(ValueError):p.advance(self.run_advance,self.container,self.image,**args)
        self.assertEqual(self.calls,[])

    def test_lost_worker_result_is_not_replayed(self):
        args=self.dispatch_fixture()
        def lost(*a,**k):
            self.run_advance(*a,**k)
            raise TimeoutError("fixture lost response")
        with self.assertRaises(TimeoutError):p.advance(lost,self.container,self.image,**args)
        self.assertEqual(offsite.object_json((self.work/"state.json").read_bytes())["phase"],"MIGRATION_DISPATCHED")
        with self.assertRaises(ValueError):p.advance(self.run_advance,self.container,self.image,**args)
        self.assertEqual(len(self.calls),1)
