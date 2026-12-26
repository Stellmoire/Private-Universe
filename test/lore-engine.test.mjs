import test from 'node:test';
import assert from 'node:assert/strict';
import {retrieveLore,LoreError} from '../server/lore-engine.mjs';
import {compileCharacterContext} from '../server/context-compiler.mjs';
import {createDialogueEngine} from '../server/dialogue-engine.mjs';
import {createModelGateway} from '../server/model-gateway.mjs';
const scope='a'.repeat(64),binding={workspaceKey:scope,sessionId:'fixture-lore',characterWorkspaceKey:null,phoneId:1,version:1};
const refs=['entry-known','entry-secret','entry-future','entry-expired','entry-draft','entry-unknown','entry-rumor','entry-belief','entry-revoked'];
const snapshot={workspaceKey:null,phoneId:1,version:1,definition:{identity:{name:'Example'},lore:{references:refs}}};
const item=(id,extra={})=>({id,workspaceKey:null,status:'approved',kind:'canon',title:'Museum',text:'Approved detail.',keywords:['museum'],knownBy:[1],from:0,until:null,always:false,...extra});
const entries=[item('entry-known'),item('entry-secret',{text:'Secret detail'}),item('entry-future',{from:11,text:'Future detail'}),item('entry-expired',{until:10,text:'Expired detail'}),item('entry-draft',{status:'draft',text:'Draft detail'}),item('entry-unknown',{knownBy:[2],text:'Unknown detail'}),item('entry-rumor',{kind:'rumor',text:'Unconfirmed claim'}),item('entry-belief',{kind:'belief',text:'Personal interpretation'}),item('entry-revoked',{status:'revoked',text:'Revoked detail'}),item('unreferenced',{text:'Not referenced'})];
const context={binding,revision:1,asOf:10,recipientAllowedIds:entries.filter(e=>e.id!=='entry-secret').map(e=>e.id),entries};
const get=extra=>retrieveLore({binding,snapshot,context,query:'Museum?',...extra});
const throws=(code,fn)=>assert.throws(fn,e=>e instanceof LoreError&&e.code===code);
test('all disclosure, knowledge, timeline, approval and reference gates are independent',()=>{
  const results=get();
  assert.deepEqual(results.map(x=>x.kind),['belief','canon','rumor']);
  assert.ok(results.some(x=>x.text==='Approved detail.'));
  assert.ok(results.some(x=>x.text==='Unconfirmed claim'));
  assert.ok(results.every(x=>Object.keys(x).sort().join(',')==='kind,text,title'));
  assert.deepEqual(get({context:null}),[]);
  assert.deepEqual(get({context:{...context,recipientAllowedIds:[]}}),[]);
  assert.ok(get({context:{...context,asOf:11}}).some(x=>x.text==='Future detail'));
  assert.ok(get({context:{...context,asOf:9}}).some(x=>x.text==='Expired detail'));
});
test('rejects cross-workspace, cross-session, stale character version and duplicate entries',()=>{
  throws('binding_mismatch',()=>get({context:{...context,binding:{...binding,workspaceKey:'b'.repeat(64)}}}));
  throws('binding_mismatch',()=>get({context:{...context,binding:{...binding,sessionId:'other'}}}));
  throws('binding_mismatch',()=>get({snapshot:{...snapshot,version:2}}));
  throws('invalid_lore',()=>get({context:{...context,entries:[item('entry-known',{workspaceKey:scope})]}}));
  throws('invalid_lore',()=>get({context:{...context,entries:[entries[0],entries[0]]}}));
  throws('invalid_lore',()=>get({context:{...context,asOf:-1}}));
  throws('invalid_lore',()=>get({context:{...context,recipientAllowedIds:['entry-known','entry-known']}}));
});
test('lexical selection, pinned entries, byte cap and deterministic order',()=>{
  assert.deepEqual(get({query:'Different topic'}),[]);
  const pinned={...context,entries:[item('entry-known',{always:true})]};
  assert.equal(get({context:pinned,query:'Different topic'}).length,1);
  assert.deepEqual(get({maxBytes:2}),[]);
  assert.equal(get({maxItems:1}).length,1);
  assert.deepEqual(get(),get({context:{...context,entries:[...entries].reverse()}}));
});
test('compiler does not transmit denied entries, scope, ACL or reference IDs',()=>{
  const transcript=[{workspaceKey:scope,sessionId:binding.sessionId,sequence:1,role:'user',content:'Museum?'}];
  const result=compileCharacterContext({binding,snapshot,transcript,loreContext:context,maxBytes:4096});
  const payload=JSON.parse(result.messages[1].content),wire=JSON.stringify(result.messages);
  assert.equal(result.usage.includedLoreRecords,3);
  assert.equal(payload.knowledge.length,3);
  for(const hidden of ['Secret detail','Future detail','Expired detail','Draft detail','Unknown detail','Revoked detail','Not referenced','entry-known',scope,'recipientAllowedIds'])assert.ok(!wire.includes(hidden));
  assert.ok(result.usage.utf8Bytes<=4096);
  assert.equal(compileCharacterContext({binding,snapshot,transcript}).usage.includedLoreRecords,0);
});
test('revoked disclosure before dispatch invalidates generation',async()=>{
  let state={...binding,profileId:'fixture',revision:0,turns:[],attempts:[],pending:null},loads=0,calls=0;
  const engine=createDialogueEngine({enabled:true,authorize:async()=>true,loadSnapshot:async()=>snapshot,
    repository:{insert:async()=>false,load:async()=>structuredClone(state),compareAndSwap:async(a,b,r,next)=>{if(state.revision!==r)return false;state=structuredClone(next);return true;},remove:async()=>false},
    loadLore:async()=>++loads===1?context:{...context,revision:2,recipientAllowedIds:[]},outputPolicy:async()=>true,
    gateway:{generate:async()=>{calls++;return {profileId:'fixture',text:'Reply'};}}});
  await assert.rejects(engine.send({workspaceKey:scope,sessionId:binding.sessionId,requestId:'first',expectedRevision:0,text:'Museum?'}),e=>e.code==='generation_failed');
  assert.equal(calls,0);assert.equal(state.turns.length,0);
});

