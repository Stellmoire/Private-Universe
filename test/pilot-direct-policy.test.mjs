import test from 'node:test';
import assert from 'node:assert/strict';
import {createDirectPilotDialoguePolicy} from '../server/pilot-direct-policy.mjs';
import {createPilotDialoguePolicy} from '../server/pilot-dialogue-policy.mjs';
import {preparePrivateAIConfig} from '../server/private-ai-runtime.mjs';
import {WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';

const config={schemaVersion:3,enabled:true,transport:'wavespeed',contentHandling:'provider-direct',workspaceKey:'a'.repeat(64),
  profile:{id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,contextTokens:32768,
    outputTokens:1024,inputMicrosPerMillion:300000,outputMicrosPerMillion:1000000,tokenizerId:'fixture'},
  limitMicros:100000,target:{phoneId:1,version:1,definitionSha256:'c'.repeat(64)},
  evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)]))};
const plan=preparePrivateAIConfig(config),fingerprint=plan.fingerprint;
const scoped={fingerprint,workspaceKey:plan.workspaceKey,phoneId:1,version:1};
const meta={fingerprint,scopeId:plan.workspaceKey,profileId:plan.profile.id,requestId:'synthetic-request'};
const messages=[{role:'system',content:'Fictional dialogue in a closed private pilot.'},
  {role:'user',content:'{"latestMessage":"Hello","history":[],"character":{"name":"Fixture"}}'}];

test('direct mode is explicit in the fingerprint and cannot be silently selected',()=>{
  assert.equal(plan.contentHandling,'provider-direct');
  const {contentHandling,...moderated}=config;
  assert.equal(preparePrivateAIConfig(moderated).contentHandling,undefined);
  assert.notEqual(fingerprint,preparePrivateAIConfig(moderated).fingerprint);
  for(const raw of [
    {...config,contentHandling:'none'},
    {...config,contentHandling:'provider-direct',transport:'openrouter'},
    {...config,schemaVersion:2},
    {...config,contentHandling:false},
    {...config,contentHandling:'moderated'}
  ])assert.throws(()=>preparePrivateAIConfig(raw),e=>e.code==='invalid_configuration');
  assert.throws(()=>createPilotDialoguePolicy({config,verifyEvidence:()=>true,moderate:()=> 'allow'}));
  assert.throws(()=>createDirectPilotDialoguePolicy({config:moderated,verifyEvidence:()=>true}));
  assert.throws(()=>createDirectPilotDialoguePolicy({config,verifyEvidence:null}));
});
test('no separate moderator is called; bounded content and exact personal scope remain required',async()=>{
  let verified=0;
  const policy=createDirectPilotDialoguePolicy({config,verifyEvidence:({plan:checked})=>{
    verified++;assert.equal(checked.fingerprint,fingerprint);return true;
  }});
  assert.equal(Object.isFrozen(policy),true);assert.equal(policy.contentHandling,'provider-direct');
  assert.equal(await policy.review(plan),true);assert.equal(verified,1);
  assert.equal(await policy.review({...plan,fingerprint:'d'.repeat(64)}),false);assert.equal(verified,1);
  assert.equal(policy.admit({...scoped,profileId:c.id,action:'create'}),true);
  assert.equal(policy.admit({...scoped,profileId:c.id,action:'send'}),true);
  assert.equal(policy.admit({...scoped,profileId:c.id,action:'delete'}),false);
  assert.equal(policy.admit({...scoped,profileId:c.id,phoneId:2,action:'send'}),false);
  assert.equal(policy.authorizeDispatch(meta),true);
  assert.equal(policy.authorizeDispatch({...meta,scopeId:'e'.repeat(64)}),false);
  assert.equal(policy.authorizeDispatch({...meta,requestId:'invalid id'}),false);
  assert.equal(policy.inputPolicy({...scoped,text:'Привет! Можно поговорить?'}),true);
  assert.equal(policy.outputPolicy({...scoped,text:'Здравствуйте, я слушаю.'}),true);
  assert.equal(policy.contextPolicy({...meta,messages}),true);
  assert.equal(verified,1,'no extra moderation or evidence network calls per content stage');
});
test('malformed text, context and cancelled requests are rejected before dispatch',()=>{
  const policy=createDirectPilotDialoguePolicy({config,verifyEvidence:()=>true});
  assert.equal(policy.inputPolicy({...scoped,text:''}),false);
  assert.equal(policy.inputPolicy({...scoped,text:'a'.repeat(8193)}),false);
  assert.equal(policy.inputPolicy({...scoped,text:'\0'}),false);
  assert.equal(policy.inputPolicy({...scoped,text:'\uD800'}),false);
  assert.equal(policy.outputPolicy({...scoped,version:2,text:'Synthetic'}),false);
  assert.equal(policy.contextPolicy({...meta,messages:[...messages,{role:'assistant',content:'extra'}]}),false);
  assert.equal(policy.contextPolicy({...meta,messages:[messages[0],{...messages[1],role:'assistant'}]}),false);
  assert.equal(policy.contextPolicy({...meta,messages:[messages[0],{...messages[1],content:'z'.repeat(131073)}]}),false);
  assert.equal(policy.contextPolicy({...meta,messages:[messages[0],{...messages[1],extra:true}]}),false);
  const c=new AbortController();c.abort();
  assert.equal(policy.authorizeDispatch({...meta,signal:c.signal}),false);
  assert.equal(policy.contextPolicy({...meta,messages,signal:c.signal}),false);
  assert.equal(policy.inputPolicy({...scoped,text:'Hello',signal:c.signal}),false);
});
test('trusted evidence remains mandatory and bounded; no model dispatch on review denial',async()=>{
  for(const verify of [()=>false,()=>({approved:true}),()=>{throw Error('private data');}]){
    const policy=createDirectPilotDialoguePolicy({config,verifyEvidence:verify,timeoutMs:100});
    assert.equal(await policy.review(plan),false);
  }
  const policy=createDirectPilotDialoguePolicy({config,verifyEvidence:()=>new Promise(()=>{}),timeoutMs:100});
  assert.equal(await policy.review(plan),false);
  const cancelled=new AbortController();cancelled.abort();
  assert.equal(await policy.review({...plan,signal:cancelled.signal}),false);
});

});
