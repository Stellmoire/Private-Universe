"""Root-only, explicitly approved capture adapter using pinned local operator code.

The private configuration is root-owned. Neither a remote manifest nor a
public CI job may provide code, commands, identity, config, or approval.
"""
import argparse
import datetime as dt
import copy
import fcntl
import re
import hashlib
import os
from pathlib import Path
import pwd
import shutil
import signal
import stat
import subprocess
import sys
import types

if __package__:
    from . import capture_point, offsite, release_evidence, restore_snapshot, release_schema_probe, release_approval
else:
    import capture_point
    import offsite
    import release_evidence
    import restore_snapshot
    import release_schema_probe
    import release_approval

need = offsite.need
PATHS = ("helper", "pilot_guard", "recipient", "backup_root", "lock",
         "export", "acks", "signers")
FIELDS = {*PATHS, "helper_sha256", "pilot_guard_sha256", "recipient_sha256",
          "reader", "expected_revision", "expected_container", "expected_image",
          "runtime_sha256", "pilot_sha256"}


def protected_bytes(path, limit, uid=0):
    release_evidence.protected_ancestors(path)
    fd = offsite.dir_fd(path.parent, uid, 0o022)
    try:
        with offsite.open_at(fd, path.name, limit, uid, 0o077) as f:
            raw = f.read(limit+1)
        need(0 < len(raw) <= limit, "Unprotected operator input")
        return raw
    finally:
        os.close(fd)


def pinned_module(path, digest, name):
    """Load exact locally reviewed bytes, never a remote or reader-owned file."""
    raw = protected_bytes(path, 256*1024)
    need(hashlib.sha256(raw).hexdigest() == digest, "Reviewed operator code changed")
    module = types.ModuleType(name)
    module.__file__ = str(path)
    exec(compile(raw, str(path), "exec"), module.__dict__)
    return module


def load_config(path):
    c = offsite.object_json(protected_bytes(path, 16384))
    need(isinstance(c, dict) and set(c) == FIELDS, "Unexpected capture configuration")
    for k in PATHS:
        need(isinstance(c[k], str), "Invalid private path")
        p = Path(c[k])
        release_evidence.protected_ancestors(p)
        need(str(p) == c[k] and p.is_absolute(), "Noncanonical private path")
        c[k] = p
    for k in ("helper_sha256", "pilot_guard_sha256", "recipient_sha256",
              "expected_container", "runtime_sha256", "pilot_sha256"):
        need(isinstance(c[k], str) and capture_point.DIGEST.fullmatch(c[k]), "Invalid digest")
    need(isinstance(c["expected_revision"], str)
         and capture_point.SHA.fullmatch(c["expected_revision"]), "Invalid revision")
    need(isinstance(c["expected_image"], str) and c["expected_image"].startswith("sha256:")
         and capture_point.DIGEST.fullmatch(c["expected_image"][7:]), "Invalid image")
    need(isinstance(c["reader"], str) and c["reader"] and c["reader"] != "root",
         "Dedicated reader required")
    return c


def runtime_sha(container):
    """Stable configuration only; never emit env, mount paths or private values."""
    value = {"config": container["Config"], "host": container["HostConfig"],
             "mounts": sorted(container["Mounts"], key=lambda m: m["Destination"]),
             "networks": {k: {field: v.get(field) for field in ("IPAMConfig", "Links", "Aliases", "DriverOpts")}
                          for k, v in container["NetworkSettings"]["Networks"].items()}}
    return hashlib.sha256(offsite.json_bytes(value)).hexdigest()


def epoch_release_inventory(backup_root, uid=0, *, active=None, include_rows=False):
    """Observe all protected terminal release journals under the existing lock."""
    # Import the existing reconciliation implementation, no second state machine.
    if __package__:
        from . import compatible_release
    else:
        import compatible_release
    parent = offsite.dir_fd(backup_root, uid, 0o077)
    try:
        names = sorted(n for n in os.listdir(parent)
                       if n.startswith(("compatible-release-", "server-release-")))
        need(len(names) <= 4096, "Release inventory exceeds bound")
        rows = []
        states = {}
        latest_ns = 0
        need(active is None or (isinstance(active, tuple) and len(active)==2
             and active[0] in names and re.fullmatch(r'(?:compatible|server)-release-[A-Za-z0-9_]{8}',active[0])
             and isinstance(active[1],bytes) and len(active[1])<=offsite.MAX_META),
             'Invalid exact active release journal')
        for name in names:
            # Historical wallpaper schema expansion used this exact namespace.
            # Include its original terminal evidence, never exempt it as active.
            need(re.fullmatch(r"(?:compatible|server)-release-[A-Za-z0-9_]{8}", name)
                 or re.fullmatch(r"server-release-wallpaper-[A-Za-z0-9_]{8}", name),
                 "Unexpected release journal name")
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
            try:
                st = os.fstat(fd)
                need(st.st_uid == uid and not st.st_mode & 0o077, "Unprotected release journal")
                with offsite.open_at(fd, "state.json", offsite.MAX_META, uid, 0o077) as f:
                    raw = f.read(offsite.MAX_META+1)
                    modified = os.fstat(f.fileno()).st_mtime_ns
                if active is not None and name == active[0]:
                    state=offsite.object_json(raw)
                    need(raw==active[1] and state.get('phase') in
                         ('RECENT_RECOVERY_RECHECK_INTENT','SCHEMA_RECHECK_INTENT')
                         and (not name.startswith("server-release-") or
                              state.get("phase")=="RECENT_RECOVERY_RECHECK_INTENT"
                              and state.get("recovery_mode")=="local-verified-encrypted-queue"
                              and state.get("fresh_independent_restore_verified") is False
                              and state.get("queue_delivery")=="queued"
                              and release_approval.hex_digest(state.get("local_queue_sha256"))),
                         'Active release journal changed')
                    continue
                state, evidence, _, completed = compatible_release.effective_release_journal(
                    backup_root/name, raw, uid)
                need(state.get("phase") in ("ACCEPTED", "ROLLED_BACK"),
                     "Incomplete release history")
                latest_ns = max(latest_ns, modified, completed)
                rows.append([name, hashlib.sha256(raw).hexdigest(),
                             hashlib.sha256(evidence).hexdigest(), modified, completed])
                if include_rows:
                    states[name] = state
            finally:
                os.close(fd)
        need(names == sorted(n for n in os.listdir(parent)
                             if n.startswith(("compatible-release-", "server-release-"))),
             "Release inventory changed")
        result = (hashlib.sha256(offsite.json_bytes(rows)).hexdigest(), latest_ns)
        return (*result, rows, states) if include_rows else result
    finally:
        os.close(parent)


