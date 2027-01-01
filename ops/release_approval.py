"""Exact, short-lived, local operator approval for an unchanged-backend cutover.

This is not a signature verifier or remote authorization service. The host
caller must acquire the approval from a protected operator-owned file. The
existing release lock and durable journal enforce single consumption.
"""
import datetime as dt
import hashlib

if __package__:
    from . import capture_point, offsite
else:
    import capture_point
    import offsite

need = offsite.need
SHA = capture_point.SHA
DIGEST = capture_point.DIGEST
MAX_AGE = 3600
DIGEST_FIELDS = {"old_id", "ci_sha256", "plan_sha256", "artifact_sha256",
                 "config_sha256", "capture_config_sha256"}
FIELDS = {"live", "target", "image", "ci_run", "policy"} | DIGEST_FIELDS


def digest(value):
    return hashlib.sha256(offsite.json_bytes(value)).hexdigest()


def hex_digest(value):
    return isinstance(value, str) and DIGEST.fullmatch(value) is not None


def binding(value):
    need(isinstance(value, dict) and set(value) == FIELDS, "Invalid release binding")
    need(all(isinstance(value[k], str) and SHA.fullmatch(value[k])
             for k in ("live", "target")) and value["live"] != value["target"]
         and isinstance(value["image"], str) and value["image"].startswith("sha256:")
         and hex_digest(value["image"][7:])
         and all(hex_digest(value[k]) for k in DIGEST_FIELDS)
         and type(value["ci_run"]) is int and value["ci_run"] > 0
         and value["policy"] in {"compatible-fresh-schema-v2",
                                 "compatible-presentation-schema-v1",
                                 "compatible-recent-ui-schema-v1",
                                 "compatible-continuity-ui-schema-v1",
                                 "compatible-reviewed-legacy-ui-v1",
                                 "server-fresh-ordered-migration-v1",
                                 "server-fresh-compatible-noop-v1",
                                 "server-queued-compatible-noop-v1",
                                 "server-fresh-forward-noop-v1"},
         "Invalid release binding identity")
    return value


def timestamp(value):
    need(isinstance(value, str) and len(value) == 20, "Invalid approval timestamp")
    parsed = dt.datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    need(parsed.strftime("%Y-%m-%dT%H:%M:%SZ") == value, "Invalid approval timestamp")
    return parsed


def receipt(value):
    need(isinstance(value, dict) and set(value) == {"nonce", "approval_sha256"}
         and all(hex_digest(v) for v in value.values()), "Invalid approval receipt")
    return dict(value)


FORWARD_RECOVERY_DIGEST_FIELDS = {
    "held_review_sha256", "original_state_sha256", "target_container",
    "target_runtime_sha256", "schema_plan_sha256", "fresh_proof_sha256",
}
FORWARD_RECOVERY_FIELDS = FORWARD_RECOVERY_DIGEST_FIELDS | {
    "policy", "target_revision", "target_image", "snapshot_id", "deploy_authorized",
}


def forward_recovery_binding(value):
    need(isinstance(value, dict) and set(value) == FORWARD_RECOVERY_FIELDS,
         "Invalid forward recovery binding")
    need(value["policy"] == "server-forward-recovery-v1"
         and isinstance(value["target_revision"], str)
         and SHA.fullmatch(value["target_revision"])
         and isinstance(value["target_image"], str)
         and value["target_image"].startswith("sha256:")
         and hex_digest(value["target_image"][7:])
         and all(hex_digest(value[k]) for k in FORWARD_RECOVERY_DIGEST_FIELDS)
         and isinstance(value["snapshot_id"], str)
         and offsite.ID.fullmatch(value["snapshot_id"])
         and value["deploy_authorized"] is False,
         "Invalid forward recovery binding identity")
    return value


def validate(value, expected, *, now=None):
    return _validate(value, expected, binding, now=now)


def forward_capture_binding(value):
    need(isinstance(value,dict) and set(value)=={
         "policy","held_review_sha256","helper_sha256","target_container","deploy_authorized"}
         and value["policy"]=="server-forward-capture-v1"
         and all(hex_digest(value[k]) for k in (
             "held_review_sha256","helper_sha256","target_container"))
         and value["deploy_authorized"] is False,
         "Invalid failed-target capture permit binding")
    return value


def validate_forward_capture(value, expected, *, now=None):
    """Separate short-lived local permission to capture; never to resume."""
    return _validate(value,expected,forward_capture_binding,now=now)


def validate_forward_recovery(value, expected, *, now=None):
    result = _validate(value, expected, forward_recovery_binding, now=now)
    snapshot = dt.datetime.strptime(expected["snapshot_id"][5:21],
                                    "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
    need(timestamp(value["issued_at"]) >= snapshot,
         "Recovery approval predates the fresh capture")
    return result


def forward_reconciliation_binding(value):
    need(isinstance(value,dict) and set(value)=={
         "policy","original_state_sha256","resume_state_sha256","fresh_proof_sha256",
         "target_revision","target_container","target_image","runtime_sha256",
         "snapshot_id","deploy_authorized"}
         and value["policy"]=="server-forward-reconciliation-v1"
         and all(hex_digest(value[k]) for k in (
             "original_state_sha256","resume_state_sha256","fresh_proof_sha256",
             "target_container","runtime_sha256"))
         and isinstance(value["target_revision"],str) and SHA.fullmatch(value["target_revision"])
         and isinstance(value["target_image"],str) and value["target_image"].startswith("sha256:")
         and hex_digest(value["target_image"][7:])
         and isinstance(value["snapshot_id"],str) and offsite.ID.fullmatch(value["snapshot_id"])
         and value["deploy_authorized"] is False,
         "Invalid forward reconciliation binding")
    return value


def validate_forward_reconciliation(value,expected,*,now=None):
    return _validate(value,expected,forward_reconciliation_binding,now=now)


def _validate(value, expected, validate_binding, *, now=None):
    validate_binding(expected)
    need(isinstance(value, dict) and set(value) == {"format", "nonce", "issued_at", "expires_at", "binding"}
         and type(value["format"]) is int and value["format"] == 1
         and hex_digest(value["nonce"]), "Invalid approval format")
    need(validate_binding(value["binding"]) == expected, "Approval binding changed")
    issued, expires = timestamp(value["issued_at"]), timestamp(value["expires_at"])
    now = offsite.utc() if now is None else now
    need(isinstance(now, dt.datetime) and now.tzinfo is not None
         and issued <= now < expires and 0 < (expires-issued).total_seconds() <= MAX_AGE,
         "Approval expired or outside allowed lifetime")
    return receipt({"nonce": value["nonce"], "approval_sha256": digest(value)})
