"""Capture-only orchestration for a separately reviewed, trusted host adapter.

No periodic downtime or deployment authorization. The host adapter must hold
the real deployment lock, attest exact runtime configuration, and use only
the existing approved offline native + relay snapshot procedure.
"""
import datetime as dt
import fcntl
import hashlib
import os
from pathlib import Path
import re
import stat
import tempfile

if __package__:
    from . import offsite
else:
    import offsite

need = offsite.need
SHA = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")


def durable_json(path, value):
    """Private atomic state, including fsync of the containing directory."""
    fd, name = tempfile.mkstemp(prefix=".state-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            os.fchmod(f.fileno(), 0o600)
            f.write(offsite.json_bytes(value))
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, path)
        offsite.sync_dir(path.parent)
    finally:
        if os.path.exists(name):
            os.unlink(name)


TERMINAL_PHASES = {"RESUMED", "SEALED", "PUBLISHED", "VERIFIED", "FAILED_RESUMED"}
RECONCILED = "reconciled-replacement.json"
ABANDONED = "abandoned-empty-resumed.json"


def journal_bytes(fd, name, uid):
    with offsite.open_at(fd, name, offsite.MAX_META, uid, 0o077) as f:
        return f.read(offsite.MAX_META+1)


def historical_binding(raw, receipt):
    state = offsite.object_json(raw)
    need(isinstance(state, dict) and set(state) == {"revision", "old_id", "phase", "captured_at"}
         and state["phase"] == "NATIVE_CAPTURED"
         and isinstance(state["revision"], str) and SHA.fullmatch(state["revision"])
         and isinstance(state["old_id"], str) and DIGEST.fullmatch(state["old_id"]),
         "Not a reconcilable completed native capture")
    captured = dt.datetime.strptime(state["captured_at"], "%Y-%m-%dT%H:%M:%SZ")
    need(captured.strftime("%Y-%m-%dT%H:%M:%SZ") == state["captured_at"],
         "Noncanonical original capture time")
    need(isinstance(receipt, dict) and set(receipt) == {
        "classification", "original_state_sha256", "signed_ack_sha256", "snapshot_id",
        "original_container", "recovered_container", "independent_restore_verified",
        "proof", "deploy_authorized"}, "Invalid historical reconciliation receipt")
    ident = receipt["snapshot_id"]
    need(receipt["classification"] == "historical-reconciliation"
         and receipt["original_state_sha256"] == hashlib.sha256(raw).hexdigest()
         and receipt["original_container"] == state["old_id"]
         and isinstance(receipt["recovered_container"], str) and DIGEST.fullmatch(receipt["recovered_container"])
         and receipt["recovered_container"] != state["old_id"]
         and isinstance(receipt["signed_ack_sha256"], str) and DIGEST.fullmatch(receipt["signed_ack_sha256"])
         and isinstance(ident, str) and offsite.ID.fullmatch(ident)
         and ident.startswith("snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-")
         and receipt["independent_restore_verified"] is True and receipt["deploy_authorized"] is False,
         "Historical receipt binding mismatch")
    proof = receipt["proof"]
    need(isinstance(proof, dict) and proof.get("id") == ident
         and isinstance(proof.get("restore"), dict)
         and proof["restore"].get("revision") == state["revision"]
         and proof["restore"].get("independent_restore") == "operator-verified-pass",
         "Historical proof binding mismatch")
    return state


def reconciliation_marker(raw, receipt_raw, runtime_sha):
    receipt = offsite.object_json(receipt_raw)
    historical_binding(raw, receipt)
    need(isinstance(runtime_sha, str) and DIGEST.fullmatch(runtime_sha), "Invalid attested runtime digest")
    return {"classification": "reconciled-replacement", "original_state_sha256": hashlib.sha256(raw).hexdigest(),
            "receipt_sha256": hashlib.sha256(receipt_raw).hexdigest(), "snapshot_id": receipt["snapshot_id"],
            "replacement_runtime_sha256": runtime_sha, "deploy_authorized": False}


