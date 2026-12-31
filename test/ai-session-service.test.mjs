import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {normalizeCharacterDefinition} from '../server/character-core.mjs';
import {encodeAIPolicy} from '../server/ai-access-policy.mjs';
import {createVLQuoteContract} from '../server/ai-vl-quote.mjs';
import {createPostgresAITurnAdmission} from '../server/postgres-ai-turn-admission.mjs';
import {createPostgresAISessions} from '../server/postgres-ai-sessions.mjs';

const user='111111',other='222222';
const scope=id=>createHash('sha256').update('velour-personal-v1:'+id).digest('hex');
const a=scope(user),b=scope(other);
const definition=normalizeCharacterDefinition({identity:{name:'Synthetic fixture',adultStatus:'adult'}});
const sha=createHash('sha256').update(JSON.stringify(definition)).digest('hex');
const shared={kind:'canonical',workspaceKey:null,phoneId:7,version:1,definitionSha256:sha};
const own={...shared,kind:'personal',workspaceKey:a};
const grant=(workspaceKey,target)=>({workspaceKey,target,profileId:'fixture',enabled:true});
const policy={users:[{workspaceKey:a,enabled:true,mode:'paid',limitMicros:800},{workspaceKey:b,enabled:true,mode:'free',limitMicros:100}],
 tariffs:[{profileId:'fixture',enabled:true,priceVL:3}],grants:[grant(a,shared),grant(a,own),grant(b,shared)]};
const selection=x=>Object.fromEntries(['kind','phoneId','version','definitionSha256','profileId','policyRevision'].map(k=>[k,x[k]]));
const forbidden=e=>e.code==='forbidden'||e.message==='ai_target_forbidden';

