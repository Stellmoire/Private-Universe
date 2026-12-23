import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,mkdirSync,readFileSync,lstatSync,realpathSync,writeFileSync,chmodSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import pg from 'pg';
import {serialRoot} from './postgres-serial-restore.mjs';
import {importMigrationBundle} from '../server/postgres-import.mjs';
import {backupPostgres} from '../server/postgres-maintenance.mjs';
import {verifyRestoredBundle} from './postgres-restore-acceptance.mjs';
import {openPostgresRehearsal,openPostgresRuntime} from '../server/postgres-runtime.mjs';

test('independent sequential format-2 restore and exact re-export', {
  skip:process.env.VELOUR_SERIAL_RESTORE_PHASE!=='restore'
},async()=>{
  const root=serialRoot(),host=process.env.PGHOST;
  assert(host&&realpathSync(host)===host&&basename(host)==='socket'&&
    /^vu-pg\.[A-Za-z0-9]+$/.test(basename(dirname(host))),'Private disposable socket required');
  for(const path of [dirname(host),host]){
    const s=lstatSync(path);assert(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o077)===0);
  }
  assert(lstatSync(join(host,'.s.PGSQL.5432')).isSocket());
  assert.equal(process.env.PGDATABASE,'velour');assert.equal(process.env.PGUSER,'velour_fixture');
  assert.deepEqual(readdirSync(root),['source']);
  const source=join(root,'source'),entries=readdirSync(source);
  assert.equal(entries.length,1);assert.match(entries[0],/^bundle-[A-Za-z0-9]+$/);
  const bundleRoot=join(source,entries[0]);
  const manifest=JSON.parse(readFileSync(join(bundleRoot,'manifest.json'),'utf8'));
  assert.equal(manifest.format,2);
  const mediaRoot=join(root,'media'),backupRoot=join(root,'reexport'),dataDir=join(root,'sqlite-unused');
  for(const path of [mediaRoot,backupRoot,dataDir])mkdirSync(path,{mode:0o700});
  const client=new pg.Client({host,port:5432,database:'velour',user:'velour_fixture',connectionTimeoutMillis:5000});
  await client.connect();
  try{
    const {rows:[identity]}=await client.query("SELECT current_database() AS db,current_user AS role,current_setting('listen_addresses') AS listen,inet_server_addr() AS addr");
    assert.deepEqual(identity,{db:'velour',role:'velour_fixture',listen:'',addr:null});
    const result=await importMigrationBundle({bundleRoot,mediaRoot,client,confirm:'empty-dedicated-velour'});
    assert.deepEqual(result,{workspaces:manifest.workspaces.length,...manifest.totals});
    const second=await backupPostgres({client,mediaRoot,backupRoot,confirm:'velour-offline-maintenance'});
    await verifyRestoredBundle(bundleRoot,second.output);
  }finally{await client.end();}
  const env={...process.env,VELOUR_DB_BACKEND:'postgresql-rehearsal',NODE_ENV:'test',
    BIND_HOST:'127.0.0.1',VELOUR_REHEARSAL_CONFIRM:'isolated-local-fixture',
    VELOUR_MEDIA_ROOT:mediaRoot,MEDIA_STORAGE_MODE:'local'};
  const runtime=await openPostgresRehearsal({env,dataDir});
  try{
    assert.equal(await runtime.healthCheck(),true);
    assert.ok((await runtime.phones('reader')).length>0);
    assert.equal(await runtime.hasRemoteOnlyOriginals(),false);
  }finally{await runtime.close();}
  // Exercise explicit production selection against synthetic data only.
  // This fixture uses private local trust, not production password auth.
  const passwordFile=join(root,'fixture-password');
  writeFileSync(passwordFile,'synthetic-fixture-not-a-production-credential',{mode:0o600});
  const prod={...env,NODE_ENV:'production',VELOUR_DB_BACKEND:'postgresql',
    VELOUR_CUTOVER_CONFIRM:'verified-dedicated-cutover',PGPASSWORD_FILE:passwordFile};
  chmodSync(passwordFile,0o644);
  await assert.rejects(openPostgresRuntime({env:prod,dataDir}),/Private password file/);
  chmodSync(passwordFile,0o600);
  const productionAdapter=await openPostgresRuntime({env:prod,dataDir});
  try{
    assert.equal(await productionAdapter.healthCheck(),true);
    assert.ok((await productionAdapter.phones('reader')).length>0);
  }finally{await productionAdapter.close();}
});
