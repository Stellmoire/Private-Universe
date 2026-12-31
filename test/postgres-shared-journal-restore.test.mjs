// Independent empty-cluster restore of the actual populated admission fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,mkdirSync,lstatSync,realpathSync} from 'node:fs';
import {join,dirname,basename} from 'node:path';
import pg from 'pg';
import {serialRoot} from './postgres-serial-restore.mjs';
import {importMigrationBundle} from '../server/postgres-import.mjs';
import {backupPostgres} from '../server/postgres-maintenance.mjs';
import {verifyRestoredBundle} from './postgres-restore-acceptance.mjs';
import {decodeSharedTurnRecord,sharedTurnJournalName} from '../server/shared-ai-turn-journal.mjs';
import {runVersionedMigration} from '../server/postgres-migration-executor.mjs';
import {openPostgresRepository} from '../server/postgres-repository.mjs';
import {inspectPostgresRuntime} from '../server/postgres-runtime.mjs';

test('independent restore retains populated shared consent journal, hold and revoked scope',{
  skip:process.env.VELOUR_SERIAL_RESTORE_PHASE!=='admission-restore'
},async()=>{
  const root=serialRoot(),host=process.env.PGHOST;
  assert(host&&realpathSync(host)===host&&basename(host)==='socket'&&/^vu-pg\.[A-Za-z0-9]+$/.test(basename(dirname(host))));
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
  assert.equal(manifest.format,3);
  assert.equal(manifest.workspaces.length,2);
  const mediaRoot=join(root,'media'),backupRoot=join(root,'reexport');
  for(const path of [mediaRoot,backupRoot])mkdirSync(path,{mode:0o700});
  const client=new pg.Client({host,port:5432,database:'velour',user:'velour_fixture',connectionTimeoutMillis:5000});
  await client.connect();
  let total=0;
  try{
    const {rows:[identity]}=await client.query("SELECT current_database() AS db,current_user AS role,current_setting('listen_addresses') AS listen,inet_server_addr() AS addr");
    assert.deepEqual(identity,{db:'velour',role:'velour_fixture',listen:'',addr:null});
    const result=await importMigrationBundle({bundleRoot,mediaRoot,client,confirm:'empty-dedicated-velour'});
    assert.deepEqual(result,{workspaces:2,...manifest.totals});
    const reexport=await backupPostgres({client,mediaRoot,backupRoot,confirm:'velour-offline-maintenance'});
    await verifyRestoredBundle(bundleRoot,reexport.output);
    for(const w of manifest.workspaces){
      assert.match(w.key,/^[a-f0-9]{64}$/);
      const schema='"vu_p_'+w.key.slice(0,52)+'"';
      const {rows}=await client.query('SELECT reservation_id,record,record_sha FROM '+schema+'.'+sharedTurnJournalName);
      total+=rows.length;
      for(const row of rows){
        const record=decodeSharedTurnRecord({scope:w.key,reservationId:row.reservation_id,encoded:row.record,recordSha256:row.record_sha});
        assert.equal(record.ceilingMicros,20);
        const {rows:[budget]}=await client.query('SELECT status,ceiling_micros FROM '+schema+'.ai_budget_requests WHERE request_id=$1',[row.reservation_id]);
        assert.deepEqual(budget,{status:'uncertain',ceiling_micros:'20'});
        const {rows:[dialogue]}=await client.query('SELECT state,revision FROM '+schema+'.ai_dialogue_sessions WHERE session_id=$1',[record.evidence.binding.sessionId]);
        assert.equal(dialogue.state,null);assert.equal(dialogue.revision,'2');
      }
    }
    assert.equal(total,1,'Must restore exactly one real journal row');
    const offline={pool:{connect:async()=>({query:client.query.bind(client),release(){}})},confirm:'velour-offline-maintenance'};
    const check=await runVersionedMigration(offline);
    const history=JSON.parse(readFileSync(join(bundleRoot,'migration-history.json'),'utf8'));
    assert.equal(check.plan.decision,'no-op');
    assert.deepEqual(check.ledger,history.ledger);assert.deepEqual(check.attestation,history.attestation);
    const noOp=await runVersionedMigration({...offline,mode:'apply',expectedStateSha256:check.expectedStateSha256});
    assert.equal(noOp.applied,0);assert.deepEqual(noOp.ledger,check.ledger);
  }finally{await client.end();}
  const pool=new pg.Pool({host,port:5432,database:'velour',user:'velour_fixture',max:2});
  try{
    assert.equal((await inspectPostgresRuntime(pool)).workspaces,2);
    const repo=openPostgresRepository({pool,mediaRoot});
    assert.deepEqual(await repo.sharedAiBudget({limitMicros:25}).status(),
      {currency:'USD',spentMicros:0,heldMicros:20,usedMicros:20,outstanding:1,requests:1,limitMicros:25});
    const policy=await repo.aiAccessPolicy({authorize:()=>true}).current();
    assert.deepEqual(policy.policy.users,[]);
    const extra=await repo.personalFor('9090909');
    const {rows:[r]}=await pool.query('SELECT to_regclass($1)::text AS name',['vu_p_'+extra.key.slice(0,52)+'.'+sharedTurnJournalName]);
    assert.ok(r.name);assert.equal((await inspectPostgresRuntime(pool)).workspaces,3);
    assert.equal((await repo.sharedAiBudget({limitMicros:25}).status()).heldMicros,20);
  }finally{await pool.end();}
});