def abandoned_marker(raw, runtime_sha, finished_at, started_at):
    """Retain a failed empty capture; never certify a backup or restore."""
    state = offsite.object_json(raw)
    need(isinstance(state, dict) and set(state) == {"revision", "old_id", "phase", "captured_at"}
         and state["phase"] == "QUIESCED"
         and isinstance(state["revision"], str) and SHA.fullmatch(state["revision"])
         and isinstance(state["old_id"], str) and DIGEST.fullmatch(state["old_id"])
         and isinstance(runtime_sha, str) and DIGEST.fullmatch(runtime_sha),
         "Not an interrupted empty quiesced capture")
    captured = dt.datetime.strptime(state["captured_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    need(captured.strftime("%Y-%m-%dT%H:%M:%SZ") == state["captured_at"],
         "Noncanonical capture timestamp")
    def observed(value):
        need(isinstance(value, str) and re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z", value),
            "Canonical Docker UTC timestamp required")
        return dt.datetime.fromisoformat(value[:-1]+"+00:00")
    need(captured <= observed(finished_at) < observed(started_at) <= offsite.utc(),
         "No observed same-container resume after capture")
    return {"classification": "abandoned-empty-resumed",
            "original_state_sha256": hashlib.sha256(raw).hexdigest(),
            "runtime_sha256": runtime_sha, "finished_at": finished_at, "started_at": started_at,
            "backup_verified": False, "deploy_authorized": False}


def empty_capture_inventory(directory, *, marked):
    need({p.name for p in directory.iterdir()} ==
         ({"state.json", ABANDONED} if marked else {"state.json"}),
         "Capture is not empty; retain all evidence")


def check_prior_captures(backup_root, uid=0, *, incomplete_message="Prior incomplete capture; operator reconciliation required"):
    """Only under the existing exclusive release lock. Never mutate old journals."""
    for previous in backup_root.glob("offsite-capture-*"):
        fd = offsite.dir_fd(previous, uid, 0o077)
        try:
            raw = journal_bytes(fd, "state.json", uid)
            state = offsite.object_json(raw)
            if isinstance(state, dict) and state.get("phase") in TERMINAL_PHASES:
                continue
            if isinstance(state, dict) and state.get("phase") == "QUIESCED":
                try:
                    marker = offsite.object_json(journal_bytes(fd, ABANDONED, uid))
                except FileNotFoundError:
                    raise ValueError(incomplete_message) from None
                empty_capture_inventory(previous, marked=True)
                need(isinstance(marker, dict) and marker == abandoned_marker(
                    raw, marker.get("runtime_sha256"), marker.get("finished_at"), marker.get("started_at")),
                    "Abandoned capture marker changed")
                continue
            need(isinstance(state, dict) and state.get("phase") == "NATIVE_CAPTURED",
                 incomplete_message)
            try:
                marker = offsite.object_json(journal_bytes(fd, RECONCILED, uid))
                receipt = journal_bytes(fd, "reconciliation-receipt.json", uid)
            except FileNotFoundError:
                raise ValueError(incomplete_message) from None
            need(isinstance(marker, dict) and marker == reconciliation_marker(
                raw, receipt, marker.get("replacement_runtime_sha256")),
                "Prior capture reconciliation changed")
        finally:
            os.close(fd)


CAPTURE_EPOCH = "capture-epoch.json"


def epoch_observation(value, captured_at):
    """Validate reviewed quiesced observation; no synthetic history authority."""
    fields = {"schema_not_before", "schema_plan_sha256", "storage_identity_sha256",
              "epoch_ledger_sha256"}
    need(isinstance(value, dict) and set(value) == fields
         and all(isinstance(value[k], str) and DIGEST.fullmatch(value[k])
                 for k in fields - {"schema_not_before"}),
         "Exact capture epoch observation required")
    def stamp(v):
        need(isinstance(v, str) and len(v) == 20, "Invalid capture epoch timestamp")
        result = dt.datetime.strptime(v, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
        need(result.strftime("%Y-%m-%dT%H:%M:%SZ") == v, "Noncanonical epoch timestamp")
        return result
    need(stamp(value["schema_not_before"]) < stamp(captured_at) <= offsite.utc(),
         "Capture must follow observed epoch")
    return dict(value)


def capture_epoch_record(observation, *, capture_name, revision, old_id,
                         captured_at, snapshot_id, evidence_sha256):
    need(isinstance(capture_name, str) and re.fullmatch(r"offsite-capture-[a-zA-Z0-9_]{8}", capture_name)
         and isinstance(revision, str) and SHA.fullmatch(revision)
         and isinstance(old_id, str) and DIGEST.fullmatch(old_id)
         and isinstance(snapshot_id, str) and offsite.ID.fullmatch(snapshot_id)
         and isinstance(evidence_sha256, str) and DIGEST.fullmatch(evidence_sha256),
         "Invalid capture epoch identity")
    observed = epoch_observation(observation, captured_at)
    need(snapshot_id.startswith("snap-"+captured_at.replace("-","").replace(":","")+"-"),
         "Capture epoch snapshot timestamp mismatch")
    return {"format":1, "live":revision, "old_id":old_id, "capture_name":capture_name,
            "snapshot_id":snapshot_id, "capture_evidence_sha256":evidence_sha256, **observed}


def capture(adapter, backup_root, lock_path, *, expected_revision,
            expected_container, publish, wait, uid=0, observe_epoch=None,
            before_capture=None, after_verified=None):
    """Resume the identical old container before encryption/offsite waiting.

    Adapter methods are trusted local code, not commands supplied by the
    network. Attest running/stopped state and exact live identity/config at
    every boundary. A durable per-capture state survives hard termination.
    No unreviewed automatic recovery of an ambiguous stopped application.
    """
    need(isinstance(expected_revision, str) and SHA.fullmatch(expected_revision)
         and isinstance(expected_container, str) and DIGEST.fullmatch(expected_container),
         "Exact live identity required")
    need(observe_epoch is None or callable(observe_epoch), "Trusted capture epoch adapter required")
    need((before_capture is None and after_verified is None) or
         callable(before_capture) and callable(after_verified) and callable(observe_epoch),
         "Trusted checkpoint callbacks required")
    rootfd = offsite.dir_fd(backup_root, uid, 0o077)
    lock = None
    try:
        lock = os.open(lock_path, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
        s = os.fstat(lock)
        need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode & 0o077,
             "Unprotected release lock")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        check_prior_captures(backup_root, uid)
        adapter.attest(expected_revision, expected_container, running=True)
        if before_capture is not None:
            decision=before_capture()
            need(type(decision) is bool,"Invalid checkpoint capture decision")
            if not decision:
                return None
            adapter.attest(expected_revision, expected_container, running=True)
        work = Path(tempfile.mkdtemp(prefix="offsite-capture-", dir=backup_root))
        os.chmod(work, 0o700)
        offsite.sync_dir(backup_root)
        identity = {"revision": expected_revision, "old_id": expected_container}
        state = {**identity, "phase": "PREPARED"}
        def mark(phase, **extra):
            state.update(phase=phase, **extra)
            durable_json(work/"state.json", state)
        mark("PREPARED")
        # Earliest conservative original capture time, not encryption/publication.
        captured_at = offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ")
        mark("STOP_INTENT", captured_at=captured_at)
        try:
            adapter.stop()
            adapter.attest(expected_revision, expected_container, running=False)
            mark("QUIESCED")
            observation = None if observe_epoch is None else epoch_observation(
                observe_epoch(), captured_at)
            data = adapter.snapshot(work/"native", work.name)
            adapter.attest(expected_revision, expected_container, running=False)
            if observation is not None:
                need(epoch_observation(observe_epoch(), captured_at) == observation,
                     "Schema/storage epoch changed during capture")
                adapter.attest(expected_revision, expected_container, running=False)
            mark("NATIVE_CAPTURED")
        finally:
            # Even a failed/partially successful stop must attempt an idempotent
            # resume of this exact container, never a different named app.
            # If resume fails the durable STOP_INTENT/QUIESCED/CAPTURED state
            # stays fail-closed and prevents subsequent captures.
            adapter.resume()
            adapter.attest(expected_revision, expected_container, running=True)
            mark("RESUMED")
        try:
            sealed = work/"sealed"
            sealed.mkdir(mode=0o700)
            digest = adapter.encrypt(work/"native", sealed/"recovery.cms")
            e = {**data, **identity, "encrypted_sha256": digest}
            raw = offsite.json_bytes(e)
            offsite.evidence(raw)
            durable_json(sealed/"backup-evidence.json", e)
            mark("SEALED")
            adapter.attest(expected_revision, expected_container, running=True)
            ident = publish(sealed, captured_at)
            stamp = dt.datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%SZ")
            expected_id = "snap-"+stamp.strftime("%Y%m%dT%H%M%SZ")+"-"+digest[:12]
            need(ident == expected_id and offsite.ID.fullmatch(ident), "Invalid published identity")
            mark("PUBLISHED", snapshot_id=ident)
            proof = wait(ident)
            need(proof["id"] == ident and proof["restore"] == {**{k:e[k] for k in offsite.BOUND},
                                      "independent_restore":"operator-verified-pass"},
                 "Mismatched recovery proof")
            adapter.attest(expected_revision, expected_container, running=True)
            if observation is not None:
                # The native capture and signed ACK are already verified.
                # A crash before VERIFIED cannot make this record eligible.
                record = capture_epoch_record(observation, capture_name=work.name,
                    revision=expected_revision, old_id=expected_container,
                    captured_at=captured_at, snapshot_id=ident,
                    evidence_sha256=hashlib.sha256(raw).hexdigest())
                durable_json(work/CAPTURE_EPOCH, record)
            mark("VERIFIED")
            result={**identity, "snapshot_id":ident, "captured_at":captured_at,
                    "restore":proof["restore"], "deploy_authorized":False}
        except BaseException:
            mark("FAILED_RESUMED")
            raise
        # The ordinary verified capture is already durable and the identical
        # application resumed. A checkpoint publication failure cannot
        # rewrite this successful capture as a failed or incomplete one.
        if after_verified is not None:
            after_verified(work,result)
        return result
    finally:
        if lock is not None:
            os.close(lock)
        os.close(rootfd)
