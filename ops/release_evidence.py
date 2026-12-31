"""Bounded publish-and-verify handoff for a trusted offline release operator.

Does not capture, stop, start, migrate, or authorize deployment. Caller must hold
the real release lock and keep writers quiesced until it consumes this proof.
"""
import argparse
import datetime as dt
import hashlib
import gzip
import tarfile
import tempfile
import os
from pathlib import Path
import pwd
import stat
import subprocess
import time

if __package__:
    from . import offsite, recover_once, release_approval, capture_point, restore_snapshot
else:
    import offsite
    import recover_once
    import release_approval
    import capture_point
    import restore_snapshot

need = offsite.need


OCI_MAX_BYTES=10*1024**3
OCI_MAX_LAYER=512*1024**2
OCI_BLOB_LIMIT=8*1024**2


def verify_image_overlay(archive, base_info, image_info, delta, *, build_iid=None):
    """Bind the saved layer and optional build IID to verified immutable content.

    Docker's traditional store uses the config hash for Id. In the
    containerd store Id may be the manifest digest while buildx --iidfile
    emits the config digest. Validate that relationship from the archive,
    not from mutable tags or unverified descriptor annotations.
    """
    need(len(delta)>0 and all(p.startswith("app/") for p in delta),"Invalid overlay paths")
    with tarfile.open(archive,mode="r:") as outer:
        members={}
        for i,member in enumerate(outer,1):
            need(i<=4096 and member.name not in members,"Ambiguous image archive inventory")
            members[member.name]=member
        def entry(name,limit):
            member=members.get(name)
            need(member is not None and member.isfile() and 0<member.size<=limit,
                 "Unexpected image archive entry")
            return outer.extractfile(member)
        def descriptor(value,types):
            need(isinstance(value,dict) and value.get("mediaType") in types
                 and isinstance(value.get("digest"),str) and value["digest"].startswith("sha256:")
                 and release_approval.hex_digest(value["digest"][7:])
                 and type(value.get("size")) is int and 0<value["size"]<=OCI_MAX_BYTES,
                 "Invalid OCI descriptor")
            return "blobs/sha256/"+value["digest"][7:]
        def checked_blob(value,types,limit):
            name=descriptor(value,types)
            with entry(name,limit) as f:
                raw=f.read()
            need(len(raw)==value["size"] and
                 "sha256:"+hashlib.sha256(raw).hexdigest()==value["digest"],
                 "OCI metadata digest mismatch")
            return name,raw
        with entry("manifest.json",65536) as f:
            manifest=offsite.object_json(f.read())
        need(isinstance(manifest,list) and len(manifest)==1,"Expected one saved image")
        item=manifest[0]
        need(isinstance(item,dict) and isinstance(item.get("Config"),str)
             and isinstance(item.get("Layers"),list) and len(item["Layers"])>0
             and all(isinstance(x,str) for x in item["Layers"]),
             "Invalid saved image inventory")
        ident=image_info["Id"]
        need(isinstance(ident,str) and ident.startswith("sha256:")
             and release_approval.hex_digest(ident[7:]),"Invalid immutable image ID")
        desc=image_info.get("Descriptor")
        if desc is not None:
            # Docker's containerd store uses the selected manifest digest as
            # the image ID. Bind the actual saved OCI manifest to that ID,
            # then follow its content-addressed config and layer descriptors.
            manifest_types=("application/vnd.oci.image.manifest.v1+json",
                            "application/vnd.docker.distribution.manifest.v2+json")
            descriptor(desc,manifest_types)
            need(desc["digest"]==ident,"OCI image descriptor identity mismatch")
            with entry("index.json",65536) as f:
                index=offsite.object_json(f.read())
            need(index.get("schemaVersion")==2 and isinstance(index.get("manifests"),list)
                 and len(index["manifests"])==1,"Expected one OCI image descriptor")
            selected=index["manifests"][0]
            need(all(selected.get(k)==desc[k] for k in ("digest","mediaType","size")),
                 "OCI index does not select inspected image")
            _,mraw=checked_blob(selected,manifest_types,1024**2)
            doc=offsite.object_json(mraw)
            need(doc.get("schemaVersion")==2 and
                 doc.get("mediaType",desc["mediaType"])==desc["mediaType"],
                 "Unexpected OCI manifest format")
            config_name,raw=checked_blob(doc["config"],
                ("application/vnd.oci.image.config.v1+json",
                 "application/vnd.docker.container.image.v1+json"),1024**2)
            need(item["Config"]==config_name,"Legacy config mapping disagrees with OCI")
            layer_types=("application/vnd.oci.image.layer.v1.tar",
                "application/vnd.oci.image.layer.v1.tar+gzip",
                "application/vnd.docker.image.rootfs.diff.tar",
                "application/vnd.docker.image.rootfs.diff.tar.gzip")
            descriptors=doc["layers"]
            need(isinstance(descriptors,list) and
                 len(descriptors)==len(item["Layers"]) and
                 sum(d["size"] for d in descriptors)<=OCI_MAX_BYTES,
                 "OCI layer inventory mismatch")
            for layer,name in zip(descriptors,item["Layers"]):
                need(descriptor(layer,layer_types)==name,"OCI layer mapping mismatch")
                with entry(name,OCI_MAX_BYTES) as f:
                    need(members[name].size==layer["size"] and
                         "sha256:"+hashlib.file_digest(f,"sha256").hexdigest()==layer["digest"],
                         "OCI layer digest mismatch")
            config=offsite.object_json(raw)
            need(config.get("config")==image_info["Config"] and
                 config.get("architecture")==image_info["Architecture"] and
                 config.get("os")==image_info["Os"],"OCI config inspection mismatch")
        else:
            # Traditional Docker store: image ID is the config content hash.
            with entry(item["Config"],1024**2) as f:
                raw=f.read()
            need("sha256:"+hashlib.sha256(raw).hexdigest()==ident,
                 "Saved image config digest mismatch")
            config=offsite.object_json(raw)
        if build_iid is not None:
            need(isinstance(build_iid,str) and build_iid.startswith("sha256:")
                 and release_approval.hex_digest(build_iid[7:])
                 and build_iid in (ident,"sha256:"+hashlib.sha256(raw).hexdigest()),
                 "Build IID does not identify verified image content")
        layers=config["rootfs"]["diff_ids"]
        need(layers==image_info["RootFS"]["Layers"]
             and layers[:-1]==base_info["RootFS"]["Layers"]
             and len(item["Layers"])==len(layers),"Saved layer ancestry changed")
        with entry(item["Layers"][-1],OCI_MAX_LAYER) as blob, tempfile.TemporaryFile() as plain:
            magic=blob.read(2);blob.seek(0)
            stream=gzip.GzipFile(fileobj=blob) if magic==b"\x1f\x8b" else blob
            total=0;h=hashlib.sha256()
            for chunk in iter(lambda:stream.read(1024**2),b""):
                total+=len(chunk)
                need(total<=OCI_MAX_LAYER,"Expanded overlay exceeds bound")
                h.update(chunk);plain.write(chunk)
            need("sha256:"+h.hexdigest()==layers[-1],"Overlay diff ID mismatch")
            plain.seek(0);seen={};dirs={str(p) for name in delta for p in Path(name).parents}
            with tarfile.open(fileobj=plain,mode="r:") as top:
                for i,member in enumerate(top,1):
                    name=member.name.removeprefix("./").rstrip("/")
                    need(i<=2048 and name and not name.startswith("/")
                         and ".." not in Path(name).parts,"Unsafe overlay path")
                    need(member.uid==0 and member.gid==0,"Overlay ownership changed")
                    if member.isdir():
                        need(name in dirs and member.mode==0o755,"Unexpected overlay directory")
                        continue
                    need(member.isfile() and name in delta and name not in seen
                         and member.mode==0o644 and member.size<=OCI_BLOB_LIMIT,
                         "Unexpected overlay file or special entry")
                    with top.extractfile(member) as f:
                        seen[name]=hashlib.file_digest(f,"sha256").hexdigest()
            need(seen==delta,"Overlay file bytes or inventory changed")
    return layers[-1]


