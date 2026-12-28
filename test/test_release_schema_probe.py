"""Neutral host probe fixtures: no Docker daemon or database access."""
import copy
import os
from pathlib import Path
import socket
import tempfile
import unittest

from ops import release_schema_probe as p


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