def epoch_storage_identity(app):
    """Private runtime/bind identity, not proof of external storage history."""
    mounts = app["Mounts"]
    need(isinstance(mounts, list) and 0 < len(mounts) <= 128,
         "Expected bounded storage mounts")
    rows = []
    destinations = set()
    for mount in mounts:
        source = release_schema_probe.absolute(mount["Source"])
        dest = release_schema_probe.absolute(mount["Destination"])
        need(mount["Type"] in ("bind", "volume") and dest not in destinations,
             "Unexpected storage mount")
        destinations.add(dest)
        path = Path(str(source))
        need(path.resolve(strict=True) == path, "Noncanonical storage mount source")
        st = path.lstat()
        need(stat.S_ISDIR(st.st_mode) or stat.S_ISREG(st.st_mode), "Unknown mount identity")
        rows.append([str(dest), str(source), st.st_dev, st.st_ino, stat.S_IFMT(st.st_mode)])
    # No private values leave the host; the existing full runtime hash also
    # covers DB/relay environment and configured network identities.
    return hashlib.sha256(offsite.json_bytes({
        "runtime_sha256": runtime_sha(app), "mounts": sorted(rows)
    })).hexdigest()


def continuity_storage_identity(app):
    """Stable storage/config scope across exact UI image switches only."""
    row=copy.deepcopy(app)
    config,host=row["Config"],row["HostConfig"]
    labels=config["Labels"]
    need(isinstance(labels,dict) and capture_point.SHA.fullmatch(
         labels.get("org.opencontainers.image.revision","")),"Exact UI revision required")
    labels.pop("org.opencontainers.image.revision")
    config.pop("Image")
    need(host["RestartPolicy"] in ({"Name":"no","MaximumRetryCount":0},
         {"Name":"unless-stopped","MaximumRetryCount":0}),"Unexpected restart policy")
    host["RestartPolicy"]={"Name":"unless-stopped","MaximumRetryCount":0}
    if host.get("OomKillDisable") is None:
        host["OomKillDisable"]=False
    return epoch_storage_identity(row)


def read_continuity_scope(path, anchor, anchor_raw, uid=0):
    """Separate external audit enrollment, never generated by delivery."""
    raw=protected_bytes(path,16384,uid)
    info=path.lstat()
    scope=offsite.object_json(raw)
    need(isinstance(scope,dict) and set(scope)=={"format","kind","anchor_sha256",
         "coverage_sha256","storage_scope_sha256"}
         and type(scope["format"]) is int and scope["format"]==1
         and scope["kind"]=="compatible-ui-continuity-v1"
         and scope["anchor_sha256"]==hashlib.sha256(anchor_raw).hexdigest()
         and scope["coverage_sha256"]==anchor["coverage_sha256"]
         and release_approval.hex_digest(scope["storage_scope_sha256"])
         and raw==offsite.json_bytes(scope)
         and stat.S_ISREG(info.st_mode) and info.st_uid==uid and not info.st_mode&0o077
         and info.st_nlink==1,"Invalid separately reviewed continuity scope")
    return scope,raw,(info.st_dev,info.st_ino,info.st_mtime_ns,info.st_ctime_ns)


