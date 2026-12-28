"""Fixed read-only probe of a quiesced Velour database through the candidate.

The caller is the protected host adapter, holding the release lock
and attesting the exact old container and reviewed immutable candidate.
The compatible route stays read-only. The separate internal advance transport
requires a durable mutation intent; it is not an entrypoint or approval service.
"""
import os
from pathlib import Path, PurePosixPath
import re
import stat

if __package__:
    from . import capture_point, offsite, migration_intent, release_approval, recover_once
else:
    import capture_point
    import offsite
    import migration_intent
    import release_approval
    import recover_once

need = offsite.need
FIELDS = {"format", "operation", "decision", "expectedStateSha256",
          "schemaContractSha256", "evidenceSha256", "pending", "reconciliation",
          "writeAuthorized", "deployAuthorized"}
ALLOWED_PG = {"PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD_FILE"}
SOCKET = "/run/velour-schema-probe/socket"
PASSWORD = "/run/velour-schema-probe/password"

# Fixed reviewed program; the sole argument is canonical JSON with the
# already approved plan/counts. Never interpolate caller data into code.
# Only this trusted local transport calls the existing internal bridge.
ADVANCE_PROGRAM = """import pg from 'pg';
import {privatePostgresConfig} from './server/postgres-connection.mjs';
import {advanceOfflineMigration} from './server/postgres-migration-plan.mjs';
try {
  const allowed=new Set(['PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD_FILE']);
  if(process.argv.length!==2||process.getuid?.()===0||
     Object.keys(process.env).some(k=>(k.startsWith('PG')&&!allowed.has(k)||k==='DATABASE_URL')&&process.env[k]))
    throw Error('Explicit private offline invocation required');
  const raw=process.argv[1];
  if(Buffer.byteLength(raw)>8192)throw Error('Oversized plan');
  const request=JSON.parse(raw);
  if(!request||Object.keys(request).length!==2||
     !Object.hasOwn(request,'expectedPlan')||!Object.hasOwn(request,'expectedCounts')||
     !['pending','reconciliation-required'].includes(request.expectedPlan?.decision)||
     !Array.isArray(request.expectedCounts)||request.expectedCounts.length!==2||
     !request.expectedCounts.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=64)||
     request.expectedCounts[0]+request.expectedCounts[1]===0)
    throw Error('Exact nonempty migration plan required');
  const pool=new pg.Pool({...privatePostgresConfig(process.env,{requirePassword:true}),
    max:1,allowExitOnIdle:true});
  let result;
  try {result=await advanceOfflineMigration({pool,confirm:'velour-offline-maintenance',...request});}
  finally {await pool.end();}
  console.log(JSON.stringify(result));
} catch {
  console.error('MIGRATION_ADVANCE_HOLD');
  process.exitCode=2;
}"""


def noop(report):
    need(isinstance(report, dict) and set(report) == FIELDS
         and type(report["format"]) is int and report["format"] == 1
         and report["operation"] == "check"
         and report["decision"] == "no-op"
         and report["pending"] == [] and report["reconciliation"] == []
         and report["writeAuthorized"] is False and report["deployAuthorized"] is False
         and all(isinstance(report[k], str) and capture_point.DIGEST.fullmatch(report[k])
                 for k in ("expectedStateSha256", "schemaContractSha256", "evidenceSha256")),
         "Compatible release requires a verified no-op schema plan")
    return dict(report)


def absolute(value):
    need(isinstance(value, str) and 0 < len(value) <= 4096
         and not any(ord(ch) < 32 or ord(ch) == 127 or ch == "," for ch in value),
         "Invalid private mount path")
    path = PurePosixPath(value)
    need(path.is_absolute() and path != PurePosixPath("/")
         and ".." not in path.parts and str(path) == value and not value.startswith("//"),
         "Noncanonical private mount path")
    return path


def source_for(mounts, value, *, directory):
    path = absolute(value)
    matches = []
    for m in mounts:
        destination = PurePosixPath(m["Destination"])
        if path == destination or destination in path.parents:
            matches.append(m)
        if directory and path in destination.parents:
            raise ValueError("Nested mount in private socket directory")
    need(len(matches) == 1, "Missing or ambiguous private bind mount")
    mount = matches[0]
    need(mount["Type"] == "bind", "Private socket and password must be bind mounts")
    dest = absolute(mount["Destination"])
    host = Path(str(absolute(mount["Source"]))) / Path(str(path.relative_to(dest)))
    need(host.resolve(strict=True) == host, "Private bind source is not canonical")
    mode = host.stat().st_mode
    need(stat.S_ISDIR(mode) if directory else stat.S_ISREG(mode), "Wrong private bind source type")
    return host


