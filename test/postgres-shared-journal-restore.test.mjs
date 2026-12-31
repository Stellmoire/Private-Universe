// Independent empty-cluster restore of the actual populated admission fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,mkdirSync,lstatSync,realpathSync} from 'node:fs';
import {join,dirname,basename} from 'node:path';
import pg from 'pg';
import {serialRoot} from './postgres-serial-restore.mjs';
import {importMigrationBundle} from '../server/postgres-import.mjs';
import {backupPostgres,reconcilePostgresAIRequest} from '../server/postgres-maintenance.mjs';
import {createVLQuoteContract} from '../server/ai-vl-quote.mjs';
import {createHash} from 'node:crypto';
import {AUTHOR,READER} from './fixtures.mjs';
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
  let total=0,original=null;
  const sha=s=>createHash('sha256').update(s).digest('hex');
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
        assert.equal(record.ceilingMicros,20);original={record,scope:w.key,journalSha256:row.record_sha};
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
    const rec={client,confirm:'velour-offline-maintenance',workspaceKey:original.scope,
      requestId:original.record.reservationId,profileId:original.record.audience.profileId,currency:'USD',
      actualMicros:5,evidenceSha:sha('synthetic first verified charge'),
      sharedEvidence:{journalSha256:original.journalSha256,outcome:'verified-charge'}};
    await assert.rejects(reconcilePostgresAIRequest({...rec,sharedEvidence:null}),/Explicit shared journal/);
    assert.deepEqual(await reconcilePostgresAIRequest(rec),{reconciled:true,replayed:false,dialogue:'deleted',dispatchAllowed:false});
    assert.deepEqual(await reconcilePostgresAIRequest(rec),{reconciled:true,replayed:true,dialogue:'deleted',dispatchAllowed:false});
    await assert.rejects(reconcilePostgresAIRequest({...rec,actualMicros:6}),/conflicting/);
    const {rows:[tombstone]}=await client.query('SELECT state,revision FROM "vu_p_'+original.scope.slice(0,52)+'".ai_dialogue_sessions WHERE session_id=$1',[original.record.evidence.binding.sessionId]);
    assert.deepEqual(tombstone,{state:null,revision:'2'});

  }finally{await client.end();}
  const pool=new pg.Pool({host,port:5432,database:'velour',user:'velour_fixture',max:2});
  let nextRecovery,secondSession,secondScope;
  try{
    assert.equal((await inspectPostgresRuntime(pool)).workspaces,2);
    const repo=openPostgresRepository({pool,mediaRoot});
    assert.deepEqual(await repo.sharedAiBudget({limitMicros:25}).status(),
      {currency:'USD',spentMicros:5,heldMicros:0,usedMicros:5,outstanding:0,requests:1,limitMicros:25});
    const policy=await repo.aiAccessPolicy({authorize:()=>true}).current();
    assert.deepEqual(policy.policy.users,[]);
    const extra=await repo.personalFor('9090909');
    const {rows:[r]}=await pool.query('SELECT to_regclass($1)::text AS name',['vu_p_'+extra.key.slice(0,52)+'.'+sharedTurnJournalName]);
    assert.ok(r.name);assert.equal((await inspectPostgresRuntime(pool)).workspaces,3);
    assert.equal((await repo.sharedAiBudget({limitMicros:25}).status()).heldMicros,0);
    // New explicitly authorized synthetic chat after the first offline
    // settlement: demonstrate successful recovery of a still-active attempt.
    const userId=[String(AUTHOR),String(READER)].find(id=>sha('velour-personal-v1:'+id)!==original.scope);
    assert.ok(userId);secondScope=sha('velour-personal-v1:'+userId);
    assert.notEqual(secondScope,original.scope);
    const b=original.record.evidence.binding,audience=original.record.audience;
    const target={kind:'canonical',workspaceKey:null,phoneId:b.phoneId,version:b.characterVersion,definitionSha256:b.definitionSha256};
    const owner=repo.aiAccessPolicy({authorize:()=>true});
    await owner.replace({expectedRevision:policy.revision,policy:{
      users:[{workspaceKey:secondScope,enabled:true,mode:'free',limitMicros:25}],
      grants:[{workspaceKey:secondScope,target,profileId:b.profileId,enabled:true}],
      tariffs:[{profileId:b.profileId,enabled:true,priceVL:3}]}});
    const guard=id=>id===userId,sessions=repo.aiSessions({userId,guard});
    const [item]=await sessions.catalog();
    const selection=Object.fromEntries(['kind','phoneId','version','definitionSha256','profileId','policyRevision'].map(k=>[k,item[k]]));
    const chat=await sessions.create(selection);
    secondSession=chat.sessionId;
    const turn={sessionId:chat.sessionId,expectedRevision:0,requestId:'second-fixture',text:'Neutral second synthetic turn',
      policyRevision:selection.policyRevision,definitionSha256:selection.definitionSha256,providerConsent:true};
    const prepared=await sessions.prepareTurnContext({turn,consentVersion:'shared-ai-dialogue-context-v1'});
    const quoteContract=createVLQuoteContract({signingKey:Buffer.alloc(32,12),now:()=>1800000000});
    const offer=quoteContract.issue({binding:prepared.binding,grant:prepared.grant,tariff:prepared.tariff});
    const consent={version:prepared.evidence.consentVersion,audience,evidenceSha256:prepared.evidenceSha256};
    const admission=repo.aiTurnAdmission({userId,guard,quoteContract,globalLimitMicros:25,ceilingMicros:20,providerAudience:audience});
    const receipt=await admission.reserve({turn,offer,consent});
    await admission.fenceReserved({turn,offer,consent,reservationId:receipt.reservationId,journalSha256:receipt.journalSha256});
    nextRecovery={confirm:'velour-offline-maintenance',workspaceKey:secondScope,requestId:receipt.reservationId,
      profileId:b.profileId,currency:'USD',actualMicros:21,evidenceSha:sha('synthetic second verified charge'),
      sharedEvidence:{journalSha256:receipt.journalSha256,outcome:'verified-charge'}};
    assert.equal((await repo.sharedAiBudget({limitMicros:25}).status()).heldMicros,20);

  }finally{await pool.end();}
  const final=new pg.Client({host,port:5432,database:'velour',user:'velour_fixture',connectionTimeoutMillis:5000});
  await final.connect();
  try{
    const recovery={...nextRecovery,client:final};
    await assert.rejects(reconcilePostgresAIRequest({...recovery,evidenceSha:sha('synthetic first verified charge')}),/already used/);
    assert.deepEqual(await reconcilePostgresAIRequest(recovery),{reconciled:true,replayed:false,dialogue:'failed',dispatchAllowed:false});
    assert.deepEqual(await reconcilePostgresAIRequest(recovery),{reconciled:true,replayed:true,dialogue:'failed',dispatchAllowed:false});
    const schema='"vu_p_'+secondScope.slice(0,52)+'"';
    const {rows:[r]}=await final.query('SELECT revision,state FROM '+schema+'.ai_dialogue_sessions WHERE session_id=$1',[secondSession]);
    const state=JSON.parse(r.state);
    assert.equal(r.revision,'2');assert.equal(state.pending,null);
    assert.equal(state.attempts.at(-1).status,'failed');assert.deepEqual(state.turns,[]);
    const {rows:charges}=await final.query('SELECT status,actual_micros FROM '+schema+'.ai_budget_requests ORDER BY actual_micros');
    assert.deepEqual(charges,[{status:'reconciled',actual_micros:'21'}]);
    const {rows:priorCharges}=await final.query('SELECT status,actual_micros FROM "vu_p_'+original.scope.slice(0,52)+'".ai_budget_requests');
    assert.deepEqual(priorCharges,[{status:'reconciled',actual_micros:'5'}]);
    const terminalRoot=join(root,'terminal');mkdirSync(terminalRoot,{mode:0o700});
    const finalBackup=await backupPostgres({client:final,mediaRoot,backupRoot:terminalRoot,confirm:'velour-offline-maintenance'});
    assert.equal(JSON.parse(readFileSync(join(finalBackup.output,'manifest.json'),'utf8')).format,3);
  }finally{await final.end();}
  const checkPool=new pg.Pool({host,port:5432,database:'velour',user:'velour_fixture',max:1});
  try{
    const repo=openPostgresRepository({pool:checkPool,mediaRoot});
    const budget=repo.sharedAiBudget({limitMicros:25});
    assert.deepEqual(await budget.status(),{currency:'USD',spentMicros:26,heldMicros:0,usedMicros:26,outstanding:0,requests:2,limitMicros:25});
    assert.equal(await budget.forWorkspace({workspaceKey:original.scope,limitMicros:25}).reserve({scopeId:original.scope,requestId:'over-cap',profileId:original.record.audience.profileId,ceilingMicros:1}),false);
  }finally{await checkPool.end();}
});