def continuity_prefix(rows, anchor, anchor_identity):
    """Recover the exact audited prefix; no journal omission or reordering."""
    need(isinstance(rows,list) and len(rows)<=4096
         and all(isinstance(row,list) and len(row)==5 for row in rows),
         "Invalid release inventory rows")
    names=[row[0] for row in rows]
    need(names==sorted(set(names)),"Invalid release inventory order")
    prefix=[row for row in rows if max(row[3:])<=anchor_identity[2]]
    suffix=[row for row in rows if max(row[3:])>anchor_identity[2]]
    need(release_approval.digest(prefix)==anchor["release_inventory_sha256"],
         "Original audited journal prefix changed")
    latest=max((max(row[3:]) for row in prefix),default=0)
    boundary=max(anchor_identity[2],latest)
    need(0<boundary<=int(offsite.utc().timestamp()*10**9),"Invalid audited epoch time")
    stamp=dt.datetime.fromtimestamp(boundary//10**9,tz=dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return prefix,suffix,latest,stamp


UI_CHECKPOINT="recent-ui-checkpoint.json"


def checkpoint_basis(checkpoint, anchor, anchor_raw, anchor_identity,
                     scope, scope_raw, scope_identity, rows, states):
    """Validate a locally derived checkpoint, not a new coverage audit."""
    need(isinstance(checkpoint,dict) and set(checkpoint)=={
         "format","kind","base","capture_name","snapshot_id",
         "capture_epoch_sha256","signed_ack_sha256"}
         and type(checkpoint["format"]) is int and checkpoint["format"]==1
         and checkpoint["kind"]=="verified-ui-checkpoint-v1"
         and isinstance(checkpoint["capture_name"],str)
         and re.fullmatch(r"offsite-capture-[A-Za-z0-9_]{8}",checkpoint["capture_name"])
         and isinstance(checkpoint["snapshot_id"],str)
         and offsite.ID.fullmatch(checkpoint["snapshot_id"])
         and all(release_approval.hex_digest(checkpoint[k]) for k in
                 ("capture_epoch_sha256","signed_ack_sha256")),
         "Invalid verified UI checkpoint")
    base=checkpoint["base"]
    fields={"live","old_id","runtime_sha256","schema_plan_sha256","storage_identity_sha256",
            "release_inventory_sha256","anchor_sha256","scope_sha256",
            "anchor_identity","scope_identity","boundary_ns","runtime_tree_sha256",
            "prior_proof_sha256","prior_snapshot_id"}
    need(isinstance(base,dict) and set(base)==fields
         and isinstance(base["live"],str) and capture_point.SHA.fullmatch(base["live"])
         and all(release_approval.hex_digest(base[k]) for k in fields-{
             "live","anchor_identity","scope_identity","boundary_ns","prior_snapshot_id"})
         and base["anchor_sha256"]==hashlib.sha256(anchor_raw).hexdigest()
         and base["scope_sha256"]==hashlib.sha256(scope_raw).hexdigest()
         and base["anchor_identity"]==list(anchor_identity)
         and base["scope_identity"]==list(scope_identity)
         and base["schema_plan_sha256"]==anchor["schema_plan_sha256"]
         and type(base["boundary_ns"]) is int
         and base["boundary_ns"]>=max(anchor_identity[2],*scope_identity[2:])
         and isinstance(base["prior_snapshot_id"],str)
         and offsite.ID.fullmatch(base["prior_snapshot_id"])
         and base["prior_snapshot_id"]<checkpoint["snapshot_id"]
         and base["prior_snapshot_id"][:21]!=checkpoint["snapshot_id"][:21],
         "Checkpoint differs from immutable audited scope")
    # Retain and verify the original audited journal prefix as well as the
    # derived checkpoint prefix. The latter was verified at publication.
    original,_,_,_=continuity_prefix(rows,anchor,anchor_identity)
    basis={**base,"coverage_sha256":anchor["coverage_sha256"]}
    identity=(0,0,base["boundary_ns"])
    prefix,_,_,_=continuity_prefix(rows,basis,identity)
    original_names={row[0] for row in original}
    live,old_id,runtime=(anchor[k] for k in ("live","old_id","runtime_sha256"))
    boundary=anchor_identity[2]
    # Even a locally protected derived checkpoint cannot disguise a server
    # mutation or rollback in the history after the original audit.
    for name,_,_,modified,completed in sorted(
            (row for row in prefix if row[0] not in original_names),key=lambda row:max(row[3:])):
        state=states[name]
        link=state.get("ui_continuity")
        need(name.startswith("compatible-release-") and completed==0 and modified>boundary
             and state.get("phase")=="ACCEPTED"
             and state.get("recovery_mode")=="recent-verified-continuity-ui"
             and state.get("live")==live and state.get("old_id")==old_id
             and isinstance(state.get("target"),str) and capture_point.SHA.fullmatch(state["target"])
             and state["target"]!=live and release_approval.hex_digest(state.get("new_id"))
             and state["new_id"]!=old_id
             and state.get("schema_plan_sha256")==anchor["schema_plan_sha256"]
             and release_approval.hex_digest(state.get("recovery_proof_sha256"))
             and isinstance(link,dict) and set(link)=={"from_runtime_sha256","to_runtime_sha256"}
             and link["from_runtime_sha256"]==runtime
             and release_approval.hex_digest(link["to_runtime_sha256"]),
             "Checkpoint history interrupted since original audit")
        release_approval.receipt(state.get("approval"))
        live,old_id,runtime=state["target"],state["new_id"],link["to_runtime_sha256"]
        boundary=modified
    need((live,old_id,runtime)==(base["live"],base["old_id"],base["runtime_sha256"]),
         "Derived checkpoint is not a successor of the audited runtime")
    return basis,identity


def read_ui_checkpoint(anchor_path, backup_root, *, uid=0):
    path=anchor_path.with_name(UI_CHECKPOINT)
    if not path.exists() and not path.is_symlink():
        return None
    raw=protected_bytes(path,16384,uid)
    value=offsite.object_json(raw)
    need(isinstance(value,dict) and raw==offsite.json_bytes(value)
         and isinstance(value.get("capture_name"),str)
         and re.fullmatch(r"offsite-capture-[A-Za-z0-9_]{8}",value["capture_name"]),
         "Invalid protected checkpoint pointer")
    need(protected_bytes(backup_root/value["capture_name"]/UI_CHECKPOINT,16384,uid)==raw,
         "Immutable checkpoint receipt differs")
    return value,raw


def checkpoint_epoch(base, stamp):
    return {"schema_not_before":stamp,"schema_plan_sha256":base["schema_plan_sha256"],
            "storage_identity_sha256":base["storage_identity_sha256"],
            "epoch_ledger_sha256":release_approval.digest({
                "kind":"derived-ui-checkpoint-v1","base":base})}


def verify_continuity_chain(anchor, anchor_raw, scope, scope_raw, rows, states,
                            anchor_identity, root_proof, runtime_tree_sha256, *,
                            checkpoint=None,scope_identity=None):
    """Pure journal-chain verifier; caller independently verifies the origin proof.

    This does not read or authorize a live runtime. Every successor must have
    been accepted by the distinct continuity transaction, not inferred from
    an image tag or an older legacy journal.
    """
    basis,identity=(anchor,anchor_identity) if checkpoint is None else checkpoint_basis(
        checkpoint,anchor,anchor_raw,anchor_identity,scope,scope_raw,scope_identity,rows,states)
    prefix,suffix,latest,stamp=continuity_prefix(rows,basis,identity)
    need(root_proof["live"]==basis["live"] and root_proof["old_id"]==basis["old_id"]
         and root_proof["independent_restore_verified"] is True
         and root_proof["deploy_authorized"] is False
         and root_proof["schema_not_before"]==stamp
         and root_proof["journal_not_before_ns"]==latest
         and release_approval.hex_digest(root_proof["capture_epoch_sha256"])
         and release_approval.hex_digest(runtime_tree_sha256),"Invalid original recovery proof")
    captured=release_approval.timestamp(root_proof["captured_at"])
    if checkpoint is not None:
        need(runtime_tree_sha256==basis["runtime_tree_sha256"]
             and root_proof["snapshot_id"]==checkpoint["snapshot_id"]
             and root_proof["capture_epoch_sha256"]==checkpoint["capture_epoch_sha256"]
             and root_proof["signed_ack_sha256"]==checkpoint["signed_ack_sha256"],
             "Checkpoint independent recovery differs")
    proof={"format":1,"kind":"compatible-ui-continuity-v1",
           "live":basis["live"],"old_id":basis["old_id"],
           "runtime_sha256":basis["runtime_sha256"],
           "anchor_sha256":hashlib.sha256(anchor_raw).hexdigest(),
           "scope_sha256":hashlib.sha256(scope_raw).hexdigest(),
           "storage_scope_sha256":scope["storage_scope_sha256"],
           "schema_plan_sha256":anchor["schema_plan_sha256"],
           "runtime_tree_sha256":runtime_tree_sha256,
           "snapshot_id":root_proof["snapshot_id"],
           "origin_proof_sha256":release_approval.digest(root_proof),
           "history_sha256":release_approval.digest(prefix),
           "journal_not_before_ns":latest,
           "independent_restore_verified":True,"deploy_authorized":False}
    if checkpoint is not None:
        proof["checkpoint_sha256"]=release_approval.digest(checkpoint)
    visited=set()
    for row in sorted(suffix,key=lambda x:max(x[3:])):
        name,_,_,modified,completed=row
        need(name.startswith("compatible-release-") and completed==0
             and modified>max(proof["journal_not_before_ns"],int(captured.timestamp())*10**9),
             "Continuity interrupted by release history")
        state=states[name]
        link=state.get("ui_continuity")
        need(isinstance(link,dict) and set(link)=={"from_runtime_sha256","to_runtime_sha256"}
             and link["from_runtime_sha256"]==proof["runtime_sha256"]
             and release_approval.hex_digest(link["to_runtime_sha256"])
             and state.get("phase")=="ACCEPTED"
             and state.get("recovery_mode")=="recent-verified-continuity-ui"
             and state.get("live")==proof["live"] and state.get("old_id")==proof["old_id"]
             and isinstance(state.get("target"),str) and capture_point.SHA.fullmatch(state["target"])
             and state["target"]!=proof["live"]
             and release_approval.hex_digest(state.get("new_id")) and state["new_id"]!=proof["old_id"]
             and state.get("snapshot_id")==proof["snapshot_id"]
             and state.get("schema_plan_sha256")==proof["schema_plan_sha256"]
             and state.get("recovery_proof_sha256")==release_approval.digest(proof),
             "Missing or changed accepted UI continuity link")
        release_approval.receipt(state.get("approval"))
        visited.add(name)
        included=sorted(prefix+[r for r in suffix if r[0] in visited],key=lambda x:x[0])
        proof={**proof,"live":state["target"],"old_id":state["new_id"],
               "runtime_sha256":link["to_runtime_sha256"],
               "history_sha256":release_approval.digest(included),
               "journal_not_before_ns":modified}
    return proof


def read_epoch_anchor(path, uid=0):
    """One protected, separately reviewed audit baseline. Never mint authority."""
    release_evidence.protected_ancestors(path)
    fd = offsite.dir_fd(path.parent, uid, 0o022)
    try:
        with offsite.open_at(fd, path.name, offsite.MAX_META, uid, 0o077) as f:
            raw = f.read(offsite.MAX_META+1)
            st = os.fstat(f.fileno())
        anchor = offsite.object_json(raw)
        fields = {"format", "live", "old_id", "runtime_sha256", "schema_plan_sha256",
                  "storage_identity_sha256", "release_inventory_sha256", "coverage_sha256"}
        need(isinstance(anchor, dict) and set(anchor) == fields
             and type(anchor["format"]) is int and anchor["format"] == 1
             and isinstance(anchor["live"], str) and capture_point.SHA.fullmatch(anchor["live"])
             and all(isinstance(anchor[k], str) and capture_point.DIGEST.fullmatch(anchor[k])
                     for k in fields - {"format", "live"})
             and raw == offsite.json_bytes(anchor),
             "Invalid reviewed epoch anchor")
        return anchor, raw, (st.st_dev, st.st_ino, st.st_mtime_ns)
    finally:
        os.close(fd)


def observe_capture_epoch(adapter, anchor_path, *, uid=0, running=False, active=None):
    """Actual stopped schema and host observation; caller owns release lock.

    A protected baseline binds the external audit covering all schema/storage
    mutation paths. No way to create that approval from this function.
    """
    need(type(running) is bool and (not running or active is None), 'Invalid epoch observation phase')
    adapter.attest(adapter.c["expected_revision"], adapter.c["expected_container"], running=running)
    anchor, raw, identity = read_epoch_anchor(anchor_path, uid)
    before = adapter.identity()
    inventory = epoch_release_inventory(adapter.c["backup_root"], uid, active=active)
    storage = epoch_storage_identity(before)
    runtime = runtime_sha(before)
    # A running application owns database sessions. Never probe through it
    # or claim this is a fresh schema observation. The quiesced gate must
    # read the actual no-op plan before switching.
    schema = anchor['schema_plan_sha256'] if running else release_approval.digest(
        release_schema_probe.read(adapter.m.run, before, adapter.c['expected_image']))
    need(anchor["live"] == adapter.c["expected_revision"]
         and anchor["old_id"] == adapter.c["expected_container"]
         and anchor["runtime_sha256"] == runtime
         and anchor["schema_plan_sha256"] == schema
         and anchor["storage_identity_sha256"] == storage
         and anchor["release_inventory_sha256"] == inventory[0],
         "Current epoch differs from reviewed anchor")
    adapter.attest(anchor["live"], anchor["old_id"], running=running)
    need(epoch_storage_identity(adapter.identity()) == storage
         and epoch_release_inventory(adapter.c["backup_root"], uid, active=active) == inventory
         and read_epoch_anchor(anchor_path, uid) == (anchor, raw, identity),
         "Epoch evidence changed during observation")
    boundary = max(identity[2], inventory[1])
    need(0 < boundary <= int(offsite.utc().timestamp()*10**9),
         "Invalid epoch publication time")
    stamp = dt.datetime.fromtimestamp(boundary//10**9, tz=dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {"schema_not_before": stamp, "schema_plan_sha256": schema,
            "storage_identity_sha256": storage,
            "epoch_ledger_sha256": release_approval.digest({
                "anchor_sha256": hashlib.sha256(raw).hexdigest(),
                "anchor_identity": list(identity), "release_inventory_sha256": inventory[0]})}


def observe_ui_continuity(adapter, anchor_path, scope_path, capture_name, reader_uid,
                          runtime_tree_sha256, *, running, active=None, uid=0, checkpoint_sha256=None):
    """Verify signed original recovery AND all accepted UI successors.

    The caller owns the existing release lock. A new audit, a recovery point
    or a continuity grant cannot be manufactured by this observer.
    """
    need(type(running) is bool and (not running or active is None)
         and isinstance(capture_name,str)
         and re.fullmatch(r"offsite-capture-[A-Za-z0-9_]{8}",capture_name),
         "Invalid UI continuity observation")
    old=adapter.c
    live,old_id=old["expected_revision"],old["expected_container"]
    adapter.attest(live,old_id,running=running)
    app=adapter.identity()
    anchor,anchor_raw,anchor_identity=read_epoch_anchor(anchor_path,uid)
    scope,scope_raw,scope_identity=read_continuity_scope(scope_path,anchor,anchor_raw,uid)
    inventory=epoch_release_inventory(old["backup_root"],uid,active=active,include_rows=True)
    _,_,rows,states=inventory
    selected=read_ui_checkpoint(anchor_path,old["backup_root"],uid=uid)
    checkpoint=None
    basis,identity=anchor,anchor_identity
    if selected is not None:
        checkpoint,checkpoint_raw=selected
        need(checkpoint_sha256==hashlib.sha256(checkpoint_raw).hexdigest()
             and checkpoint["capture_name"]==capture_name,
             "Exact staged checkpoint differs")
        basis,identity=checkpoint_basis(checkpoint,anchor,anchor_raw,anchor_identity,
                                        scope,scope_raw,scope_identity,rows,states)
    else:
        need(checkpoint_sha256 is None,"Staged checkpoint is missing")
    prefix,suffix,latest,stamp=continuity_prefix(rows,basis,identity)
    scope_storage=continuity_storage_identity(app)
    runtime=runtime_sha(app)
    need(scope_storage==scope["storage_scope_sha256"],"Audited UI storage scope changed")
    if not suffix:
        need(live==basis["live"] and old_id==basis["old_id"]
             and runtime==basis["runtime_sha256"]
             and epoch_storage_identity(app)==basis["storage_identity_sha256"],
             "Exact original UI epoch changed")
    if not running:
        need(release_approval.digest(release_schema_probe.read(
            adapter.m.run,app,old["expected_image"]))==anchor["schema_plan_sha256"],
            "Quiesced schema differs from audited continuity scope")
    fd=offsite.dir_fd(old["backup_root"]/capture_name,uid,0o077)
    try:
        raw=capture_point.journal_bytes(fd,capture_point.CAPTURE_EPOCH,uid)
    finally:
        os.close(fd)
    epoch=release_evidence.presentation_epoch(offsite.object_json(raw),
        live=basis["live"],old_id=basis["old_id"],capture_name=capture_name)
    expected_epoch=({"schema_not_before":stamp,"schema_plan_sha256":anchor["schema_plan_sha256"],
        "storage_identity_sha256":anchor["storage_identity_sha256"],
        "epoch_ledger_sha256":release_approval.digest({
            "anchor_sha256":hashlib.sha256(anchor_raw).hexdigest(),
            "anchor_identity":list(anchor_identity),
            "release_inventory_sha256":anchor["release_inventory_sha256"]})}
        if checkpoint is None else checkpoint_epoch(checkpoint["base"],stamp))
    need(raw==offsite.json_bytes(epoch) and all(epoch[k]==v for k,v in expected_epoch.items()),
         "Original capture differs from immutable audited epoch")
    root_proof=release_evidence.verify_recent_capture(old["backup_root"],capture_name,
        old["export"],old["acks"],old["signers"],reader_uid,
        expected_revision=basis["live"],expected_container=basis["old_id"],
        schema_not_before=stamp,journal_not_before_ns=latest,uid=uid,epoch_binding=epoch)
    need(root_proof["capture_epoch_sha256"]==hashlib.sha256(raw).hexdigest()
         and root_proof["snapshot_id"]==epoch["snapshot_id"]
         and root_proof["capture_evidence_sha256"]==epoch["capture_evidence_sha256"]
         and max(scope_identity[2:])<int(release_approval.timestamp(root_proof["captured_at"]).timestamp())*10**9,
         "Continuity enrollment must precede independently restored capture")
    proof=verify_continuity_chain(anchor,anchor_raw,scope,scope_raw,rows,states,
                                  anchor_identity,root_proof,runtime_tree_sha256,
                                  checkpoint=checkpoint,scope_identity=scope_identity)
    need(proof["live"]==live and proof["old_id"]==old_id
         and proof["runtime_sha256"]==runtime
         and proof["journal_not_before_ns"]==inventory[1]
         and proof["history_sha256"]==inventory[0],
         "Current runtime differs from accepted UI continuity chain")
    adapter.attest(live,old_id,running=running)
    current=adapter.identity()
    need(runtime_sha(current)==runtime and continuity_storage_identity(current)==scope_storage
         and read_epoch_anchor(anchor_path,uid)==(anchor,anchor_raw,anchor_identity)
         and read_continuity_scope(scope_path,anchor,anchor_raw,uid)==(scope,scope_raw,scope_identity)
         and read_ui_checkpoint(anchor_path,old["backup_root"],uid=uid)==selected
         and epoch_release_inventory(old["backup_root"],uid,active=active,include_rows=True)==inventory,
         "UI continuity changed during observation")
    return proof


class ReviewedAdapter:
    def __init__(self, c, helper, guard):
        self.c, self.m, self.guard = c, helper, guard
        need(helper.ROOT == c["backup_root"].parent
             and c["lock"] == helper.ROOT/"deploy.lock",
             "Existing release lock/root required")
        # Only the approved helper's capture/stop/resume functions are used.
        # Its old release entrypoint and migration code are never invoked.
        helper.OLD = c["expected_container"]
        helper.OLD_IMAGE = c["expected_image"]
        helper.OLD_REV = c["expected_revision"]
        helper.RECIPIENT = c["recipient"]

    def identity(self, *, check_deps=True):
        c, m = self.c, self.m
        app = m.inspect(m.NAME)
        need(app["Id"] == c["expected_container"] and app["Image"] == c["expected_image"]
             and m.rev(app) == c["expected_revision"], "Live application identity changed")
        need(runtime_sha(app) == c["runtime_sha256"], "Live runtime configuration changed")
        h = app["HostConfig"]
        need(app["Config"]["User"] == "node" and h["ReadonlyRootfs"]
             and not h["Privileged"] and not h["AutoRemove"]
             and h["RestartPolicy"] == {"Name": "unless-stopped", "MaximumRetryCount": 0},
             "Live application security boundary changed")
        need(m.running_apps() == ({app["Id"]} if app["State"]["Running"] else set()),
             "Unexpected competing application")
        if check_deps:
            m.deps()
        return app

    def attest(self, revision, ident, *, running):
        need(revision == self.c["expected_revision"] and ident == self.c["expected_container"],
             "Wrong expected application")
        app = self.identity()
        need(app["State"]["Running"] is running and not app["State"].get("Restarting"),
             "Unexpected application state")
        if running:
            self.m.health(ident)
            need(self.guard.pilot_snapshot(self.m, ident, False) == self.c["pilot_sha256"],
                 "Private pilot changed")
        else:
            need(app["State"]["ExitCode"] == 0, "Application did not quiesce cleanly")

    def preflight(self):
        c, m = self.c, self.m
        self.attest(c["expected_revision"], c["expected_container"], running=True)
        need(self.guard.pilot_snapshot(m, c["expected_container"], True) == c["pilot_sha256"],
             "Pilot approval/idle ledger changed")
        self.capture_dependencies()

    def capture_dependencies(self):
        c, m = self.c, self.m
        need(shutil.disk_usage(c["backup_root"]).free > 20*1024**3,
             "Insufficient capture disk reserve")
        raw = protected_bytes(c["recipient"], 32768)
        need(hashlib.sha256(raw).hexdigest() == c["recipient_sha256"], "Recipient changed")
        need(m.run("openssl", "x509", "-in", str(c["recipient"]), "-noout",
                   "-fingerprint", "-sha256").split("=", 1)[-1] == m.RECIPIENT_FP,
             "Recipient fingerprint changed")
        m.run("openssl", "x509", "-in", str(c["recipient"]), "-noout", "-checkend", "0")

    def stop(self):
        self.preflight()
        self.m.stop_old()

    def snapshot(self, folder, stamp):
        app = self.identity()
        need(not app["State"]["Running"] and app["State"]["ExitCode"] == 0,
             "Snapshot requires clean stop")
        data = self.m.snapshot(app, folder, stamp)
        need(set(data) == {"native_tree_sha256", "relay_logical_sha256", "totals", "workspaces"},
             "Unexpected native evidence")
        return data

    def resume(self):
        # Never start a different container, even in a failure path.
        self.identity(check_deps=False)
        self.m.resume_old()

    def encrypt(self, folder, output):
        need(hashlib.sha256(protected_bytes(self.c["recipient"], 32768)).hexdigest()
             == self.c["recipient_sha256"], "Recipient changed")
        return self.m.encrypt(folder, output)


def failed_target_snapshot(adapter, report, attest, folder, stamp, *, uid=0):
    """Capture a contained startup failure through a separately reviewed capability.

    Caller owns the release lock and attests the exact stopped old/target pair.
    The existing clean-stop snapshot and resume functions are NOT fallbacks.
    The pinned local helper must explicitly support read-only crash capture and
    independently attest PostgreSQL and relay writer quiescence. No live helper
    implementation or deployment authority is supplied by this public code.
    """
    m=adapter.m
    need(callable(getattr(m,"snapshot_failed_target",None))
         and callable(getattr(m,"attest_failed_target_quiescent",None)),
         "Reviewed crash capture capability required")
    need(not folder.exists() and not folder.is_symlink(),
         "Crash capture output must be new")
    adapter.capture_dependencies()

    def observe():
        row=attest()
        h=row["HostConfig"]; state=row["State"]
        need(row["Id"]==report["target_container"] and row["Image"]==report["target_image"]
             and row["Name"]=="/"+m.NAME and m.rev(row)==report["target_revision"]
             and runtime_sha(row)==report["target_runtime_sha256"]
             and row["Config"]["User"]=="node" and h["ReadonlyRootfs"] is True
             and h["Privileged"] is False and h["AutoRemove"] is False
             and h["RestartPolicy"]=={"Name":"no","MaximumRetryCount":0}
             and state["Running"] is False and not state.get("Restarting")
             and type(state["ExitCode"]) is int and state["ExitCode"]==1
             and state.get("OOMKilled") is False and not m.running_apps(),
             "Unsupported failed target or containment drift")
        expected={"container":row["Id"],"revision":m.rev(row),
                  "runtime_sha256":runtime_sha(row),"postgres_writers_quiesced":True,
                  "relay_writers_quiesced":True,"read_only":True}
        proof=m.attest_failed_target_quiescent(row)
        need(isinstance(proof,dict) and set(proof)==set(expected)
             and all(proof[k] is True for k in (
                 "postgres_writers_quiesced","relay_writers_quiesced","read_only"))
             and proof==expected,"Uncertain failed target data writers")
        return row,{k:state.get(k) for k in ("Running","Restarting","ExitCode","OOMKilled",
                                            "StartedAt","FinishedAt")}

    target,before=observe()
    data=m.snapshot_failed_target(target,folder,stamp)
    need(isinstance(data,dict) and set(data)=={
        "native_tree_sha256","relay_logical_sha256","totals","workspaces"},
        "Unexpected failed-target native evidence")
    evidence=offsite.evidence(offsite.json_bytes({**data,
        "revision":report["target_revision"],"old_id":report["target_container"],
        "encrypted_sha256":"0"*64}))
    restore_snapshot.verify_local_native(folder,evidence,uid=uid)
    _,after=observe()
    need(before==after,"Failed target changed during capture")
    return data


def prepare(c):
    m = pinned_module(c["helper"], c["helper_sha256"], "reviewed_capture_helper")
    guard = pinned_module(c["pilot_guard"], c["pilot_guard_sha256"], "reviewed_pilot_guard")
    reader = pwd.getpwnam(c["reader"])
    need(reader.pw_uid != 0, "Dedicated reader required")
    for p, uid, forbidden in ((c["backup_root"], 0, 0o077),
                              (c["export"], 0, 0o027), (c["acks"], reader.pw_uid, 0o077)):
        fd = offsite.dir_fd(p, uid, forbidden)
        try:
            if p == c["export"]:
                need(os.fstat(fd).st_gid == reader.pw_gid, "Export group mismatch")
        finally:
            os.close(fd)
    s = c["signers"].lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022,
         "Untrusted signer file")
    return ReviewedAdapter(c, m, guard), reader