function fixture(){
 const state={a:new Map(),b:new Map(),memory:new Map(),grants:new Map(),budgetA:new Map(),budgetB:new Map()};
 let casFailure=false,expireOnCAS=null;
 let history=[],calls=[],failGuardAt=Infinity,checks=0,registered=true,counter=0;
 function change(p){const e=encodeAIPolicy(p);history.push({revision:history.length+1,state:e.state,state_sha:e.sha256});}
 change(policy);
 function forUser(id){
  const key=scope(id),db=key===a?state.a:state.b;
  const ledger=key===a?state.budgetA:state.budgetB;
  function transaction(mode,fn){
   calls.push({mode,key});
   const before=structuredClone(db),mem=structuredClone(state.memory),grants=structuredClone(state.grants);
   const oldLedger=structuredClone(ledger);
   const q={
    async all(sql){
     if(sql.includes('ai_access_policy_versions'))return history;
     if(sql.includes('FROM vu_registry.workspaces'))return [{schema_name:'vu_canonical',workspace_key:null},...([a,b].map(k=>({schema_name:'vu_p_'+k.slice(0,52),workspace_key:k})))];
     if(sql.includes('FROM "vu_p_'+a.slice(0,52)+'".ai_budget_requests'))return [...state.budgetA.values()];
     if(sql.includes('FROM "vu_p_'+b.slice(0,52)+'".ai_budget_requests'))return [...state.budgetB.values()];
     if(sql.includes('FROM ai_budget_requests'))return [...ledger.values()];

     if(sql.includes('FROM ai_dialogue_sessions WHERE state IS NOT NULL'))return [...db].filter(([,v])=>v.state!==null).map(([session_id,v])=>({session_id,...v}));
     throw Error('Unexpected read');
    },
    async one(sql,...args){
     if(sql.includes('vu_registry.workspaces'))return registered&&args[0]===key?{schema_name:'vu_p_'+key.slice(0,52)}:null;
     if(sql.includes('to_regclass'))return {name:'vu_canonical.ai_access_policy_versions'};
     if(sql.includes('SELECT revision,state FROM ai_dialogue_sessions'))return db.get(args[0]);
     if(sql.includes('AS ids,count(state) AS active'))return {ids:db.size,active:[...db.values()].filter(v=>v.state!==null).length,bytes:0};
     if(sql.includes('AS phone_id,v.version'))return {phone_id:7,version:1,source_revision:1,definition:JSON.stringify(definition)};
     if(sql.includes('SELECT 1 FROM')&&sql.includes('character_versions')){
      assert.equal(mode,'admission');assert.deepEqual(args,[7,1]);return {one:1};
     }
     throw Error('Unexpected query');
    },
    async run(sql,...args){
     if(sql.startsWith('INSERT INTO ai_budget_requests')){
      assert.equal(mode,'reserve');
      if(ledger.has(args[0]))return 0;
      ledger.set(args[0],{request_id:args[0],profile_id:args[1],currency:args[2],ceiling_micros:args[3],status:'pending',actual_micros:null,input_tokens:null,output_tokens:null,evidence_sha:null});return 1;
     }
     if(sql.startsWith('UPDATE ai_dialogue_sessions SET revision=$1,state=$2')){
      assert.equal(mode,'reserve');
      const old=db.get(args[2]);
      if(casFailure||!old||old.revision!==args[3]||old.state===null)return 0;
      db.set(args[2],{revision:args[0],state:args[1]});
      if(expireOnCAS)expireOnCAS();
      return 1;
     }
     if(sql.startsWith('INSERT INTO ai_dialogue_sessions')){
      assert.equal(mode,'admission');
      if(db.has(args[0]))return 0;
      db.set(args[0],{revision:0,state:args[1]});return 1;
     }
     if(sql.startsWith('UPDATE ai_dialogue_sessions SET revision=revision+1,state=NULL')){
      assert.equal(mode,'write');const old=db.get(args[0]);
      if(!old||old.state===null||old.revision!==args[1])return 0;
      db.set(args[0],{revision:old.revision+1,state:null});return 1;
     }
     if(sql.startsWith('DELETE FROM ai_dialogue_memory')){state.memory.delete(key+args[0]);return 1;}
     if(sql.startsWith('DELETE FROM ai_interlocutor_grants')){state.grants.delete(key+args[0]);return 1;}
     throw Error('Unexpected write');
    }
   };
   return Promise.resolve().then(()=>fn(q)).catch(e=>{
    db.clear();for(const [k,v] of before)db.set(k,v);
    state.memory=mem;state.grants=grants;ledger.clear();for(const [k,v] of oldLedger)ledger.set(k,v);throw e;
   });
  }
  const guard=v=>v===id&&++checks<failGuardAt;
  const sessions=createPostgresAISessions({userId:id,guard,
    read:fn=>transaction('read',fn),write:fn=>transaction('write',fn),
    writeAdmission:fn=>transaction('admission',fn),makeId:()=>`fixture-${++counter}`});
  return Object.freeze({...sessions,admission:(quoteContract,limits={})=>createPostgresAITurnAdmission({
    userId:id,guard,writeAdmission:fn=>transaction('reserve',fn),quoteContract,
    globalLimitMicros:100,ceilingMicros:20,...limits})});

 }
 return {first:forUser(user),second:forUser(other),state,change,calls,
   denyAt:n=>{checks=0;failGuardAt=n;},unregister:()=>{registered=false;},failCAS:()=>{casFailure=true;},expireOnCAS:fn=>{expireOnCAS=fn;}};
}
test('multiple isolated chats, exact target type, no send method',async()=>{
 const f=fixture(),items=await f.first.catalog(),common=selection(items.find(x=>x.kind==='canonical')),personal=selection(items.find(x=>x.kind==='personal'));
 const one=await f.first.create(common),two=await f.first.create(common),three=await f.first.create(personal);
 const second=await f.second.create(common);
 assert.equal(one.kind,'canonical');assert.equal(three.kind,'personal');assert.notEqual(one.sessionId,two.sessionId);
 assert.equal(Object.hasOwn(one,'workspaceKey'),false);assert.equal(Object.hasOwn(one,'definition'),false);
 assert.equal(Object.hasOwn(f.first,'send'),false);
 assert.equal((await f.first.list()).length,3);assert.equal((await f.second.list()).length,1);
 assert.equal((await f.second.read(second.sessionId)).kind,'canonical');
 await assert.rejects(f.second.read(three.sessionId),e=>e.code==='not_found');
 await assert.rejects(f.second.remove({sessionId:one.sessionId,expectedRevision:0}),e=>e.code==='not_found');
 await assert.rejects(f.second.create(personal),forbidden);
 assert.equal(f.calls.filter(v=>v.mode==='admission').length,5);
});
test('revocation blocks stale creation but own history and deletion remain possible',async()=>{
 const f=fixture(),sel=selection((await f.first.catalog())[0]),one=await f.first.create(sel),otherChat=await f.second.create(sel);
 f.state.memory.set(a+one.sessionId,true);f.state.memory.set(b+otherChat.sessionId,true);f.state.grants.set(a+one.sessionId,true);
 f.change({...policy,grants:[]});
 assert.deepEqual(await f.first.catalog(),[]);
 await assert.rejects(f.first.create(sel),forbidden);
 assert.equal((await f.first.read(one.sessionId)).revision,0);
 await assert.rejects(f.first.remove({sessionId:one.sessionId,expectedRevision:1}),e=>e.code==='conflict');
 assert.deepEqual(await f.first.remove({sessionId:one.sessionId,expectedRevision:0}),{deleted:true});
 assert.equal(f.state.a.get(one.sessionId).state,null);
 assert.equal(f.state.memory.has(a+one.sessionId),false);assert.equal(f.state.grants.has(a+one.sessionId),false);
 assert.equal(f.state.memory.has(b+otherChat.sessionId),true);
 await assert.rejects(f.first.read(one.sessionId),e=>e.code==='not_found');
 assert.equal((await f.second.list()).length,1);
});
test('identity guard and exact inputs fail closed including final guard after insertion',async()=>{
 const f=fixture(),sel=selection((await f.first.catalog())[0]);
 await assert.rejects(f.first.create({...sel,priceVL:0}),forbidden);
 await assert.rejects(f.first.read('bad id'),e=>e.code==='invalid_request');
 await assert.rejects(f.first.remove({sessionId:'fixture-1',expectedRevision:0,workspaceKey:b}),e=>e.code==='invalid_request');
 f.denyAt(1);const before=f.calls.length;await assert.rejects(f.first.list(),forbidden);assert.equal(f.calls.length,before);
 f.denyAt(8);await assert.rejects(f.first.create(sel),forbidden);assert.equal(f.state.a.size,0);
 f.denyAt(Infinity);f.unregister();await assert.rejects(f.first.list(),forbidden);
});

