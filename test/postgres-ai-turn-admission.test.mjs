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

const sha=s=>createHash('sha256').update(s).digest('hex');
const choose=item=>Object.fromEntries(['kind','phoneId','version','definitionSha256','profileId','policyRevision'].map(k=>[k,item[k]]));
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
  const grants=users.map(x=>({workspaceKey:x.workspaceKey,target,profileId:'fixture',enabled:true}));
  const control=a.repo.aiAccessPolicy({authorize:()=>true});
  const beforePolicy=await control.current();
  const policy=await control.replace({expectedRevision:beforePolicy.revision,policy:{users,grants,tariffs:[{profileId:'fixture',enabled:true,priceVL:3}]}});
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
  const reservationId=sha(JSON.stringify(['velour-shared-reservation-v1',scopeA.key,x.chat.sessionId,x.turn.requestId]));
  let observedBothWrites=false;
  const rollback=a.repo.aiTurnAdmission({...opts,userId:userA,async guard(id,q){
    if(id!==userA)return false;
    if(q&&(await q.one('SELECT revision FROM ai_dialogue_sessions WHERE session_id=$1',x.chat.sessionId))?.revision===1){
      const hold=await q.one('SELECT status,ceiling_micros FROM ai_budget_requests WHERE request_id=$1',reservationId);
      assert.deepEqual(hold,{status:'pending',ceiling_micros:20});
      observedBothWrites=true;return false;
    }
    return true;
  }});
  await assert.rejects(rollback.reserve({turn:x.turn,offer:x.offer}),e=>e.code==='forbidden');
  assert.equal(observedBothWrites,true,'Guard must observe both uncommitted writes');
  assert.deepEqual(await global.status(),zero);
  assert.equal((await x.sessions.read(x.chat.sessionId)).revision,0);

  const raced=await Promise.allSettled([x,y].map(z=>z.admit.reserve({turn:z.turn,offer:z.offer})));
  assert.equal(raced.filter(r=>r.status==='fulfilled').length,1);
  const won=raced[0].status==='fulfilled'?0:1,lost=1-won;
  assert.equal(raced[lost].reason.code,'budget_unavailable');
  const receipt=raced[won].value;
  assert.equal(receipt.dispatchAllowed,false);assert.equal(receipt.recoveryRequired,true);
  assert.equal(receipt.revision,1);assert.equal(receipt.ceilingMicros,20);
  const parties=[x,y],scopes=[scopeA.key,scopeB.key],winner=parties[won],loser=parties[lost];
  assert.equal(receipt.reservationId,sha(JSON.stringify(['velour-shared-reservation-v1',scopes[won],winner.chat.sessionId,winner.turn.requestId])));
  const held=await global.status();
  assert.deepEqual(held,{...zero,heldMicros:20,usedMicros:20,outstanding:1,requests:1});
  assert.equal((await winner.sessions.read(winner.chat.sessionId)).revision,1);
  assert.equal((await loser.sessions.read(loser.chat.sessionId)).revision,0);
  await close(a.pool);await close(b.pool);

  const fresh=open(),freshGlobal=fresh.repo.sharedAiBudget({limitMicros:25});
  assert.deepEqual(await freshGlobal.status(),held);
  for(const i of [0,1]){
    const party=parties[i],sessions=fresh.repo.aiSessions({userId:party.userId,guard:party.guard});
    const saved=await sessions.read(party.chat.sessionId);
    assert.equal(saved.revision,i===won?1:0);
    assert.equal((await sessions.list()).find(s=>s.sessionId===party.chat.sessionId).pending,i===won);
    await assert.rejects(sessions.read(parties[1-i].chat.sessionId),e=>e.code==='not_found');
    const local=await freshGlobal.forWorkspace({workspaceKey:scopes[i],limitMicros:25}).status();
    assert.equal(local.outstanding,i===won?1:0);assert.equal(local.requests,i===won?1:0);
    const admit=fresh.repo.aiTurnAdmission({...opts,userId:party.userId,guard:party.guard});
    await assert.rejects(admit.reserve({turn:party.turn,offer:party.offer}),e=>e.code===(i===won?'pending':'budget_unavailable'));
  }
  const freshControl=fresh.repo.aiAccessPolicy({authorize:()=>true});
  await freshControl.replace({expectedRevision:policy.revision,policy:{users:[],grants:[],tariffs:[]}});
  const denied=fresh.repo.aiSessions({userId:loser.userId,guard:loser.guard});
  assert.deepEqual(await denied.catalog(),[]);
  await assert.rejects(denied.prepareTurn(loser.turn),/ai_target_forbidden/);
  assert.deepEqual(await freshGlobal.status(),held,'Revocation must not erase the existing hold');
  assert.equal((await fresh.repo.aiSessions({userId:winner.userId,guard:winner.guard}).read(winner.chat.sessionId)).revision,1);
  // No dispatch, release or cleanup of durable state: launcher destroys only
  // this isolated synthetic cluster when the test ends.
});
