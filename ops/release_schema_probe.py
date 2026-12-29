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

# Fixed legacy check: the pinned structural fingerprint algorithm is the
# same as postgres-migration-attestation.mjs, but only the unversioned
# baseline/expanded layouts are eligible. No migration plan or writes.
LEGACY_UI_PROGRAM = r"""import pg from 'pg';
import {createHash} from 'node:crypto';
import {privatePostgresConfig} from './server/postgres-connection.mjs';
import {inspectPostgresRuntime} from './server/postgres-runtime.mjs';
const schemaFingerprints=Object.freeze({
  registry:'a3794a4c20c23b9ea65d2b4503e9c524610c3baf83ce4bd9187b1d6a1a862f4d',
  registryLedger:'e0d2cef2ad8deae4bd477437f8fb096a9f89ea45e7ccdc5007e7a0762727e8d8',
  personal:'20f6303b8756cfb879043697e95cc6f82741cbd1a0013276384cfbde6548dd66',
  canonicalBaseline:'3f9e695694f9719c05e15b5b66652c6cc2e7c0826ab3bfcc1eebebb1c6f93194',
  canonicalExpanded:'7a102e71fbd1b8efe4e196c12a753b3f4a9818af9b33d350a24a9e3e7a52e0b4',
  canonicalAIPolicy:'590b52a669151721cb76a0171c64573c532d50023de1a450c50b8e9d06ee1fd0'
});

const assert=(ok,message)=>{if(!ok)throw Error(message);};
const ident=s=>'"'+s.replaceAll('"','""')+'"';
const hash=v=>createHash('sha256').update(JSON.stringify(v,(_k,x)=>
  x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)).digest('hex');
const sortRows=rows=>rows.map(r=>JSON.stringify(r)).sort().map(x=>JSON.parse(x));

// The inventory is intentionally narrower than a full database security audit:
// schema objects, local ownership/ACL state, and physical schema contracts,
// not database data, role membership, global configuration or provider receipts.
async function fingerprint(client,name){
  await client.query('SET LOCAL search_path TO pg_catalog, '+ident(name));
  const read=async sql=>sortRows((await client.query(sql,[name])).rows);
  const namespace=await read("SELECT nspowner=current_user::regrole AS owned,nspacl IS NULL AS default_acl FROM pg_namespace WHERE nspname=$1");
  assert(namespace.length===1&&namespace[0].owned&&namespace[0].default_acl,'Unrecognized schema ownership or ACL');
  const relations=await read(`
    SELECT c.relname AS name,c.relkind AS kind,c.relpersistence AS persistence,
      c.relowner=current_user::regrole AS owned,c.relacl IS NULL AS default_acl,
      c.relrowsecurity AS rls,c.relforcerowsecurity AS force_rls,c.relreplident AS replica,
      c.reloptions AS options,c.reltablespace=0 AS default_tablespace,am.amname AS method
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN pg_am am ON am.oid=c.relam WHERE n.nspname=$1`);
  assert(relations.every(r=>['r','i','S'].includes(r.kind)&&r.owned&&r.default_acl),
    'Unexpected relation type, owner or ACL');
  const columns=await read(`
    SELECT c.relname AS relation,a.attnum AS position,a.attname AS name,
      format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS not_null,
      a.attidentity AS identity,a.attgenerated AS generated,a.attisdropped AS dropped,
      a.attstorage AS storage,a.attcompression AS compression,a.attacl IS NULL AS default_acl,
      -- pg_attver is an internal per-column catalog version, not a schema contract.
      ARRAY(SELECT opt FROM unnest(a.attoptions) opt
        WHERE opt !~ '^pg_attver=[0-9]+$' ORDER BY opt) AS options,a.attfdwoptions AS fdw_options,
      cn.nspname AS collation_schema,co.collname AS collation,
      pg_get_expr(d.adbin,d.adrelid,false) AS default_expression
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    LEFT JOIN pg_collation co ON co.oid=a.attcollation
    LEFT JOIN pg_namespace cn ON cn.oid=co.collnamespace
    WHERE n.nspname=$1 AND c.relkind='r' AND a.attnum>0`);
  const constraints=await read(`
    SELECT t.relname AS relation,c.conname AS name,c.contype AS type,
      c.convalidated AS validated,c.conenforced AS enforced,c.condeferrable AS deferrable,
      c.condeferred AS deferred,c.connoinherit AS no_inherit,
      pg_get_constraintdef(c.oid,false) AS definition
    FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1`);
  const indexRows=(await client.query(`
    SELECT t.relname AS relation,c.relname AS name,
      format('%I.%I',n.nspname,t.relname) AS qualified,format('%I',t.relname) AS quoted_relation,
      pg_get_indexdef(i.indexrelid,0,false) AS definition,
      i.indisvalid AS valid,i.indisready AS ready,i.indislive AS live,
      i.indisclustered AS clustered,i.indisreplident AS replica
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
    JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname=$1`,[name])).rows;
  const indexes=sortRows(indexRows.map(({qualified,quoted_relation,definition,...r})=>{
    // Normalize only the deparsed index's own ON relation, never expressions
    // or foreign targets. All supported schema names are validated below.
    const marker=' ON '+qualified+' ';
    if(definition.includes(marker))definition=definition.replace(marker,' ON '+quoted_relation+' ');
    return {...r,definition};
  }));
  const sequences=await read(`
    SELECT c.relname AS name,format_type(s.seqtypid,NULL) AS type,s.seqstart::text AS start,
      s.seqincrement::text AS increment,s.seqmax::text AS max,s.seqmin::text AS min,
      s.seqcache::text AS cache,s.seqcycle AS cycle,
      t.relname AS owned_table,a.attname AS owned_column,d.deptype AS dependency,
      tn.nspname=n.nspname AS local_owner
    FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=c.oid
      AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i')
    LEFT JOIN pg_class t ON t.oid=d.refobjid LEFT JOIN pg_namespace tn ON tn.oid=t.relnamespace
    LEFT JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=d.refobjsubid
    WHERE n.nspname=$1`);
  const triggers=await read(`
    SELECT t.relname AS relation,CASE WHEN g.tgisinternal THEN NULL ELSE g.tgname END AS name,
      c.conname AS constraint_name,g.tgisinternal AS internal,g.tgenabled AS enabled,
      g.tgtype AS type,g.tgdeferrable AS deferrable,g.tginitdeferred AS deferred,
      pn.nspname AS function_schema,p.proname AS function_name
    FROM pg_trigger g JOIN pg_class t ON t.oid=g.tgrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_proc p ON p.oid=g.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
    LEFT JOIN pg_constraint c ON c.oid=g.tgconstraint WHERE n.nspname=$1`);
  // No user-defined routines, policies, custom types, or collations belong
  // to the supported layouts. Implicit row types and their arrays are normal.
  const extras=await read(`
    SELECT 'routine' AS kind,p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1
    UNION ALL SELECT 'policy',p.polname FROM pg_policy p JOIN pg_class t ON t.oid=p.polrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1
    UNION ALL SELECT 'type',t.typname FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname=$1 AND NOT (t.typtype='c' AND t.typrelid<>0) AND NOT EXISTS
      (SELECT 1 FROM pg_type b WHERE b.typarray=t.oid AND b.typtype='c' AND b.typrelid<>0)
    UNION ALL SELECT 'collation',c.collname FROM pg_collation c JOIN pg_namespace n ON n.oid=c.collnamespace WHERE n.nspname=$1
    UNION ALL SELECT 'rewrite',r.rulename FROM pg_rewrite r JOIN pg_class t ON t.oid=r.ev_class JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1`);
  assert(extras.length===0,'Unexpected schema objects');
  return hash({namespace,relations,columns,constraints,indexes,sequences,triggers});
}

// Caller must supply a dedicated checked-out connection, never an HTTP
// request or caller-provided evidence. Internal observation in one snapshot.
async function observe(client){
  const {rows:[r]}=await client.query("SELECT current_database() AS db,current_setting('server_version_num')::integer AS version,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user");
  assert(r?.db==='velour'&&r.version>=180000&&r.version<190000&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolreplication&&!r.rolbypassrls,'Wrong PostgreSQL database or role');
  await client.query('SELECT pg_advisory_xact_lock_shared(462017317)');
  const registry=await fingerprint(client,'vu_registry');
  assert(registry===schemaFingerprints.registry||registry===schemaFingerprints.registryLedger,'Unknown registry structural fingerprint');
  const spaces=(await client.query('SELECT schema_name AS name,workspace_key AS key FROM vu_registry.workspaces ORDER BY schema_name')).rows;
  assert(spaces.length>=1&&spaces.length<=33&&spaces.filter(s=>s.key===null).length===1,'Invalid workspace registry');
  const seen=new Set();
  for(const s of spaces){
    assert(s.key===null?s.name==='vu_canonical':typeof s.key==='string'&&/^[a-f0-9]{64}$/.test(s.key)&&s.name==='vu_p_'+s.key.slice(0,52),'Invalid workspace identity');
    assert(!seen.has(s.name),'Duplicate workspace');seen.add(s.name);
  }
  const namespaces=(await client.query("SELECT nspname AS name FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_%' ORDER BY nspname")).rows.map(x=>x.name);
  assert(JSON.stringify(namespaces)===JSON.stringify(['vu_registry',...seen].sort()),'Unexpected database schema');
  const observed=[];
  for(const s of spaces){
    const sha=await fingerprint(client,s.name);
    observed.push({name:s.name,kind:s.key===null?'canonical':'personal',sha});
  }
  return {registry,observed};
}


async function idle(client){
  const active=await client.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' LIMIT 1");
  assert(active.rowCount===0,'Stop all other Velour database connections first');
}
try{
  const allowed=new Set(['PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD_FILE']);
  assert(process.argv.length===1&&process.getuid?.()!==0&&
    !Object.keys(process.env).some(k=>(k.startsWith('PG')&&!allowed.has(k)||k==='DATABASE_URL')&&process.env[k]),
    'Explicit private offline invocation required');
  const pool=new pg.Pool({...privatePostgresConfig(process.env,{requirePassword:true}),max:1,allowExitOnIdle:true});
  let result;
  try{
    const client=await pool.connect();
    try{
      // One dedicated session holds both existing maintenance locks across
      // the legacy runtime read-only transaction and structural observation.
      await client.query("SET lock_timeout='5s'; SET statement_timeout='5s'");
      for(const key of [462017317,462017318]){
        const {rows:[r]}=await client.query('SELECT pg_try_advisory_lock($1::bigint) AS locked',[key]);
        assert(r?.locked===true,'Concurrent maintenance');
      }
      await idle(client);
      const layout=await inspectPostgresRuntime({connect:async()=>({
        query:client.query.bind(client),release(discard){assert(!discard,'Legacy runtime read failed');}
      })},process.env.PGUSER,{requirePersonalLedger:true,allowLegacyWallpaperPairs:true});
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await idle(client);
      const {registry,observed}=await observe(client);
      const canonical=observed.find(x=>x.kind==='canonical');
      assert(registry===schemaFingerprints.registry&&
        [schemaFingerprints.canonicalBaseline,schemaFingerprints.canonicalExpanded].includes(canonical?.sha)&&
        observed.filter(x=>x.kind==='personal').every(x=>x.sha===schemaFingerprints.personal)&&
        layout.workspaces===observed.length-1&&
        layout.wallpaperPairsAvailable===(canonical.sha===schemaFingerprints.canonicalExpanded),
        'Unknown legacy schema or versioned ledger present');
      await idle(client);
      await client.query('COMMIT');
      result={format:1,operation:'legacy-ui-check',decision:'compatible-runtime',
        legacyLayoutSha256:canonical.sha,evidenceSha256:hash({registry,observed}),
        versionedLedgerPresent:false,writeAuthorized:false,deployAuthorized:false};
    }finally{client.release(true);}
  }finally{await pool.end();}
  console.log(JSON.stringify(result));
}catch{console.error('LEGACY_UI_SCHEMA_HOLD');process.exitCode=2;}
"""
LEGACY_LAYOUTS=frozenset({
    "3f9e695694f9719c05e15b5b66652c6cc2e7c0826ab3bfcc1eebebb1c6f93194",
    "7a102e71fbd1b8efe4e196c12a753b3f4a9818af9b33d350a24a9e3e7a52e0b4",
})


def legacy_ui_report(report):
    need(isinstance(report,dict) and set(report)=={
        "format","operation","decision","legacyLayoutSha256","evidenceSha256",
        "versionedLedgerPresent","writeAuthorized","deployAuthorized"}
         and type(report["format"]) is int and report["format"]==1
         and report["operation"]=="legacy-ui-check" and report["decision"]=="compatible-runtime"
         and isinstance(report["legacyLayoutSha256"],str) and report["legacyLayoutSha256"] in LEGACY_LAYOUTS
         and release_approval.hex_digest(report["evidenceSha256"])
         and report["versionedLedgerPresent"] is False
         and report["writeAuthorized"] is False and report["deployAuthorized"] is False,
         "Reviewed legacy UI requires actual unchanged legacy schema evidence")
    return dict(report)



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


def read_legacy_ui(run,container,image):
    args=command(container,image)[:-2]+("--input-type=module","-e",LEGACY_UI_PROGRAM)
    raw=run(*args,timeout=120)
    need(isinstance(raw,str) and 0<len(raw.encode())<=offsite.MAX_META,
         "Invalid legacy schema probe output")
    return legacy_ui_report(offsite.object_json(raw))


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