const turn=(chat,selected,patch={})=>({sessionId:chat.sessionId,expectedRevision:0,requestId:'fixture-turn',
 text:'Neutral synthetic greeting',policyRevision:selected.policyRevision,definitionSha256:selected.definitionSha256,
 providerConsent:true,...patch});
test('shared turn preflight derives exact canonical/personal quote authority for two users without writes',async()=>{
 const f=fixture(),items=await f.first.catalog(),common=selection(items.find(x=>x.kind==='canonical')),personal=selection(items.find(x=>x.kind==='personal'));
 const one=await f.first.create(common),two=await f.first.create(personal),three=await f.second.create(common);
 const before=structuredClone(f.state);
 const x=await f.first.prepareTurn(turn(one,common)),y=await f.first.prepareTurn(turn(two,personal)),z=await f.second.prepareTurn(turn(three,common));
 assert.deepEqual(f.state,before);
 assert.equal(x.binding.workspaceKey,a);assert.equal(x.binding.characterWorkspaceKey,null);
 assert.equal(y.binding.characterWorkspaceKey,a);assert.equal(z.binding.workspaceKey,b);
 assert.equal(x.priceVL,3);assert.equal(z.priceVL,0);assert.equal(z.limitMicros,100);
 assert.equal(x.binding.payloadSha256,createHash('sha256').update('Neutral synthetic greeting').digest('hex'));
 assert.ok(Object.isFrozen(x)&&Object.isFrozen(x.binding)&&Object.isFrozen(x.grant)&&Object.isFrozen(x.tariff));
 assert.equal(x.dispatchAllowed,false);assert.equal(x.requiresReservation,true);
 assert.ok(!JSON.stringify(x).includes('Neutral synthetic greeting'));
 const contract=createVLQuoteContract({signingKey:Buffer.alloc(32,7),now:()=>1800000000});
 const params=({binding,grant,tariff})=>({binding,grant,tariff});
 const offer=contract.issue(params(x));assert.equal(contract.verify({offer,...params(x)}).priceVL,3);
 for(const other of [y,z,await f.first.prepareTurn(turn(one,common,{text:'Edited fixture'}))])
  assert.throws(()=>contract.verify({offer,...params(other)}),/vl_quote_unavailable/);
 await assert.rejects(f.second.prepareTurn(turn(one,common)),e=>e.code==='not_found');
});
test('turn preflight rejects absent consent, caller authority, invalid text, stale revision, pending/replay and revocation',async()=>{
 const f=fixture(),sel=selection((await f.first.catalog())[0]),chat=await f.first.create(sel),d=turn(chat,sel);
 for(const patch of [{providerConsent:false},{providerConsent:'true'},{workspaceKey:b},{priceVL:0},{profileId:'other'},
  {text:' '},{text:'x'.repeat(8193)},{text:'\0'},{text:'\ud800'},{requestId:'bad id'},{expectedRevision:-1}]){
  const before=f.calls.length;await assert.rejects(f.first.prepareTurn({...d,...patch}),e=>e.code==='invalid_request');
  assert.equal(f.calls.length,before);
 }
 await assert.rejects(f.first.prepareTurn({...d,expectedRevision:2}),e=>e.code==='conflict');
 await assert.rejects(f.first.prepareTurn({...d,definitionSha256:'0'.repeat(64)}),forbidden);
 const row=f.state.a.get(chat.sessionId),raw=JSON.parse(row.state),hash=createHash('sha256').update(d.text).digest('hex');
 const pending={...raw,revision:1,attempts:[{requestId:d.requestId,textHash:hash,status:'pending'}],pending:{requestId:d.requestId}};
 f.state.a.set(chat.sessionId,{revision:1,state:JSON.stringify(pending)});
 await assert.rejects(f.first.prepareTurn({...d,expectedRevision:1}),e=>e.code==='pending');
 const failed={...pending,revision:2,pending:null,attempts:[{requestId:d.requestId,textHash:hash,status:'failed'}]};
 f.state.a.set(chat.sessionId,{revision:2,state:JSON.stringify(failed)});
 await assert.rejects(f.first.prepareTurn({...d,expectedRevision:2}),e=>e.code==='request_conflict');
 f.state.a.set(chat.sessionId,row);
 f.change({...policy,grants:[]});
 await assert.rejects(f.first.prepareTurn(d),forbidden);
 assert.equal((await f.first.read(chat.sessionId)).revision,0);
 f.denyAt(1);const before=f.calls.length;await assert.rejects(f.first.prepareTurn(d),forbidden);assert.equal(f.calls.length,before);
});