test('lore revoked during durable hold is never dispatched, reservation released',async()=>{
  let state={...binding,profileId:'fixture',revision:0,turns:[],attempts:[],pending:null},current=context,calls=0;
  const accounting=[];
  const gateway=createModelGateway({enabled:true,authorize:async()=>true,
    budget:{reserve:async()=>{accounting.push('reserve');current={...context,revision:2,recipientAllowedIds:[]};return true;},
      settle:async args=>{accounting.push(args.outcome);return true;}},
    profiles:[{id:'fixture',model:'fixture',contextTokens:10000,outputTokens:20,inputMicrosPerMillion:1,outputMicrosPerMillion:1,countInput:async()=>1000,
      stream:async function*(){calls++;yield {type:'delta',text:'Reply'};yield {type:'usage',inputTokens:1000,outputTokens:1};}}]});
  const engine=createDialogueEngine({enabled:true,authorize:async()=>true,loadSnapshot:async()=>snapshot,
    repository:{insert:async()=>false,load:async()=>structuredClone(state),compareAndSwap:async(a,b,r,next)=>{if(state.revision!==r)return false;state=structuredClone(next);return true;},remove:async()=>false},
    loadLore:async()=>current,outputPolicy:async()=>true,gateway});
  await assert.rejects(engine.send({workspaceKey:scope,sessionId:binding.sessionId,requestId:'first',expectedRevision:0,text:'Museum?'}),e=>e.code==='generation_failed');
  assert.equal(calls,0);assert.deepEqual(accounting,['reserve','released']);
  assert.equal(state.pending,null);assert.equal(state.attempts[0].status,'failed');assert.deepEqual(state.turns,[]);
});