def read_evidence(root, uid, forbidden):
    fd = offsite.dir_fd(root, uid, forbidden)
    try:
        with offsite.open_at(fd, "backup-evidence.json", offsite.MAX_META,
                             uid, forbidden) as f:
            raw = f.read(offsite.MAX_META + 1)
        return raw, offsite.evidence(raw)
    finally:
        os.close(fd)


def read_ack(acks, ident, reader_uid):
    """Read the reader-owned, untrusted directory without following links/FIFOs."""
    need(offsite.ID.fullmatch(ident), "Invalid snapshot identifier")
    fd = offsite.dir_fd(acks, reader_uid, 0o077)
    try:
        try:
            f = offsite.open_at(fd, ident+".json", offsite.MAX_META, reader_uid, 0o077)
        except FileNotFoundError:
            return None
        with f:
            raw = f.read(offsite.MAX_META+1)
        need(0 < len(raw) <= offsite.MAX_META, "Invalid ACK bytes")
        return raw
    finally:
        os.close(fd)


def wait_verified(root, acks, ident, signers, reader_uid, *, max_age,
                  wait_seconds, uid=0):
    need(type(wait_seconds) is int and 1 <= wait_seconds <= 900,
         "Invalid release wait budget")
    need(type(max_age) is int and 1 <= max_age <= 3600,
         "Invalid quiesced capture freshness budget")
    s = signers.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode & 0o022,
         "Untrusted signer file")
    deadline = time.monotonic() + wait_seconds
    while True:
        recover_once.fresh(ident, max_age)
        need(time.monotonic() < deadline, "Independent restore ACK timed out")
        raw = read_ack(acks, ident, reader_uid)
        if raw is not None:
            result = offsite.verify_receipt(root, ident, raw, signers, max_age, uid)
            # Do not silently accept evidence that aged out while hashing the archive.
            recover_once.fresh(ident, max_age)
            need(time.monotonic() <= deadline, "Independent proof exceeded wait budget")
            return result
        time.sleep(min(2, max(0, deadline-time.monotonic())))