test('current policy revision invalidates previous quote even for identical terms',async()=>{
 const f=fixture(),sel=selection((await f.first.catalog())[0]),chat=await f.first.create(sel),d=turn(chat,sel);
 const contract=createVLQuoteContract({signingKey:Buffer.alloc(32,7),now:()=>1800000000});
 const params=({binding,grant,tariff})=>({binding,grant,tariff});
 const before=await f.first.prepareTurn(d),offer=contract.issue(params(before));
 f.change(policy);
 await assert.rejects(f.first.prepareTurn(d),forbidden);
 const after=await f.first.prepareTurn({...d,policyRevision:2});
 assert.equal(after.priceVL,before.priceVL);
 assert.throws(()=>contract.verify({offer,...params(after)}),/vl_quote_unavailable/);
 // Final authenticated response check also applies to the preparation read.
 f.denyAt(6);
 await assert.rejects(f.first.prepareTurn({...d,policyRevision:2}),forbidden);
 assert.equal(JSON.parse(f.state.a.get(chat.sessionId).state).revision,0);
});

async function reservationFixture(){
 const f=fixture(),common=selection((await f.second.catalog())[0]),chat=await f.second.create(common);
 let now=1800000000;
 const contract=createVLQuoteContract({signingKey:Buffer.alloc(32,8),now:()=>now});
 const d=turn(chat,common),prepared=await f.second.prepareTurn(d);
 const offer=contract.issue({binding:prepared.binding,grant:prepared.grant,tariff:prepared.tariff});
 return {f,chat,common,d,offer,contract,admit:f.second.admission(contract),advance:()=>{now+=120}};
}
test('reservation commits one pending dialogue attempt and one durable USD hold; no send or replay',async()=>{
 const x=await reservationFixture(),{f,d,offer,admit}=x;
 const receipt=await admit.reserve({turn:d,offer});
 assert.equal(receipt.dispatchAllowed,false);assert.equal(receipt.recoveryRequired,true);
 assert.equal(receipt.revision,1);assert.equal(receipt.ceilingMicros,20);
 assert.equal(f.state.budgetB.size,1);assert.equal(f.state.budgetB.get(receipt.reservationId).status,'pending');
 assert.equal(f.state.budgetB.get(receipt.reservationId).ceiling_micros,20);
 const saved=JSON.parse(f.state.b.get(x.chat.sessionId).state);
 assert.equal(saved.pending.requestId,d.requestId);assert.equal(saved.attempts[0].textHash,createHash('sha256').update(d.text).digest('hex'));
 assert.deepEqual(saved.turns,[]);assert.ok(!JSON.stringify(saved).includes(d.text));
 assert.deepEqual(Object.keys(admit),['reserve']);
 await assert.rejects(admit.reserve({turn:d,offer}),e=>e.code==='pending');
 const another=await f.second.create(x.common),fresh=turn(another,x.common);
 const p=await f.second.prepareTurn(fresh),o=x.contract.issue({binding:p.binding,grant:p.grant,tariff:p.tariff});
 await assert.rejects(admit.reserve({turn:fresh,offer:o}),e=>e.code==='budget_unavailable');
 assert.equal((await f.second.read(another.sessionId)).revision,0);assert.equal(f.state.budgetB.size,1);
});
test('reservation fails closed for tampering, foreign scope, paid tariff and exhausted global/local caps',async()=>{
 const x=await reservationFixture(),{f,d,offer,admit}=x;
 await assert.rejects(admit.reserve({turn:{...d,text:'different'},offer}),e=>e.code==='quote_unavailable');
 await assert.rejects(f.first.admission(x.contract).reserve({turn:d,offer}),e=>e.code==='not_found');
 const item=selection((await f.first.catalog())[0]),chat=await f.first.create(item),paid=turn(chat,item);
 const p=await f.first.prepareTurn(paid),o=x.contract.issue({binding:p.binding,grant:p.grant,tariff:p.tariff});
 await assert.rejects(f.first.admission(x.contract).reserve({turn:paid,offer:o}),e=>e.code==='wallet_unavailable');
 const spent={request_id:'fixture-spend',profile_id:'fixture',currency:'USD',ceiling_micros:90,status:'completed',actual_micros:90,input_tokens:1,output_tokens:1,evidence_sha:null};
 f.state.budgetA.set(spent.request_id,spent);
 await assert.rejects(admit.reserve({turn:d,offer}),e=>e.code==='budget_unavailable');
 f.state.budgetA.clear();f.state.budgetB.set(spent.request_id,spent);
 await assert.rejects(admit.reserve({turn:d,offer}),e=>e.code==='budget_unavailable');
 assert.equal(f.state.budgetB.size,1);assert.equal((await f.second.read(x.chat.sessionId)).revision,0);
});
test('reservation rolls back hold and attempt if CAS fails or quote expires during write',async()=>{
 for(const mode of ['cas','expiry','guard']){
  const x=await reservationFixture();
  if(mode==='cas')x.f.failCAS();else if(mode==='expiry')x.f.expireOnCAS(x.advance);else x.f.expireOnCAS(()=>x.f.denyAt(1));
  await assert.rejects(x.admit.reserve({turn:x.d,offer:x.offer}),e=>e.code===(mode==='cas'?'conflict':mode==='expiry'?'quote_unavailable':'forbidden'));
  x.f.denyAt(Infinity);
  assert.equal(x.f.state.budgetB.size,0);assert.equal((await x.f.second.read(x.chat.sessionId)).revision,0);
 }
});
test('reservation rechecks current grant and session authentication before writes',async()=>{
 const x=await reservationFixture();
 x.f.change({...policy,grants:[]});
 await assert.rejects(x.admit.reserve({turn:x.d,offer:x.offer}),forbidden);
 assert.equal(x.f.state.budgetB.size,0);
 const y=await reservationFixture();y.f.denyAt(1);
 await assert.rejects(y.admit.reserve({turn:y.d,offer:y.offer}),forbidden);
 assert.equal(y.f.state.budgetB.size,0);
});

