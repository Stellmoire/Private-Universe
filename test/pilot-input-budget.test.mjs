import test from 'node:test';
import assert from 'node:assert/strict';
import {createPilotInputBudget,PILOT_INPUT_BUDGET_ID} from '../server/pilot-input-budget.mjs';
import {createModelGateway} from '../server/model-gateway.mjs';
import {WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';
const config={schemaVersion:3,enabled:true,transport:'wavespeed',workspaceKey:'a'.repeat(64),
  profile:{id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,contextTokens:32768,
    outputTokens:1024,inputMicrosPerMillion:300000,outputMicrosPerMillion:1000000,tokenizerId:PILOT_INPUT_BUDGET_ID},
  limitMicros:50000,target:{phoneId:1,version:1,definitionSha256:'c'.repeat(64)},
  evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)]))};
const messages=[{role:'system',content:'Synthetic fixture'},{role:'user',content:'Привет, мир 🌙'}];
const make=(verifyBound=()=>true)=>createPilotInputBudget({config,framingTokens:512,verifyBound});
const opts={model:c.model};
const reject=(p,code)=>assert.rejects(p,e=>e.code===code);

test('review receives exact bound without dialogue and returns full input reserve',async()=>{
  let checked;
  const tokenizer=make(bound=>{checked=bound;return true;});
  assert.equal(tokenizer.id,PILOT_INPUT_BUDGET_ID);
  assert.equal(await tokenizer.countInput(messages,opts),31744);
  assert.equal(checked.plan.profile.model,c.model);
  assert.equal(checked.framingTokens,512);
  assert.equal(checked.inputCeiling,31744);
  assert.equal(Object.isFrozen(checked),true);
  assert.equal(JSON.stringify(checked).includes('Привет'),false);
});
test('byte guard handles Unicode, escaping and framing; invalid envelopes never reach verifier',async()=>{
  let calls=0;
  const t=make(()=>{calls++;return true;});
  const bad=[...messages,{role:'assistant',content:'extra'}];
  await reject(t.countInput(bad,opts),'context_limit');
  await reject(t.countInput([messages[0],{role:'user',content:'я'.repeat(16000)}],opts),'context_limit');
  await reject(t.countInput([messages[0],{role:'user',content:'"'.repeat(16000)}],opts),'context_limit');
  await reject(t.countInput([messages[0],{role:'user',content:'\uD800'}],opts),'context_limit');
  await reject(t.countInput(messages,{model:'other'}),'context_limit');
  assert.equal(calls,0);
});
test('review denial, exception, nonboolean result and cancellation fail closed',async()=>{
  for(const verify of [()=>false,()=>({approved:true}),()=>{throw Error('private');}]){
    await reject(make(verify).countInput(messages,opts),'forbidden');
  }
  const controller=new AbortController();
  controller.abort();
  await reject(make().countInput(messages,{...opts,signal:controller.signal}),'cancelled');
  const running=new AbortController();
  await reject(make(()=>{running.abort();return true;}).countInput(messages,{...opts,signal:running.signal}),'cancelled');
});
test('gateway reserves full cap and settles measured usage, never discounting cache estimates',async()=>{
  const events=[];
  const profile={...config.profile,countInput:make().countInput,async *stream(){
    yield {type:'delta',text:'Neutral reply'};
    yield {type:'usage',inputTokens:100,outputTokens:20,cache:{readTokens:null,writeTokens:null}};
  }};
  // A non-cache fixture profile isolates the reservation arithmetic from
  // the existing independent WaveSpeed cache contract.
  profile.id='fixture-budget';
  profile.stream=async function*(){yield {type:'delta',text:'Neutral reply'};yield {type:'usage',inputTokens:100,outputTokens:20};};
  const gateway=createModelGateway({enabled:true,profiles:[profile],authorize:()=>true,budget:{
    reserve:r=>{events.push(r.ceilingMicros);return true;},
    settle:r=>{events.push([r.outcome,r.actualMicros]);return true;}
  }});
  const result=await gateway.generate({scopeId:config.workspaceKey,requestId:'fixture',profileId:profile.id,messages});
  assert.equal(result.usage.costMicros,50);
  assert.deepEqual(events,[10548,['completed',50]]);
});
test('unknown or invalid configuration is rejected',()=>{
  assert.throws(()=>createPilotInputBudget({config,framingTokens:0,verifyBound:()=>true}));
  assert.throws(()=>createPilotInputBudget({config,framingTokens:512}));
  assert.throws(()=>createPilotInputBudget({config:{...config,profile:{...config.profile,tokenizerId:'other'}},framingTokens:512,verifyBound:()=>true}));
});
