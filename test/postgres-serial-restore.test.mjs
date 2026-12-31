import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,mkdirSync,readFileSync,lstatSync,realpathSync,writeFileSync,chmodSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import pg from 'pg';
import {spawnSync} from 'node:child_process';
import {serialRoot} from './postgres-serial-restore.mjs';
import {importMigrationBundle} from '../server/postgres-import.mjs';
import {backupPostgres} from '../server/postgres-maintenance.mjs';
import {runVersionedMigration} from '../server/postgres-migration-executor.mjs';
import {verifyRestoredBundle,editorialRestoreProbe} from './postgres-restore-acceptance.mjs';
import {openPostgresRehearsal,openPostgresRuntime} from '../server/postgres-runtime.mjs';
import {createApp} from '../server/app.mjs';
import {rolePolicy} from '../server/auth.mjs';
import {once} from 'node:events';

test('independent sequential native restore and exact re-export, including migration history', {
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
  assert.ok([2,3].includes(manifest.format));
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
    const pool={connect:async()=>({query:client.query.bind(client),release(){}})};
    const options={pool,confirm:'velour-offline-maintenance'};
    const check=await runVersionedMigration(options);
    if(manifest.format===3){
      const history=JSON.parse(readFileSync(join(bundleRoot,'migration-history.json'),'utf8'));
      assert.deepEqual(check.ledger,history.ledger);
      assert.deepEqual(check.attestation,history.attestation);
      assert.equal(check.plan.decision,'no-op');
      const repeat=await runVersionedMigration({...options,mode:'apply',expectedStateSha256:check.expectedStateSha256});
      assert.equal(repeat.applied,0);assert.deepEqual(repeat.ledger,history.ledger);
    }else{
      assert.equal(check.ledger,null);
      assert.equal(check.plan.decision,'reconciliation-required');
    }

  }finally{await client.end();}
  const env={...process.env,VELOUR_DB_BACKEND:'postgresql-rehearsal',NODE_ENV:'test',
    BIND_HOST:'127.0.0.1',VELOUR_REHEARSAL_CONFIRM:'isolated-local-fixture',
    VELOUR_MEDIA_ROOT:mediaRoot,MEDIA_STORAGE_MODE:'local'};
  const runtime=await openPostgresRehearsal({env,dataDir});
  try{
    assert.equal(await runtime.healthCheck(),true);
    assert.ok((await runtime.phones('reader')).length>0);
    assert.equal(await runtime.hasRemoteOnlyOriginals(),false);
    // Exact backup parity alone cannot establish reader privacy after restart.
    await editorialRestoreProbe(runtime);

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
  // Real CLI after all fixture writers and pools have stopped. Never execute
  // a write mode. The local trust fixture does not model production auth.
  const cli=()=>spawnSync(process.execPath,['server/postgres-migration-plan-cli.mjs','--check'],{
    cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:120000,
    env:{PATH:process.env.PATH??'/usr/bin:/bin',PGHOST:host,PGPORT:'5432',
      PGDATABASE:'velour',PGUSER:'velour_fixture',PGPASSWORD_FILE:passwordFile}
  });
  const first=cli(),second=cli();
  assert.ifError(first.error);assert.ifError(second.error);
  assert.equal(first.status,0,first.stderr);
  assert.equal(second.status,0,second.stderr);
  const report=JSON.parse(first.stdout);
  assert.deepEqual(JSON.parse(second.stdout),report);
  assert.equal(report.decision,manifest.format===3?'no-op':'reconciliation-required');
  assert.equal(report.writeAuthorized,false);assert.equal(report.deployAuthorized,false);
  // Only after exact re-export and plan evidence: mutate the disposable
  // synthetic fixture to prove real HTTP session and workspace isolation.
  const owner='9090901',reader='9090902',roles=rolePolicy(owner,[reader]);
  let readerEnabled=true,origin,witness;
  const store=await openPostgresRuntime({env:prod,dataDir});
  const roleFor=id=>id===reader&&!readerEnabled?null:roles(id);
  const app=createApp({store,botId:'12345678',roleFor,origin:()=>origin,
    verifyData:raw=>roles(raw)?raw:null,healthCheck:store.healthCheck});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  origin='http://127.0.0.1:'+app.address().port;
  try{
    const call=(path,cookie,method='GET',body)=>fetch(origin+path,{
      method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='POST'?{Origin:origin,'Content-Type':'application/json'}:{})},
      body:body===undefined?undefined:JSON.stringify(body)});
    const login=async who=>{
      const r=await call('/api/session',null,'POST',{initData:who});
      assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];
    };
    const a=await login(owner),b=await login(reader);
    const get=async(path,cookie)=>{const r=await call(path,cookie);assert.equal(r.status,200);return r.json();};
    const create=async(cookie,name)=>{
      const r=await call('/api/personal/phones',cookie,'POST',{name,kind:'character'});
      assert.equal(r.status,201);return (await r.json()).id;
    };
    const ac=await get('/api/personal/context',a),bc=await get('/api/personal/context',b);
    assert.notEqual(ac.scope,bc.scope);
    assert.equal((await call('/api/personal/context')).status,401);
    const first=await create(a,'Neutral owner one'),second=await create(a,'Neutral owner two');
    assert.equal((await get('/api/personal/phones',b)).items.length,0);
    const third=await create(b,'Neutral reader one');
    assert.deepEqual((await get('/api/personal/phones',a)).items.map(x=>x.id),[first,second]);
    assert.deepEqual((await get('/api/personal/phones',b)).items.map(x=>x.id),[third]);
    assert.deepEqual(await get('/api/personal/context?workspace='+ac.scope,b),bc);
    assert.equal((await call('/api/personal/phones/'+second+'/albums',a)).status,200);
    assert.equal((await call('/api/personal/phones/'+second+'/albums',b)).status,404);
    assert.equal((await call('/api/phones',b,'POST',{name:'Must not create'})).status,403);
    readerEnabled=false;
    assert.equal((await call('/api/personal/phones',b)).status,401);
    assert.equal((await call('/api/personal/phones',a)).status,200);
    witness={a,b,ownerIds:[first,second],readerIds:[third],ownerScope:ac.scope,readerScope:bc.scope};
  }finally{app.closeAllConnections();await new Promise(r=>app.close(r));await store.close();}
  // Distinct restart/readback witness, not a Docker switch or paired-image
  // rollback. Preserve the committed data, never re-import a prior snapshot.
  const snapshot=async name=>{
    const dir=join(root,name);mkdirSync(dir,{mode:0o700});
    const c=new pg.Client({host,port:5432,database:'velour',user:'velour_fixture',connectionTimeoutMillis:5000});
    await c.connect();
    try{return (await backupPostgres({client:c,mediaRoot,backupRoot:dir,
      confirm:'velour-offline-maintenance'})).output;}finally{await c.end();}
  };
  const observed=()=>{
    const r=cli();assert.ifError(r.error);assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  const beforeReopen=await snapshot('postwrite-before-reopen');
  const postwritePlan=observed();
  const reopened=await openPostgresRuntime({env:prod,dataDir});
  let nextOrigin;
  const next=createApp({store:reopened,botId:'12345678',roleFor,
    origin:()=>nextOrigin,verifyData:()=>{throw Error('Readback must not create sessions');},
    healthCheck:reopened.healthCheck});
  next.listen(0,'127.0.0.1');await once(next,'listening');
  nextOrigin='http://127.0.0.1:'+next.address().port;
  try{
    assert.equal(await reopened.healthCheck(),true);
    const call=(path,cookie)=>fetch(nextOrigin+path,{headers:cookie?{Cookie:cookie}:{},
      signal:AbortSignal.timeout(10000)});
    const read=async(path,cookie)=>{const r=await call(path,cookie);assert.equal(r.status,200);return r.json();};
    assert.equal((await call('/api/personal/phones')).status,401);
    assert.equal((await call('/api/personal/phones',witness.b)).status,401);
    assert.deepEqual((await read('/api/personal/phones',witness.a)).items.map(x=>x.id),witness.ownerIds);
    assert.equal((await read('/api/personal/context',witness.a)).scope,witness.ownerScope);
    readerEnabled=true;
    assert.deepEqual((await read('/api/personal/phones',witness.b)).items.map(x=>x.id),witness.readerIds);
    assert.equal((await read('/api/personal/context',witness.b)).scope,witness.readerScope);
    assert.equal((await call('/api/personal/phones/'+witness.ownerIds[1]+'/albums',witness.b)).status,404);
    readerEnabled=false;
    assert.equal((await call('/api/personal/phones',witness.b)).status,401);
  }finally{next.closeAllConnections();await new Promise(r=>next.close(r));await reopened.close();}
  const afterReopen=await snapshot('postwrite-after-reopen');
  await verifyRestoredBundle(beforeReopen,afterReopen);
  assert.deepEqual(observed(),postwritePlan);
  console.log('POSTWRITE_RUNTIME_REOPEN_EXACT_READBACK_PASS');
});
