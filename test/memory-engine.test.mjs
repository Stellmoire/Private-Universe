import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryState,confirmMemory,forgetMemory,clearMemory,retrieveMemory,MemoryError} from '../server/memory-engine.mjs';
import {compileCharacterContext} from '../server/context-compiler.mjs';
import {createDialogueEngine} from '../server/dialogue-engine.mjs';
const scope='a'.repeat(64),binding={workspaceKey:scope,sessionId:'fixture-session',characterWorkspaceKey:null,phoneId:1,version:1};
const snapshot={workspaceKey:null,phoneId:1,version:1,definition:{identity:{name:'Example'},memory:{rememberFacts:true,rememberPreferences:true,rememberEvents:true,trackRelationships:false}}};
const sourceSession={...binding,turns:[{requestId:'first',user:'Я люблю яблоки и музыку.',assistant:'Понятно.'},{requestId:'second',user:'Вчера я посетил музей.',assistant:'Интересно.'}]};
const initial=createMemoryState(binding);
const input={id:'memory-first',kind:'preference',quote:'люблю яблоки',sourceRequestId:'first',pinned:false};
const add=(state=initial,extra={})=>confirmMemory({state,binding,snapshot,sourceSession,consent:true,expectedRevision:state.revision,input,...extra});
const get=(state,extra={})=>retrieveMemory({state,binding,snapshot,sourceSession,consent:true,query:'Ты помнишь яблоки?',...extra});
const rejects=(code,fn)=>assert.throws(fn,e=>e instanceof MemoryError&&e.code===code);
test('confirm explicit quoted user facts only with opt-in and enabled category',()=>{
  const state=add();assert.equal(state.revision,1);assert.equal(initial.records.length,0);
  assert.deepEqual(get(state),[{kind:'preference',quote:'люблю яблоки'}]);
  assert.ok(Object.isFrozen(state.records[0]));
  rejects('consent_required',()=>add(initial,{consent:false}));
  rejects('category_disabled',()=>add(initial,{input:{...input,kind:'relationship'}}));
  rejects('invalid_source',()=>add(initial,{input:{...input,quote:'Понятно.'}}));
  rejects('invalid_source',()=>add(initial,{input:{...input,quote:'люблю груши'}}));
  rejects('conflict',()=>add(state));
  rejects('conflict',()=>add(state,{expectedRevision:0}));
});
test('source deletion, revocation and strict workspace/session/version pinning',()=>{
  const state=add();
  assert.deepEqual(get(state,{consent:false}),[]);
  assert.deepEqual(get(state,{sourceSession:{...sourceSession,turns:[]}}),[]);
  assert.deepEqual(get(state,{snapshot:{...snapshot,definition:{identity:{name:'Example'}}}}),[]);
  rejects('invalid_state',()=>get(state,{binding:{...binding,sessionId:'other'}}));
  rejects('invalid_state',()=>get(state,{binding:{...binding,workspaceKey:'b'.repeat(64)}}));
  rejects('binding_mismatch',()=>get(state,{snapshot:{...snapshot,version:2}}));
  rejects('binding_mismatch',()=>get(state,{sourceSession:{...sourceSession,sessionId:'other'}}));
  const forgotten=forgetMemory({state,binding,expectedRevision:1,memoryId:input.id});
  assert.equal(forgotten.revision,2);assert.deepEqual(get(forgotten),[]);
  assert.deepEqual(clearMemory({state,binding,expectedRevision:1}).records,[]);
});
test('deterministic lexical selection with pinning and byte/record bounds',()=>{
  const state=add(add(),{input:{id:'memory-second',kind:'event',quote:'посетил музей',sourceRequestId:'second',pinned:true}});
  assert.deepEqual(get(state),[{kind:'event',quote:'посетил музей'},{kind:'preference',quote:'люблю яблоки'}]);
  assert.deepEqual(get(state,{maxItems:1}),[{kind:'event',quote:'посетил музей'}]);
  assert.deepEqual(get(state,{maxBytes:2}),[]);
  assert.deepEqual(get(add(),{query:'Нет совпадения'}),[]);
});
test('compiler memory is opt-in, unprivileged data, no internal source IDs, bounded envelope',()=>{
  const state=add(),transcript=[{workspaceKey:scope,sessionId:binding.sessionId,sequence:1,role:'user',content:'Яблоки?'}];
  const compiled=compileCharacterContext({binding,snapshot,transcript,memoryState:state,memoryConsent:true,sourceSession,maxBytes:4096});
  const payload=JSON.parse(compiled.messages[1].content);
  assert.deepEqual(payload.memory,[{kind:'preference',quote:'люблю яблоки'}]);
  assert.equal(compiled.usage.includedMemoryRecords,1);
  assert.ok(compiled.usage.utf8Bytes<=4096);
  assert.ok(!JSON.stringify(compiled.messages).includes(input.id));
  assert.ok(!JSON.stringify(compiled.messages).includes(scope));
  const disabled=compileCharacterContext({binding,snapshot,transcript,memoryState:state,sourceSession});
  assert.equal(Object.hasOwn(JSON.parse(disabled.messages[1].content),'memory'),false);
});
test('dialogue optional loader rechecks consent before dispatch and does not send stale memory',async()=>{
  let state={...sourceSession,profileId:'fixture',revision:4,attempts:[
    {requestId:'first',status:'completed',textHash:'x'},
    {requestId:'second',status:'completed',textHash:'y'}],pending:null};
  let loads=0,dispatch=0;
  const memory=add();
  const engine=createDialogueEngine({enabled:true,authorize:async()=>true,loadSnapshot:async()=>snapshot,
    repository:{insert:async()=>false,load:async()=>structuredClone(state),compareAndSwap:async(a,b,r,next)=>{if(state.revision!==r)return false;state=structuredClone(next);return true;},remove:async()=>false},
    loadMemory:async()=>({consent:++loads===1,state:memory}),outputPolicy:async()=>true,
    gateway:{generate:async()=>{dispatch++;return {profileId:'fixture',text:'Reply'};}}});
  await assert.rejects(engine.send({workspaceKey:scope,sessionId:binding.sessionId,requestId:'third',expectedRevision:4,text:'Яблоки?'}),e=>e.code==='generation_failed');
  assert.equal(dispatch,0);assert.equal(state.turns.length,2);
});
