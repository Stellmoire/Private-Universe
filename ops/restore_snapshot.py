"""Independent native restore (root formats 2/3) on a dedicated recovery host.

Never connects to production, never starts the application, never issues paid
requests. The exact source revision and trusted PG18 binaries must be installed
by the recovery operator before running this worker.
"""
import argparse
import hashlib
import itertools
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


def verify_local_native(folder, evidence, *, uid=0):
    """Protected offline byte observation, not an independent restore."""
    evidence=offsite.evidence(offsite.json_bytes(evidence))
    fd=offsite.dir_fd(folder,uid,0o077)
    try:
        bundle=one_bundle(folder)
        relay=folder/"relay.sqlite"
        need(set(os.listdir(fd))=={bundle.name,relay.name},"Unexpected native capture entries")
        need(re.fullmatch(r"bundle-[A-Za-z0-9]+",bundle.name),"Invalid native bundle name")
        def inventory():
            rows=[]
            size=0
            for path in itertools.chain((bundle,relay),bundle.rglob("*")):
                st=path.lstat()
                need(st.st_uid==uid and not st.st_mode&0o077
                     and (stat.S_ISDIR(st.st_mode) or
                          stat.S_ISREG(st.st_mode) and st.st_nlink==1),
                     "Unprotected native capture output")
                if stat.S_ISREG(st.st_mode):
                    size+=st.st_size
                need(len(rows)<200000 and size<=MAX_UNPACKED,"Native capture bounds exceeded")
                rows.append((path.relative_to(folder).as_posix(),st.st_dev,st.st_ino,
                             st.st_mode,st.st_size,st.st_mtime_ns,st.st_ctime_ns))
            return sorted(rows),size
        before=inventory()
        need(relay.is_file(),"Missing native capture relay database")
        verify_tree(bundle,evidence)
        need(relay_hash(relay)==evidence["relay_logical_sha256"],
             "Native capture relay evidence mismatch")
        st=os.fstat(fd)
        current=folder.lstat()
        need((st.st_dev,st.st_ino)==(current.st_dev,current.st_ino)
             and set(os.listdir(fd))=={bundle.name,relay.name} and inventory()==before,
             "Native capture changed during verification")
        return {"native_tree_sha256":evidence["native_tree_sha256"],
                "relay_logical_sha256":evidence["relay_logical_sha256"],
                "workspaces":evidence["workspaces"],"totals":evidence["totals"],
                "native_bytes":before[1],"native_entries":len(before[0])}
    finally:
        os.close(fd)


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


RECOVERY_INPUTS=("server","package.json","package-lock.json","Dockerfile",".dockerignore")
RECOVERY_UI=frozenset({"public/app.js","public/style.css","public/index.html","public/entry-art.js"})


def source_equivalence(source, reviewed, revision):
    """Only reuse already reviewed restore code, never checkout snapshot code."""
    need(all(isinstance(x,str) and re.fullmatch(r"[a-f0-9]{40}",x)
             for x in (reviewed,revision)),"Exact recovery commits required")
    def git(*args):
        env={"PATH":"/usr/bin:/bin","LANG":"C.UTF-8","GIT_CONFIG_NOSYSTEM":"1",
             "GIT_CONFIG_GLOBAL":"/dev/null","GIT_NO_REPLACE_OBJECTS":"1",
             "GIT_NO_LAZY_FETCH":"1","GIT_TERMINAL_PROMPT":"0"}
        return subprocess.check_output(["git","--no-replace-objects","-C",str(source),*args],
            env=env,stderr=subprocess.DEVNULL,timeout=10)
    need(git("rev-parse","HEAD").decode().strip()==reviewed
         and git("rev-parse",revision+"^{commit}").decode().strip()==revision,
         "Recovery source identity mismatch")
    git("merge-base","--is-ancestor",reviewed,revision)
    need(git("status","--porcelain","--untracked-files=all","--",*RECOVERY_INPUTS)==b"",
         "Recovery source changed")
    # Compare complete regular-file inventory, not merely a migration catalog.
    # This includes dependency lock and build/runtime requirements.
    def inventory(ref):
        raw=git("ls-tree","-r","-z",ref,"--",*RECOVERY_INPUTS)
        names=set()
        for row in raw.split(b"\0"):
            if not row:continue
            match=re.fullmatch(rb"100644 blob [0-9a-f]{40}\t([a-zA-Z0-9_./-]+)",row)
            need(match is not None,"Unexpected recovery input")
            name=match[1].decode()
            need(name not in names and (name in RECOVERY_INPUTS[1:] or name.startswith("server/")),
                 "Unknown recovery input")
            names.add(name)
        need(set(RECOVERY_INPUTS[1:])|{"server/postgres-import.mjs","server/postgres-backup.mjs"}<=names,
             "Incomplete recovery input inventory")
        return raw
    old,new=(inventory(ref) for ref in (reviewed,revision))
    need(old==new,"Recovery code or build inputs changed")
    paths=[p.decode("utf-8","strict") for p in
           git("diff","--no-renames","--name-only","-z",reviewed,revision).split(b"\0") if p]
    need(all(p in RECOVERY_UI or p in ("README.md","AGENTS.md","SECURITY.md",".gitignore")
             or p.startswith(("docs/","test/","ops/","scripts/",".github/workflows/")) for p in paths),
         "Unknown recovery-equivalence path")
    return {"reviewed_revision":reviewed,"snapshot_revision":revision,
            "recovery_inputs_sha256":hashlib.sha256(old).hexdigest(),
            "deploy_authorized":False}