def queued_capture_identity(source, *, captured_at, expected_revision, expected_container,
                            max_age, uid):
    need(type(max_age) is int and 1 <= max_age <= 3600,
         "Invalid queued capture freshness budget")
    raw,e = read_evidence(source, uid, 0o077)
    need(e["revision"] == expected_revision and e["old_id"] == expected_container,
         "Snapshot is not the reviewed live container/revision")
    captured = dt.datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    need(captured.strftime("%Y-%m-%dT%H:%M:%SZ") == captured_at, "Noncanonical capture timestamp")
    ident = "snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"+e["encrypted_sha256"][:12]
    recover_once.fresh(ident,max_age)
    return ident,raw,e


def verify_queued_capture(source, root, *, captured_at, expected_revision,
                          expected_container, max_age=900, uid=0):
    """Read-only queue evidence, never independent recovery or release approval."""
    ident,raw,e = queued_capture_identity(source,captured_at=captured_at,
        expected_revision=expected_revision,expected_container=expected_container,
        max_age=max_age,uid=uid)
    fd=offsite.dir_fd(source,uid,0o077)
    try:
        with offsite.open_at(fd,"recovery.cms",offsite.MAX_ARCHIVE,uid,0o077) as f:
            offsite.envelope_header(f)
            size=os.fstat(f.fileno()).st_size
            need(hashlib.file_digest(f,"sha256").hexdigest()==e["encrypted_sha256"],
                 "Source ciphertext mismatch")
    finally:
        os.close(fd)
    mraw,eraw,m,_ = offsite.verified_export(root,ident,uid)
    need(eraw==raw and m["archive_bytes"]==size, "Queued capture differs from original")
    need(read_evidence(source,uid,0o077)[0]==raw, "Original capture evidence changed")
    recover_once.fresh(ident,max_age)
    return {"snapshot_id":ident,"revision":e["revision"],"old_id":e["old_id"],
            "captured_at":captured_at,"capture_evidence_sha256":hashlib.sha256(raw).hexdigest(),
            "manifest_sha256":hashlib.sha256(mraw).hexdigest(),"encrypted_sha256":e["encrypted_sha256"],
            "archive_bytes":size,"delivery":"queued","independent_restore_verified":False,
            "deploy_authorized":False}


