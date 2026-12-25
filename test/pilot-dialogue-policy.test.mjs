import test from 'node:test';
import assert from 'node:assert/strict';
import {createPilotDialoguePolicy} from '../server/pilot-dialogue-policy.mjs';
import {preparePrivateAIConfig} from '../server/private-ai-runtime.mjs';
import {WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';
const config={schemaVersion:3,enabled:true,transport:'wavespeed',workspaceKey:'a'.repeat(64),
  profile:{id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,
    contextTokens:32768,outputTokens:1024,inputMicrosPerMillion:300000,outputMicrosPerMillion:1000000,tokenizerId:'fixture'},
  limitMicros:100000,evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)])),
  target:{phoneId:1,version:1,definitionSha256:'c'.repeat(64)}};
const plan=preparePrivateAIConfig(config);
const binding={fingerprint:plan.fingerprint,workspaceKey:plan.workspaceKey,phoneId:1,version:1};
const meta={fingerprint:plan.fingerprint,scopeId:plan.workspaceKey,profileId:plan.profile.id,requestId:'neutral-request'};
const messages=[{role:'system',content:'Fictional dialogue.'},{role:'user',content:'{"latestMessage":"Hello","knowledge":[{"text":"Neutral fact"}]}'}];
const make=(moderate,verifyEvidence=()=>true,timeoutMs=100)=>createPilotDialoguePolicy({config,moderate,verifyEvidence,timeoutMs});

test('review, admission and exact target are bound before screening',async()=>{
  let calls=0;
  const policy=make(()=>{calls++;return 'allow';});
  assert.equal(await policy.review(plan),true);
  assert.equal(await policy.review({...plan,fingerprint:'d'.repeat(64)}),false);
  assert.equal(policy.admit({...binding,profileId:plan.profile.id,action:'create'}),true);
  assert.equal(policy.admit({...binding,profileId:plan.profile.id,action:'delete'}),false);
  assert.equal(policy.authorizeDispatch(meta),true);
  assert.equal(policy.authorizeDispatch({...meta,scopeId:'e'.repeat(64)}),false);
  assert.equal(await policy.inputPolicy({...binding,phoneId:2,text:'Hello'}),false);
  assert.equal(await policy.outputPolicy({...binding,version:2,text:'Hello'}),false);
  assert.equal(calls,0);
});
test('all three stages are screened, including full context',async()=>{
  const seen=[];
  const policy=make(({stage,text})=>{seen.push([stage,text]);return 'allow';});
  assert.equal(await policy.inputPolicy({...binding,text:'Hello'}),true);
  assert.equal(await policy.contextPolicy({...meta,messages}),true);
  assert.equal(await policy.outputPolicy({...binding,text:'Hi'}),true);
  assert.deepEqual(seen,[['input','Hello'],['context',JSON.stringify(messages)],['output','Hi']]);
  assert.equal(await policy.contextPolicy({...meta,messages:[...messages,{role:'assistant',content:'extra'}]}),false);
  assert.equal(await policy.contextPolicy({...meta,messages:[messages[0],{...messages[1],content:'x'.repeat(131072)}]}),false);
  assert.equal(await policy.inputPolicy({...binding,text:'x'.repeat(8193)}),false);
  assert.equal(seen.length,3);
});
test('deny, invalid decision, thrown errors, timeout and cancellation fail closed',async()=>{
  for(const moderate of [()=> 'deny',()=>true,()=>({decision:'allow'}),()=>{throw Error('private');},()=>new Promise(()=>{})]){
    const policy=make(moderate);
    assert.equal(await policy.inputPolicy({...binding,text:'Hello'}),false);
  }
  const policy=make(()=> 'allow',()=>false);
  assert.equal(await policy.review(plan),false);
  const controller=new AbortController();controller.abort();
  assert.equal(await policy.contextPolicy({...meta,messages,signal:controller.signal}),false);
  const waiting=make(()=>new Promise(()=>{}));
  const live=new AbortController();
  const result=waiting.contextPolicy({...meta,messages,signal:live.signal});live.abort();
  assert.equal(await result,false);
});
test('invalid configuration and missing trusted implementation are rejected',()=>{
  assert.throws(()=>createPilotDialoguePolicy({config,verifyEvidence:()=>true}));
  assert.throws(()=>createPilotDialoguePolicy({config:{schemaVersion:3,enabled:false},verifyEvidence:()=>true,moderate:()=> 'allow'}));
});
