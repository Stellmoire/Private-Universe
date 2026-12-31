// SQLite stays default. PostgreSQL requires an explicit reviewed cutover.
// No database or schema is created at startup.
import pg from 'pg';
import {isAbsolute,relative} from 'node:path';
import {openPostgresRepository} from './postgres-repository.mjs';
import {themeConstraintState} from './postgres-theme.mjs';
import {canonicalSchema,personalSchema} from './postgres-schema.mjs';
import {aiAccessPolicyName,legacyAIPolicyExpected,validatePostgresAIPolicyHistory} from './postgres-ai-access-policy.mjs';
import {validatePrivateMediaRoot} from './private-media-files.mjs';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {wallpaperPairName,assertWallpaperPairTable} from './wallpaper-pair-schema.mjs';
import {captureMigrationHistory} from './postgres-migration-history.mjs';
import {projectedSharedTurnSchema,sharedTurnSchemaAt,sharedTurnEpochName} from './postgres-shared-turn-migration.mjs';

const assert=(ok,message)=>{if(!ok)throw Error(message);};
const shaPattern=/^[a-f0-9]{64}$/;
const ident=s=>'"'+s.replaceAll('"','""')+'"';
const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(r!=='..'&&!r.startsWith('../')&&!isAbsolute(r));};
export function selectRuntimeBackend(env){
  const backend=env.VELOUR_DB_BACKEND??'sqlite';
  assert(['sqlite','postgresql-rehearsal','postgresql'].includes(backend),'Unsupported database backend');
  if(backend==='sqlite')return backend;
  if(backend==='postgresql-rehearsal'){
    assert(env.NODE_ENV==='test'&&env.BIND_HOST==='127.0.0.1'&&
      env.VELOUR_REHEARSAL_CONFIRM==='isolated-local-fixture'&&
      (!env.MEDIA_STORAGE_MODE||env.MEDIA_STORAGE_MODE==='local'),'PostgreSQL rehearsal requires isolated local test mode');
  }else{
    assert(env.NODE_ENV==='production'&&env.VELOUR_CUTOVER_CONFIRM==='verified-dedicated-cutover'&&
      typeof env.PGPASSWORD_FILE==='string'&&isAbsolute(env.PGPASSWORD_FILE),
      'Explicit verified PostgreSQL cutover and password file required');
  }
  assert(env.PGDATABASE==='velour'&&typeof env.PGUSER==='string'&&/^[a-z][a-z0-9_]{0,62}$/.test(env.PGUSER)&&
    typeof env.PGHOST==='string'&&isAbsolute(env.PGHOST)&&
    typeof env.VELOUR_MEDIA_ROOT==='string'&&isAbsolute(env.VELOUR_MEDIA_ROOT),'Explicit dedicated local PostgreSQL configuration required');
  assert(!env.DATABASE_URL&&!env.PGSERVICE&&!env.PGSERVICEFILE&&!env.PGPASSFILE&&!env.PGPASSWORD,'Implicit database configuration is not supported');
  const port=Number(env.PGPORT??5432);
  assert(Number.isInteger(port)&&port>=1&&port<=65535,'Invalid local PostgreSQL port');
  return backend;
}
export async function inspectPostgresRuntime(pool,expectedUser=null,{requirePersonalLedger=false,allowLegacyWallpaperPairs=false}={}){
  const client=await pool.connect();
  let discard=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL search_path TO pg_catalog; SET LOCAL statement_timeout='5s'");
    const {rows:[r]}=await client.query("SELECT current_database() AS db,current_setting('server_version_num')::integer AS version,current_user AS role,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user");
    assert(r?.db==='velour'&&r.version>=180000&&r.version<190000&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolreplication&&!r.rolbypassrls&&(!expectedUser||r.role===expectedUser),'Wrong PostgreSQL database or role');
    await client.query('SELECT pg_advisory_xact_lock_shared(462017317)');
    const {rows:spaces}=await client.query('SELECT schema_name AS name,workspace_key AS key FROM vu_registry.workspaces ORDER BY schema_name');
    assert(spaces.length>=1&&spaces.length<=33&&spaces.filter(s=>s.key===null).length===1,'Invalid workspace registry');
    const history=await captureMigrationHistory(client),shared=sharedTurnSchemaAt(history);
    const {rows:[marker]}=await client.query('SELECT to_regclass($1)::text AS name',['vu_canonical.'+sharedTurnEpochName]);
    assert(Boolean(marker?.name)===shared,'Shared turn epoch/history mismatch');
    const definition4=shared?projectedSharedTurnSchema():null;
    const seen=new Set();let wallpaperPairsAvailable=false;
    for(const s of spaces){
      assert(s.key===null?s.name==='vu_canonical':typeof s.key==='string'&&shaPattern.test(s.key)&&s.name==='vu_p_'+s.key.slice(0,52),'Invalid workspace identity');
      assert(!seen.has(s.name),'Duplicate workspace');seen.add(s.name);
      const definition=definition4?(s.key===null?definition4.canonical:definition4.personal):(s.key===null?canonicalSchema:personalSchema);
      const tables=await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1', [s.name]);
      const actualNames=tables.rows.map(x=>x.tablename).sort();
      const names=legacyAIPolicyExpected(Object.keys(definition.tables),actualNames,s.key!==null).sort();
      const legacyNames=s.key===null?names:names.filter(n=>n!=='personal_media_outbox');
      const match=a=>JSON.stringify(actualNames)===JSON.stringify(a);
      const legacyCanonical=s.key===null&&allowLegacyWallpaperPairs&&match(names.filter(n=>n!==wallpaperPairName));
      assert(match(names)||legacyCanonical||(s.key!==null&&!requirePersonalLedger&&match(legacyNames)),
        'Unexpected workspace table layout');
      if(s.key===null&&actualNames.includes(aiAccessPolicyName))await validatePostgresAIPolicyHistory({client});
      if(s.key===null&&!legacyCanonical){
        await assertWallpaperPairTable(client,s.name);
        wallpaperPairsAvailable=true;
      }
      assert(await themeConstraintState(client,s.name)==='current','Offline walnut theme upgrade required');
      const schema=ident(s.name);
      const {rows:[usage]}=await client.query('SELECT u.bytes::text AS used,(SELECT coalesce(sum(CASE WHEN original_location=\'local\' THEN original_size ELSE 0 END+thumb_size),0)::text FROM '+schema+'.blobs) AS expected,(SELECT count(*)::text FROM '+schema+".blobs WHERE original_location<>'local') AS remote FROM "+schema+'.storage_usage u WHERE u.id=1');
      assert(usage&&usage.used===usage.expected,'Media usage mismatch');
      if(usage.remote!=='0'){
        if(s.key===null){
          const {rows:[bad]}=await client.query('SELECT count(*)::text AS n FROM '+schema+
            ".blobs b LEFT JOIN "+schema+".media_receipts r ON r.sha=b.sha WHERE b.original_location='remote' AND (r.sha IS NULL OR r.state<>'confirmed' OR r.size<>b.original_size OR r.mime<>b.mime)");
          assert(bad.n==='0','Remote-only canonical originals require confirmed Telegram receipts');
        }else{
          assert(requirePersonalLedger&&match(names),
            'Restore remote-only personal originals before disabling personal sync');
          const {rows:[bad]}=await client.query('SELECT count(*)::text AS n FROM '+schema+
            ".blobs b LEFT JOIN "+schema+".personal_media_outbox o ON o.original_sha=b.sha WHERE b.original_location='remote' AND (o.original_sha IS NULL OR o.state<>'confirmed' OR o.original_size<>b.original_size OR o.original_mime<>b.mime)");
          assert(bad.n==='0','Remote-only media requires matching confirmed personal receipts');
        }
      }
    }
    const schemas=await client.query("SELECT nspname FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_%'");
    assert(JSON.stringify(schemas.rows.map(x=>x.nspname).sort())===JSON.stringify(['vu_registry',...seen].sort()),'Unexpected database schema');
    // Unversioned installations retain the existing compatibility checks.
    // Once a journal exists, refuse a corrupt or divergent versioned layout.
    await client.query('COMMIT');
    return {workspaces:spaces.length-1,...(allowLegacyWallpaperPairs?{wallpaperPairsAvailable}:{})};
  }catch(error){try{await client.query('ROLLBACK');}catch{discard=true;}throw error;}
  finally{client.release(discard);}
}
export async function openPostgresRuntime({env=process.env,dataDir,quotaBytes,reserveBytes}){
  const backend=selectRuntimeBackend(env);
  assert(backend!=='sqlite','Explicit PostgreSQL backend required');
  const mode=env.VELOUR_WALLPAPER_MODE??'on';
  assert(['on','off'].includes(mode),'Unsupported wallpaper mode');
  const mediaRoot=env.VELOUR_MEDIA_ROOT;
  const config=privatePostgresConfig(env,{requirePassword:backend==='postgresql'});
  validatePrivateMediaRoot(mediaRoot);
  assert(!inside(dataDir,mediaRoot)&&!inside(mediaRoot,dataDir),'Separate media and SQLite roots required');
  const pool=new pg.Pool({...config,max:4,idleTimeoutMillis:10000});
  pool.on('error',()=>console.error('Velour database connection error'));
  try{
    const layout=await inspectPostgresRuntime(pool,config.user,{requirePersonalLedger:env.PERSONAL_MEDIA_AUTOSYNC==='1',allowLegacyWallpaperPairs:true});
    const wallpaperPairMode=mode==='off'?'off':layout.wallpaperPairsAvailable?'on':'legacy';
    const store=openPostgresRepository({pool,mediaRoot,quotaBytes,reserveBytes,wallpaperPairMode});
    return Object.freeze({...store,close:()=>pool.end(),
      healthCheck:async()=>{try{await pool.query({text:'SELECT 1',query_timeout:2000});return true;}catch{return false;}}});
  }catch(error){await pool.end();throw error;}
}
export async function openPostgresRehearsal(options){
  assert(selectRuntimeBackend(options.env??process.env)==='postgresql-rehearsal','Explicit rehearsal backend required');
  return openPostgresRuntime(options);
}