test('shared context evidence is scoped to exact completed chat, approved target and explicit consent version',async()=>{
 const f=fixture(),items=await f.first.catalog(),common=selection(items.find(x=>x.kind==='canonical')),personal=selection(items.find(x=>x.kind==='personal'));
 const one=await f.first.create(common),two=await f.first.create(personal),otherChat=await f.second.create(common);
 const history=(db,chat,user,assistant)=>{
  const raw=JSON.parse(db.get(chat.sessionId).state),requestId='previous-fixture';
  db.set(chat.sessionId,{revision:2,state:JSON.stringify({...raw,revision:2,
    attempts:[{requestId,textHash:createHash('sha256').update(user).digest('hex'),status:'completed'}],
    turns:[{requestId,user,assistant}]})});
 };
 history(f.state.a,one,'Only current chat','Only current answer');
 history(f.state.a,two,'Private separate chat','Private separate answer');
 history(f.state.b,otherChat,'Foreign chat marker','Foreign answer marker');
 f.state.memory.set(a+one.sessionId,'Unshared memory marker');
 f.state.grants.set(a+one.sessionId,'Unshared interlocutor marker');
 const d=turn(one,common,{expectedRevision:2,text:'Synthetic latest message'});
 const input={turn:d,consentVersion:'shared-ai-dialogue-context-v1'},before=structuredClone(f.state);
 const x=await f.first.prepareTurnContext(input);
 assert.deepEqual(f.state,before);
 assert.equal(x.persisted,false);assert.equal(x.dispatchAllowed,false);assert.equal(x.requiresReservation,true);
 assert.equal(x.evidence.providerConsent,true);assert.equal(x.evidence.consentVersion,input.consentVersion);
 assert.equal(x.evidence.binding.sessionRevision,2);assert.equal(x.evidence.binding.workspaceKey,a);
 assert.equal(x.evidence.binding.characterWorkspaceKey,null);assert.equal(x.evidence.mode,'paid');
 assert.equal(x.evidence.priceVL,3);assert.equal(x.evidence.grantRevision,1);assert.equal(x.evidence.tariffRevision,1);
 assert.deepEqual(x.evidence.binding,(await f.first.prepareTurn(d)).binding);
 const payload=JSON.parse(x.context.messages[1].content);
 assert.deepEqual(payload.history,[{role:'user',content:'Only current chat'},{role:'assistant',content:'Only current answer'}]);
 assert.equal(payload.latestMessage,d.text);
 const encoded=JSON.stringify(x.context.messages),evidence=JSON.stringify(x.evidence);
 for(const marker of ['Private separate chat','Foreign chat marker','Unshared memory marker','Unshared interlocutor marker'])
   assert.ok(!encoded.includes(marker));
 for(const marker of [d.text,'Only current chat','Synthetic fixture',encoded])
   assert.ok(!evidence.includes(marker));
 assert.equal(x.evidence.contextBytes,Buffer.byteLength(encoded));
 assert.equal(x.evidence.contextSha256,createHash('sha256').update('velour-shared-ai-context-v1\0'+encoded).digest('hex'));
 assert.equal(x.evidenceSha256,createHash('sha256').update('velour-shared-ai-evidence-v1\0'+evidence).digest('hex'));
 assert.ok(Object.isFrozen(x)&&Object.isFrozen(x.evidence)&&Object.isFrozen(x.evidence.binding)&&Object.isFrozen(x.context.messages));
 assert.deepEqual(await f.first.prepareTurnContext(input),x);
 const changed=await f.first.prepareTurnContext({...input,turn:{...d,text:'Changed latest message'}});
 assert.notEqual(changed.evidenceSha256,x.evidenceSha256);assert.notEqual(changed.evidence.contextSha256,x.evidence.contextSha256);
 const y=await f.first.prepareTurnContext({...input,turn:turn(two,personal,{expectedRevision:2})});
 assert.equal(y.evidence.binding.characterWorkspaceKey,a);assert.notEqual(y.evidenceSha256,x.evidenceSha256);
 const z=await f.second.prepareTurnContext({...input,turn:turn(otherChat,common,{expectedRevision:2})});
 assert.equal(z.evidence.binding.workspaceKey,b);assert.equal(z.evidence.mode,'free');assert.equal(z.evidence.priceVL,0);
 assert.notEqual(z.evidenceSha256,x.evidenceSha256);
 await assert.rejects(f.second.prepareTurnContext(input),e=>e.code==='not_found');
 assert.deepEqual(f.state,before);
});
test('shared context evidence fails closed for missing consent, untrusted context, stale revision, revocation and pending',async()=>{
 const x=await reservationFixture(),{f,d,offer,admit}=x;
 const input={turn:d,consentVersion:'shared-ai-dialogue-context-v1'};
 for(const patch of [{consentVersion:null},{consentVersion:'old'},{messages:[]},{memoryState:{}},{turn:{...d,providerConsent:false}},
   {turn:{...d,transcript:[]}},{turn:{...d,workspaceKey:a}}]){
   const before=f.calls.length;
   await assert.rejects(f.second.prepareTurnContext({...input,...patch}),e=>e.code==='invalid_request');
   assert.equal(f.calls.length,before);
 }
 const first=await f.second.prepareTurnContext(input);
 await assert.rejects(f.second.prepareTurnContext({...input,turn:{...d,expectedRevision:1}}),e=>e.code==='conflict');
 f.change(policy);
 await assert.rejects(f.second.prepareTurnContext(input),forbidden);
 const next=await f.second.prepareTurnContext({...input,turn:{...d,policyRevision:2}});
 assert.equal(first.evidence.contextSha256,next.evidence.contextSha256);
 assert.notEqual(first.evidenceSha256,next.evidenceSha256);
 f.change({...policy,grants:[]});
 await assert.rejects(f.second.prepareTurnContext({...input,turn:{...d,policyRevision:3}}),forbidden);
 const y=await reservationFixture();
 await y.admit.reserve({turn:y.d,offer:y.offer});
 await assert.rejects(y.f.second.prepareTurnContext({turn:y.d,consentVersion:input.consentVersion}),e=>e.code==='pending');
 const z=await reservationFixture();z.f.denyAt(1);
 await assert.rejects(z.f.second.prepareTurnContext({turn:z.d,consentVersion:input.consentVersion}),forbidden);
});
