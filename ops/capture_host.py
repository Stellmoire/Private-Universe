"""Root-only, explicitly approved capture adapter using pinned local operator code.

The private configuration is root-owned. Neither a remote manifest nor a
public CI job may provide code, commands, identity, config, or approval.
"""
import argparse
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
    from . import capture_point, offsite, release_evidence
else:
    import capture_point
    import offsite
    import release_evidence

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


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--config", type=Path, required=True)
    p.add_argument("--confirm-quiesce", help="Exact live container ID; omit for read-only check")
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
        c = load_config(a.config)
        adapter, reader = prepare(c)
        adapter.preflight()
        if a.confirm_quiesce is None:
            print("CAPTURE_PREFLIGHT_PASS; NO_CHANGES")
            return 0
        need(a.confirm_quiesce == c["expected_container"], "Explicit exact quiescence approval required")
        result = capture_point.capture(
            adapter, c["backup_root"], c["lock"],
            expected_revision=c["expected_revision"], expected_container=c["expected_container"],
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