def queue_quiesced_capture(source, root, reader_gid, *, captured_at,
                            expected_revision, expected_container,max_age=900,uid=0):
    """Publish to the existing protected pull queue without waiting for an ACK.

    Caller owns the release lock and independently verifies native data and
    quiescence. This receipt only establishes local encrypted publication.
    """
    args=dict(captured_at=captured_at,expected_revision=expected_revision,
              expected_container=expected_container,max_age=max_age,uid=uid)
    ident,raw,_=queued_capture_identity(source,**args)
    need(offsite.publish(source,root,reader_gid,captured_at=captured_at,uid=uid)==ident,
         "Queued snapshot identity changed")
    result=verify_queued_capture(source,root,**args)
    need(result["capture_evidence_sha256"]==hashlib.sha256(raw).hexdigest(),
         "Capture evidence changed during queue admission")
    return result


def local_capture_observation(native,source,*,captured_at,expected_revision,
                              expected_container,max_age=900,uid=0):
    ident,raw,e=queued_capture_identity(source,captured_at=captured_at,
        expected_revision=expected_revision,expected_container=expected_container,
        max_age=max_age,uid=uid)
    result=restore_snapshot.verify_local_native(native,e,uid=uid)
    need(read_evidence(source,uid,0o077)[0]==raw,"Capture evidence changed")
    recover_once.fresh(ident,max_age)
    return {**result,"snapshot_id":ident,
            "capture_evidence_sha256":hashlib.sha256(raw).hexdigest(),
            "independent_restore_verified":False,"deploy_authorized":False}


def local_capture_and_queue(native,source,root,reader_gid,**kwargs):
    """Compose existing verified native capture and encrypted queue gates."""
    before=local_capture_observation(native,source,**kwargs)
    queued=queue_quiesced_capture(source,root,reader_gid,**kwargs)
    after=verify_local_capture_queue(native,source,root,**kwargs)
    need(after["local_capture"]==before and after["queue"]==queued,
         "Local capture or queue changed during admission")
    return after


def verify_local_capture_queue(native,source,root,**kwargs):
    """Read-only recheck; caller must separately attest live writer quiescence."""
    local=local_capture_observation(native,source,**kwargs)
    queued=verify_queued_capture(source,root,**kwargs)
    need(local["snapshot_id"]==queued["snapshot_id"]
         and local["capture_evidence_sha256"]==queued["capture_evidence_sha256"],
         "Native and queued capture evidence differ")
    return {"local_capture":local,"queue":queued,
            "independent_restore_verified":False,"deploy_authorized":False}


def publish_and_wait(source, root, acks, signers, reader_uid, reader_gid,
                     *, captured_at, expected_revision, expected_container,
                     max_age=900, wait_seconds=300, uid=0):
    need(type(max_age) is int and 1 <= max_age <= 3600,
         "Invalid quiesced capture freshness budget")
    need(type(wait_seconds) is int and 1 <= wait_seconds <= 900,
         "Invalid release wait budget")
    raw, e = read_evidence(source, uid, 0o077)
    need(e["revision"] == expected_revision and e["old_id"] == expected_container,
         "Snapshot is not the reviewed live container/revision")
    captured = dt.datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    ident = "snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"+e["encrypted_sha256"][:12]
    recover_once.fresh(ident, max_age)
    need(offsite.publish(source, root, reader_gid, captured_at=captured_at, uid=uid) == ident,
         "Published snapshot identity changed")
    published_raw, _ = read_evidence(root/ident, uid, 0o027)
    need(published_raw == raw, "Capture evidence changed during publication")
    result = wait_verified(root, acks, ident, signers, reader_uid,
                           max_age=max_age, wait_seconds=wait_seconds, uid=uid)
    need(result["restore"] == {**{k: e[k] for k in offsite.BOUND},
                               "independent_restore": "operator-verified-pass"},
         "Independent proof does not match the reviewed capture")
    return {"snapshot_id": ident, "capture_evidence_sha256": hashlib.sha256(raw).hexdigest(),
            "old_id": e["old_id"], "verified_at": result["verified_at"],
            "restore": result["restore"], "deploy_authorized": False}