def verify_replacement(old, live):
    need(old["Id"] != live["Id"] and old["Image"] == live["Image"]
         and old["State"]["Running"] is False and not old["State"].get("Restarting")
         and live["State"]["Running"] is True and not live["State"].get("Restarting"),
         "Expected retained stopped original and running same-image replacement")
    a,b = copy.deepcopy(old["Config"]),copy.deepcopy(live["Config"])
    need(a["Env"].count("VELOUR_AI_MODE=pilot") == 1
         and b["Env"].count("VELOUR_AI_MODE=off") == 1, "Expected supervised AI-off replacement")
    a["Env"] = ["VELOUR_AI_MODE=off" if x == "VELOUR_AI_MODE=pilot" else x for x in a["Env"]]
    # The immutable image ID above is authoritative, not its creation tag.
    a.pop("Image",None); b.pop("Image",None)
    need(a == b, "Replacement application configuration changed")
    a,b = copy.deepcopy(old["HostConfig"]),copy.deepcopy(live["HostConfig"])
    need(a.pop("RestartPolicy") == {"Name":"no","MaximumRetryCount":0}
         and b.pop("RestartPolicy") == {"Name":"unless-stopped","MaximumRetryCount":0},
         "Original must remain stopped with restart disabled")
    if a.get("OomKillDisable") is None and b.get("OomKillDisable") is False:
        a["OomKillDisable"] = False
    need(a == b and sorted(old["Mounts"],key=lambda m:m["Destination"]) ==
         sorted(live["Mounts"],key=lambda m:m["Destination"]), "Replacement host/mount configuration changed")
    def networks(x):
        return {k:{f:v.get(f) for f in ("IPAMConfig","Links","Aliases","DriverOpts")}
                for k,v in x["NetworkSettings"]["Networks"].items()}
    need(networks(old) == networks(live), "Replacement networks changed")


