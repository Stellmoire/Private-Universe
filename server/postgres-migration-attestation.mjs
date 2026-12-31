// Read-only structural attestation for the migration planner (#326).
// No DDL, historical replay, ledger writes, or runtime/HTTP integration.
import {createHash} from 'node:crypto';
import {migrationCatalog,verifyMigrationCatalog} from './postgres-migration-catalog.mjs';
import {schemaFingerprints} from './postgres-migration-fingerprints.mjs';
import {verifySharedTurnMigrationCandidate} from './postgres-shared-turn-migration.mjs';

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

// This produces a planner attestation only for the three pinned known layouts.
// The internal fingerprint functions are not exposed as deployment authority.
export async function inspectVersionedSchema(pool){
  verifyMigrationCatalog();
  const client=await pool.connect();let discard=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL search_path TO pg_catalog; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='5s'");
    const {attestation}=await inspectVersionedSchemaInTransaction(client);
    await client.query('COMMIT');return attestation;
  }catch(error){try{await client.query('ROLLBACK');}catch{discard=true;}throw error;}
  finally{client.release(discard);}
}

// Transaction-local structural proof, for the explicit offline executor only.
// The caller owns transaction boundaries and exclusive maintenance locks.
export async function inspectVersionedSchemaInTransaction(client){
  verifyMigrationCatalog();
  const {registry,observed}=await observe(client);
  const canonical=observed.find(s=>s.kind==='canonical');
  assert(observed.filter(s=>s.kind==='personal').every(s=>s.sha===schemaFingerprints.personal),'Unknown personal structural fingerprint');
  const index=canonical.sha===schemaFingerprints.canonicalBaseline?0:canonical.sha===schemaFingerprints.canonicalExpanded?1:canonical.sha===schemaFingerprints.canonicalAIPolicy?2:-1;
  assert(index>=0,'Unknown canonical structural fingerprint');
  const attestation={schemaContractSha256:migrationCatalog[index].after,evidenceSha256:hash({registry,observed})};
  return {attestation,ledgerPresent:registry===schemaFingerprints.registryLedger};
}

// Candidate-only structural observation, deliberately NOT used by the active
// migration planner, executor, backup or runtime. Mixed epochs fail closed.
export async function inspectSharedTurnMigrationCandidateInTransaction(client){
  const candidate=verifySharedTurnMigrationCandidate();
  const {registry,observed}=await observe(client);
  const canonical=observed.find(s=>s.kind==='canonical');
  const personal=observed.filter(s=>s.kind==='personal');
  const before=canonical.sha===schemaFingerprints.canonicalAIPolicy&&personal.every(s=>s.sha===schemaFingerprints.personal);
  const after=canonical.sha===schemaFingerprints.canonicalSharedTurn&&personal.every(s=>s.sha===schemaFingerprints.personalSharedTurn);
  assert(before||after,'Unknown or mixed shared turn migration layout');
  return Object.freeze({schemaContractSha256:before?candidate.before:candidate.after,
    evidenceSha256:hash({registry,observed}),ledgerPresent:registry===schemaFingerprints.registryLedger,
    personalWorkspaces:personal.length,writeAuthorized:false,deployAuthorized:false});
}