# Run the exact local dependency probe before decrypting or creating a DB.
# Do not import backup/import entrypoints: their module bodies may do work.
RECOVERY_DEPENDENCY_PROBE = r"""
import {createRequire} from 'node:module';
import {readFileSync,realpathSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
try {
  const root=process.cwd();
  const local=createRequire(pathToFileURL(join(root,'package.json')));
  const json=p=>JSON.parse(readFileSync(p,'utf8'));
  const manifest=json(join(root,'package.json')),lock=json(join(root,'package-lock.json'));
  const expected=manifest.dependencies?.pg;
  const dir=join(root,'node_modules','pg'),pkg=join(dir,'package.json');
  if(typeof expected!=='string'||!/^\d+\.\d+\.\d+$/.test(expected)||
     lock.packages?.['']?.dependencies?.pg!==expected||
     lock.packages?.['node_modules/pg']?.version!==expected||
     !lstatSync(dir).isDirectory()||realpathSync(dir)!==dir||
     !lstatSync(pkg).isFile()||realpathSync(pkg)!==pkg||
     realpathSync(local.resolve('pg/package.json'))!==pkg||
     json(pkg).version!==expected)throw Error();
  const entry=realpathSync(fileURLToPath(import.meta.resolve('pg')));
  if(!entry.startsWith(dir+'/'))throw Error();
  const {default:pg}=await import('pg');
  if(typeof pg?.Client!=='function'||typeof pg?.Pool!=='function')throw Error();
  process.stdout.write('RECOVERY_DEPENDENCY_PASS');
}catch{
  process.stderr.write('RECOVERY_DEPENDENCY_HOLD\n');
  process.exitCode=2;
}
"""


def verify_recovery_dependencies(run, node, source):
    """Readiness check, not an attestation of dependency supply-chain integrity."""
    try:
        result = run([node, "--input-type=module", "--eval", RECOVERY_DEPENDENCY_PROBE],
                     cwd=source, timeout=15, capture=True)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError("RECOVERY_DEPENDENCY_HOLD") from exc
    need(result == b"RECOVERY_DEPENDENCY_PASS", "RECOVERY_DEPENDENCY_HOLD")


def restore(snapshot, work_root, source, pg_bin, pg_share, node, key, cert, pg_lib=None,
            *, reviewed_revision=None):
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
    if reviewed_revision is None:
        need(run(["git", "-C", source, "rev-parse", "HEAD"], capture=True).decode() == e["revision"],
             "Recovery source is not exact snapshot revision")
    else:
        equivalence=source_equivalence(source,reviewed_revision,e["revision"])
        # Private operational evidence; not an alternate signed restore ACK.
        with (work/"reviewed-source.json").open("xb") as f:
            f.write(offsite.json_bytes(equivalence));f.flush();os.fsync(f.fileno())
        offsite.sync_dir(work)
    need(run(["git", "-C", source, "status", "--porcelain", "--untracked-files=all",
              "--", "server", "package.json", "package-lock.json"], capture=True) == b"",
         "Recovery source changed")
    need(pg("postgres", "--version", capture=True).startswith(b"postgres (PostgreSQL) 18."),
         "Expected PostgreSQL 18")
    need(run([node, "--version"], capture=True) == b"v22.22.1",
         "Expected reviewed Node 22.22.1 runtime")
    try:
        verify_recovery_dependencies(run, node, source)
    except ValueError:
        with log.open("ab") as out:
            out.write(b"RECOVERY_DEPENDENCY_HOLD\n")
        raise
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
    if reviewed_revision is not None:
        need(source_equivalence(source,reviewed_revision,e["revision"])==equivalence,
             "Reviewed recovery equivalence changed")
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
