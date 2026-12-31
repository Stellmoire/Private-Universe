// #278: isolated positive admission proof. Never use an existing database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync,lstatSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import pg from 'pg';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {createBackup} from '../server/backup.mjs';
import {exportMigrationBundle} from '../server/migration-bundle.mjs';
import {importMigrationBundle} from '../server/postgres-import.mjs';
import {openPostgresRepository} from '../server/postgres-repository.mjs';
import {createVLQuoteContract} from '../server/ai-vl-quote.mjs';
import {sharedTurnJournalName,decodeSharedTurnRecord} from '../server/shared-ai-turn-journal.mjs';
import {sharedTurnMigrationCandidate,verifySharedTurnMigrationCandidate,sharedTurnEpochName} from '../server/postgres-shared-turn-migration.mjs';
import {inspectVersionedSchemaInTransaction} from '../server/postgres-migration-attestation.mjs';
import {runVersionedMigration} from '../server/postgres-migration-executor.mjs';
import {verifyRestoredBundle} from './postgres-restore-acceptance.mjs';
import {inspectPostgresRuntime} from '../server/postgres-runtime.mjs';
import {backupPostgres,reconcilePostgresAIRequest} from '../server/postgres-maintenance.mjs';
import {createWaveSpeedSupervisedBilling,BILLING_ENDPOINT} from '../server/wavespeed-supervised-billing.mjs';
import {createWaveSpeedGPTProfile,WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';
import {createSharedAIRuntime} from '../server/shared-ai-runtime.mjs';

const sha=s=>createHash('sha256').update(s).digest('hex');
const choose=item=>Object.fromEntries(['kind','phoneId','version','definitionSha256','profileId','policyRevision'].map(k=>[k,item[k]]));
const audience={profileId:c.id,provider:c.provider,operation:'chat-completions',model:c.model};
const phase=process.env.VELOUR_PG_FIXTURE==='disposable'&&process.env.VELOUR_SERIAL_RESTORE_PHASE==='admission';

test('PostgreSQL shared AI admission: atomic commit, rollback, independent race and restart', {skip:!phase},async t=>{
  const host=process.env.PGHOST;
  assert.match(host,/\/vu-pg\.[A-Za-z0-9]+\/socket$/);
  assert.equal(realpathSync(host),host);
  assert.equal(process.env.PGDATABASE,'velour');
  assert.equal(process.env.PGUSER,'velour_fixture');
  for(const path of [dirname(host),host]){
    const stat=lstatSync(path);assert.ok(stat.isDirectory()&&stat.uid===process.getuid()&&(stat.mode&0o077)===0);
  }
  assert.ok(lstatSync(join(host,'.s.PGSQL.5432')).isSocket());
  const client=new pg.Client({connectionTimeoutMillis:5000});
  await client.connect();
  t.after(()=>client.end());
  const {rows:[db]}=await client.query("SELECT current_database() AS db,current_user AS role,current_setting('listen_addresses') AS listen,current_setting('server_version_num')::integer AS version,inet_server_addr() AS addr");
  assert.ok(db.db==='velour'&&db.role==='velour_fixture'&&db.listen===''&&db.addr===null&&db.version>=180000&&db.version<190000);
  assert.equal((await client.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'vu_%'")).rowCount,0,'Fixture must be new');

  const root=mkdtempSync(join(tmpdir(),'vu-admission-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const f=await makeFixture();
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  f.store.createPhone('Neutral canonical fixture');
  const snapshot=await createBackup(f.dir,join(root,'backup'));
  const dest=join(root,'bundles');mkdirSync(dest,{mode:0o700});
  const exported=exportMigrationBundle({snapshotDir:dirname(snapshot.file),bundleDir:dest});
  const mediaRoot=join(root,'media');mkdirSync(mediaRoot,{mode:0o700});
  await importMigrationBundle({bundleRoot:exported.output,mediaRoot,client,confirm:'empty-dedicated-velour'});
  const candidate=verifySharedTurnMigrationCandidate();
  assert.equal(candidate,sharedTurnMigrationCandidate);
  async function rollbackProbe(fn){
    await client.query('BEGIN');
    try{await fn();}finally{await client.query('ROLLBACK');}
  }
  async function installEpoch(){
    await client.query('SET LOCAL search_path TO vu_canonical, pg_catalog');
    await client.query(candidate.statements[0]);
  }
  async function installPersonal(key){
    assert.match(key,/^[a-f0-9]{64}$/);
    await client.query('SET LOCAL search_path TO "vu_p_'+key.slice(0,52)+'", pg_catalog');
    for(const sql of candidate.statements.slice(1))await client.query(sql);
  }
  const observe=async()=>{
    const {attestation}=await inspectVersionedSchemaInTransaction(client);
    const {rows:[n]}=await client.query('SELECT count(*)::int AS n FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL');
    return {...attestation,personalWorkspaces:n.n,writeAuthorized:false,deployAuthorized:false};
  };
  const old=async count=>{
    const v=await observe();
    assert.equal(v.schemaContractSha256,candidate.before);
    assert.equal(v.personalWorkspaces,count);
    assert.equal(v.writeAuthorized,false);assert.equal(v.deployAuthorized,false);
    return v;
  };
  const advanced=async count=>{
    const v=await observe();
    assert.equal(v.schemaContractSha256,candidate.after);
    assert.equal(v.personalWorkspaces,count);
    assert.equal(v.writeAuthorized,false);assert.equal(v.deployAuthorized,false);
    return v;
  };
  // Zero personal spaces must still have distinct old/new physical epochs.
  await rollbackProbe(async()=>{
    const before=await old(0);
    await installEpoch();
    const after=await advanced(0);
    assert.notEqual(after.evidenceSha256,before.evidenceSha256);
    const {ledgerPresent}=await inspectVersionedSchemaInTransaction(client);assert.equal(ledgerPresent,false);
    await client.query('SAVEPOINT epoch_empty');
    try{await assert.rejects(client.query('INSERT INTO vu_canonical.'+sharedTurnEpochName+'(epoch) VALUES(4)'),e=>e.code==='23514');}
    finally{await client.query('ROLLBACK TO SAVEPOINT epoch_empty');}
    await advanced(0);
  });
  await rollbackProbe(()=>old(0));

  const pools=new Set();
  function open(){
    const pool=new pg.Pool({max:1,connectionTimeoutMillis:5000});pools.add(pool);
    return {pool,repo:openPostgresRepository({pool,mediaRoot})};
  }
  async function close(pool){await pool.end();pools.delete(pool);}
  t.after(async()=>{for(const pool of pools)await pool.end();});
  const a=open(),b=open();
  const pidA=(await a.pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const pidB=(await b.pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  assert.notEqual(pidA,pidB);
  const userA=String(AUTHOR),userB=String(READER);
  const [scopeA,scopeB]=await Promise.all([a.repo.personalFor(userA),b.repo.personalFor(userB)]);
  assert.notEqual(scopeA.key,scopeB.key);
  const phone=await a.repo.createPhone('Shared admission fixture');
  const owner={role:'author',workspaceKey:null};
  await a.repo.characters.saveDraft(owner,phone,0,{identity:{name:'Synthetic character',adultStatus:'adult'},lore:{background:'Neutral fixture'}});
  const version=await a.repo.characters.approveDraft(owner,phone,1);
  const target={kind:'canonical',workspaceKey:null,phoneId:phone,version:version.version,definitionSha256:sha(JSON.stringify(version.definition))};
  const users=[scopeA,scopeB].map(x=>({workspaceKey:x.key,enabled:true,mode:'free',limitMicros:25}));
  const grants=users.map(x=>({workspaceKey:x.workspaceKey,target,profileId:c.id,enabled:true}));
  const control=a.repo.aiAccessPolicy({authorize:()=>true});
  const beforePolicy=await control.current();
  const policy=await control.replace({expectedRevision:beforePolicy.revision,policy:{users,grants,tariffs:[{profileId:c.id,enabled:true,priceVL:3}]}});
  const quoteContract=createVLQuoteContract({signingKey:Buffer.alloc(32,11),now:()=>1800000000});
  const opts={quoteContract,globalLimitMicros:25,ceilingMicros:20};
  const guardFor=user=>id=>id===user;
  async function setup(repo,userId){
    const guard=guardFor(userId),sessions=repo.aiSessions({userId,guard});
    const items=await sessions.catalog();assert.equal(items.length,1);assert.equal(items[0].priceVL,0);
    const selection=choose(items[0]),chat=await sessions.create(selection);
    const turn={sessionId:chat.sessionId,expectedRevision:0,requestId:'same-fixture-request',
      text:'Neutral synthetic greeting',policyRevision:selection.policyRevision,definitionSha256:selection.definitionSha256,providerConsent:true};
    const {binding,grant,tariff}=await sessions.prepareTurn(turn);
    const offer=quoteContract.issue({binding,grant,tariff});
    return {userId,guard,sessions,chat,turn,offer,admit:repo.aiTurnAdmission({...opts,userId,guard})};
  }
  const x=await setup(a.repo,userA),y=await setup(b.repo,userB);
  const global=a.repo.sharedAiBudget({limitMicros:25});
  const zero=await global.status();
  assert.deepEqual(zero,{currency:'USD',spentMicros:0,heldMicros:0,usedMicros:0,outstanding:0,requests:0,limitMicros:25});
  // Both independent authenticated PG pools compile only their scoped chat.
  // Read-only preparation never creates a hold, turn or dispatch authority.
  const contextInput=turn=>({turn,consentVersion:'shared-ai-dialogue-context-v1'});
  const [ctxA,ctxB]=await Promise.all([x.sessions.prepareTurnContext(contextInput(x.turn)),y.sessions.prepareTurnContext(contextInput(y.turn))]);
  assert.equal(ctxA.evidence.binding.workspaceKey,scopeA.key);assert.equal(ctxB.evidence.binding.workspaceKey,scopeB.key);
  assert.equal(ctxA.evidence.binding.characterWorkspaceKey,null);assert.equal(ctxB.evidence.binding.characterWorkspaceKey,null);
  assert.equal(ctxA.evidence.contextSha256,ctxB.evidence.contextSha256);
  assert.notEqual(ctxA.evidenceSha256,ctxB.evidenceSha256);
  assert.equal(ctxA.persisted,false);assert.equal(ctxB.dispatchAllowed,false);
  assert.equal(JSON.parse(ctxA.context.messages[1].content).latestMessage,x.turn.text);
  assert.ok(!JSON.stringify(ctxA.evidence).includes(x.turn.text));
  assert.deepEqual(await global.status(),zero);
  assert.equal((await x.sessions.read(x.chat.sessionId)).revision,0);
  await assert.rejects(y.sessions.prepareTurnContext(contextInput(x.turn)),e=>e.code==='not_found');

  await assert.rejects(y.admit.reserve({turn:x.turn,offer:x.offer}),e=>e.code==='not_found');
  // New prototype is fail-closed until explicit installation. No runtime
  // DDL/migration is exercised: install only in this disposable cluster.
  const consent=ctx=>({version:ctx.evidence.consentVersion,audience,evidenceSha256:ctx.evidenceSha256});
  const input=(party,ctx)=>({turn:party.turn,offer:party.offer,consent:consent(ctx)});
  const ctxs=[ctxA,ctxB],parties=[x,y],scopes=[scopeA.key,scopeB.key],repos=[a.repo,b.repo];
  const admits=parties.map((p,i)=>repos[i].aiTurnAdmission({...opts,userId:p.userId,guard:p.guard,providerAudience:audience}));
  const inputs=parties.map((p,i)=>input(p,ctxs[i]));
  await assert.rejects(admits[0].reserve(inputs[0]),e=>e.code==='journal_unavailable');
  assert.deepEqual(await global.status(),zero);
  assert.equal((await x.sessions.read(x.chat.sessionId)).revision,0);
  await rollbackProbe(()=>old(2));
  const names=scopes.map(key=>'"vu_p_'+key.slice(0,52)+'"');
  const inventory=async()=>Promise.all(names.map(async name=>({
    ledger:(await client.query('SELECT * FROM '+name+'.ai_budget_requests ORDER BY request_id')).rows,
    dialogue:(await client.query('SELECT * FROM '+name+'.ai_dialogue_sessions ORDER BY session_id')).rows
  })));
  // A marker alone, partial personal installation, or complete personal
  // installation without the marker must never be treated as an epoch.
  await rollbackProbe(async()=>{
    await installEpoch();
    await assert.rejects(observe(),/Unknown or mixed/);
    await installPersonal(scopes[0]);
    await assert.rejects(observe(),/Unknown or mixed/);
  });
  await rollbackProbe(async()=>{
    // Preserve a nonempty historical ledger and a real existing chat during
    // the proposed DDL. This row exists only in this rolled-back fixture.
    await client.query('INSERT INTO '+names[0]+".ai_budget_requests(request_id,profile_id,currency,ceiling_micros,status) VALUES('legacy-fixture','fixture','USD',1,'released')");
    const saved=await inventory();
    for(const key of scopes)await installPersonal(key);
    await assert.rejects(observe(),/Unknown or mixed/);
    await installEpoch();
    await advanced(2);
    assert.deepEqual(await inventory(),saved);
    // Exact catalog fingerprints reject unrelated structural drift.
    await client.query('CREATE INDEX fixture_candidate_drift ON '+names[0]+'.ai_shared_turn_evidence(record_sha)');
    await assert.rejects(observe(),/Unknown or mixed/);
  });
  await rollbackProbe(()=>old(2));
  const saved=await inventory();
  await close(a.pool);await close(b.pool);
  const offline={pool:{connect:async()=>({query:client.query.bind(client),release(){}})},confirm:'velour-offline-maintenance'};
  const beforeMigration=await runVersionedMigration(offline);
  assert.equal(beforeMigration.plan.decision,'reconciliation-required');
  const applied=await runVersionedMigration({...offline,mode:'advance',expectedStateSha256:beforeMigration.expectedStateSha256});
  assert.equal(applied.applied,1);assert.equal(applied.reconciled,3);
  assert.equal(applied.plan.decision,'no-op');
  assert.deepEqual(await inventory(),saved);
  await rollbackProbe(()=>advanced(2));
  // Existing authenticated repositories must reconnect against the new epoch.
  const a2=open(),b2=open();
  x.sessions=a2.repo.aiSessions({userId:userA,guard:x.guard});
  y.sessions=b2.repo.aiSessions({userId:userB,guard:y.guard});
  admits[0]=a2.repo.aiTurnAdmission({...opts,userId:userA,guard:x.guard,providerAudience:audience});
  admits[1]=b2.repo.aiTurnAdmission({...opts,userId:userB,guard:y.guard,providerAudience:audience});
  const newGlobal=a2.repo.sharedAiBudget({limitMicros:25});
  assert.deepEqual(await newGlobal.status(),zero);
  assert.equal((await inspectPostgresRuntime(a2.pool)).workspaces,2);
  const rows=async i=>(await client.query('SELECT reservation_id,record,record_sha FROM "vu_p_'+scopes[i].slice(0,52)+'".'+sharedTurnJournalName+' ORDER BY reservation_id')).rows;
  assert.deepEqual(await rows(0),[]);assert.deepEqual(await rows(1),[]);
  await assert.rejects(admits[0].reserve({turn:x.turn,offer:x.offer}),e=>e.code==='invalid_request');
  await assert.rejects(admits[0].reserve({...inputs[0],consent:{...inputs[0].consent,evidenceSha256:ctxB.evidenceSha256}}),e=>e.code==='invalid_consent');
  await assert.rejects(admits[0].reserve({...inputs[0],consent:{...inputs[0].consent,audience:{...audience,model:'other'}}}),e=>e.code==='invalid_consent');
  await assert.rejects(admits[0].reserve({...inputs[0],offer:{...x.offer,signature:'0'.repeat(64)}}),e=>e.code==='quote_unavailable');
  await assert.rejects(admits[1].reserve(inputs[0]),e=>e.code==='not_found');
  assert.deepEqual(await newGlobal.status(),zero);
  assert.deepEqual(await rows(0),[]);assert.deepEqual(await rows(1),[]);

  const reservationId=sha(JSON.stringify(['velour-shared-reservation-v1',scopeA.key,x.chat.sessionId,x.turn.requestId]));
  let observedAllWrites=false;
  const rollback=a2.repo.aiTurnAdmission({...opts,userId:userA,providerAudience:audience,async guard(id,q){
    if(id!==userA)return false;
    if(q&&(await q.one('SELECT revision FROM ai_dialogue_sessions WHERE session_id=$1',x.chat.sessionId))?.revision===1){
      const hold=await q.one('SELECT status,ceiling_micros FROM ai_budget_requests WHERE request_id=$1',reservationId);
      assert.deepEqual(hold,{status:'pending',ceiling_micros:20});
      const journal=await q.one('SELECT record,record_sha FROM ai_shared_turn_evidence WHERE reservation_id=$1',reservationId);
      assert.equal(JSON.parse(journal.record).evidenceSha256,ctxA.evidenceSha256);
      assert.equal(journal.record_sha,sha('velour-shared-ai-journal-v1\0'+journal.record));
      observedAllWrites=true;return false;
    }
    return true;
  }});
  await assert.rejects(rollback.reserve(inputs[0]),e=>e.code==='forbidden');
  assert.equal(observedAllWrites,true,'Guard must observe all three uncommitted writes');
  assert.deepEqual(await rows(0),[]);assert.deepEqual(await rows(1),[]);
  assert.deepEqual(await newGlobal.status(),zero);
  assert.equal((await x.sessions.read(x.chat.sessionId)).revision,0);

  const raced=await Promise.allSettled(admits.map((admit,i)=>admit.reserve(inputs[i])));
  assert.equal(raced.filter(r=>r.status==='fulfilled').length,1);
  const won=raced[0].status==='fulfilled'?0:1,lost=1-won;
  assert.equal(raced[lost].reason.code,'budget_unavailable');
  const receipt=raced[won].value;
  assert.equal(receipt.dispatchAllowed,false);assert.equal(receipt.recoveryRequired,true);
  assert.equal(receipt.revision,1);assert.equal(receipt.ceilingMicros,20);
  const winner=parties[won],loser=parties[lost];
  assert.equal(receipt.reservationId,sha(JSON.stringify(['velour-shared-reservation-v1',scopes[won],winner.chat.sessionId,winner.turn.requestId])));
  const held=await newGlobal.status();
  assert.deepEqual(held,{...zero,heldMicros:20,usedMicros:20,outstanding:1,requests:1});
  assert.equal((await winner.sessions.read(winner.chat.sessionId)).revision,1);
  assert.equal((await loser.sessions.read(loser.chat.sessionId)).revision,0);
  const [savedEvidence]=await rows(won);
  const record=JSON.parse(savedEvidence.record);
  assert.equal(savedEvidence.reservation_id,receipt.reservationId);
  assert.equal(savedEvidence.record_sha,receipt.journalSha256);
  assert.equal(receipt.journalSha256,sha('velour-shared-ai-journal-v1\0'+savedEvidence.record));
  assert.equal(record.evidenceSha256,ctxs[won].evidenceSha256);
  assert.deepEqual(record.audience,audience);
  assert.equal(record.quoteSha256,sha('velour-shared-ai-verified-quote-v1\0'+JSON.stringify({quote:winner.offer.quote,signature:winner.offer.signature})));
  assert.equal(record.ceilingMicros,20);
  assert.ok(!savedEvidence.record.includes(winner.turn.text));
  assert.ok(!savedEvidence.record.includes(winner.offer.signature));
  assert.deepEqual(await rows(lost),[]);
  const decodeInput={scope:scopes[won],reservationId:receipt.reservationId,encoded:savedEvidence.record,recordSha256:savedEvidence.record_sha};
  assert.deepEqual(decodeSharedTurnRecord(decodeInput),record);
  assert.throws(()=>decodeSharedTurnRecord({...decodeInput,scope:scopes[lost]}),e=>e.code==='invalid_consent');
  assert.throws(()=>decodeSharedTurnRecord({...decodeInput,recordSha256:'0'.repeat(64)}),e=>e.code==='invalid_consent');
  // Even a freshly recomputed digest cannot authorize an unknown field,
  // noncanonical encoding or a different consent/target binding.
  for(const forged of [{...record,prompt:'Synthetic unexpected field'},
    {...record,audience:{...audience,profileId:'wrong'}},
    {...record,evidence:{...record.evidence,compilerVersion:99}},
    {...record,evidence:{...record.evidence,contextBytes:24001}}]){
    const encoded=JSON.stringify(forged);
    assert.throws(()=>decodeSharedTurnRecord({...decodeInput,encoded,recordSha256:sha('velour-shared-ai-journal-v1\0'+encoded)}),e=>e.code==='invalid_consent');
  }
  const fenceInput={...inputs[won],reservationId:receipt.reservationId,journalSha256:receipt.journalSha256};
  const fenceA=a2.repo.aiTurnAdmission({...opts,userId:winner.userId,guard:winner.guard,providerAudience:audience});
  const fenceB=b2.repo.aiTurnAdmission({...opts,userId:winner.userId,guard:winner.guard,providerAudience:audience});
  const foreign=a2.repo.aiTurnAdmission({...opts,userId:loser.userId,guard:loser.guard,providerAudience:audience});
  const budgetRow=async()=> (await client.query('SELECT status,ceiling_micros FROM '+names[won]+'.ai_budget_requests WHERE request_id=$1',[receipt.reservationId])).rows[0];
  const pending={status:'pending',ceiling_micros:'20'};
  for(const [input,code] of [
    [{...fenceInput,turn:{...fenceInput.turn,text:'Changed payload'}},'conflict'],
    [{...fenceInput,journalSha256:'0'.repeat(64)},'invalid_consent'],
    [{...fenceInput,consent:{...fenceInput.consent,evidenceSha256:ctxs[lost].evidenceSha256}},'invalid_consent'],
    [{...fenceInput,offer:{...fenceInput.offer,signature:'0'.repeat(64)}},'quote_unavailable'],
    [{...fenceInput,turn:{...fenceInput.turn,providerConsent:false}},'invalid_request']
  ]){
    await assert.rejects(fenceA.fenceReserved(input),e=>e.code===code);
    assert.deepEqual(await budgetRow(),pending);
  }
  await assert.rejects(foreign.fenceReserved(fenceInput),e=>e.code==='not_found');
  const expired=createVLQuoteContract({signingKey:Buffer.alloc(32,11),now:()=>1800001000});
  await assert.rejects(a2.repo.aiTurnAdmission({...opts,quoteContract:expired,userId:winner.userId,guard:winner.guard,providerAudience:audience}).fenceReserved(fenceInput),e=>e.code==='quote_unavailable');
  const reduced=a2.repo.aiTurnAdmission({...opts,ceilingMicros:19,userId:winner.userId,guard:winner.guard,providerAudience:audience});
  await assert.rejects(reduced.fenceReserved(fenceInput),e=>e.code==='invalid_consent');
  let seenFence=false;
  const denyCommit=a2.repo.aiTurnAdmission({...opts,userId:winner.userId,providerAudience:audience,async guard(id,q){
    if(id!==winner.userId)return false;
    if(q&&(await q.one('SELECT status FROM ai_budget_requests WHERE request_id=$1',receipt.reservationId))?.status==='uncertain'){
      seenFence=true;return false;
    }
    return true;
  }});
  await assert.rejects(denyCommit.fenceReserved(fenceInput),e=>e.code==='forbidden');
  assert.equal(seenFence,true);assert.deepEqual(await budgetRow(),pending);
  assert.deepEqual(await newGlobal.status(),held);
  const prepared=await fenceA.prepareReservedExecution(fenceInput);
  const accountingInput={reservationId:receipt.reservationId,journalSha256:receipt.journalSha256};
  const readReservation=()=>fenceA.readReservedAccounting(accountingInput);
  assert.deepEqual(await readReservation(),{scope:scopes[won],...accountingInput,status:'pending',ceilingMicros:20,profileId:c.id});
  await assert.rejects(foreign.readReservedAccounting(accountingInput),e=>e.code==='journal_unavailable');
  const keyUuid='b'.repeat(32),ts=new Date(1800000000*1000).toISOString();
  const invoices=[],events=[];let posts=0,fenced;
  const fetchImpl=async(url,init)=>{
    assert.equal(init.redirect,'error');
    if(url===BILLING_ENDPOINT){
      events.push('billing');
      assert.equal(JSON.parse(init.body).access_key_uuid,keyUuid);
      return new Response(JSON.stringify({code:200,data:{page:1,has_more:false,items:invoices}}),
        {headers:{'Content-Type':'application/json'}});
    }
    assert.equal(url,c.endpoint);posts++;events.push('dispatch');
    assert.deepEqual(JSON.parse(init.body).messages,prepared.messages);
    assert.deepEqual(await budgetRow(),{...pending,status:'uncertain'});
    invoices.push({uuid:'fixture-debit',access_key_uuid:keyUuid,billing_type:'deduct',price:0.000017,created_at:ts,
      consumption:{service:'llm-server',type:'llm',model_name:c.model,request_id:'fixture-response',
        input_tokens:28,output_tokens:5,total_tokens:33,timestamp:ts}});
    return new Response(JSON.stringify({id:'fixture-response',model:'gpt-6-luna',
      choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Synthetic reply'}}],
      usage:{prompt_tokens:28,completion_tokens:5,total_tokens:33}}),{headers:{'Content-Type':'application/json'}});
  };
  const makeBilling=()=>createWaveSpeedSupervisedBilling({config:{keyUuid,since:1799999940,baselineMicros:0,acceptExternalRisk:true},
    limitMicros:25,apiKey:'fixture-test-value-not-a-key',now:()=>1800000000,
    readBudgetStatus:()=>newGlobal.status(),fetchImpl});
  const firstBilling=makeBilling(),secondBilling=makeBilling();
  const bind=(billing,admit)=>billing.bindShared({scope:prepared.scope,reservationId:prepared.reservationId,
    journalSha256:prepared.journalSha256,encoded:prepared.encoded,readReservation:()=>admit.readReservedAccounting(accountingInput),
    fence:async()=>{const r=await admit.fenceReserved(fenceInput);fenced=r;events.push('fence');return r;}});
  const first=bind(firstBilling,fenceA),second=bind(secondBilling,fenceB);
  const profile=bound=>createWaveSpeedGPTProfile({enabled:true,id:c.id,model:c.model,provider:c.provider,
    providerLabel:c.providerLabel,apiKey:'fixture-test-value-not-a-key',contextTokens:32768,outputTokens:1024,
    inputMicrosPerMillion:480000,outputMicrosPerMillion:1000000,countInput:()=>28,fetchImpl,sharedBilling:bound});
  const run=async(bound,messages=prepared.messages)=>{
    const chunks=[];
    for await(const part of profile(bound).stream({model:c.model,messages,maxOutputTokens:1024,
      recheckBeforeProvider:async()=>true,signal:AbortSignal.timeout(10000)}))chunks.push(part);
    return chunks;
  };
  const mismatched=bind(makeBilling(),fenceA);
  await assert.rejects(run(mismatched,[prepared.messages[0],{role:'user',content:'wrong context'}]),e=>e.code==='usage_unverified');
  assert.equal(posts,0);assert.deepEqual(await budgetRow(),pending);
  const attempts=await Promise.allSettled([run(first),run(second)]);
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(posts,1);
  const verified=attempts[0].status==='fulfilled'?first:second;
  const [delta,usage]=attempts.find(x=>x.status==='fulfilled').value;
  assert.deepEqual(delta,{type:'delta',text:'Synthetic reply'});
  assert.equal(usage.chargedMicros,17);
  assert.ok(events.indexOf('billing')<events.indexOf('fence')&&events.indexOf('fence')<events.indexOf('dispatch'));
  const proof=verified.takeVerifiedReceipt();
  assert.equal(proof.reservationId,receipt.reservationId);assert.equal(proof.journalSha256,receipt.journalSha256);
  assert.equal(proof.scope,scopes[won]);assert.equal(proof.actualMicros,17);
  assert.equal(proof.debitSha256,sha('velour-wavespeed-debit-v1\0'+JSON.stringify([keyUuid,'fixture-debit'])));
  assert.match(proof.evidenceSha256,/^[a-f0-9]{64}$/);assert.ok(!JSON.stringify(proof).includes('fixture-response'));
  assert.throws(()=>verified.takeVerifiedReceipt(),e=>e.code==='usage_unverified');
  await assert.rejects(run(verified),e=>e.code==='usage_unverified');
  assert.equal(posts,1);
  assert.deepEqual(fenced,{reservationId:receipt.reservationId,journalSha256:receipt.journalSha256,
    sessionId:receipt.sessionId,revision:1,requestId:receipt.requestId,status:'uncertain',dispatchAllowed:false,recoveryRequired:true});
  assert.deepEqual(await budgetRow(),{...pending,status:'uncertain'});
  assert.deepEqual(await newGlobal.status(),held);
  assert.deepEqual(await rows(won),[savedEvidence]);
  const recovery={client,confirm:'velour-offline-maintenance',workspaceKey:scopes[won],requestId:receipt.reservationId,
    profileId:audience.profileId,currency:'USD',actualMicros:17,evidenceSha:proof.debitSha256,
    sharedEvidence:{journalSha256:receipt.journalSha256,outcome:'verified-charge'}};
  await assert.rejects(reconcilePostgresAIRequest(recovery),/Stop all other/);
  await close(a2.pool);await close(b2.pool);
  await assert.rejects(reconcilePostgresAIRequest({...recovery,sharedEvidence:null}),/Explicit shared journal/);
  await assert.rejects(reconcilePostgresAIRequest({...recovery,sharedEvidence:{...recovery.sharedEvidence,journalSha256:'0'.repeat(64)}}),/Explicit shared journal/);
  await assert.rejects(reconcilePostgresAIRequest({...recovery,actualMicros:0}),/Explicit shared journal/);
  await assert.rejects(reconcilePostgresAIRequest({...recovery,workspaceKey:scopes[lost]}),/Explicit shared journal/);
  await assert.rejects(reconcilePostgresAIRequest({...recovery,profileId:'wrong'}),/audience mismatch/);
  // Inject a late failure after the actual dialogue CAS, before budget UPDATE.
  // The existing offline transaction must roll back both; no fake network IO.
  let sawDialogue=false;
  const fault={async query(sql,args){
    if(sql.startsWith("UPDATE ai_budget_requests SET status='reconciled'")){
      const {rows:[row]}=await client.query('SELECT revision,state FROM '+names[won]+'.ai_dialogue_sessions WHERE session_id=$1',[receipt.sessionId]);
      assert.equal(row.revision,'2');assert.equal(JSON.parse(row.state).attempts.at(-1).status,'failed');
      sawDialogue=true;throw Error('fixture late recovery failure');
    }
    return client.query(sql,args);
  }};
  await assert.rejects(reconcilePostgresAIRequest({...recovery,client:fault}),/fixture late recovery failure/);
  assert.equal(sawDialogue,true);assert.deepEqual(await budgetRow(),{...pending,status:'uncertain'});
  const {rows:[stillPending]}=await client.query('SELECT revision,state FROM '+names[won]+'.ai_dialogue_sessions WHERE session_id=$1',[receipt.sessionId]);
  assert.equal(stillPending.revision,'1');assert.equal(JSON.parse(stillPending.state).attempts.at(-1).status,'pending');

  const fresh=open(),freshGlobal=fresh.repo.sharedAiBudget({limitMicros:25});
  assert.deepEqual(await freshGlobal.status(),held);
  assert.deepEqual(await rows(won),[savedEvidence]);assert.deepEqual(await rows(lost),[]);
  for(const i of [0,1]){
    const party=parties[i],sessions=fresh.repo.aiSessions({userId:party.userId,guard:party.guard});
    const saved=await sessions.read(party.chat.sessionId);
    assert.equal(saved.revision,i===won?1:0);
    assert.equal((await sessions.list()).find(s=>s.sessionId===party.chat.sessionId).pending,i===won);
    await assert.rejects(sessions.read(parties[1-i].chat.sessionId),e=>e.code==='not_found');
    const local=await freshGlobal.forWorkspace({workspaceKey:scopes[i],limitMicros:25}).status();
    assert.equal(local.outstanding,i===won?1:0);assert.equal(local.requests,i===won?1:0);
    const admit=fresh.repo.aiTurnAdmission({...opts,userId:party.userId,guard:party.guard,providerAudience:audience});
    await assert.rejects(admit.reserve(inputs[i]),e=>e.code===(i===won?'pending':'budget_unavailable'));
  }
  const freshFence=fresh.repo.aiTurnAdmission({...opts,userId:winner.userId,guard:winner.guard,providerAudience:audience});
  await assert.rejects(freshFence.fenceReserved(fenceInput),e=>e.code==='execution_unavailable');
  const freshControl=fresh.repo.aiAccessPolicy({authorize:()=>true});
  await freshControl.replace({expectedRevision:policy.revision,policy:{users:[],grants:[],tariffs:[]}});
  const denied=fresh.repo.aiSessions({userId:loser.userId,guard:loser.guard});
  assert.deepEqual(await denied.catalog(),[]);
  await assert.rejects(denied.prepareTurn(loser.turn),/ai_target_forbidden/);
  await assert.rejects(freshFence.fenceReserved(fenceInput),/ai_target_forbidden/);
  assert.deepEqual(await freshGlobal.status(),held,'Revocation must not erase the existing hold');
  assert.equal((await fresh.repo.aiSessions({userId:winner.userId,guard:winner.guard}).read(winner.chat.sessionId)).revision,1);
  const winnerSessions=fresh.repo.aiSessions({userId:winner.userId,guard:winner.guard});
  await winnerSessions.remove({sessionId:winner.chat.sessionId,expectedRevision:1});
  await assert.rejects(freshFence.fenceReserved(fenceInput),e=>e.code==='not_found');
  assert.deepEqual(await rows(won),[savedEvidence]);
  assert.deepEqual(await freshGlobal.status(),held,'Deleting chat cannot erase hold or journal');
  await close(fresh.pool);
  const backupRoot=join(root,'candidate-native');mkdirSync(backupRoot,{mode:0o700});
  const backup=await backupPostgres({client,mediaRoot,backupRoot,confirm:'velour-offline-maintenance'});
  assert.deepEqual(await rows(won),[savedEvidence]);
  const check=await runVersionedMigration(offline);
  assert.equal(check.plan.decision,'no-op');
  assert.deepEqual(check.ledger,applied.ledger);
  const {readFileSync}=await import('node:fs');
  const manifest=JSON.parse(readFileSync(join(backup.output,'manifest.json'),'utf8'));
  assert.equal(manifest.format,3);
  const tableFile=join(backup.output,'personal',scopes[won],'tables',sharedTurnJournalName+'.jsonl');
  const line=JSON.parse(readFileSync(tableFile,'utf8'));
  assert.deepEqual(line.values,[savedEvidence.reservation_id,savedEvidence.record,savedEvidence.record_sha]);
  // Explicit independent admission-restore phase uses an empty separate cluster.
  if(process.env.VELOUR_SERIAL_RESTORE_ROOT){
    const {serialSourceRoot}=await import('./postgres-serial-restore.mjs');
    const {renameSync}=await import('node:fs');
    renameSync(backup.output,join(serialSourceRoot(),backup.output.split('/').at(-1)));
  }
  // Source snapshot above deliberately preserves uncertainty. Separately
  // prove verified-charge recovery on the now-deleted source dialogue;
  // the independent target must still restore the prior unresolved snapshot.
  assert.deepEqual(await reconcilePostgresAIRequest(recovery),
    {reconciled:true,replayed:false,dialogue:'deleted',dispatchAllowed:false});
  assert.deepEqual(await reconcilePostgresAIRequest(recovery),
    {reconciled:true,replayed:true,dialogue:'deleted',dispatchAllowed:false});
  const {rows:[closed]}=await client.query('SELECT status,actual_micros,evidence_sha FROM '+names[won]+'.ai_budget_requests WHERE request_id=$1',[receipt.reservationId]);
  assert.deepEqual(closed,{status:'reconciled',actual_micros:'17',evidence_sha:recovery.evidenceSha});

  // The earlier serial snapshot remains unresolved for independent recovery.
  // Exercise online terminal outcomes in this disposable source only.
  const online=open(),onlineBudget=online.repo.sharedAiBudget({limitMicros:120});
  const onlineControl=online.repo.aiAccessPolicy({authorize:()=>true});
  async function enable(){
    const current=await onlineControl.current();
    return onlineControl.replace({expectedRevision:current.revision,policy:{
      users:users.map(u=>({...u,limitMicros:120})),grants,tariffs:[{profileId:c.id,enabled:true,priceVL:3}]}});
  }
  for(const [index,mode] of ['success','revoked','deleted','auth-denied','output-denied'].entries()){
    await enable();
    const party=await setup(online.repo,parties[index%2].userId);
    const ownScope=scopes[index%2],ownName=names[index%2];
    let authenticated=true,calls=0;
    const guard=id=>authenticated&&id===party.userId;
    const admit=online.repo.aiTurnAdmission({...opts,globalLimitMicros:120,userId:party.userId,guard,
      providerAudience:audience,outputPolicy:()=>mode!=='output-denied'});
    const ctx=await party.sessions.prepareTurnContext(contextInput(party.turn));
    const input= {turn:party.turn,offer:party.offer,consent:consent(ctx)};
    const heldReceipt=await admit.reserve(input);
    const exact={reservationId:heldReceipt.reservationId,journalSha256:heldReceipt.journalSha256};
    const request={...input,...exact};
    const prepared=await admit.prepareReservedExecution(request);
    const responseId='terminal-response-'+index,debitId='terminal-debit-'+index;
    const answer='Neutral synthetic reply '+index;
    const transport=async(url,init)=>{
      assert.equal(init.redirect,'error');
      if(url===BILLING_ENDPOINT)return new Response(JSON.stringify({code:200,data:{page:1,has_more:false,items:invoices}}),
        {headers:{'Content-Type':'application/json'}});
      assert.equal(url,c.endpoint);calls++;
      assert.deepEqual(JSON.parse(init.body).messages,prepared.messages);
      if(mode==='revoked'){
        const current=await onlineControl.current();
        await onlineControl.replace({expectedRevision:current.revision,policy:{users:[],grants:[],tariffs:[]}});
      }
      if(mode==='deleted')await party.sessions.remove({sessionId:party.chat.sessionId,expectedRevision:1});
      if(mode==='auth-denied')authenticated=false;
      invoices.push({uuid:debitId,access_key_uuid:keyUuid,billing_type:'deduct',price:0.000017,created_at:ts,
        consumption:{service:'llm-server',type:'llm',model_name:c.model,request_id:responseId,
          input_tokens:28,output_tokens:5,total_tokens:33,timestamp:ts}});
      return new Response(JSON.stringify({id:responseId,model:'gpt-6-luna',
        choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:answer}}],
        usage:{prompt_tokens:28,completion_tokens:5,total_tokens:33}}),{headers:{'Content-Type':'application/json'}});
    };
    const shared=createWaveSpeedSupervisedBilling({config:{keyUuid,since:1799999940,baselineMicros:0,acceptExternalRisk:true},
      limitMicros:120,apiKey:'fixture-test-value-not-a-key',now:()=>1800000000,
      readBudgetStatus:()=>onlineBudget.status(),fetchImpl:transport}).bindShared({...exact,scope:ownScope,encoded:prepared.encoded,
      readReservation:()=>admit.readReservedAccounting(exact),fence:()=>admit.fenceReserved(request)});
    const provider=createWaveSpeedGPTProfile({enabled:true,id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,
      apiKey:'fixture-test-value-not-a-key',contextTokens:32768,outputTokens:1024,inputMicrosPerMillion:480000,
      outputMicrosPerMillion:1000000,countInput:()=>28,fetchImpl:transport,sharedBilling:shared});
    const chunks=[];
    for await(const part of provider.stream({model:c.model,messages:prepared.messages,maxOutputTokens:1024,
      recheckBeforeProvider:async()=>true,signal:AbortSignal.timeout(10000)}))chunks.push(part);
    assert.equal(calls,1);
    const verified=shared.takeVerifiedReceipt();
    assert.equal(verified.responseSha256,sha(answer));
    const terminal={proof:verified,userText:party.turn.text,assistantText:chunks[0].text};
    await assert.rejects(admit.settleVerified({...terminal,proof:{...verified}}),e=>e.code==='invalid_request');
    await assert.rejects(admit.settleVerified({...terminal,assistantText:'tampered'}),e=>e.code==='invalid_receipt');
    await assert.rejects(admit.settleVerified({...terminal,userText:'tampered'}),e=>e.code==='invalid_receipt');
    const foreignAdmit=online.repo.aiTurnAdmission({...opts,globalLimitMicros:120,
      userId:parties[1-index%2].userId,guard:()=>true,providerAudience:audience});
    await assert.rejects(foreignAdmit.settleVerified(terminal),e=>e.code==='invalid_receipt');
    const pendingRow=async()=> (await client.query('SELECT status,actual_micros,evidence_sha FROM '+ownName+'.ai_budget_requests WHERE request_id=$1',[exact.reservationId])).rows[0];
    assert.deepEqual(await pendingRow(),{status:'uncertain',actual_micros:null,evidence_sha:null});
    if(mode==='success'){
      // Real late DB failure after dialogue CAS, inside the same transaction.
      await client.query('CREATE FUNCTION '+ownName+".fixture_reject_terminal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture late terminal failure'; END; $$");
      await client.query('CREATE TRIGGER fixture_reject_terminal BEFORE UPDATE ON '+ownName+'.ai_budget_requests FOR EACH ROW EXECUTE FUNCTION '+ownName+'.fixture_reject_terminal()');
      try{
        await assert.rejects(admit.settleVerified(terminal),/fixture late terminal failure/);
        const pendingState=await party.sessions.read(party.chat.sessionId);
        assert.equal(pendingState.revision,1);assert.deepEqual(pendingState.turns,[]);
        assert.deepEqual(await pendingRow(),{status:'uncertain',actual_micros:null,evidence_sha:null});
      }finally{
        await client.query('DROP TRIGGER fixture_reject_terminal ON '+ownName+'.ai_budget_requests');
        await client.query('DROP FUNCTION '+ownName+'.fixture_reject_terminal()');
      }
    }
    const result=await admit.settleVerified(terminal);
    assert.equal(result.dialogue,mode==='success'?'completed':mode==='deleted'?'deleted':'failed');
    assert.equal(result.actualMicros,17);assert.equal(result.revision,2);
    assert.deepEqual(await pendingRow(),{status:'reconciled',actual_micros:'17',evidence_sha:verified.debitSha256});
    const {rows:[saved]}=await client.query('SELECT revision,state FROM '+ownName+'.ai_dialogue_sessions WHERE session_id=$1',[party.chat.sessionId]);
    assert.equal(saved.revision,'2');
    if(mode==='deleted')assert.equal(saved.state,null);
    else{
      const state=JSON.parse(saved.state);
      assert.equal(state.pending,null);assert.equal(state.attempts.at(-1).status,result.dialogue);
      assert.deepEqual(state.turns,mode==='success'?[{requestId:party.turn.requestId,user:party.turn.text,assistant:answer}]:[]);
    }
    await assert.rejects(admit.settleVerified(terminal),e=>e.code==='execution_unavailable');
    assert.equal(calls,1);
    const sum=await onlineBudget.status();
    assert.equal(sum.spentMicros,17*(index+2));assert.equal(sum.heldMicros,0);assert.equal(sum.outstanding,0);
  }
  // Exercise the new single server composition on independent real pools.
  // Synthetic allowance only; the fixed provider transport is injected.
  const secondRuntimePool=open(),runtimeCap=90000;
  async function enableRuntime(){
    const current=await onlineControl.current();
    return onlineControl.replace({expectedRevision:current.revision,policy:{
      users:users.map(u=>({...u,limitMicros:runtimeCap})),grants,tariffs:[{profileId:c.id,enabled:true,priceVL:3}]}});
  }
  await enableRuntime();
  const firstUser=await setup(online.repo,userA),secondUser=await setup(secondRuntimePool.repo,userB);
  async function runtimeInput(party){
    const ctx=await party.sessions.prepareTurnContext(contextInput(party.turn));
    return {turn:party.turn,offer:party.offer,consent:consent(ctx)};
  }
  const firstInput=await runtimeInput(firstUser),secondInput=await runtimeInput(secondUser);
  let mode='blocked',reviewAllowed=false,inputAllowed=true,runtimePosts=0,runtimeReads=0,reviews=0;
  let entered,release;
  const waiting=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
  const transport=async(url,init)=>{
    assert.equal(init.redirect,'error');
    if(url===BILLING_ENDPOINT){
      runtimeReads++;
      assert.equal(JSON.parse(init.body).access_key_uuid,keyUuid);
      return new Response(JSON.stringify({code:200,data:{page:1,has_more:false,items:invoices}}),
        {headers:{'Content-Type':'application/json'}});
    }
    assert.equal(url,c.endpoint);
    runtimePosts++;
    const responseId='composition-response-'+runtimePosts,debitId='composition-debit-'+runtimePosts;
    if(mode==='blocked'){entered();await gate;}
    if(mode==='revoked'){
      const current=await onlineControl.current();
      await onlineControl.replace({expectedRevision:current.revision,policy:{users:[],grants:[],tariffs:[]}});
    }
    if(mode==='lost')throw Error('synthetic transport loss with private diagnostic text');
    invoices.push({uuid:debitId,access_key_uuid:keyUuid,billing_type:'deduct',price:0.000017,created_at:ts,
      consumption:{service:'llm-server',type:'llm',model_name:c.model,request_id:responseId,
        input_tokens:28,output_tokens:5,total_tokens:33,timestamp:ts}});
    return new Response(JSON.stringify({id:responseId,model:'gpt-6-luna',
      choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Composition reply'}}],
      usage:{prompt_tokens:28,completion_tokens:5,total_tokens:33}}),{headers:{'Content-Type':'application/json'}});
  };
  let quoteClock=1800000000;
  const runtimeQuote=createVLQuoteContract({signingKey:Buffer.alloc(32,11),now:()=>quoteClock});
  const runtimeOptions={enabled:true,quoteContract:runtimeQuote,profile:{id:c.id,model:c.model,provider:c.provider,
    providerLabel:c.providerLabel,contextTokens:32768,outputTokens:1024,inputMicrosPerMillion:480000,outputMicrosPerMillion:1000000},
    supervisedBilling:{keyUuid,since:1799999940,baselineMicros:0,acceptExternalRisk:true},globalLimitMicros:runtimeCap,
    apiKey:'fixture-test-value-not-a-key',now:()=>1800000000,deadlineMs:10000,
    verifyEvidence:({plan})=>{
      reviews++;assert.equal(plan.ceilingMicros,16262);
      assert.equal(plan.requiredEvidence.includes('legacy-writer-disabled'),true);
      assert.equal(plan.requiredEvidence.includes('restore-reconciled'),true);
      assert.ok(!JSON.stringify(plan).includes('fixture-test-value-not-a-key'));
      assert.ok(!JSON.stringify(plan).includes(keyUuid));
      return reviewAllowed;
    },inputPolicy:()=>inputAllowed,outputPolicy:()=>true,fetchImpl:transport};
  assert.throws(()=>createSharedAIRuntime({...runtimeOptions,repository:online.repo,enabled:false}),e=>e.code==='disabled');
  assert.throws(()=>createSharedAIRuntime({...runtimeOptions,repository:online.repo,globalLimitMicros:1}),e=>e.code==='invalid_configuration');
  const runtimeA=createSharedAIRuntime({...runtimeOptions,repository:online.repo}).forPrincipal({userId:userA,guard:firstUser.guard});
  const runtimeB=createSharedAIRuntime({...runtimeOptions,repository:secondRuntimePool.repo}).forPrincipal({userId:userB,guard:secondUser.guard});
  const runtimeBudget=online.repo.sharedAiBudget({limitMicros:runtimeCap});
  const before=await runtimeBudget.status();
  assert.equal(before.spentMicros,102);assert.equal(before.outstanding,0);
  assert.equal(runtimePosts,0);assert.equal(runtimeReads,0);
  await assert.rejects(runtimeA.submit(firstInput),e=>e.code==='forbidden');
  reviewAllowed=true;inputAllowed=false;
  await assert.rejects(runtimeA.submit(firstInput),e=>e.code==='forbidden');
  inputAllowed=true;
  await assert.rejects(runtimeA.submit({...firstInput,model:'unreviewed'}),e=>e.code==='invalid_request');
  await assert.rejects(runtimeA.submit({...firstInput,consent:{...firstInput.consent,evidenceSha256:'0'.repeat(64)}}),e=>e.code==='invalid_consent');
  assert.deepEqual(await runtimeBudget.status(),before);assert.equal(runtimePosts,0);assert.equal(runtimeReads,0);
  const preview=({providerConsent,...turn})=>turn;
  const quoteA=await runtimeA.quote(preview(firstUser.turn));
  const quoteB=await runtimeB.quote(preview(secondUser.turn));
  assert.deepEqual(Object.keys(quoteA).sort(),['consent','currency','mode','offer','priceVL']);
  assert.deepEqual(Object.keys(quoteA.offer).sort(),['expiresAt','issuedAt','signature']);
  assert.equal(quoteA.currency,'VL');assert.equal(quoteA.priceVL,0);
  assert.notEqual(quoteA.offer.signature,quoteB.offer.signature);
  assert.notEqual(quoteA.consent.evidenceSha256,quoteB.consent.evidenceSha256);
  assert.ok(!JSON.stringify(quoteA).includes(scopes[0]));
  assert.ok(!JSON.stringify(quoteA).includes(firstUser.turn.text));
  assert.deepEqual(await runtimeBudget.status(),before);assert.equal(runtimeReads,0);
  const signed=(party,q)=>({turn:party.turn,offer:q.offer,consent:q.consent});
  const signedA=signed(firstUser,quoteA),signedB=signed(secondUser,quoteB);
  await assert.rejects(runtimeB.submitQuoted({...signedB,offer:quoteA.offer}),e=>e.code==='quote_unavailable');
  await assert.rejects(runtimeA.submitQuoted({...signedA,turn:{...signedA.turn,text:'Modified synthetic text'}}),e=>e.code==='invalid_consent');
  await assert.rejects(runtimeA.submitQuoted({...signedA,turn:{...signedA.turn,providerConsent:false}}),e=>e.code==='invalid_request');
  await assert.rejects(runtimeA.submitQuoted({...signedA,offer:{...signedA.offer,signature:'0'.repeat(64)}}),e=>e.code==='quote_unavailable');
  quoteClock=quoteA.offer.expiresAt;
  await assert.rejects(runtimeA.submitQuoted(signedA),e=>e.code==='quote_unavailable');
  quoteClock=1800000000;
  assert.deepEqual(await runtimeBudget.status(),before);assert.equal(runtimeReads,0);
  const firstResult=runtimeA.submitQuoted(signedA);
  // A failure before the synthetic POST must fail the test, not hang.
  await Promise.race([waiting,firstResult.then(()=>{throw Error('Runtime completed before dispatch gate');})]);
  try{
    assert.equal((await runtimeBudget.status()).heldMicros,16262);
    await assert.rejects(runtimeB.submitQuoted(signedB),e=>e.code==='budget_unavailable');
    assert.equal(runtimePosts,1);
  }finally{release();}
  const done=await firstResult;
  assert.deepEqual(done,{sessionId:firstUser.chat.sessionId,requestId:firstUser.turn.requestId,
    revision:2,status:'reconciled',dialogue:'completed'});
  assert.equal((await firstUser.sessions.read(firstUser.chat.sessionId)).turns[0].assistant,'Composition reply');
  assert.equal((await runtimeBudget.status()).spentMicros,119);
  await assert.rejects(runtimeA.submitQuoted(signedA),e=>['conflict','request_conflict'].includes(e.code));
  assert.equal(runtimePosts,1);
  mode='revoked';
  assert.deepEqual(await runtimeB.submitQuoted(signedB),{sessionId:secondUser.chat.sessionId,
    requestId:secondUser.turn.requestId,revision:2,status:'reconciled',dialogue:'failed'});
  assert.deepEqual((await secondUser.sessions.read(secondUser.chat.sessionId)).turns,[]);
  assert.equal((await runtimeBudget.status()).spentMicros,136);
  await enableRuntime();
  const lostParty=await setup(online.repo,userA),lostInput=await runtimeInput(lostParty);
  const lostSigned=signed(lostParty,await runtimeA.quote(preview(lostParty.turn)));
  mode='lost';
  assert.deepEqual(await runtimeA.submitQuoted(lostSigned),{sessionId:lostParty.chat.sessionId,
    requestId:lostParty.turn.requestId,status:'recovery_required'});
  assert.equal(runtimePosts,3);assert.ok(reviews>=8);
  assert.equal((await runtimeBudget.status()).heldMicros,16262);
  assert.equal((await runtimeBudget.status()).outstanding,1);
  assert.deepEqual((await lostParty.sessions.read(lostParty.chat.sessionId)).turns,[]);
  await assert.rejects(runtimeA.submitQuoted(lostSigned),e=>e.code==='pending');
  const blocked=await setup(secondRuntimePool.repo,userB);
  await assert.rejects(runtimeB.submitQuoted(signed(blocked,await runtimeB.quote(preview(blocked.turn)))),e=>e.code==='budget_unavailable');
  assert.equal(runtimePosts,3);
  await close(secondRuntimePool.pool);
  await close(online.pool);
});
