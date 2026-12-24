// Bootstrap the disposable, networkless integration-test fixture only.
import pg from 'pg';
import assert from 'node:assert/strict';
import {lstatSync,realpathSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
const host=process.env.PGHOST;
assert(host && realpathSync(host)===host && basename(host)==='socket' &&
  /^vu-pg\.[A-Za-z0-9]+$/.test(basename(dirname(host))));
for(const path of [dirname(host),host]){
  const st=lstatSync(path);assert(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
}
assert(lstatSync(join(host,'.s.PGSQL.5432')).isSocket());
assert.equal(process.env.PGDATABASE,'velour');
assert.equal(process.env.PGUSER,'postgres');
const client=new pg.Client({host,port:5432,database:'velour',user:'postgres',connectionTimeoutMillis:1000});
let connected=false;
for(let attempt=0;attempt<30;attempt++){
  // The final postmaster may still be starting after the init server exits.
  const candidate=new pg.Client({host,port:5432,database:'velour',user:'postgres',connectionTimeoutMillis:1000});
  try{await candidate.connect();await candidate.end();connected=true;break;}
  catch{await candidate.end().catch(()=>{});await new Promise(r=>setTimeout(r,500));}
}
assert(connected,'Synthetic PostgreSQL socket unavailable');
await client.connect();
try{
  const {rows:[r]}=await client.query("SELECT current_database() AS db,current_user AS role,current_setting('listen_addresses') AS listen,current_setting('server_version_num')::integer AS version,inet_server_addr() AS addr");
  assert(r.db==='velour'&&r.role==='postgres'&&r.listen===''&&r.addr===null&&r.version>=180000&&r.version<190000);
  const existing=await client.query("SELECT 1 FROM pg_roles WHERE rolname='velour_fixture'");
  assert.equal(existing.rowCount,0,'Fixture must be new');
  await client.query('CREATE ROLE velour_fixture LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
  await client.query('ALTER DATABASE velour OWNER TO velour_fixture');
}finally{await client.end();}
