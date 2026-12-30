"""Neutral boundary tests for the rootless rehearsal adapter."""
import hashlib
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from ops import offsite, release_approval, rootless_rehearsal as rr
from ops import server_rehearsal as r


def fixture_config():
    return {"format":1,"operator_revision":"a"*40,"request":"/reviewed/request.json",
            "docker_bin":"/reviewed/bin","base_archive":"/private/base.tar",
            "target_archive":"/private/target.tar","base_sha256":"a"*64,"target_sha256":"b"*64}


class RootlessBoundary(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.root.chmod(0o700)

    def test_safe_failure_location_excludes_exception_values(self):
        try:
            r.need(False,"private fixture contents")
        except ValueError as exc:
            value=rr.failure_location(exc)
        self.assertIn("ValueError",value)
        self.assertIn("offsite.py:need:",value)
        self.assertNotIn("private fixture",value)
        self.assertNotIn(str(self.root),value)

    def test_probe_rejects_mapped_input_failure_before_tools(self):
        with patch.object(rr,"mapped_inputs",side_effect=ValueError("fixture")), \
             patch.object(rr.subprocess,"check_output") as run:
            with self.assertRaises(ValueError):
                rr.mapped_probe(self.root,"a"*64)
            run.assert_not_called()

    def test_stage_binding_keeps_native_bundle_identity(self):
        import sqlite3
        from ops import restore_snapshot
        native=self.root/"source"
        native.mkdir(mode=0o700)
        bundle=native/"bundle-Neutral"
        bundle.mkdir(mode=0o700)
        manifest=bundle/"manifest.json"
        totals={"mediaCount":0,"mediaBytes":0,"metadataRows":0}
        manifest.write_bytes(offsite.json_bytes({"format":2,"workspaces":[],"totals":totals}))
        manifest.chmod(0o600)
        relay=native/"relay.sqlite"
        with sqlite3.connect(relay) as db:
            db.execute("CREATE TABLE fixture(id INTEGER PRIMARY KEY)")
        relay.chmod(0o600)
        evidence={"native_tree_sha256":restore_snapshot.tree(bundle),
                  "relay_logical_sha256":restore_snapshot.relay_hash(relay),
                  "workspaces":0,"totals":totals}
        prepared={"bundle":bundle,"evidence":evidence,"total":r.private_tree(native,os.getuid()),
                  "snapshot_id":"fixture","plan":{},"image_inputs":{}}
        archive_root=self.root/"archives"
        archive_root.mkdir(mode=0o700)
        cfg=fixture_config()
        for key in ("base","target"):
            archive=archive_root/(key+".tar")
            archive.write_bytes(key.encode());archive.chmod(0o600)
            cfg[key+"_archive"]=archive
            cfg[key+"_sha256"]=offsite.sha(archive)
        tools=self.root/"public-tools"
        (tools/"pg"/"bin").mkdir(parents=True)
        (tools/"share").mkdir()
        node=tools/"node";node.write_bytes(b"fixture")
        args={"pg_bin":tools/"pg"/"bin","pg_share":tools/"share","pg_lib":None,"node":node}
        stage=self.root/"stage";stage.mkdir(mode=0o700)
        modules={"rootless_rehearsal.py":b"fixture","telegram_handoff_route.py":b"another module"}
        rows=[[0,1000,1],[1,100000,65536]]
        def writable_cleanup():
            for path in (stage/"tools",stage/"code",*(stage/"tools").rglob("*")):
                if path.is_dir() and not path.is_symlink():path.chmod(0o700)
        self.addCleanup(writable_cleanup)
        value,digest=rr.stage_inputs(stage,args,prepared,cfg,rows,rows,self.root,modules)
        self.assertEqual(value["bundle"],bundle.name)
        self.assertEqual(offsite.object_json((stage/"binding.json").read_bytes()),value)
        self.assertEqual(offsite.sha(stage/"binding.json"),digest)
        self.assertEqual(rr.verify_native(stage/"native",evidence,prepared["total"],
                                         value["bundle"],os.getuid()).name,bundle.name)
        self.assertEqual(set(value["code"]),set(modules))

    def test_strict_protected_config(self):
        v=fixture_config()
        self.assertEqual(rr.config(offsite.json_bytes(v))["request"],Path(v["request"]))
        for change in ({"format":True},{"operator_revision":"main"},{"request":"/a/../b"},
                       {"target_archive":v["base_archive"]},{"base_sha256":"bad"},
                       {"socket":"/var/run/docker.sock"},{"docker_bin":"relative"}):
            with self.subTest(change=change),self.assertRaises(ValueError):
                rr.config(offsite.json_bytes({**v,**change}))

    def test_namespace_rejects_host_root_even_with_forged_binding(self):
        mapping=[[0,0,4294967295]]
        value={"format":1,"uid_map":mapping,"gid_map":mapping,"host_mount_ns":"other","code":{}}
        raw=offsite.json_bytes(value)
        p=self.root/"binding.json";p.write_bytes(raw);p.chmod(0o444)
        with patch.object(rr,"mapping",return_value=[tuple(x) for x in mapping]), \
             patch.object(rr.os,"getuid",return_value=0),patch.object(rr.os,"getgid",return_value=0), \
             patch.object(rr.subprocess,"run") as run:
            with self.assertRaises(ValueError):
                rr.namespace(self.root,hashlib.sha256(raw).hexdigest())
            run.assert_not_called()

    def test_host_preflight_rejects_namespaced_trust(self):
        with patch.object(rr,"mapping",return_value=[(0,1000,1),(1,100000,65536)]):
            with self.assertRaises(ValueError):rr.initial_namespace()

    def test_exact_mapped_uid_gid_identity(self):
        rows=[[0,1000,1],[1,100000,65536]]
        rr.require_mapping(rows,[(0,1000,1),(1,100000,65536)])
        for candidate,observed in (([[0,0,4294967295]],[(0,0,4294967295)]),
                                   (rows,[(0,1000,1),(1,200000,65536)]),
                                   ([[0,1000,1],[1,1000,65536]],[(0,1000,1),(1,1000,65536)])):
            with self.assertRaises(ValueError):rr.require_mapping(candidate,observed)

    def test_subrange_rejects_multiple_or_overlapping_range(self):
        p=self.root/"subuid"
        with patch.object(r,"public_signers"):
            p.write_text("fixture:100000:65536\n")
            self.assertEqual(rr.subrange(str(p),"fixture",1000),[[0,1000,1],[1,100000,65536]])
            for data in ("fixture:1000:65536\n","fixture:100000:1\n",
                         "fixture:100000:65536\nfixture:200000:65536\n"):
                p.write_text(data)
                with self.assertRaises(ValueError):rr.subrange(str(p),"fixture",1000)

    def test_archive_digest_and_private_inventory(self):
        p=self.root/"source";p.write_bytes(b"neutral archive");p.chmod(0o600)
        rr.archive_copy(p,self.root/"copy",offsite.sha(p))
        self.assertEqual((self.root/"copy").read_bytes(),p.read_bytes())
        with self.assertRaises(ValueError):
            rr.archive_copy(p,self.root/"bad","0"*64)
        p.chmod(0o644)
        with self.assertRaises(ValueError):
            rr.archive_copy(p,self.root/"public",offsite.sha(p))
        p.chmod(0o600)
        os.link(p,self.root/"hardlink")
        with self.assertRaises(ValueError):
            rr.archive_copy(p,self.root/"linked",offsite.sha(p))

    def test_tool_copy_rejects_escaping_links(self):
        src=self.root/"src";src.mkdir()
        (src/"binary").write_bytes(b"public fixture")
        (src/"binary").chmod(0o755)
        (src/"link").symlink_to("binary")
        rr.tool_copy(src,self.root/"dest",[0])
        self.assertEqual((self.root/"dest/link").read_bytes(),b"public fixture")
        self.assertEqual((self.root/"dest/binary").stat().st_mode&0o777,0o555)
        (src/"outside").symlink_to("../dest/binary")
        with self.assertRaises(ValueError):rr.tool_copy(src,self.root/"rejected",[0])

    def test_mapping_only_private_detached_native_and_work(self):
        orig=self.root/"original";orig.mkdir(mode=0o700)
        f=orig/"data";f.write_bytes(b"neutral");f.chmod(0o600)
        with patch.object(rr.os,"chown") as chown:
            with self.assertRaises(ValueError):rr.private_copy_owner(orig)
            chown.assert_not_called()
        native=self.root/"native";native.mkdir(mode=0o700)
        (native/"link").symlink_to(f)
        original=r.private_tree
        with patch.object(r,"private_tree",side_effect=lambda p,uid:original(p,os.getuid())), \
             patch.object(rr.os,"chown") as chown:
            with self.assertRaises(ValueError):rr.private_copy_owner(native)
            chown.assert_not_called()

    def test_prepared_images_reject_digest_drift_before_docker(self):
        old={p:"a"*64 for p in r.server_host.ch.ASSETS}
        new={**old,"server/example.mjs":"b"*64}
        plan={"live":"a"*40,"target":"b"*40,"source_tree":"c"*40,
              "old_runtime_sha256":release_approval.digest(old),
              "target_runtime_sha256":release_approval.digest(new),
              "runtime_delta_sha256":release_approval.digest(["server/example.mjs"])}
        artifact={**plan,"assets":old,"ci_sha256":"d"*64,"base_image":"sha256:"+"e"*64,
                  "image":"sha256:"+"f"*64}
        inputs={"artifact":artifact,"old":old,"new":new,"ci_sha256":"d"*64}
        with patch.object(r.os,"getuid",return_value=1000),patch.object(r.os,"getgid",return_value=1000), \
             patch.object(r.subprocess,"run") as run:
            for changed in ({**inputs,"ci_sha256":"0"*64},
                            {**inputs,"new":{**new,"server/example.mjs":"c"*64}}):
                with self.assertRaises(ValueError):r.verify_prepared_images(plan,changed,self.root)
            run.assert_not_called()

    def test_unsigned_receipt_cannot_claim_acceptance(self):
        a={"base_image":"sha256:"+"a"*64,"image":"sha256:"+"b"*64}
        value={"snapshot_id":"fixture","evidence":{"old_id":"c"*64},"plan":{"fixture":True},
               "image_inputs":{"artifact":a,"ci_sha256":"d"*64,
                               "old":{"p":"a"*64},"new":{"p":"b"*64}}}
        report={"kind":"unsigned-native-source-rehearsal","snapshot_id":"fixture",
                "old_id":"c"*64,"source_plan":value["plan"],"deploy_authorized":False,
                "exact_image_independent_acceptance":False,"release_host_hold_and_acl_acceptance":False,
                "exact_image_runtime_evidence":{**a,"artifact_sha256":release_approval.digest(a),
                    "ci_sha256":"d"*64,"overlay_diff_id":"sha256:"+"e"*64,"overlay_files":1},
                "results":{k:True for k in ("old_runtime_prewrite","rejected_plan_preserved_data",
                    "target_runtime_postwrite","old_runtime_layout_rejected","stale_replay_rejected",
                    "relay_preserved","ai_off","anonymous_acl_denial","canonical_role_gate",
                    "current_role_revocation","sequences_preserved")}}
        before={"format":1,"operation":"check","decision":"pending",
                "expectedStateSha256":"a"*64,"schemaContractSha256":"b"*64,
                "evidenceSha256":"c"*64,"pending":[{"id":"fixture","checksum":"d"*64,
                    "kind":"additive","scope":"canonical","before":"b"*64,"after":"e"*64}],
                "reconciliation":[],"writeAuthorized":False,"deployAuthorized":False}
        after={**before,"decision":"no-op","pending":[],"expectedStateSha256":"f"*64,
               "schemaContractSha256":"e"*64}
        report["results"].update(before=before,after=after,applied=1,reconciled=0,tables=1,
            media_objects=0,restricted_album_acl="not-observed",personal_workspace_http_acl="pass",
            personal_workspace_probe=r.PERSONAL_PROBE_KIND)
        self.assertEqual(rr.checked_receipt(report,value),report)
        for change in ({"personal_workspace_http_acl":"not-observed"},
                       {"personal_workspace_probe":"unverified"}):
            with self.assertRaises(ValueError):
                rr.checked_receipt({**report,"results":{**report["results"],**change}},value)
        with self.assertRaises(ValueError):
            rr.checked_receipt({**report,"results":{**report["results"],"applied":2}},value)
        for key in ("deploy_authorized","exact_image_independent_acceptance","release_host_hold_and_acl_acceptance"):
            with self.assertRaises(ValueError):rr.checked_receipt({**report,key:True},value)
        with self.assertRaises(ValueError):
            rr.checked_receipt({**report,"snapshot_id":"other"},value)
        with self.assertRaises(ValueError):
            rr.checked_receipt({**report,"exact_image_runtime_evidence":None},value)

        noop={**after,"decision":"no-op"}
        results={k:v for k,v in report["results"].items() if k not in
                 ("old_runtime_layout_rejected","stale_replay_rejected","rejected_plan_preserved_data")}
        results.update(before=noop,after=noop,applied=0,reconciled=0,paired_noop_schema=True,
            old_runtime_postwrite_readback=True,generated_write_readback_preserved=True,
            release_specific_postwrite_authorization_verified=False)
        no_report={**report,"results":results}
        self.assertEqual(rr.checked_receipt(no_report,value),no_report)
        neutral={**value,"neutral_editorial_fixture":True}
        editorial={**no_report,"results":{**results,
            "neutral_editorial_postwrite_probe":"target-publish-legacy-exposure-target-reopen",
            "neutral_editorial_native_parity":True}}
        self.assertEqual(rr.checked_receipt(editorial,neutral),editorial)
        for receipt,binding in ((editorial,value),(no_report,neutral),
            ({**editorial,"results":{**editorial["results"],"neutral_editorial_native_parity":False}},neutral)):
            with self.assertRaisesRegex(ValueError,"Neutral editorial witness"):
                rr.checked_receipt(receipt,binding)
        for changes in ({"applied":1},{"old_runtime_postwrite_readback":False},
                        {"release_specific_postwrite_authorization_verified":True},
                        {"paired_noop_schema":False},{"old_runtime_layout_rejected":True},
                        {"after":{**noop,"schemaContractSha256":"9"*64}}):
            with self.subTest(changes=changes),self.assertRaises(ValueError):
                rr.checked_receipt({**no_report,"results":{**results,**changes}},value)


if __name__=="__main__":
    unittest.main()
