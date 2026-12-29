"""Neutral server evidence fixtures: no installed host or production writes."""
import base64
import copy
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
from types import SimpleNamespace
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from ops import server_host as h, compatible_host as ch, release_approval as a, offsite


class ServerEvidence(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.repo=self.root/"repo";self.repo.mkdir()
        self.git("init","-b","main")
        self.git("config","user.name","Fixture")
        self.git("config","user.email","fixture@example.invalid")
        for path in sorted(set(ch.ASSETS)|{"server/main.mjs","package.json","package-lock.json","Dockerfile",".dockerignore"}):
            self.write(path, json.dumps({"name":"fixture","scripts":{"check":"old"},"dependencies":{}})
                       if path=="package.json" else "neutral "+path)
        self.live=self.commit("baseline")
        self.write("server/main.mjs","new server")
        self.write("server/new.mjs","new migration")
        self.write("package.json",json.dumps({"name":"fixture","scripts":{"check":"new"},"dependencies":{}}))
        self.target=self.commit("target")
        self.plan,self.old,self.new=h.source_plan(self.repo,self.live,self.target)
        self.base="sha256:"+"a"*64;self.image="sha256:"+"b"*64
        self.artifact={**{k:self.plan[k] for k in ("live","target","source_tree","old_runtime_sha256",
            "target_runtime_sha256","runtime_delta_sha256")},"base_image":self.base,"image":self.image,
            "ci_sha256":"c"*64,"assets":{p:self.new[p] for p in ch.ASSETS}}
        self.config={"expected_container":"d"*64,"runtime_sha256":"e"*64}
        self.binding=h.rehearsal_binding(self.config,self.artifact,self.plan)

    def git(self,*args):
        return subprocess.check_output(["git","-C",str(self.repo),*args],stderr=subprocess.DEVNULL).decode().strip()

    def write(self,path,raw):
        p=self.repo/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(raw)

    def commit(self,message):
        self.git("add","-A");self.git("commit","-m",message)
        sha=self.git("rev-parse","HEAD");self.git("update-ref","refs/remotes/origin/main",sha)
        return sha

    def test_exact_git_inventory_and_script_only_package_change(self):
        self.assertEqual(self.new["server/new.mjs"],hashlib.sha256(b"new migration").hexdigest())
        self.assertEqual(self.plan["target_runtime_sha256"],a.digest(self.new))
        self.assertEqual(self.plan["runtime_delta_sha256"],a.digest(["package.json","server/main.mjs","server/new.mjs"]))
        self.write("server/main.mjs","dirty checkout")
        self.assertEqual(h.source_plan(self.repo,self.live,self.target),(self.plan,self.old,self.new))

    def test_reject_dependency_build_runtime_removal_and_symlink(self):
        cases=[("package-lock.json","different"),("Dockerfile","different"),
               ("package.json",json.dumps({"name":"fixture","scripts":{},"dependencies":{"new":"1"}}))]
        for path,raw in cases:
            self.git("reset","--hard",self.target)
            self.write(path,raw)
            target=self.commit("changed")
            with self.assertRaises(ValueError):h.source_plan(self.repo,self.live,target)
        self.git("reset","--hard",self.target)
        (self.repo/"server/main.mjs").unlink()
        with self.assertRaises(ValueError):h.source_plan(self.repo,self.live,self.commit("removed"))
        self.git("reset","--hard",self.target)
        (self.repo/"server/link.mjs").symlink_to("main.mjs")
        with self.assertRaises(ValueError):h.source_plan(self.repo,self.live,self.commit("symlink"))

    def test_tooling_only_is_not_a_server_image_release(self):
        self.write("ops/server_rehearsal.py","# neutral")
        target=self.commit("tooling only")
        with self.assertRaisesRegex(ValueError,"No classified application release required"):
            h.source_plan(self.repo,self.target,target)

    def test_prepared_reuse_binds_both_ci_revisions_without_relabeling(self):
        def ci(revision,run):
            return offsite.json_bytes({"repository":ch.REPO,"revision":revision,"run_id":run,
                "event":"push","status":"completed","conclusion":"success"})
        original=ci(self.target,12)
        self.artifact["ci_sha256"]=hashlib.sha256(original).hexdigest()
        self.write("ops/release_gate.py","# neutral")
        latest=self.commit("tooling only")
        current=ci(latest,13)
        cfg={"repo":self.repo,"target":latest,"ci_run":13,"artifact":self.root/"artifact",
             "ci_attestation":self.root/"ci"}
        original_path=self.root/"original-ci"
        files={cfg["artifact"]:offsite.json_bytes(self.artifact),
               cfg["ci_attestation"]:current,original_path:original}
        from unittest.mock import Mock
        adapter=Mock()
        adapter.c={"expected_revision":self.live,"expected_image":self.base,
                   "expected_container":"d"*64}
        def verify():
            return h.verify_prepared_reuse(cfg,adapter,original_path)
        with patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:files[p]), \
             patch.object(ch,"remote_main") as remote,patch.object(h,"validate_images") as images, \
             patch.object(ch,"proxy"):
            proof=verify()
            self.assertEqual(proof["build_revision"],self.target)
            self.assertEqual(proof["current_main"],latest)
            self.assertEqual(proof["image"],self.image)
            self.assertEqual(proof["build_ci_sha256"],hashlib.sha256(original).hexdigest())
            self.assertEqual(proof["current_main_ci_sha256"],hashlib.sha256(current).hexdigest())
            self.assertFalse(proof["deploy_authorized"])
            self.assertFalse(proof["independent_rehearsal_transferred"])
            images.assert_called_once_with(adapter.m,self.base,self.artifact,self.old,self.new)
            self.assertEqual(remote.call_count,2)
            for path,bad in ((original_path,ci(latest,13)),
                             (cfg["ci_attestation"],ci(self.target,12)),
                             (cfg["artifact"],offsite.json_bytes({**self.artifact,"source_tree":"f"*40})),
                             (cfg["artifact"],offsite.json_bytes({**self.artifact,"ci_sha256":"f"*64}))):
                saved=files[path];files[path]=bad
                with self.subTest(path=path),self.assertRaises(ValueError):verify()
                files[path]=saved
            # A new runtime delta cannot use the previously prepared image.
            self.write("server/main.mjs","different server")
            changed=self.commit("runtime")
            cfg["target"]=changed
            files[cfg["ci_attestation"]]=ci(changed,13)
            with self.assertRaises(ValueError):verify()

    def test_reuse_description_does_not_dispatch_activation_and_rechecks_config(self):
        old={"expected_revision":self.live,"expected_image":self.base}
        config_path=self.root/"request"
        original_ci=self.root/"original-ci"
        cfg={"capture_config":self.root/"capture"}
        adapter=SimpleNamespace(c=old)
        report={"deploy_authorized":False}
        with patch.object(h.release_evidence,"protected_ancestors"), \
             patch.object(h,"config",return_value=cfg), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h,"verify_prepared_reuse",return_value=report) as verify, \
             patch.object(h,"activate") as activate:
            self.assertEqual(h.describe_reuse(config_path,original_ci),report)
            verify.assert_called_once_with(cfg,adapter,original_ci)
            activate.assert_not_called()
            with self.assertRaises(ValueError):
                h.describe_reuse(config_path,Path("relative"))
            with patch.object(h,"config",side_effect=[cfg,{**cfg,"target":"f"*40}]):
                with self.assertRaises(ValueError):h.describe_reuse(config_path,original_ci)

    def test_reuse_activation_preserves_original_signed_image_and_binds_current_ci(self):
        def ci(revision,run):
            return offsite.json_bytes({"repository":ch.REPO,"revision":revision,"run_id":run,
                "event":"push","status":"completed","conclusion":"success"})
        original=ci(self.target,12)
        self.artifact["ci_sha256"]=hashlib.sha256(original).hexdigest()
        self.binding=h.rehearsal_binding(self.config,self.artifact,self.plan)
        sign=self.signed_fixture()
        self.write("ops/release_gate.py","# neutral")
        latest=self.commit("tooling only")
        current=ci(latest,13)
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "signers":self.signers}
        cfg={"repo":self.repo,"target":latest,"ci_run":13,"artifact":self.root/"artifact",
             "ci_attestation":self.root/"ci","original_ci":self.root/"original",
             "capture_config":self.root/"capture","rehearsal":self.root/"rehearsal"}
        files={cfg["artifact"]:offsite.json_bytes(self.artifact),cfg["ci_attestation"]:current,
               cfg["original_ci"]:original,cfg["rehearsal"]:sign(self.report)}
        adapter=SimpleNamespace(c=old,m=SimpleNamespace())
        config_path=self.root/"request"
        verify=h.verify_rehearsal
        with patch.object(h,"config",return_value=cfg), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"prepare",return_value=(adapter,None)), \
             patch.object(h.capture_host,"protected_bytes",side_effect=lambda p,n:files[p]), \
             patch.object(ch,"remote_main"),patch.object(ch,"proxy"), \
             patch.object(h,"validate_images") as images,patch.object(h,"image_catalog"), \
             patch.object(h,"verify_rehearsal",side_effect=lambda raw,signers,expected:
                 verify(raw,signers,expected,uid=os.getuid())):
            _,_,host,_=h.prepare(config_path)
            self.assertEqual(host.target,self.target)
            self.assertEqual(host.rehearsal["binding"],self.binding)
            self.assertEqual(host.reuse["current_main"],latest)
            observed=host.evidence()
            self.assertEqual(observed["target"],self.target)
            self.assertEqual(observed["ci_sha256"],hashlib.sha256(current).hexdigest())
            self.assertEqual(observed["artifact_sha256"],a.digest(self.artifact))
            images.assert_called_once_with(adapter.m,self.base,self.artifact,self.old,self.new)
            context={**observed,"policy":h.SERVER_POLICY,
                "migration_plan":self.report["expected_plan"],"expected_counts":self.report["expected_counts"]}
            binding=h.exact_binding(config_path,cfg,old,self.artifact,self.report,context)
            self.assertEqual(binding["target"],self.target)
            self.assertEqual(binding["ci_run"],13)
            self.assertEqual(binding["ci_sha256"],hashlib.sha256(current).hexdigest())
            self.assertEqual(binding["artifact_sha256"],a.digest(self.artifact))
            # An independently signed report for a different source tree is
            # never accepted, even when the new main has equal app content.
            good=files[cfg["rehearsal"]]
            files[cfg["rehearsal"]]=sign({**self.report,"binding":
                {**self.binding,"target":latest,"source_tree":"f"*40}})
            with self.assertRaises(ValueError):h.prepare(config_path)
            files[cfg["rehearsal"]]=good
            # Both original and current CI are immutable inputs to activation.
            for path,bad in ((cfg["original_ci"],ci(self.target,99)),
                             (cfg["ci_attestation"],ci(latest,99))):
                saved=files[path];files[path]=bad
                with self.assertRaises(ValueError):host.evidence()
                with self.assertRaises(ValueError):
                    h.exact_binding(config_path,cfg,old,self.artifact,self.report,context)
                files[path]=saved
            self.write("server/main.mjs","different server")
            changed=self.commit("runtime")
            cfg["target"]=changed;files[cfg["ci_attestation"]]=ci(changed,13)
            with self.assertRaises(ValueError):h.prepare(config_path)

    def test_exact_runtime_image_inventory_and_bytes(self):
        def run(*args,**kwargs):
            i=args.index("--entrypoint")
            self.assertIn("--network=none",args)
            self.assertIn("--user=node",args)
            if args[i+1]=="find":
                return "" if "!" in args else "\n".join("/app/"+p for p in self.new if p.startswith(("server/","public/")))
            self.assertEqual(args[i+1],"sha256sum")
            return "\n".join(self.new[p.removeprefix("/app/")]+"  "+p for p in args[i+3:])
        h.verify_runtime_image(SimpleNamespace(run=run),self.image,self.new)
        for fault in ("extra","special","hash"):
            def changed(*args,**kwargs):
                raw=run(*args,**kwargs)
                if fault=="extra" and "-print" in args and "!" not in args:return raw+"\n/app/server/extra.mjs"
                if fault=="special" and "!" in args:return "/app/server/link"
                if fault=="hash" and "sha256sum" in args:return "0"*64+raw[64:]
                return raw
            with self.assertRaises(ValueError):h.verify_runtime_image(SimpleNamespace(run=changed),self.image,self.new)

    def signed_fixture(self):
        key=self.root/"fixture-signing"
        subprocess.run(["ssh-keygen","-q","-t","ed25519","-N","","-f",str(key)],check=True)
        self.signers=self.root/"signers"
        self.signers.write_text("velour-recovery "+key.with_suffix(".pub").read_text())
        self.signers.chmod(0o644)
        self.report={"format":1,"binding":self.binding,"verified_at":offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "checks":{k:"PASS" for k in h.CHECKS},"expected_plan":{"format":1,"operation":"check",
                "decision":"pending","expectedStateSha256":"1"*64,"schemaContractSha256":"2"*64,
                "evidenceSha256":"3"*64,"pending":[{"id":"0002-fixture","checksum":"4"*64,
                    "kind":"additive","scope":"canonical","before":"2"*64,"after":"5"*64}],
                "reconciliation":[],"writeAuthorized":False,"deployAuthorized":False},
            "expected_counts":[1,0],"target_schema_sha256":"5"*64,"evidence_sha256":"6"*64,
            "deploy_authorized":False}
        def signed(value,namespace=h.REHEARSAL_NAMESPACE):
            payload=offsite.json_bytes(value)
            sig=subprocess.check_output(["ssh-keygen","-Y","sign","-f",str(key),"-n",namespace],
                input=payload,stderr=subprocess.DEVNULL)
            return offsite.json_bytes({"payload":base64.b64encode(payload).decode(),
                "signature":base64.b64encode(sig).decode()})
        return signed

    def test_signed_rehearsal_rejects_wrong_image_plan_age_namespace_or_missing_checks(self):
        sign=self.signed_fixture()
        def verify(raw,expected=self.binding):
            return h.verify_rehearsal(raw,self.signers,expected,uid=os.getuid())
        self.assertEqual(verify(sign(self.report)),self.report)
        self.assertRaises(ValueError,verify,sign(self.report),{**self.binding,"image":self.base})
        self.assertRaises(ValueError,verify,sign(self.report,"velour-offsite-v1"))
        for changes in ({"verified_at":"2000-01-01T00:00:00Z"},{"expected_counts":[2,0]},
                        {"deploy_authorized":True},{"checks":{}},{"evidence_sha256":"missing"}):
            with self.subTest(changes=changes):
                self.assertRaises(ValueError,verify,sign({**self.report,**changes}))
        self.signers.chmod(0o666)
        self.assertRaises(ValueError,verify,sign(self.report))

    def test_noop_signature_and_catalog_are_separate_from_migration(self):
        sign=self.signed_fixture()
        report=copy.deepcopy(self.report)
        report["expected_plan"].update(decision="no-op",pending=[],reconciliation=[])
        report["expected_counts"]=[0,0]
        report["target_schema_sha256"]=report["expected_plan"]["schemaContractSha256"]
        report["checks"]={k:"PASS" for k in h.NOOP_CHECKS}
        def verify(value,namespace=h.NOOP_NAMESPACE):
            return h.verify_rehearsal(sign(value,namespace),self.signers,self.binding,uid=os.getuid())
        self.assertEqual(verify(report),report)
        self.assertEqual(h.rehearsal_policy(report),h.NOOP_POLICY)
        with self.assertRaises(ValueError):verify(report,h.REHEARSAL_NAMESPACE)
        for changes in ({"expected_counts":[1,0]},{"expected_counts":[False,0]},
                        {"target_schema_sha256":"0"*64},{"checks":{k:"PASS" for k in h.CHECKS}},
                        {"checks":{k:"PASS" for k in h.NOOP_CHECKS if k!="postwrite-authorization"}},
                        {"binding":{**self.binding,"image":self.base}},
                        {"verified_at":"2000-01-01T00:00:00Z"}):
            with self.subTest(changes=changes),self.assertRaises(ValueError):
                verify({**report,**changes})
        baseline={"id":"0001-fixture","checksum":"7"*64,"kind":"baseline",
                  "scope":"database","before":None,"after":"2"*64}
        h.validate_catalog([baseline],report)
        with self.assertRaises(ValueError):
            h.validate_catalog([baseline,*self.report["expected_plan"]["pending"]],report)

    def test_noop_host_requires_both_observations_and_never_advances(self):
        self.signed_fixture()
        plan={**self.report["expected_plan"],"decision":"no-op","pending":[]}
        report={**self.report,"expected_plan":plan}
        host=h.ServerHost({"target":self.target},SimpleNamespace(c={**self.config,
             "expected_image":self.base},m=SimpleNamespace()),self.artifact,self.plan,report)
        with patch.object(host,"paired_schema_plan",return_value=(plan,plan)), \
             patch.object(host,"server_schema_plan") as migration:
            self.assertEqual(host.schema_plan(),plan)
            migration.assert_not_called()
        with patch.object(host,"paired_schema_plan",return_value=(plan,{**plan,"evidenceSha256":"a"*64})):
            with self.assertRaises(ValueError):host.schema_plan()
        with self.assertRaises(ValueError):host.advance_schema(plan,(0,0),None,None)

    def test_image_catalog_binds_counts_and_target_schema_before_mutation(self):
        self.signed_fixture()
        baseline={"id":"0001-fixture","checksum":"7"*64,"kind":"baseline",
                  "scope":"database","before":None,"after":"2"*64}
        catalog=[baseline,*self.report["expected_plan"]["pending"]]
        h.validate_catalog(catalog,self.report)
        for changes in ({"target_schema_sha256":"0"*64},{"expected_counts":[0,1]}):
            with self.assertRaises(ValueError):h.validate_catalog(catalog,{**self.report,**changes})
        invalid=copy.deepcopy(catalog);invalid[1]["checksum"]="8"*64
        with self.assertRaises(ValueError):h.validate_catalog(invalid,self.report)
        legacy={**self.report,"expected_counts":[1,1],
                "expected_plan":{**self.report["expected_plan"],"decision":"reconciliation-required",
                                 "pending":[],"reconciliation":[baseline]}}
        h.validate_catalog(catalog,legacy)
        with self.assertRaises(ValueError):h.validate_catalog(catalog,{**legacy,"expected_counts":[0,1]})

    def test_protected_binding_rechecks_signed_report_artifact_and_plan(self):
        sign=self.signed_fixture()
        old={**self.config,"signers":self.signers}
        cfg={"ci_run":12,"capture_config":self.root/"capture","artifact":self.root/"image",
             "ci_attestation":self.root/"ci","rehearsal":self.root/"rehearsal"}
        raw_ci=b"fixture exact main CI"
        self.artifact["ci_sha256"]=hashlib.sha256(raw_ci).hexdigest()
        self.report["binding"]=h.rehearsal_binding(old,self.artifact,self.plan)
        report=self.report
        context={"live":self.live,"target":self.target,"old_id":old["expected_container"],
            "image":self.image,"ci_sha256":self.artifact["ci_sha256"],
            "artifact_sha256":a.digest(self.artifact),"compatibility_sha256":a.digest(report),
            "deploy_authorized":False,"policy":h.SERVER_POLICY,
            "migration_plan":report["expected_plan"],"expected_counts":report["expected_counts"]}
        raw_rehearsal=sign(report)
        def read(path,limit):
            return {cfg["artifact"]:offsite.json_bytes(self.artifact),cfg["ci_attestation"]:raw_ci,
                    cfg["rehearsal"]:raw_rehearsal}[path]
        verify=h.verify_rehearsal
        with patch.object(h,"config",return_value=cfg), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"protected_bytes",side_effect=read), \
             patch.object(h,"verify_rehearsal",side_effect=lambda raw,signers,expected:
                 verify(raw,signers,expected,uid=os.getuid())):
            result=h.exact_binding(self.root/"request",cfg,old,self.artifact,report,context)
            self.assertEqual(result["policy"],h.SERVER_POLICY)
            self.assertEqual(result["plan_sha256"],a.digest(context))
            self.assertEqual(result["artifact_sha256"],a.digest(self.artifact))
            with self.assertRaises(ValueError):
                h.exact_binding(self.root/"request",cfg,old,self.artifact,report,
                    {**context,"expected_counts":[2,0]})
            with self.assertRaises(ValueError):
                h.exact_binding(self.root/"request",cfg,old,self.artifact,report,
                    {**context,"policy":"compatible-fresh-schema-v2"})
            with patch.object(h,"config",return_value={**cfg,"ci_run":13}):
                with self.assertRaises(ValueError):
                    h.exact_binding(self.root/"request",cfg,old,self.artifact,report,context)

    def test_activation_delegates_to_protected_ordered_release_and_recovery(self):
        self.signed_fixture()
        old={**self.config,"expected_revision":self.live,"expected_image":self.base,
             "backup_root":self.root/"backups","lock":self.root/"lock",
             "export":self.root/"export","acks":self.root/"acks","signers":self.signers}
        cfg={"ci_run":12}
        adapter=SimpleNamespace(m=SimpleNamespace(),c=old)
        host=h.ServerHost({"target":self.target},adapter,self.artifact,self.plan,self.report)
        reader=SimpleNamespace(pw_uid=1001,pw_gid=1002)
        config_path=self.root/"config";approval_path=self.root/"approval"
        def release(adapter,backup,lock,**kw):
            self.assertIs(adapter,host)
            self.assertEqual((backup,lock),(old["backup_root"],old["lock"]))
            self.assertEqual(kw["expected_plan"],self.report["expected_plan"])
            self.assertEqual(kw["expected_counts"],(1,0))
            self.assertEqual(kw["approve_target"],self.target)
            self.assertEqual(kw["approval_check"]({"fixture":True}),"approval")
            self.assertEqual(kw["publish_and_verify"](self.root,"timestamp"),"published")
            self.assertEqual(kw["verify_recovery"](self.root,"timestamp"),"verified")
            return {"technical_switch":"PASS"}
        with patch.object(h,"prepare",return_value=(cfg,old,host,reader)), \
             patch.object(h,"exact_binding",return_value={"fixture":True}), \
             patch.object(ch,"approval_from_file",return_value="approval") as approval, \
             patch.object(h.release_evidence,"publish_and_wait",return_value="published"), \
             patch.object(h.release_evidence,"verify_quiesced_capture",return_value="verified"), \
             patch.object(h.cr,"locked_server_release",side_effect=release):
            self.assertEqual(h.activate(config_path,approval_path),{"technical_switch":"PASS"})
            approval.assert_called_once_with(approval_path,{"fixture":True})
