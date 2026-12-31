"""Durable mutation boundary for future protected host integration.

Only called by reviewed local operator code holding the existing release
lock, after fresh independent recovery and exact approval revalidation.
Not an execution entry point, recovery tool or authorization service.
"""
import hashlib
import os
from pathlib import Path
import stat

if __package__:
    from . import capture_point, offsite, release_approval, recover_once
else:
    import capture_point
    import offsite
    import release_approval
    import recover_once

need = offsite.need
FIELDS = {"format", "operation", "decision", "expectedStateSha256",
          "schemaContractSha256", "evidenceSha256", "pending", "reconciliation",
          "writeAuthorized", "deployAuthorized"}
RECEIPT_FIELDS = {"format", "operation", "before", "after", "applied",
                  "reconciled", "writeAuthorized", "deployAuthorized"}


def shared_turn_descriptor(entry):
    return entry == {"id":"0004-shared-ai-turn-evidence",
                     "checksum":"20d8770249aae1cd925666362ca082038c7dbecd203d9897d5da822d15d379ff",
                     "kind":"additive","scope":"canonical-and-personal",
                     "before":"cc82c56284fdf77c464ccf44b45851d7f7bedd00ef347fce1b2fa041f1fe91fd",
                     "after":"e0632532928f4a5366611e887df34154212f751b955bd0c540cf97ded0533748"}


def plan_report(value):
    need(isinstance(value, dict) and set(value) == FIELDS
         and type(value["format"]) is int and value["format"] == 1
         and value["operation"] == "check"
         and value["decision"] in {"no-op", "pending", "reconciliation-required"}
         and all(release_approval.hex_digest(value[k]) for k in
                 ("expectedStateSha256", "schemaContractSha256", "evidenceSha256"))
         and value["writeAuthorized"] is False and value["deployAuthorized"] is False,
         "Invalid migration observation")
    for group in ("pending", "reconciliation"):
        need(isinstance(value[group], list) and len(value[group]) <= 64,
             "Invalid migration descriptors")
        for entry in value[group]:
            need(isinstance(entry, dict) and set(entry) ==
                 {"id", "checksum", "kind", "scope", "before", "after"}
                 and isinstance(entry["id"], str) and 1 <= len(entry["id"]) <= 128
                 and release_approval.hex_digest(entry["checksum"])
                 and release_approval.hex_digest(entry["after"])
                 and (entry["before"] is None or release_approval.hex_digest(entry["before"]))
                 and entry["kind"] in {"baseline", "additive"}
                 and (entry["scope"] in {"database", "canonical"} or shared_turn_descriptor(entry)), "Invalid descriptor")
    need((value["decision"] == "no-op" and not value["pending"] and not value["reconciliation"])
         or (value["decision"] == "pending" and bool(value["pending"]) and not value["reconciliation"])
         or (value["decision"] == "reconciliation-required" and bool(value["reconciliation"])
             and not value["pending"]), "Migration decision mismatch")
    return value


def validate_receipt(value, expected, final, counts):
    need(isinstance(value, dict) and set(value) == RECEIPT_FIELDS
         and type(value["format"]) is int and value["format"] == 1
         and value["operation"] == "advance" and value["before"] == expected
         and plan_report(value["before"]) == expected
         and plan_report(value["after"]) == plan_report(final)
         and final["decision"] == "no-op"
         and type(value["applied"]) is int and type(value["reconciled"]) is int
         and (value["applied"], value["reconciled"]) == counts
         and value["writeAuthorized"] is False and value["deployAuthorized"] is False,
         "Migration execution receipt mismatch")
    need((sum(counts) == 0) == (expected == final), "Migration state change mismatch")
    return value


def worker_name(work, old_id):
    need(work.name.startswith("server-release-") and release_approval.hex_digest(old_id),
         "Invalid migration worker identity")
    return "velour-schema-"+hashlib.sha256((work.name+old_id).encode()).hexdigest()[:32]


def execute(work, *, expected, counts, approved, recovery, verify_recovery,
            recheck_approval, attest_quiesced, read_plan, advance, uid=0):
    """Persist intent before calling the reviewed internal advance bridge.

    All callbacks are trusted local adapter methods. The caller owns the
    enclosing release lock and lifecycle; this module never resumes old
    runtime, imports a backup, switches containers or grants authorization.
    A nonterminal state is intentionally retained even after proven commit.
    """
    fd = offsite.dir_fd(work, uid, 0o077)
    try:
        need(work.name.startswith("server-release-"), "Expected server release journal")
        with offsite.open_at(fd, "state.json", offsite.MAX_META, uid, 0o077) as f:
            state = offsite.object_json(f.read(offsite.MAX_META+1))
        need(isinstance(state, dict) and state.get("phase") == "RECOVERY_VERIFIED"
             and state.get("approval") == release_approval.receipt(approved)
             and capture_point.SHA.fullmatch(state["live"])
             and capture_point.SHA.fullmatch(state["target"])
             and state["live"] != state["target"]
             and release_approval.hex_digest(state["old_id"]),
             "No approved prepared server release")
        plan_report(expected)
        need(isinstance(counts, tuple) and len(counts) == 2
             and all(type(n) is int and 0 <= n <= 64 for n in counts),
             "Invalid expected migration counts")
        need(isinstance(recovery, dict) and recovery.get("old_id") == state["old_id"]
             and recovery.get("deploy_authorized") is False
             and recovery.get("snapshot_id") == state["snapshot_id"]
             and release_approval.hex_digest(recovery.get("capture_evidence_sha256"))
             and isinstance(recovery.get("restore"), dict)
             and recovery["restore"].get("revision") == state["live"]
             and recovery["restore"].get("independent_restore") == "operator-verified-pass",
             "Recovery evidence mismatch")
        recover_once.fresh(state["snapshot_id"], 3600)
        need(verify_recovery() == recovery, "Independent recovery proof changed")
        attest_quiesced()
        need(plan_report(read_plan()) == expected, "Exact migration plan changed")
        need(release_approval.receipt(recheck_approval()) == approved, "Approval changed")
        # No recovery/approval callback is an externally supplied API.
        # The outer protected approval must bind expected plan and counts.
        state.update(phase="MIGRATION_INTENT", migration_plan_sha256=release_approval.digest(expected),
                     expected_applied=counts[0], expected_reconciled=counts[1],
                     migration_worker=worker_name(work,state["old_id"]),
                     recovery_proof_sha256=release_approval.digest(recovery))
        capture_point.durable_json(work/"state.json", state)
        try:
            result = advance(expected)
            attest_quiesced()
            final = read_plan()
            validate_receipt(result, expected, final, counts)
            state.update(phase="MIGRATION_VERIFIED", migration_receipt_sha256=release_approval.digest(result),
                         schema_state_sha256=final["expectedStateSha256"])
            capture_point.durable_json(work/"state.json", state)
            return result
        except BaseException:
            # Even a timeout, lost response, readback failure or journal
            # failure can mean DDL committed. Never record ROLLED_BACK here.
            state.update(phase="MIGRATION_OUTCOME_HOLD")
            try:
                capture_point.durable_json(work/"state.json", state)
            except BaseException:
                # Earlier durable intent still blocks another release.
                pass
            raise
    finally:
        os.close(fd)
