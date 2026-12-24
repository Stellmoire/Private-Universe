import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {selectRuntimeBackend} from '../server/postgres-runtime.mjs';
import {createApp} from '../server/app.mjs';

const env={VELOUR_DB_BACKEND:'postgresql-rehearsal',NODE_ENV:'test',BIND_HOST:'127.0.0.1',
  VELOUR_REHEARSAL_CONFIRM:'isolated-local-fixture',PGDATABASE:'velour',PGUSER:'velour_fixture',
  PGHOST:'/synthetic/socket',VELOUR_MEDIA_ROOT:'/synthetic/media',MEDIA_STORAGE_MODE:'local'};
test('runtime defaults to SQLite and requires explicit production cutover',()=>{
  assert.equal(selectRuntimeBackend({}),'sqlite');
  assert.equal(selectRuntimeBackend({NODE_ENV:'production'}),'sqlite');
  assert.equal(selectRuntimeBackend(env),'postgresql-rehearsal');
  const prod={...env,VELOUR_DB_BACKEND:'postgresql',NODE_ENV:'production',
    VELOUR_CUTOVER_CONFIRM:'verified-dedicated-cutover',PGPASSWORD_FILE:'/synthetic/password',
    BIND_HOST:'0.0.0.0',MEDIA_STORAGE_MODE:'telegram-forum-mirror'};
  assert.equal(selectRuntimeBackend(prod),'postgresql');
  for(const patch of [{VELOUR_CUTOVER_CONFIRM:''},{PGPASSWORD_FILE:''},{PGPASSWORD:'ambient'},
    {NODE_ENV:'test'},{PGHOST:'localhost'},{PGDATABASE:'diamond'},{PGPASSFILE:'/ambient'}])
    assert.throws(()=>selectRuntimeBackend({...prod,...patch}));
  for(const patch of [
    {NODE_ENV:'production'},{BIND_HOST:'0.0.0.0'},{VELOUR_REHEARSAL_CONFIRM:''},
    {PGDATABASE:'other'},{PGHOST:'localhost'},{MEDIA_STORAGE_MODE:'telegram-forum-mirror'},
    {PGUSER:''},{PGPORT:'0'},{DATABASE_URL:'implicit'},{PGSERVICE:'implicit'},
    {VELOUR_DB_BACKEND:'postgresql'}
  ])assert.throws(()=>selectRuntimeBackend({...env,...patch}));
});
test('health endpoint reports readiness failure without revealing details',async t=>{
  let healthy=true;
  const server=createApp({store:{},botId:'12345678',roleFor:()=>null,origin:'https://example.invalid',
    healthCheck:async()=>healthy});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const url='http://127.0.0.1:'+server.address().port+'/healthz';
  let response=await fetch(url);assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true});
  healthy=false;response=await fetch(url);assert.equal(response.status,503);assert.deepEqual(await response.json(),{ok:false});
});