def verify_quiesced_capture(source, root, acks, signers, reader_uid, *,
                            captured_at, expected_revision, expected_container,
                            max_age=3600, uid=0):
    """Re-read the exact already published capture and signed ACK; never publish,
    wait for a new receipt, or change the original capture timestamp.
    Caller holds the release lock and independently attests quiescence.
    """
    need(type(max_age) is int and 1 <= max_age <= 3600,
         "Invalid quiesced capture freshness budget")
    raw,e = read_evidence(source, uid, 0o077)
    need(e["revision"] == expected_revision and e["old_id"] == expected_container,
         "Snapshot is not the reviewed live container/revision")
    captured = dt.datetime.strptime(captured_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    need(captured.strftime("%Y-%m-%dT%H:%M:%SZ") == captured_at, "Noncanonical capture timestamp")
    ident = "snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"+e["encrypted_sha256"][:12]
    recover_once.fresh(ident,max_age)
    published_raw,_ = read_evidence(root/ident,uid,0o027)
    need(published_raw == raw,"Published evidence changed")
    s=signers.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid == uid and not s.st_mode & 0o022,
         "Untrusted signer file")
    ack=read_ack(acks,ident,reader_uid)
    need(ack is not None,"Independent restore ACK unavailable")
    result=offsite.verify_receipt(root,ident,ack,signers,max_age,uid)
    recover_once.fresh(ident,max_age)
    need(result["restore"] == {**{k:e[k] for k in offsite.BOUND},
                                "independent_restore":"operator-verified-pass"},
         "Independent proof does not match the reviewed capture")
    return {"snapshot_id":ident,"capture_evidence_sha256":hashlib.sha256(raw).hexdigest(),
            "old_id":e["old_id"],"verified_at":result["verified_at"],
            "restore":result["restore"],"deploy_authorized":False}


# The presentation tier uses a completed ordinary capture, never the
# pre-migration backup of a schema activation or a reconciled historic capture.
PRESENTATION_MAX_AGE = 86400


def presentation_epoch(value, *, live, old_id, capture_name):
    """Validate a trusted host observation, not an epoch producer or authority."""
    import re
    fields = {"format", "live", "old_id", "capture_name", "schema_not_before",
              "snapshot_id", "capture_evidence_sha256",
              "schema_plan_sha256", "storage_identity_sha256", "epoch_ledger_sha256"}
    need(isinstance(value, dict) and set(value) == fields
         and type(value["format"]) is int and value["format"] == 1
         and value["live"] == live and isinstance(live, str) and re.fullmatch(r"[a-f0-9]{40}", live)
         and value["old_id"] == old_id and release_approval.hex_digest(old_id)
         and value["capture_name"] == capture_name and isinstance(capture_name, str)
         and re.fullmatch(r"offsite-capture-[a-zA-Z0-9_]{8}", capture_name)
         and isinstance(value["snapshot_id"], str) and offsite.ID.fullmatch(value["snapshot_id"])
         and all(release_approval.hex_digest(value[k]) for k in
                 ("capture_evidence_sha256", "schema_plan_sha256",
                  "storage_identity_sha256", "epoch_ledger_sha256")),
         "Exact structured schema/storage epoch required")
    t = release_approval.timestamp(value["schema_not_before"])
    need(t < offsite.utc(), "Epoch must precede capture")
    return dict(value)


