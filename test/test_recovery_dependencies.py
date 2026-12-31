import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from ops import restore_snapshot as r


class RecoveryDependencyTests(unittest.TestCase):
    def test_fixed_probe_timeout_and_exact_receipt(self):
        node=Path("/fixture/node")
        source=Path("/fixture/source")
        from unittest.mock import Mock
        run=Mock(return_value=b"RECOVERY_DEPENDENCY_PASS")
        r.verify_recovery_dependencies(run,node,source)
        run.assert_called_once_with([node,"--input-type=module","--eval",r.RECOVERY_DEPENDENCY_PROBE],
                                    cwd=source,timeout=15,capture=True)
        for value in (b"",b"RECOVERY_DEPENDENCY_PASS\nunexpected",b"RECOVERY_DEPENDENCY_HOLD"):
            with self.assertRaisesRegex(ValueError,"RECOVERY_DEPENDENCY_HOLD"):
                r.verify_recovery_dependencies(Mock(return_value=value),node,source)
        for error in (subprocess.TimeoutExpired("node",15),subprocess.CalledProcessError(2,"node"),FileNotFoundError()):
            with self.assertRaisesRegex(ValueError,"RECOVERY_DEPENDENCY_HOLD"):
                r.verify_recovery_dependencies(Mock(side_effect=error),node,source)

    @unittest.skipUnless(shutil.which("node"),"Node required for generated module probe")
    def test_local_module_readiness_and_negative_cases(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td).resolve()
            source=root/"source"
            source.mkdir()
            node=Path(shutil.which("node")).resolve()
            package={"dependencies":{"pg":"8.23.1"}}
            lock={"packages":{"":{"dependencies":{"pg":"8.23.1"}},"node_modules/pg":{"version":"8.23.1"}}}
            (source/"package.json").write_text(json.dumps(package))
            (source/"package-lock.json").write_text(json.dumps(lock))
            def run(args,*,cwd,timeout,capture):
                self.assertTrue(capture)
                return subprocess.check_output(args,cwd=cwd,timeout=timeout,stderr=subprocess.PIPE,
                    env={"PATH":"/usr/bin:/bin","LANG":"C.UTF-8","HOME":str(root)}).strip()
            def denied():
                with self.assertRaisesRegex(ValueError,"RECOVERY_DEPENDENCY_HOLD"):
                    r.verify_recovery_dependencies(run,node,source)
            def module(folder):
                folder.mkdir(parents=True)
                (folder/"package.json").write_text(json.dumps({"name":"pg","version":"8.23.1","main":"index.cjs"}))
                (folder/"index.cjs").write_text("module.exports={Client:class Client{},Pool:class Pool{}};\n")
            denied()
            # A package resolved from a parent node_modules must not substitute.
            outside=root/"node_modules"/"pg"
            module(outside)
            denied()
            (source/"node_modules").mkdir()
            pg=source/"node_modules"/"pg"
            pg.symlink_to(outside,target_is_directory=True)
            denied()
            pg.unlink()
            module(pg)
            r.verify_recovery_dependencies(run,node,source)
            (pg/"package.json").write_text(json.dumps({"name":"pg","version":"8.23.0","main":"index.cjs"}))
            denied()
            (pg/"package.json").write_text(json.dumps({"name":"pg","version":"8.23.1","main":"index.cjs"}))
            bad=pg/"index.cjs"
            bad.write_text("require('missing-fixture-transitive');\n")
            denied()
            bad.write_text("module.exports={Client:class Client{},Pool:class Pool{}};\n")
            lock["packages"]["node_modules/pg"]["version"]="8.23.0"
            (source/"package-lock.json").write_text(json.dumps(lock))
            denied()

    def test_preflight_order_before_sensitive_operations(self):
        # Exercise the actual restore() control flow with synthetic identity
        # and a failed dependency probe, not the decrypt/DB commands.
        with tempfile.TemporaryDirectory() as td:
            root=Path(td).resolve()
            snapshot=root/"snap-20261231T000000Z-aaaaaaaaaaaa"
            work=root/"work"
            source=root/"source"
            for p in (snapshot,work,source):p.mkdir(mode=0o700)
            for name in ("manifest.json","backup-evidence.json","recovery.cms"):
                (snapshot/name).write_bytes(b"fixture")
                (snapshot/name).chmod(0o600)
            key=root/"key";key.write_bytes(b"fixture");key.chmod(0o600)
            from hashlib import sha256
            h=sha256(b"fixture").hexdigest()
            calls=[]
            def run(args,**kw):
                calls.append(args)
                if args[-1]=="HEAD":output=b"a"*40
                elif "status" in args:output=b""
                elif args[-1]=="--version":output=b"postgres (PostgreSQL) 18.7" if args[0].endswith("/postgres") else b"v22.22.1"
                elif "--eval" in args:raise subprocess.CalledProcessError(2,args)
                else:self.fail("Unexpected sensitive command: "+repr(args[:2]))
                return subprocess.CompletedProcess(args,0,stdout=output)
            from types import SimpleNamespace
            with patch.object(r.os,"geteuid",return_value=1234), \
                 patch.object(r.offsite,"manifest",return_value={"evidence_sha256":h,"archive_bytes":7,"archive_sha256":h}), \
                 patch.object(r.offsite,"evidence",return_value={"revision":"a"*40,"encrypted_sha256":h}), \
                 patch.object(r.os,"statvfs",return_value=SimpleNamespace(f_bavail=10**9,f_frsize=4096)), \
                 patch.object(r.subprocess,"run",side_effect=run):
                with self.assertRaisesRegex(ValueError,"RECOVERY_DEPENDENCY_HOLD"):
                    r.restore(snapshot,work,source,root/"bin",root/"share",root/"node",key,root/"cert")
            self.assertEqual(len(calls),5)
            self.assertIn("--eval",calls[-1])
            self.assertFalse((snapshot/"restore-receipt.json").exists())
            self.assertFalse(any(work.rglob("native.tar")))
            self.assertFalse(any(work.rglob("postmaster.pid")))
            logs=list(work.rglob("restore.log"))
            self.assertEqual(len(logs),1)
            self.assertIn(b"RECOVERY_DEPENDENCY_HOLD\n",logs[0].read_bytes())



class RecoverySourceReadinessTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node") and shutil.which("git"),"Node and Git required")
    def test_exact_source_readiness_and_drift(self):
        import contextlib
        import io
        from ops import recover_once as worker
        with tempfile.TemporaryDirectory() as td:
            base=Path(td).resolve()
            source,archive,work,bin_dir=(base/n for n in ("source","archive","work","bin"))
            for p in (source,archive,work,bin_dir):p.mkdir(mode=0o700)
            node=Path(shutil.which("node")).resolve()
            if subprocess.check_output([node,"--version"]).strip()!=b"v22.22.1":
                self.skipTest("Exact reviewed Node runtime required")
            def git(*args):
                return subprocess.check_output(["git","-C",str(source),*args],stderr=subprocess.DEVNULL).decode().strip()
            git("init","-b","main")
            git("config","user.email","fixture@example.invalid")
            git("config","user.name","Fixture")
            (source/"server").mkdir()
            for name in ("server/postgres-import.mjs","server/postgres-backup.mjs","Dockerfile",".dockerignore"):
                (source/name).write_text("neutral fixture\n")
            package={"dependencies":{"pg":"8.23.1"}}
            lock={"packages":{"":{"dependencies":{"pg":"8.23.1"}},"node_modules/pg":{"version":"8.23.1"}}}
            (source/"package.json").write_text(json.dumps(package))
            (source/"package-lock.json").write_text(json.dumps(lock))
            git("add","-A");git("commit","-m","fixture")
            revision=git("rev-parse","HEAD")
            pg=source/"node_modules"/"pg"
            pg.mkdir(parents=True)
            (pg/"package.json").write_text(json.dumps({"name":"pg","version":"8.23.1","main":"index.cjs"}))
            (pg/"index.cjs").write_text("module.exports={Client:class Client{},Pool:class Pool{}};\n")
            postgres=bin_dir/"postgres"
            postgres.write_text("#!/bin/sh\n[ \"$1\" = --version ] || exit 99\nprintf 'postgres (PostgreSQL) 18.7\\n'\n")
            postgres.chmod(0o700)
            args=[source,revision,archive,work,node,bin_dir]
            def check(*a):
                with patch.object(worker.os,"geteuid",return_value=1234):
                    return worker.source_readiness(*(a or args))
            first=check()
            self.assertEqual(first["revision"],revision)
            self.assertEqual(first["node_version"],"v22.22.1")
            self.assertEqual(first["postgres_version"],"postgres (PostgreSQL) 18.7")
            self.assertEqual(first["dependency_readiness"],"pass")
            self.assertIs(first["restore_verified"],False)
            self.assertIs(first["deploy_authorized"],False)
            self.assertEqual(first["lock_sha256"],worker.offsite.sha(source/"package-lock.json"))
            self.assertEqual(first["node_sha256"],worker.offsite.sha(node))
            self.assertEqual(first["postgres_sha256"],worker.offsite.sha(postgres))
            self.assertEqual(check({revision:source},*args[1:]),first)
            # No files or transport/keys touched by the CLI branch.
            cli=["check-source","--source",str(source),"--revision",revision,
                 "--root",str(archive),"--work-root",str(work),"--node",str(node),"--pg-bin",str(bin_dir)]
            with patch.object(worker.os,"geteuid",return_value=1234), \
                 patch.object(worker,"recover",side_effect=AssertionError("restore invoked")), \
                 patch.object(worker.offsite,"ssh_fetch",side_effect=AssertionError("transport invoked")), \
                 contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(worker.main(cli),0)
                self.assertEqual(json.loads(out.getvalue()),first)
            self.assertEqual(list(archive.iterdir()),[])
            self.assertEqual(list(work.iterdir()),[])
            for bad in ([{},*args[1:]],[source,"0"*40,*args[2:]],
                        [source,"HEAD",*args[2:]],[source,revision,source,work,node,bin_dir],
                        [source,revision,archive,archive,node,bin_dir]):
                with self.assertRaises((ValueError,OSError)):
                    check(*bad)
            original=(source/"server/postgres-import.mjs").read_text()
            (source/"server/postgres-import.mjs").write_text("dirty")
            with self.assertRaises(ValueError):check()
            (source/"server/postgres-import.mjs").write_text(original)
            module=(pg/"index.cjs").read_text()
            (pg/"index.cjs").unlink()
            with self.assertRaisesRegex(ValueError,"RECOVERY_DEPENDENCY_HOLD"):check()
            (pg/"index.cjs").write_text(module)
            original_pg=postgres.read_text()
            postgres.write_text(original_pg.replace("18.7","17.9"))
            with self.assertRaisesRegex(ValueError,"version mismatch"):check()
            postgres.write_text(original_pg)
            # Simulate replacement after the actual dependency probe.
            probe=r.verify_recovery_dependencies
            def change(*a):
                probe(*a)
                postgres.write_text(original_pg+"# changed\n")
            with patch.object(r,"verify_recovery_dependencies",side_effect=change):
                with self.assertRaisesRegex(ValueError,"changed during readiness"):check()
            postgres.write_text(original_pg)
            self.assertEqual(check(),first)
            self.assertEqual(list(archive.iterdir()),[])
            self.assertEqual(list(work.iterdir()),[])

    def test_root_cannot_check_source(self):
        from ops import recover_once as worker
        with patch.object(worker.os,"geteuid",return_value=0):
            with self.assertRaisesRegex(ValueError,"Dedicated recovery user"):
                worker.source_readiness(None,None,None,None,None,None)


if __name__=="__main__":
    unittest.main()
