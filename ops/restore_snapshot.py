"""Independent native restore (root formats 2/3) on a dedicated recovery host.

Never connects to production, never starts the application, never issues paid
requests. The exact source revision and trusted PG18 binaries must be installed
by the recovery operator before running this worker.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import signal
import sqlite3
import stat
import subprocess
import tarfile
import tempfile

if __package__:
    from . import offsite
else:
    import offsite

need = offsite.need
MAX_UNPACKED = 10 * 1024**3


def tree(root):
    h = hashlib.sha256()
    for p in sorted(root.rglob("*")):
        need(not p.is_symlink() and (p.is_dir() or p.is_file()), "Unsafe restore tree")
        if p.is_file():
            h.update(p.relative_to(root).as_posix().encode() + b"\0" + bytes.fromhex(offsite.sha(p)))
    return h.hexdigest()


def relay_hash(path):
    need(path.is_file() and not path.is_symlink(), "Missing relay journal")
    db = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        need(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Relay integrity failure")
        h = hashlib.sha256()
        for row in db.iterdump():
            h.update(row.encode() + b"\n")
        return h.hexdigest()
    finally:
        db.close()


def extract(source, dest):
    """No links, devices, duplicate paths, compressed archives or path escape."""
    dest.mkdir(mode=0o700)
    seen, size = set(), 0
    with tarfile.open(source, mode="r:") as t:
        for i, member in enumerate(t):
            need(i < 200000, "Archive entry limit")
            p = Path(member.name)
            need(not p.is_absolute() and ".." not in p.parts
                 and (member.isfile() or member.isdir()), "Unsafe archive entry")
            key = p.as_posix()
            need(key not in seen, "Duplicate archive entry")
            seen.add(key)
            need((not p.parts and member.isdir()) or key == "relay.sqlite" and member.isfile()
                 or bool(p.parts) and re.fullmatch(r"bundle-[A-Za-z0-9]+", p.parts[0]),
                 "Unexpected archive root")
            if not p.parts:
                continue
            target = dest/p
            if member.isdir():
                target.mkdir(mode=0o700, parents=True, exist_ok=True)
            else:
                size += member.size
                need(size <= MAX_UNPACKED, "Restore capacity exceeded")
                target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                inp = t.extractfile(member)
                need(inp is not None, "Missing archive bytes")
                with inp:
                    n, _ = offsite.copy_file(inp, target, 0o600, limit=member.size)
                need(n == member.size, "Truncated archive member")


def one_bundle(root):
    entries = list(root.glob("bundle-*"))
    need(len(entries) == 1 and entries[0].is_dir() and not entries[0].is_symlink(), "Expected one bundle")
    return entries[0]


def verify_tree(bundle, e):
    need(tree(bundle) == e["native_tree_sha256"], "Native tree digest mismatch")
    m = offsite.object_json((bundle/"manifest.json").read_bytes())
    need(m["format"] in (2, 3) and len(m["workspaces"]) == e["workspaces"]
         and m["totals"] == e["totals"], "Native manifest totals mismatch")
    # The reviewed importer checks every table/manifest/media hash and scope;
    # exact re-export below checks all restored rows and original/thumbnail bytes.
    return m


def verify_media(bundle, media):
    expected = {p.relative_to(bundle).as_posix(): offsite.sha(p)
                for p in bundle.rglob("*") if p.is_file() and p.parent.name == "media"}
    actual = {p.relative_to(media).as_posix(): offsite.sha(p)
              for p in media.rglob("*") if p.is_file() and not p.is_symlink()}
    need(all(not p.is_symlink() for p in media.rglob("*")) and actual == expected,
         "Restored media path or byte mismatch")


def private_file(path):
    s = path.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid() and not s.st_mode & 0o077,
         "Unprotected private file")


def restore(snapshot, work_root, source, pg_bin, pg_share, node, key, cert, pg_lib=None):
    need(os.geteuid() != 0, "Dedicated non-root recovery operator required")
    need(offsite.ID.fullmatch(snapshot.name), "Invalid snapshot identifier")
    for p in (snapshot, work_root):
        fd = offsite.dir_fd(p, os.getuid(), 0o077)
        os.close(fd)
    for p in (snapshot/"manifest.json", snapshot/"backup-evidence.json", snapshot/"recovery.cms", key):
        private_file(p)
    need(not (snapshot/"restore-receipt.json").exists(), "Restore receipt already exists")
    mraw = (snapshot/"manifest.json").read_bytes()
    eraw = (snapshot/"backup-evidence.json").read_bytes()
    m, e = offsite.manifest(mraw, snapshot.name), offsite.evidence(eraw)
    need(hashlib.sha256(eraw).hexdigest() == m["evidence_sha256"]
         and (snapshot/"recovery.cms").stat().st_size == m["archive_bytes"]
         and offsite.sha(snapshot/"recovery.cms") == m["archive_sha256"] == e["encrypted_sha256"],
         "Ciphertext identity mismatch")
    need(source.is_absolute() and all(p.is_absolute() for p in (pg_bin, pg_share, node, key, cert, work_root)),
         "Explicit absolute operator paths required")
    need(re.fullmatch(r"/[A-Za-z0-9_./-]+", str(work_root)), "Unsafe PostgreSQL socket path")
    need(os.statvfs(work_root).f_bavail * os.statvfs(work_root).f_frsize
         > max(20 * 1024**3, 5*m["archive_bytes"]), "Insufficient recovery space")
    work = Path(tempfile.mkdtemp(prefix="r-", dir=work_root))
    data, sock, media, reexport = (work/x for x in ("pg", "s", "media", "reexport"))
    for p in (data, sock, media, reexport):
        p.mkdir(mode=0o700)
    need(len(os.fsencode(sock)) < 85, "PostgreSQL socket path too long")
    env = {"HOME": str(work), "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
    if pg_lib:
        need(pg_lib.is_absolute(), "Explicit PG library path required")
    pgenv = {**env, **({"LD_LIBRARY_PATH": str(pg_lib)} if pg_lib else {})}
    log = work/"restore.log"
    def run(args, *, environ=env, input=None, timeout=1800, capture=False, cwd=None):
        with log.open("ab") as out:
            result = subprocess.run([str(x) for x in args], env=environ, cwd=cwd,
                                    input=input, stdout=subprocess.PIPE if capture else out,
                                    stderr=out, timeout=timeout, check=True)
        return result.stdout.strip() if capture else None
    def pg(name, *args, **kwargs):
        return run([pg_bin/name, *args], environ=pgenv, **kwargs)
    need(run(["git", "-C", source, "rev-parse", "HEAD"], capture=True).decode() == e["revision"],
         "Recovery source is not exact snapshot revision")
    need(run(["git", "-C", source, "status", "--porcelain", "--untracked-files=all",
              "--", "server", "package.json", "package-lock.json"], capture=True) == b"",
         "Recovery source changed")
    need(pg("postgres", "--version", capture=True).startswith(b"postgres (PostgreSQL) 18."),
         "Expected PostgreSQL 18")
    need(run([node, "--version"], capture=True) == b"v22.22.1",
         "Expected reviewed Node 22.22.1 runtime")
    run(["openssl", "cms", "-decrypt", "-binary", "-inform", "DER", "-in", snapshot/"recovery.cms",
         "-recip", cert, "-inkey", key, "-out", work/"native.tar"])
    extract(work/"native.tar", work/"raw")
    bundle = one_bundle(work/"raw")
    verify_tree(bundle, e)
    need(relay_hash(work/"raw"/"relay.sqlite") == e["relay_logical_sha256"], "Relay digest mismatch")
    pw = secrets.token_hex(32)
    password = work/"password"
    password.write_text(pw+"\n")
    port = "56557"
    def sql(statement, user="restore_admin", db="postgres"):
        return pg("psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-h", sock, "-p", port,
                  "-U", user, "-d", db, input=statement.encode(), capture=True)
    pg("initdb", "-D", data, "-L", pg_share, "-U", "restore_admin",
       "--auth-local=trust", "--auth-host=reject", "--no-instructions")
    started = False
    try:
        # Private socket only. Fixed port in an isolated private socket directory.
        pg("pg_ctl", "-D", data, "-l", work/"pg.log", "-o",
           "-c listen_addresses='' -c unix_socket_directories="+str(sock)+" -c port="+port,
           "-w", "start", timeout=90)
        started = True
        need((sock/(".s.PGSQL."+port)).is_socket(), "Private socket missing")
        need(sql("SHOW listen_addresses;\n") == b"", "Unexpected TCP listener")
        sql("CREATE ROLE velour_restore WITH LOGIN PASSWORD '"+pw+
            "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;\n")
        sql("CREATE DATABASE velour OWNER velour_restore;\n")
        local = {**env, "PGHOST": str(sock), "PGPORT": port, "PGDATABASE": "velour",
                 "PGUSER": "velour_restore", "PGPASSWORD_FILE": str(password)}
        run([node, "server/postgres-import.mjs"], cwd=source, environ={
            **local, "MIGRATION_BUNDLE_ROOT": str(bundle), "MIGRATION_MEDIA_ROOT": str(media),
            "MIGRATION_IMPORT_CONFIRM": "empty-dedicated-velour"})
        run([node, "server/postgres-backup.mjs"], cwd=source, environ={
            **local, "VELOUR_MEDIA_ROOT": str(media), "BACKUP_DIR": str(reexport),
            "VELOUR_BACKUP_CONFIRM": "velour-offline-maintenance"})
        verify_tree(one_bundle(reexport), e)
        verify_media(bundle, media)
        need(relay_hash(work/"raw"/"relay.sqlite") == e["relay_logical_sha256"], "Relay changed")
    finally:
        if started or (data/"postmaster.pid").exists():
            pg("pg_ctl", "-D", data, "-m", "fast", "-w", "stop", timeout=90)
    need(not (data/"postmaster.pid").exists() and not (sock/(".s.PGSQL."+port)).exists(),
         "Isolated PostgreSQL not stopped")
    result = {**{k: e[k] for k in offsite.BOUND}, "independent_restore": "operator-verified-pass"}
    with tempfile.NamedTemporaryFile(prefix=".restore-", dir=snapshot) as f:
        f.write(offsite.json_bytes(result))
        f.flush()
        os.fsync(f.fileno())
        os.link(f.name, snapshot/"restore-receipt.json", follow_symlinks=False)
        offsite.sync_dir(snapshot)
    # Private staging remains for operator-controlled retention. Never deletes
    # originals, prior snapshots, or a database directory on an ambiguous stop.
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("snapshot", "work-root", "source", "pg-bin", "pg-share", "node", "key", "cert"):
        p.add_argument("--"+name, type=Path, required=True)
    p.add_argument("--pg-lib", type=Path)
    a = p.parse_args()
    os.umask(0o077)
    def interrupted(*_):
        raise RuntimeError("Restore interrupted")
    for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(s, interrupted)
    try:
        restore(**vars(a))
        print("INDEPENDENT_RESTORE_PASS")
    except (ValueError, OSError, subprocess.SubprocessError, RuntimeError, KeyError, TypeError):
        print("INDEPENDENT_RESTORE_HOLD")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