def reconcile_replacement(adapter, reader, journal, exact_replacement, *, uid=0):
    """Explicit root-only, no stop/start; preserve original journal and native data."""
    c = adapter.c
    need(os.geteuid() == uid and exact_replacement == c["expected_container"]
         and isinstance(journal,str) and re.fullmatch(r"offsite-capture-[A-Za-z0-9_]{8}",journal),
         "Explicit exact replacement and capture directory required")
    rootfd = offsite.dir_fd(c["backup_root"], uid, 0o077)
    lock = None
    try:
        lock = os.open(c["lock"], os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
        st = os.fstat(lock)
        need(stat.S_ISREG(st.st_mode) and st.st_uid == uid and not st.st_mode & 0o077, "Unprotected release lock")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        d = c["backup_root"]/journal
        raw = protected_bytes(d/"state.json",offsite.MAX_META)
        receipt_raw = protected_bytes(d/"reconciliation-receipt.json",offsite.MAX_META)
        receipt = offsite.object_json(receipt_raw)
        state = capture_point.historical_binding(raw,receipt)
        need(state["revision"] == c["expected_revision"] and receipt["recovered_container"] == exact_replacement,
             "Historical capture and live identity mismatch")
        adapter.preflight()
        old = adapter.m.inspect(state["old_id"])
        live = adapter.identity()
        need(old["Id"] == state["old_id"] and live["Id"] == exact_replacement
             and adapter.m.rev(old) == state["revision"], "Retained original identity mismatch")
        verify_replacement(old,live)
        ident = receipt["snapshot_id"]
        ack = release_evidence.read_ack(c["acks"],ident,reader.pw_uid)
        need(ack is not None and hashlib.sha256(ack).hexdigest() == receipt["signed_ack_sha256"],
             "Historical signed ACK absent or changed")
        proof = offsite.verify_receipt(c["export"],ident,ack,c["signers"],max_age=None,uid=uid)
        need(proof == receipt["proof"], "Historical signed proof changed")
        _,evidence = release_evidence.read_evidence(c["export"]/ident,uid,0o027)
        need(evidence["old_id"] == state["old_id"] and evidence["revision"] == state["revision"],
             "Historical evidence identity mismatch")
        native = d/"native"
        need(native.is_dir() and not native.is_symlink(), "Invalid historical native root")
        bundle = restore_snapshot.one_bundle(native)
        need(set(native.iterdir()) == {bundle,native/"relay.sqlite"}, "Unexpected historical native entries")
        restore_snapshot.verify_tree(bundle,evidence)
        need(restore_snapshot.relay_hash(native/"relay.sqlite") == evidence["relay_logical_sha256"],
             "Historical relay evidence mismatch")
        adapter.preflight()
        need(protected_bytes(d/"state.json",offsite.MAX_META) == raw
             and protected_bytes(d/"reconciliation-receipt.json",offsite.MAX_META) == receipt_raw,
             "Historical journal changed")
        value = capture_point.reconciliation_marker(raw,receipt_raw,runtime_sha(live))
        path = d/capture_point.RECONCILED
        if path.exists() or path.is_symlink():
            need(offsite.object_json(protected_bytes(path,offsite.MAX_META)) == value,
                 "Conflicting existing reconciliation")
        else:
            capture_point.durable_json(path,value)
        return value
    finally:
        if lock is not None: os.close(lock)
        os.close(rootfd)


def reconcile_empty_capture(adapter, journal, exact_container, *, uid=0):
    """Explicit local reconciliation of a same-container, empty interrupted capture."""
    c = adapter.c
    need(os.geteuid() == uid and exact_container == c["expected_container"]
         and isinstance(journal, str) and re.fullmatch(r"offsite-capture-[A-Za-z0-9_]{8}", journal),
         "Explicit exact container and capture directory required")
    rootfd = offsite.dir_fd(c["backup_root"], uid, 0o077)
    lock = None
    try:
        lock = os.open(c["lock"], os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
        st = os.fstat(lock)
        need(stat.S_ISREG(st.st_mode) and st.st_uid == uid and not st.st_mode & 0o077,
             "Unprotected release lock")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        d = c["backup_root"]/journal
        raw = protected_bytes(d/"state.json", offsite.MAX_META, uid)
        state = offsite.object_json(raw)
        need(isinstance(state, dict) and state.get("old_id") == exact_container
             and state.get("revision") == c["expected_revision"], "Capture identity mismatch")
        path = d/capture_point.ABANDONED
        marked = path.exists() or path.is_symlink()
        capture_point.empty_capture_inventory(d, marked=marked)
        adapter.preflight()
        live = adapter.identity()
        need(live["Id"] == exact_container and live["State"]["Running"] is True
             and not live["State"].get("Restarting") and live["State"]["ExitCode"] == 0,
             "Exact same container must be running")
        runtime = runtime_sha(live)
        need(runtime == c["runtime_sha256"], "Live runtime changed")
        # No retained capture worker may refer to this journal. The pinned
        # helper uses the journal suffix in its worker name.
        names = adapter.m.run("docker", "ps", "-a", "--format", "{{.Names}}").splitlines()
        need(not any(journal in name for name in names), "Capture worker still present")
        value = capture_point.abandoned_marker(raw, runtime,
            live["State"]["FinishedAt"], live["State"]["StartedAt"])
        adapter.preflight()
        again = adapter.identity()
        fields = ("Running", "Restarting", "ExitCode", "FinishedAt", "StartedAt")
        need(again["Id"] == exact_container and runtime_sha(again) == runtime
             and all(again["State"].get(k) == live["State"].get(k) for k in fields),
             "Live resume evidence changed")
        names = adapter.m.run("docker", "ps", "-a", "--format", "{{.Names}}").splitlines()
        need(not any(journal in name for name in names), "Capture worker appeared")
        need(protected_bytes(d/"state.json", offsite.MAX_META, uid) == raw,
             "Original capture journal changed")
        capture_point.empty_capture_inventory(d, marked=marked)
        if marked:
            need(offsite.object_json(protected_bytes(path, offsite.MAX_META, uid)) == value,
                 "Conflicting abandoned capture marker")
        else:
            capture_point.durable_json(path, value)
        return value
    finally:
        if lock is not None: os.close(lock)
        os.close(rootfd)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--config", type=Path, required=True)
    p.add_argument("--epoch-anchor", type=Path, help="Separately reviewed protected baseline for ordinary capture only")
    group = p.add_mutually_exclusive_group()
    group.add_argument("--confirm-quiesce", help="Exact live container ID; omit for read-only check")
    group.add_argument("--confirm-reconcile", nargs=2, metavar=("CAPTURE_DIRECTORY","EXACT_REPLACEMENT"),
                       help="Explicit historical reconciliation; never stop or deploy")
    group.add_argument("--confirm-empty-resumed", nargs=2, metavar=("CAPTURE_DIRECTORY","EXACT_CONTAINER"),
                       help="Explicit empty interrupted capture reconciliation; never stop or deploy")
    a = p.parse_args()
    os.umask(0o077)
    try:
        need(os.geteuid() == 0, "Root operator required")
        # No shell/child program resolution from user-writable PATH.
        os.environ["PATH"] = "/usr/sbin:/usr/bin:/sbin:/bin"
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            def interrupted(*_):
                raise RuntimeError("Capture interrupted")
            signal.signal(sig, interrupted)
        need(a.epoch_anchor is None or a.confirm_quiesce is not None,
             "Epoch observation requires exact ordinary capture approval")
        c = load_config(a.config)
        adapter, reader = prepare(c)
        adapter.preflight()
        if a.confirm_empty_resumed is not None:
            reconcile_empty_capture(adapter, *a.confirm_empty_resumed)
            print("EMPTY_CAPTURE_RECONCILED; NO_BACKUP; NO_DEPLOY; NO_RESTART")
            return 0
        if a.confirm_reconcile is not None:
            reconcile_replacement(adapter,reader,*a.confirm_reconcile)
            print("HISTORICAL_RECONCILIATION_PASS; NO_DEPLOY; NO_RESTART")
            return 0
        if a.confirm_quiesce is None:
            print("CAPTURE_PREFLIGHT_PASS; NO_CHANGES")
            return 0
        need(a.confirm_quiesce == c["expected_container"], "Explicit exact quiescence approval required")
        if a.epoch_anchor is not None:
            # Early readiness only. The actual observer independently reopens
            # and validates everything twice under the exclusive capture lock.
            anchor, _, _ = read_epoch_anchor(a.epoch_anchor)
            need(anchor["live"] == c["expected_revision"]
                 and anchor["old_id"] == c["expected_container"]
                 and anchor["runtime_sha256"] == c["runtime_sha256"],
                 "Epoch anchor does not bind approved capture")
        result = capture_point.capture(
            adapter, c["backup_root"], c["lock"],
            expected_revision=c["expected_revision"], expected_container=c["expected_container"],
            observe_epoch=None if a.epoch_anchor is None else lambda: observe_capture_epoch(adapter, a.epoch_anchor),
            publish=lambda source, captured_at: offsite.publish(
                source, c["export"], reader.pw_gid, captured_at=captured_at),
            wait=lambda ident: release_evidence.wait_verified(
                c["export"], c["acks"], ident, c["signers"], reader.pw_uid,
                max_age=3600, wait_seconds=300))
        print("CAPTURE_AND_INDEPENDENT_RESTORE_PASS", result["snapshot_id"])
        return 0
    except Exception:
        print("CAPTURE_HOLD; inspect protected capture state and exact live health", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