def command(container, image):
    need(isinstance(image, str) and image.startswith("sha256:")
         and capture_point.DIGEST.fullmatch(image[7:]), "Exact probe image required")
    state, config = container["State"], container["Config"]
    need(state["Running"] is False and state["ExitCode"] == 0
         and not state.get("Restarting") and config["User"] == "node",
         "Probe requires cleanly stopped non-root application")
    env = {}
    for entry in config["Env"]:
        key, sep, value = entry.partition("=")
        need(sep and key and key not in env, "Invalid or duplicate runtime environment")
        env[key] = value
    need(all(not v for k,v in env.items()
             if (k.startswith("PG") and k not in ALLOWED_PG) or k == "DATABASE_URL"),
         "Ambient PostgreSQL configuration is not supported")
    need(env.get("PGDATABASE") == "velour"
         and re.fullmatch(r"[a-z][a-z0-9_]{0,62}", env.get("PGUSER", ""))
         and env["PGUSER"] != "postgres", "Exact private Velour role required")
    port = env.get("PGPORT", "5432")
    need(re.fullmatch(r"[1-9][0-9]{0,4}", port) and int(port) <= 65535,
         "Invalid private socket port")
    sock = source_for(container["Mounts"], env.get("PGHOST"), directory=True)
    password = source_for(container["Mounts"], env.get("PGPASSWORD_FILE"), directory=False)
    endpoint = sock/(".s.PGSQL."+port)
    need(stat.S_ISSOCK(endpoint.lstat().st_mode), "Private PostgreSQL socket missing")
    # Only the existing socket directory and one password file are projected
    # read-only; never forward application/provider/Telegram credentials.
    return ("docker", "run", "--rm", "--pull=never", "--network=none",
            "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
            "--no-healthcheck", "--user=node", "--workdir=/app",
            "--mount", f"type=bind,src={sock},dst={SOCKET},readonly",
            "--mount", f"type=bind,src={password},dst={PASSWORD},readonly",
            "--env", "PGHOST="+SOCKET, "--env", "PGPORT="+port,
            "--env", "PGDATABASE=velour", "--env", "PGUSER="+env["PGUSER"],
            "--env", "PGPASSWORD_FILE="+PASSWORD, "--entrypoint", "node",
            image, "/app/server/postgres-migration-plan-cli.mjs", "--check")


def read_report(run, container, image):
    raw = run(*command(container, image), timeout=120)
    need(isinstance(raw, str) and 0 < len(raw.encode()) <= offsite.MAX_META,
         "Invalid schema probe output")
    return offsite.object_json(raw)


def read(run, container, image):
    return noop(read_report(run, container, image))


def read_server_plan(run, container, image):
    # Pending/reconciliation results are accepted only in the distinct
    # server route. Unknown/hold states still fail closed.
    return migration_intent.plan_report(read_report(run, container, image))


def advance(run, container, image, *, work, backup_root, expected, counts,
            approved, target, uid=0):
    """Dispatch once under the enclosing protected release transaction.

    The caller must own the release lock, reverify current CI/image/config,
    approval, independent signed recovery and quiescence. This helper checks
    the exact durable intent again, persists dispatch before launching the
    fixed program, and never retries. It does not expose a CLI.
    """
    need(isinstance(work, Path) and isinstance(backup_root, Path)
         and work.parent == backup_root and backup_root.is_absolute()
         and backup_root.resolve(strict=True) == backup_root
         and re.fullmatch(r"server-release-[a-zA-Z0-9_-]{1,80}",work.name),
         "Exact protected server release journal required")
    migration_intent.plan_report(expected)
    need(isinstance(counts,tuple) and len(counts)==2
         and all(type(n) is int and 0<=n<=64 for n in counts)
         and sum(counts)>0 and expected["decision"] != "no-op",
         "Exact nonempty migration counts required")
    # Validate all container and mount constraints before durable dispatch.
    args=command(container,image)
    payload=offsite.json_bytes({"expectedPlan":expected,"expectedCounts":list(counts)})
    need(len(payload)<=offsite.MAX_META,"Oversized approved plan")
    rootfd=offsite.dir_fd(backup_root,uid,0o077)
    try:
        fd=offsite.dir_fd(work,uid,0o077)
        try:
            with offsite.open_at(fd,"state.json",offsite.MAX_META,uid,0o077) as f:
                state=offsite.object_json(f.read(offsite.MAX_META+1))
            old_id=container.get("Id")
            live=container.get("Config",{}).get("Labels",{}).get("org.opencontainers.image.revision")
            need(isinstance(state,dict) and state.get("phase")=="MIGRATION_INTENT"
                 and release_approval.hex_digest(old_id)
                 and state.get("old_id")==old_id and state.get("live")==live
                 and isinstance(live,str) and capture_point.SHA.fullmatch(live)
                 and isinstance(target,str) and capture_point.SHA.fullmatch(target)
                 and live!=target and state.get("target")==target and state.get("image")==image
                 and state.get("approval")==release_approval.receipt(approved)
                 and state.get("migration_plan_sha256")==release_approval.digest(expected)
                 and (state.get("expected_applied"),state.get("expected_reconciled"))==counts
                 and release_approval.hex_digest(state.get("recovery_proof_sha256"))
                 and isinstance(state.get("snapshot_id"),str),
                 "Migration dispatch does not match durable approved intent")
            recover_once.fresh(state["snapshot_id"],3600)
            name=migration_intent.worker_name(work,old_id)
            need(state.get("migration_worker")==name
                 and type(state.get("expected_applied")) is int
                 and type(state.get("expected_reconciled")) is int,
                 "Exact durable worker/count identity required")
            state.update(phase="MIGRATION_DISPATCHED")
            capture_point.durable_json(work/"state.json",state)
        finally:
            os.close(fd)
    finally:
        os.close(rootfd)
    # Named, networkless worker; no automatic restart or retry. A timeout
    # is potentially post-commit, and the enclosing journal enters HOLD.
    fixed=args[:2]+("--name",name,"--restart=no")+args[2:-2]+(
        "--input-type=module","-e",ADVANCE_PROGRAM,payload.decode())
    raw=run(*fixed,timeout=120)
    need(isinstance(raw,str) and 0<len(raw.encode())<=offsite.MAX_META,
         "Invalid migration execution receipt")
    receipt=offsite.object_json(raw)
    need(isinstance(receipt,dict) and isinstance(receipt.get("after"),dict),
         "Invalid migration execution receipt")
    # The outer mutation helper additionally obtains an independent
    # fresh read-only plan; this structural check is not that readback.
    return migration_intent.validate_receipt(receipt,expected,receipt["after"],counts)
