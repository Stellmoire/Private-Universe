"""Neutral fixtures for the protected single-release approval."""
import copy
import datetime as dt
import unittest

from ops import release_approval as a


class Approval(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2026,1,1,12,tzinfo=dt.timezone.utc)
        self.binding={
            "live":"a"*40,"target":"b"*40,"old_id":"c"*64,
            "image":"sha256:"+"d"*64,"ci_run":123,
            "ci_sha256":"e"*64,"plan_sha256":"f"*64,
            "artifact_sha256":"1"*64,"config_sha256":"2"*64,
            "capture_config_sha256":"3"*64,
            "policy":"compatible-fresh-schema-v2",
        }
        self.approval={"format":1,"nonce":"4"*64,"issued_at":"2026-01-01T11:59:00Z",
                       "expires_at":"2026-01-01T12:15:00Z","binding":self.binding}

    def test_exact_binding_yields_only_receipt(self):
        r=a.validate(self.approval,self.binding,now=self.now)
        self.assertEqual(r["nonce"],self.approval["nonce"])
        self.assertEqual(set(r),{"nonce","approval_sha256"})
        self.assertEqual(r["approval_sha256"],a.digest(self.approval))

    def test_schema_mutation_uses_distinct_approval_policy(self):
        binding={**self.binding,"policy":"server-fresh-ordered-migration-v1"}
        value={**self.approval,"binding":binding}
        self.assertEqual(a.validate(value,binding,now=self.now)["nonce"],self.approval["nonce"])
        with self.assertRaises(ValueError):a.validate(value,self.binding,now=self.now)

    def test_recent_ui_approval_cannot_be_replayed_as_other_policy(self):
        binding={**self.binding,"policy":"compatible-recent-ui-schema-v1"}
        value={**self.approval,"binding":binding}
        self.assertEqual(a.validate(value,binding,now=self.now)["nonce"],self.approval["nonce"])
        for policy in ("compatible-fresh-schema-v2","compatible-presentation-schema-v1",
                       "server-fresh-ordered-migration-v1"):
            with self.assertRaises(ValueError):
                a.validate(value,{**binding,"policy":policy},now=self.now)


    def test_queued_server_approval_is_distinct_from_fresh_and_forward(self):
        binding={**self.binding,"policy":"server-queued-compatible-noop-v1"}
        value={**self.approval,"binding":binding}
        self.assertEqual(a.validate(value,binding,now=self.now)["nonce"],self.approval["nonce"])
        for policy in ("server-fresh-compatible-noop-v1","server-fresh-forward-noop-v1",
                       "server-fresh-ordered-migration-v1","compatible-recent-ui-schema-v1"):
            with self.assertRaises(ValueError):
                a.validate(value,{**binding,"policy":policy},now=self.now)

    def test_reviewed_legacy_ui_approval_is_distinct(self):
        binding={**self.binding,"policy":"compatible-reviewed-legacy-ui-v1"}
        value={**self.approval,"binding":binding}
        self.assertEqual(a.validate(value,binding,now=self.now)["nonce"],self.approval["nonce"])
        for policy in ("compatible-fresh-schema-v2","compatible-presentation-schema-v1",
                       "compatible-recent-ui-schema-v1","server-fresh-ordered-migration-v1"):
            with self.assertRaises(ValueError):
                a.validate(value,{**binding,"policy":policy},now=self.now)

    def forward_context(self):
        return {"policy":"server-forward-recovery-v1","held_review_sha256":"a"*64,
            "original_state_sha256":"b"*64,"target_revision":"c"*40,
            "target_container":"d"*64,"target_image":"sha256:"+"e"*64,
            "target_runtime_sha256":"f"*64,"schema_plan_sha256":"1"*64,
            "snapshot_id":"snap-20260101T115800Z-"+"2"*12,
            "fresh_proof_sha256":"3"*64,"deploy_authorized":False}

    def test_crash_capture_permission_is_distinct_short_lived_and_exact(self):
        binding={"policy":"server-forward-capture-v1","held_review_sha256":"a"*64,
                 "helper_sha256":"b"*64,"target_container":"c"*64,"deploy_authorized":False}
        value={**self.approval,"binding":binding}
        self.assertEqual(a.validate_forward_capture(value,binding,now=self.now)["nonce"],
                         value["nonce"])
        for k in binding:
            with self.subTest(key=k),self.assertRaises(ValueError):
                a.validate_forward_capture(value,{**binding,k:"invalid"},now=self.now)
        with self.assertRaises(ValueError):
            a.validate_forward_capture({**value,"expires_at":"2026-01-01T12:00:00Z"},
                                       binding,now=self.now)
        with self.assertRaises(ValueError):a.validate(value,binding,now=self.now)
        with self.assertRaises(ValueError):a.validate_forward_recovery(value,binding,now=self.now)

    def test_forward_approval_binds_exact_fresh_target_and_is_distinct(self):
        binding=self.forward_context()
        approval={**self.approval,"binding":binding}
        self.assertEqual(a.validate_forward_recovery(approval,binding,now=self.now),
                         {"nonce":approval["nonce"],"approval_sha256":a.digest(approval)})
        for key in binding:
            changed={**binding,key:"invalid"}
            with self.subTest(key=key),self.assertRaises(ValueError):
                a.validate_forward_recovery(approval,changed,now=self.now)
        with self.assertRaises(ValueError):
            a.validate(approval,binding,now=self.now)
        with self.assertRaises(ValueError):
            a.validate_forward_recovery(self.approval,binding,now=self.now)

    def test_forward_approval_must_follow_capture_and_be_unexpired(self):
        binding=self.forward_context()
        approval={**self.approval,"binding":binding}
        for change in ({"issued_at":"2026-01-01T11:57:00Z"},
                       {"expires_at":"2026-01-01T12:00:00Z"},
                       {"nonce":"invalid"}):
            with self.subTest(change=change),self.assertRaises(ValueError):
                a.validate_forward_recovery({**approval,**change},binding,now=self.now)

    def test_every_identity_field_is_bound(self):
        for key in self.binding:
            with self.subTest(key=key):
                changed=copy.deepcopy(self.binding)
                changed[key]="changed"
                with self.assertRaises(ValueError):
                    a.validate(self.approval,changed,now=self.now)

    def test_expired_future_oversized_or_extra_fields_hold(self):
        for change in (
            {"expires_at":"2026-01-01T12:00:00Z"},
            {"issued_at":"2026-01-01T12:01:00Z"},
            {"expires_at":"2026-01-01T14:00:00Z"},
            {"issued_at":"2026-01-01T11:59:00+00:00"},
            {"nonce":"not-a-digest"},
            {"format":True},
            {"command":"arbitrary"},
        ):
            with self.subTest(change=change):
                with self.assertRaises(ValueError):
                    a.validate({**self.approval,**change},self.binding,now=self.now)

    def test_host_derives_binding_and_rechecks_protected_inputs(self):
        import hashlib
        from pathlib import Path
        from unittest.mock import patch
        from ops import compatible_host as h, offsite
        config_path=Path("/fixture/config.json")
        cfg={"capture_config":Path("/fixture/capture.json"),
             "artifact":Path("/fixture/image.json"),
             "ci_attestation":Path("/fixture/ci.json"),"ci_run":123}
        old={"expected_container":"c"*64,"private_path":Path("/fixture/private")}
        raw=b"fixture CI attestation"
        artifact={"image":"sha256:"+"d"*64,"ci_sha256":hashlib.sha256(raw).hexdigest()}
        plan={"live":"a"*40,"target":"b"*40,"paths":["public/style.css"]}
        def read(path,limit):
            return {cfg["artifact"]:offsite.json_bytes(artifact),cfg["ci_attestation"]:raw}[path]
        with patch.object(h,"config",return_value=cfg), \
             patch.object(h.capture_host,"load_config",return_value=old), \
             patch.object(h.capture_host,"protected_bytes",side_effect=read):
            expected=h.exact_approval_binding(config_path,cfg,old,artifact,plan)
            self.assertEqual(expected["artifact_sha256"],a.digest(artifact))
            self.assertEqual(expected["plan_sha256"],a.digest(plan))
            self.assertNotIn("/fixture",str(expected))
            presentation={**plan,"recent_recovery":{"snapshot_id":"fixture","signed_ack_sha256":"a"*64}}
            protected=h.exact_approval_binding(config_path,cfg,old,artifact,presentation)
            self.assertEqual(protected["policy"],"compatible-presentation-schema-v1")
            self.assertNotEqual(protected["plan_sha256"],expected["plan_sha256"])
            self.assertEqual(protected["plan_sha256"],a.digest(presentation))

            with patch.object(h,"config",return_value={**cfg,"ci_run":124}):
                with self.assertRaisesRegex(ValueError,"configuration changed"):
                    h.exact_approval_binding(config_path,cfg,old,artifact,plan)

    def test_host_reads_only_protected_approval_and_never_accepts_relative_path(self):
        from pathlib import Path
        from unittest.mock import patch
        from ops import compatible_host as h, offsite
        with patch.object(h.capture_host,"protected_bytes",
                          return_value=offsite.json_bytes(self.approval)) as read, \
             patch.object(offsite,"utc",return_value=self.now):
            self.assertEqual(h.approval_from_file(Path("/fixture/approval.json"),self.binding),
                             a.validate(self.approval,self.binding,now=self.now))
            read.assert_called_once_with(Path("/fixture/approval.json"),16384)
            with self.assertRaises(ValueError):
                h.approval_from_file(Path("relative.json"),self.binding)
            self.assertEqual(read.call_count,1)