def verify_recent_capture(backup_root, capture_name, root, acks, signers, reader_uid,
                          *, expected_revision, expected_container, schema_not_before,
                          journal_not_before_ns, uid=0, epoch_binding=None):
    """Read-only verifier for a separately trusted host adapter, under release lock.

    schema_not_before must be independently derived from the durable current
    schema/storage epoch. It is not a user-supplied freshness override. Until
    the host can attest that epoch, the presentation path is ineligible.
    """
    import re
    need(isinstance(capture_name, str) and re.fullmatch(r"offsite-capture-[a-zA-Z0-9_]{8}", capture_name),
         "Expected ordinary capture directory")
    need(type(reader_uid) is int and reader_uid > 0, "Dedicated reader required")
    need(type(journal_not_before_ns) is int and journal_not_before_ns >= 0,
         "Invalid protected release journal boundary")
    def timestamp(value):
        need(isinstance(value, str), "Missing trusted schema or capture timestamp")
        t = dt.datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
        need(t.strftime("%Y-%m-%dT%H:%M:%SZ") == value, "Invalid capture timestamp")
        return t
    epoch = timestamp(schema_not_before)
    if epoch_binding is not None:
        epoch_binding = presentation_epoch(epoch_binding, live=expected_revision,
            old_id=expected_container, capture_name=capture_name)
        need(epoch_binding["schema_not_before"] == schema_not_before,
             "Epoch boundary differs from current observation")
    parent = offsite.dir_fd(backup_root, uid, 0o077)
    try:
        # Open the selected directory relative to the already attested root.
        fd = os.open(capture_name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        try:
            st = os.fstat(fd)
            need(st.st_uid == uid and not st.st_mode & 0o077, "Unprotected capture")
            with offsite.open_at(fd, "state.json", offsite.MAX_META, uid, 0o077) as f:
                state_raw = f.read(offsite.MAX_META+1)
            state = offsite.object_json(state_raw)
            need(isinstance(state, dict) and set(state) ==
                 {"revision", "old_id", "phase", "captured_at", "snapshot_id"}
                 and state["phase"] == "VERIFIED"
                 and state["revision"] == expected_revision and state["old_id"] == expected_container,
                 "Expected verified capture for current live identity")
            captured = timestamp(state["captured_at"])
            # Strictly after epoch; same-second ordering is not provable.
            need(epoch < captured <= offsite.utc(), "Capture predates or cannot prove current schema epoch")
            need(int(captured.timestamp())*10**9 > journal_not_before_ns,
                 "Capture predates a previous release or schema mutation")
            ident = state["snapshot_id"]
            need(isinstance(ident, str) and offsite.ID.fullmatch(ident)
                 and ident.startswith("snap-"+captured.strftime("%Y%m%dT%H%M%SZ")+"-"),
                 "Capture journal snapshot mismatch")
            recover_once.fresh(ident, PRESENTATION_MAX_AGE)
            sealed_fd = os.open("sealed", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            try:
                st = os.fstat(sealed_fd)
                need(st.st_uid == uid and not st.st_mode & 0o077, "Unprotected capture evidence")
                with offsite.open_at(sealed_fd, "backup-evidence.json", offsite.MAX_META, uid, 0o077) as f:
                    eraw = f.read(offsite.MAX_META+1)
            finally:
                os.close(sealed_fd)
            e = offsite.evidence(eraw)
            need(e["revision"] == expected_revision and e["old_id"] == expected_container
                 and ident.endswith(e["encrypted_sha256"][:12]), "Capture evidence identity mismatch")
            epoch_raw = None
            if epoch_binding is not None:
                with offsite.open_at(fd, capture_point.CAPTURE_EPOCH, offsite.MAX_META, uid, 0o077) as f:
                    epoch_raw = f.read(offsite.MAX_META+1)
                stored = offsite.object_json(epoch_raw)
                observed = {k:epoch_binding[k] for k in
                    ("schema_not_before", "schema_plan_sha256", "storage_identity_sha256", "epoch_ledger_sha256")}
                expected = capture_point.capture_epoch_record(observed, capture_name=capture_name,
                    revision=expected_revision, old_id=expected_container,
                    captured_at=state["captured_at"], snapshot_id=ident,
                    evidence_sha256=hashlib.sha256(eraw).hexdigest())
                need(epoch_binding == expected and stored == expected
                     and epoch_raw == offsite.json_bytes(expected),
                     "Original capture epoch differs from current observation")
            export_fd = offsite.dir_fd(root, uid, 0o027)
            os.close(export_fd)
            published, _ = read_evidence(root/ident, uid, 0o027)
            need(published == eraw, "Published evidence drift")
            st = signers.lstat()
            need(stat.S_ISREG(st.st_mode) and st.st_uid == uid and not st.st_mode & 0o022,
                 "Untrusted signer file")
            raw = read_ack(acks, ident, reader_uid)
            need(raw is not None, "Independent signed restore missing")
            proof = offsite.verify_receipt(root, ident, raw, signers, PRESENTATION_MAX_AGE, uid)
            need(proof["restore"] == {**{k:e[k] for k in offsite.BOUND},
                                      "independent_restore":"operator-verified-pass"},
                 "Independent restore mismatch")
            # Bind the same protected and signed evidence at both transaction gates.
            with offsite.open_at(fd, "state.json", offsite.MAX_META, uid, 0o077) as f:
                need(f.read(offsite.MAX_META+1) == state_raw, "Capture journal changed")
            if epoch_raw is not None:
                with offsite.open_at(fd, capture_point.CAPTURE_EPOCH, offsite.MAX_META, uid, 0o077) as f:
                    need(f.read(offsite.MAX_META+1) == epoch_raw, "Capture epoch record changed")
            recover_once.fresh(ident, PRESENTATION_MAX_AGE)
            return {**({} if epoch_raw is None else
                       {"capture_epoch_sha256":hashlib.sha256(epoch_raw).hexdigest()}),
                    "snapshot_id":ident, "live":expected_revision, "old_id":expected_container,
                    "schema_not_before":schema_not_before, "captured_at":state["captured_at"],
                    "journal_not_before_ns":journal_not_before_ns,
                    "capture_evidence_sha256":hashlib.sha256(eraw).hexdigest(),
                    "signed_ack_sha256":hashlib.sha256(raw).hexdigest(),
                    "independent_restore_verified":True, "deploy_authorized":False}
        finally:
            os.close(fd)
    finally:
        os.close(parent)


def protected_ancestors(path):
    need(path.is_absolute() and ".." not in path.parts, "Absolute operator paths required")
    for p in path.parents:
        s = p.lstat()
        need(stat.S_ISDIR(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022,
             "Untrusted operator path ancestor")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "root", "acks", "signers"):
        p.add_argument("--"+name, type=Path, required=True)
    for name in ("reader", "captured-at", "expected-revision", "expected-container"):
        p.add_argument("--"+name, required=True)
    p.add_argument("--max-age", type=int, default=900)
    p.add_argument("--wait-seconds", type=int, default=300)
    a = p.parse_args()
    os.umask(0o077)
    try:
        need(os.geteuid() == 0, "Trusted root release operator required")
        for path in (a.source, a.root, a.acks, a.signers):
            protected_ancestors(path)
        reader = pwd.getpwnam(a.reader)
        need(reader.pw_uid != 0, "Dedicated reader required")
        result = publish_and_wait(a.source, a.root, a.acks, a.signers,
                                  reader.pw_uid, reader.pw_gid,
                                  captured_at=a.captured_at,
                                  expected_revision=a.expected_revision,
                                  expected_container=a.expected_container,
                                  max_age=a.max_age, wait_seconds=a.wait_seconds)
        print(offsite.json_bytes(result).decode().strip())
    except (ValueError, OSError, subprocess.SubprocessError, RuntimeError, TypeError, KeyError):
        p.exit(2, "RELEASE_RECOVERY_HOLD\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
