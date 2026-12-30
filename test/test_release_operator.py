"""Neutral tests only: no installed host, Docker, approval or deployment."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from ops import release_operator as r


class ReleaseOperator(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.repo = self.root / "source"
        self.repo.mkdir()
        (self.repo / "ops").mkdir()
        for name in r.MODULES | {"release_operator.py"}:
            (self.repo / "ops" / name).write_bytes(("neutral " + name).encode())
        def git(*args):
            return subprocess.check_output(["git", "-C", str(self.repo), *args], stderr=subprocess.DEVNULL)
        git("init")
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "add", ".")
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "neutral")
        self.sha = git("rev-parse", "HEAD").decode().strip()
        self.bundle = self.root / "bundle"
        self.report = r.stage(self.repo, self.sha, self.bundle)
        self.trust = {"format": 1, "revision": self.sha, "manifest_sha256": self.report["manifest_sha256"]}
        self.uid = os.getuid()

    def verify(self):
        return r.verify_bundle(self.bundle, self.trust, uid=self.uid)

    def test_exact_git_source_not_worktree(self):
        p = self.repo / "ops" / "compatible_host.py"
        p.write_text("changed working file")
        other = self.root / "other"
        self.assertEqual(r.stage(self.repo, self.sha, other), self.report)
        self.assertEqual((other / p.name).read_bytes(), (self.bundle / p.name).read_bytes())
        self.assertEqual(self.verify()["revision"], self.sha)
        with self.assertRaises(FileExistsError):
            r.stage(self.repo, self.sha, self.bundle)

    def test_unapproved_or_modified_bundle(self):
        self.verify()
        with self.assertRaises(ValueError):
            r.verify_bundle(self.bundle, {**self.trust,"manifest_sha256":"a"*64}, uid=self.uid)
        p = self.bundle / "compatible_host.py"
        p.chmod(0o644)
        with self.assertRaises(ValueError):
            self.verify()
        p.write_bytes(b"modified")
        p.chmod(0o444)
        with self.assertRaises(ValueError):
            self.verify()

    def test_extra_import_symlink_and_hardlink_rejected(self):
        extra = self.bundle / "json.py"
        extra.write_text("neutral")
        with self.assertRaises(ValueError):
            self.verify()
        extra.unlink()
        p = self.bundle / "compatible_host.py"
        saved = self.root / "saved"
        p.rename(saved)
        p.symlink_to(saved)
        with self.assertRaises((ValueError, OSError)):
            self.verify()
        p.unlink()
        p.hardlink_to(saved)
        with self.assertRaises(ValueError):
            self.verify()

    def test_fixed_dispatch_no_extra_arguments(self):
        self.assertEqual(r.invocation(self.bundle, "activate"),
            ["/usr/bin/python3","-B","-E","-s","-S",str(self.bundle/"compatible_host.py"),
             "--config",str(r.REQUEST),"--approval-file",str(r.APPROVAL)])
        self.assertNotIn("--confirm-target",r.invocation(self.bundle,"activate"))
        self.assertNotIn("GH_TOKEN",r.ENV)
        with self.assertRaises(ValueError):
            r.invocation(self.bundle, "arbitrary")

    def test_server_dispatch_requires_distinct_protected_request_and_approval(self):
        self.assertEqual(r.invocation(self.bundle,"server-activate"),
            ["/usr/bin/python3","-B","-E","-s","-S",str(self.bundle/"server_host.py"),
             "--config",str(r.SERVER_REQUEST),"--approval-file",str(r.SERVER_APPROVAL)])
        self.assertEqual(r.invocation(self.bundle,"server-describe")[-1],"--describe-approval")
        self.assertNotEqual(r.SERVER_APPROVAL,r.APPROVAL)
        value=self.verify()
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
             patch.object(r,"protected_ancestors"), \
             patch.object(r,"protected_file",side_effect=[b"fixture",ValueError("server approval missing")]) as read, \
             patch.object(r.subprocess,"run") as run:
            with self.assertRaises(ValueError):r.local_operator("server-activate")
            self.assertEqual(read.call_args_list[0].args[0],r.SERVER_REQUEST)
            self.assertEqual(read.call_args_list[1].args[0],r.SERVER_APPROVAL)
            run.assert_not_called()

    def test_fixed_readonly_delivery_and_reuse_dispatch(self):
        value=self.verify()
        for mode,request,tail in (
                ("delivery-plan",r.REQUEST,["--describe-delivery"]),
                ("server-reuse",r.SERVER_REQUEST,["--describe-reuse",str(r.ORIGINAL_CI)]),
                ("server-describe-forward-hold",r.SERVER_REQUEST,["--describe-forward-hold"])):
            with self.subTest(mode=mode), \
                 patch.object(r,"installed",return_value=(self.bundle,self.trust,value)) as installed, \
                 patch.object(r,"protected_ancestors"), \
                 patch.object(r,"protected_file",return_value=b"fixture") as read, \
                 patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],0)) as run:
                self.assertEqual(r.local_operator(mode),0)
                expected=[request]+([r.ORIGINAL_CI] if mode=="server-reuse" else [])
                self.assertEqual([x.args[0] for x in read.call_args_list],expected)
                command=r.invocation(self.bundle,mode)
                self.assertEqual(command[-len(tail):],tail)
                self.assertNotIn("--approval-file",command)
                self.assertEqual(installed.call_count,2)
                run.assert_called_once_with(command,cwd=self.bundle,env=r.ENV,
                    stdin=subprocess.DEVNULL,check=False)
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
             patch.object(r,"protected_ancestors"), \
             patch.object(r,"protected_file",side_effect=[b"fixture",ValueError("original CI missing")]), \
             patch.object(r.subprocess,"run") as run:
            with self.assertRaises(ValueError):r.local_operator("server-reuse")
            run.assert_not_called()

    def test_server_prepare_fixed_protected_ci_no_approval_or_activation(self):
        value=self.verify()
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
             patch.object(r,"protected_ancestors"), \
             patch.object(r,"protected_file",return_value=b"fixture") as read, \
             patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],0)) as run:
            self.assertEqual(r.local_operator("server-prepare"),0)
            self.assertEqual([x.args[0] for x in read.call_args_list],[r.SERVER_REQUEST,r.NEXT_CI])
            command=r.invocation(self.bundle,"server-prepare")
            self.assertEqual(command[-2:],["--prepare-next",str(r.NEXT_CI)])
            self.assertNotIn("--approval-file",command)
            run.assert_called_once_with(command,cwd=self.bundle,env=r.ENV,
                    stdin=subprocess.DEVNULL,check=False)

    def test_fixed_automatic_prepare_and_capture_refresh(self):
        value=self.verify()
        for mode,tail in (("server-prepare-auto","--prepare-auto"),("server-refresh-capture","--refresh-capture")):
            with self.subTest(mode=mode), \
                 patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
                 patch.object(r,"protected_ancestors"), \
                 patch.object(r,"protected_file",return_value=b"fixture") as read, \
                 patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],0)) as run:
                self.assertEqual(r.local_operator(mode),0)
                self.assertEqual([x.args[0] for x in read.call_args_list],[r.SERVER_REQUEST])
                command=r.invocation(self.bundle,mode)
                self.assertEqual(command[-1],tail)
                self.assertNotIn("--approval-file",command)
                run.assert_called_once_with(command,cwd=self.bundle,env=r.ENV,
                    stdin=subprocess.DEVNULL,check=False)

    def test_fixed_delivery_dispatch_with_optional_existing_approval(self):
        value=self.verify()
        for present in (False,True):
            with self.subTest(present=present), \
                 patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
                 patch.object(r,"protected_ancestors"), \
                 patch.object(r,"protected_file",return_value=b"fixture") as read, \
                 patch.object(Path,"exists",return_value=present), \
                 patch.object(Path,"is_symlink",return_value=False), \
                 patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],0)) as run:
                self.assertEqual(r.local_operator("server-deliver-main"),0)
                self.assertEqual([x.args[0] for x in read.call_args_list],
                                 [r.SERVER_REQUEST]+([r.SERVER_APPROVAL] if present else []))
                command=r.invocation(self.bundle,"server-deliver-main")
                self.assertEqual(command[-2:],["--deliver-main",str(r.SERVER_APPROVAL)])
                run.assert_called_once_with(command,cwd=self.bundle,env=r.ENV,
                                            stdin=subprocess.DEVNULL,check=False)

    def test_fixed_forward_capture_requires_separate_protected_permit(self):
        value=self.verify()
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
             patch.object(r,"protected_ancestors"), \
             patch.object(r,"protected_file",return_value=b"fixture") as read, \
             patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],0)) as run:
            self.assertEqual(r.local_operator("server-prepare-forward-recovery"),0)
            self.assertEqual([x.args[0] for x in read.call_args_list],[r.SERVER_REQUEST,r.FORWARD_CAPTURE])
            command=r.invocation(self.bundle,"server-prepare-forward-recovery")
            self.assertEqual(command[-2:],["--prepare-forward-recovery",str(r.FORWARD_CAPTURE)])
            self.assertNotIn("--approval-file",command)
            run.assert_called_once_with(command,cwd=self.bundle,env=r.ENV,
                                        stdin=subprocess.DEVNULL,check=False)

    def test_forward_activation_requires_distinct_fixed_capture_and_resume_approvals(self):
        value=self.verify()
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
             patch.object(r,"protected_ancestors"), \
             patch.object(r,"protected_file",return_value=b"fixture") as read, \
             patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],0)) as run:
            self.assertEqual(r.local_operator("server-activate-forward-recovery"),0)
            self.assertEqual([x.args[0] for x in read.call_args_list],
                             [r.SERVER_REQUEST,r.FORWARD_CAPTURE,r.FORWARD_APPROVAL])
            command=r.invocation(self.bundle,"server-activate-forward-recovery")
            self.assertEqual(command[-4:],["--activate-forward-recovery",str(r.FORWARD_APPROVAL),
                                           "--forward-capture-permit",str(r.FORWARD_CAPTURE)])
            self.assertNotIn("--approval-file",command)
            run.assert_called_once_with(command,cwd=self.bundle,env=r.ENV,
                                        stdin=subprocess.DEVNULL,check=False)

    def test_forward_reconciliation_has_distinct_fixed_protected_approval(self):
        value=self.verify()
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
             patch.object(r,"protected_ancestors"), \
             patch.object(r,"protected_file",return_value=b"fixture") as read, \
             patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],0)) as run:
            self.assertEqual(r.local_operator("server-describe-forward-reconciliation"),0)
            self.assertEqual([x.args[0] for x in read.call_args_list],[r.SERVER_REQUEST])
            self.assertEqual(r.invocation(self.bundle,"server-describe-forward-reconciliation")[-1],
                             "--describe-forward-reconciliation")
            read.reset_mock();run.reset_mock()
            self.assertEqual(r.local_operator("server-reconcile-forward-recovery"),0)
            self.assertEqual([x.args[0] for x in read.call_args_list],[r.SERVER_REQUEST,r.FORWARD_RECONCILE])
            command=r.invocation(self.bundle,"server-reconcile-forward-recovery")
            self.assertEqual(command[-2:],["--reconcile-forward-recovery",str(r.FORWARD_RECONCILE)])
            self.assertNotIn("--approval-file",command)
            run.assert_called_once_with(command,cwd=self.bundle,env=r.ENV,
                                        stdin=subprocess.DEVNULL,check=False)

    def test_fixed_reconciliation_only_dispatches_with_both_protected_inputs(self):
        value=self.verify()
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
             patch.object(r,"protected_ancestors"), \
             patch.object(r,"protected_file",return_value=b"fixture") as read, \
             patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],0)) as run:
            self.assertEqual(r.local_operator("server-reconcile-prepared"),0)
            self.assertEqual([x.args[0] for x in read.call_args_list],[r.SERVER_REQUEST,r.NEXT_CI,r.RECONCILE])
            command=r.invocation(self.bundle,"server-reconcile-prepared")
            self.assertEqual(command[-4:],["--reconcile-prepared",str(r.RECONCILE),"--reconcile-ci",str(r.NEXT_CI)])
            self.assertNotIn("--approval-file",command)
            run.assert_called_once_with(command,cwd=self.bundle,env=r.ENV,stdin=subprocess.DEVNULL,check=False)

    def test_real_flat_bundle_ci_imports_without_checkout_or_network(self):
        import shutil
        source=Path(r.__file__).parent
        flat=self.root/"real-flat";flat.mkdir()
        for name in r.MODULES:
            shutil.copyfile(source/name,flat/name)
        result=subprocess.run(["/usr/bin/python3","-B","-E","-s","-S","-c",
              "import release_ci_host, server_host; assert release_ci_host.c.REPO == 'Stellmoire/Private-Universe'"],
              cwd=flat,env=r.ENV,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10)
        self.assertEqual(result.returncode,0,result.stderr.decode())
        self.assertEqual({p.name for p in flat.iterdir()},r.MODULES)

    def test_no_dispatch_when_trust_or_approval_fails(self):
        with patch.object(r,"installed",side_effect=ValueError("not trusted")), patch.object(r.subprocess,"run") as run:
            with self.assertRaises(ValueError):
                r.local_operator("activate")
            run.assert_not_called()
        value = self.verify()
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)), \
             patch.object(r,"protected_ancestors"), \
             patch.object(r,"protected_file",side_effect=[b"fixture",ValueError("approval missing")]), \
             patch.object(r.subprocess,"run") as run:
            with self.assertRaises(ValueError):
                r.local_operator("activate")
            run.assert_not_called()

    def test_activation_delegates_once_after_recheck(self):
        value = self.verify()
        with patch.object(r,"installed",return_value=(self.bundle,self.trust,value)) as installed, \
             patch.object(r,"protected_ancestors"), patch.object(r,"protected_file",return_value=b"fixture"), \
             patch.object(r.subprocess,"run",return_value=subprocess.CompletedProcess([],2)) as run:
            self.assertEqual(r.local_operator("activate"),2)
            self.assertEqual(installed.call_count,2)
            run.assert_called_once_with(r.invocation(self.bundle,"activate"),cwd=self.bundle,env=r.ENV,
                                        stdin=subprocess.DEVNULL,check=False)

    def test_duplicate_trust_field_rejected(self):
        with self.assertRaises(ValueError):
            r.decode(b'{"format":1,"format":1}')
