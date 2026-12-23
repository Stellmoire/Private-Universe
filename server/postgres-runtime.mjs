// Explicit isolated rehearsal only. Production remains on SQLite until a
// separate reviewed cutover release; no database or schema is created here.
import pg from 'pg';
import {lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join,relative} from 'node:path';
import {openPostgresRepository} from './postgres-repository.mjs';
import {canonicalSchema,personalSchema} from './postgres-schema.mjs';
import {validatePrivateMediaRoot} from './private-media-files.mjs';

const assert=(ok,message)=>{if(!ok)throw Error(message);};
const shaPattern=/^[a-f0-9]{64}$/;
const ident=s=>'"'+s.replaceAll('"','""')+'"';
const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(!r.startsWith('../')&&!isAbsolute(r));};
export function selectRuntimeBackend(env){
  const backend=env.VELOUR_DB_BACKEND??'sqlite';
  assert(['sqlite','postgresql-rehearsal'].includes(backend),'Unsupported database backend');
  if(backend==='sqlite')return backend;
  assert(env.NODE_ENV==='test'&&env.BIND_HOST==='127.0.0.1'&&
    env.VELOUR_REHEARSAL_CONFIRM==='isolated-local-fixture'&&
    (!env.MEDIA_STORAGE_MODE||env.MEDIA_STORAGE_MODE==='local'),'PostgreSQL rehearsal requires isolated local test mode');
  assert(env.PGDATABASE==='velour'&&typeof env.PGUSER==='string'&&/^[a-z][a-z0-9_]{0,62}$/.test(env.PGUSER)&&
    typeof env.PGHOST==='string'&&isAbsolute(env.PGHOST)&&
    typeof env.VELOUR_MEDIA_ROOT==='string'&&isAbsolute(env.VELOUR_MEDIA_ROOT),'Explicit dedicated local PostgreSQL configuration required');
  assert(!env.DATABASE_URL&&!env.PGSERVICE&&!env.PGSERVICEFILE,'Implicit database configuration is not supported');
  const port=Number(env.PGPORT??5432);
  assert(Number.isInteger(port)&&port>=1&&port<=65535,'Invalid local PostgreSQL port');
  return backend;
}
export async function inspectPostgresRuntime(pool){
  const client=await pool.connect();
  let discard=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL search_path TO pg_catalog; SET LOCAL statement_timeout='5s'");
    const {rows:[r]}=await client.query("SELECT current_database() AS db,current_setting('server_version_num')::integer AS version,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user");
    assert(r?.db==='velour'&&r.version>=180000&&r.version<190000&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolreplication&&!r.rolbypassrls,'Wrong PostgreSQL database or role');
    await client.query('SELECT pg_advisory_xact_lock_shared(462017317)');
    const {rows:spaces}=await client.query('SELECT schema_name AS name,workspace_key AS key FROM vu_registry.workspaces ORDER BY schema_name');
    assert(spaces.length>=1&&spaces.length<=33&&spaces.filter(s=>s.key===null).length===1,'Invalid workspace registry');
    const seen=new Set();
    for(const s of spaces){
      assert(s.key===null?s.name==='vu_canonical':typeof s.key==='string'&&shaPattern.test(s.key)&&s.name==='vu_p_'+s.key.slice(0,52),'Invalid workspace identity');
      assert(!seen.has(s.name),'Duplicate workspace');seen.add(s.name);
      const definition=s.key===null?canonicalSchema:personalSchema;
      const tables=await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1', [s.name]);
      assert(JSON.stringify(tables.rows.map(x=>x.tablename).sort())===JSON.stringify(Object.keys(definition.tables).sort()),'Unexpected workspace table layout');
      const schema=ident(s.name);
      const {rows:[usage]}=await client.query('SELECT u.bytes::text AS used,(SELECT coalesce(sum(original_size+thumb_size),0)::text FROM '+schema+'.blobs) AS expected,(SELECT count(*)::text FROM '+schema+".blobs WHERE original_location<>'local') AS remote FROM "+schema+'.storage_usage u WHERE u.id=1');
      assert(usage&&usage.used===usage.expected&&usage.remote==='0','Restore local originals and reconcile media usage before rehearsal');
    }
    await client.query('COMMIT');
    return {workspaces:spaces.length-1};
  }catch(error){try{await client.query('ROLLBACK');}catch{discard=true;}throw error;}
  finally{client.release(discard);}
}
export async function openPostgresRehearsal({env=process.env,dataDir,quotaBytes,reserveBytes}){
  assert(selectRuntimeBackend(env)==='postgresql-rehearsal','Explicit rehearsal backend required');
  const host=env.PGHOST,port=Number(env.PGPORT??5432),mediaRoot=env.VELOUR_MEDIA_ROOT;
  const socketDir=lstatSync(host);
  assert(realpathSync(host)===host&&socketDir.isDirectory()&&socketDir.uid===process.getuid()&&(socketDir.mode&0o077)===0,'Private local PostgreSQL socket required');
  assert(lstatSync(join(host,'.s.PGSQL.'+port)).isSocket(),'Existing local PostgreSQL socket required');
  validatePrivateMediaRoot(mediaRoot);
  assert(!inside(dataDir,mediaRoot)&&!inside(mediaRoot,dataDir),'Separate rehearsal media and SQLite roots required');
  const pool=new pg.Pool({host,port,database:'velour',user:env.PGUSER,password:env.PGPASSWORD,
    max:4,connectionTimeoutMillis:3000,idleTimeoutMillis:10000});
  pool.on('error',()=>console.error('Rehearsal database connection error'));
  try{
    await inspectPostgresRuntime(pool);
    const store=openPostgresRepository({pool,mediaRoot,quotaBytes,reserveBytes});
    return Object.freeze({...store,close:()=>pool.end(),
      healthCheck:async()=>{try{await pool.query({text:'SELECT 1',query_timeout:2000});return true;}catch{return false;}}});
  }catch(error){await pool.end();throw error;}
}
