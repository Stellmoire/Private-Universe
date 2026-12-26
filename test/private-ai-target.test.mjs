import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePrivateAIConfig,createPrivateAIPilotRuntime,approvedDefinitionDigest} from '../server/private-ai-runtime.mjs';
import {normalizeCharacterDefinition} from '../server/character-core.mjs';
import {WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';
import {createDirectPilotDialoguePolicy} from '../server/pilot-direct-policy.mjs';
const scope='a'.repeat(64),profile={id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,contextTokens:200,outputTokens:20,inputMicrosPerMillion:300000,outputMicrosPerMillion:1000000,tokenizerId:'fixture-tokenizer'};
const definition=normalizeCharacterDefinition({identity:{name:'Synthetic fixture',adultStatus:'adult'},voice:{style:'Calm'}}),target={phoneId:7,version:2,definitionSha256:approvedDefinitionDigest(definition)};
const config={schemaVersion:3,enabled:true,transport:'wavespeed',workspaceKey:scope,profile,limitMicros:1000,target,evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)]))};
const args={scopeId:scope,profileId:c.id,requestId:'fixture-request',messages:[{role:'system',content:'Service fixture'},{role:'user',content:'Neutral fixture'}]};
const admission={workspaceKey:scope,phoneId:7,version:2,profileId:c.id,action:'create'};
const reject=(p,code)=>assert.rejects(p,e=>e.code===code);
function fixture(){
  const events=[],state={approvedVersion:2,snapshot:{workspaceKey:scope,phoneId:7,version:2,definition},changeAfterReserve:false};
  const characters={readDraft:async(actor,id)=>{assert.deepEqual(actor,{role:'personal-owner',workspaceKey:scope});assert.equal(id,7);return {workspaceKey:scope,phoneId:id,approvedVersion:state.approvedVersion};},
    readVersion:async(actor,id,version)=>{assert.equal(actor.workspaceKey,scope);assert.equal(id,7);assert.equal(version,2);return state.snapshot;}};
  const budget={status:async()=>({currency:'USD',limitMicros:1000,outstanding:0,heldMicros:0,spentMicros:0,usedMicros:0,requests:0}),
    reserve:async r=>{events.push(['reserve',r.ceilingMicros]);if(state.changeAfterReserve)state.approvedVersion=3;return true;},
    settle:async r=>{events.push(['settle',r.outcome,r.actualMicros]);return true;}};
  const opts={config,workspace:{key:scope,store:{characters,dialogues:{},memory:{},aiBudget:()=>budget}},
    apiKey:'fixture-test-value-not-a-key',tokenizer:{id:profile.tokenizerId,countInput:async()=>30},
    policy:{review:async p=>p.fingerprint===preparePrivateAIConfig(config).fingerprint,admit:async()=>true,authorizeDispatch:async()=>true,inputPolicy:async()=>true,outputPolicy:async()=>true},
    fetchImpl:async url=>{events.push(['dispatch',url]);return new Response(JSON.stringify({id:'fixture-completion',model:c.model,choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Reply'}}],usage:{prompt_tokens:28,completion_tokens:4,total_tokens:32}}),{headers:{'Content-Type':'application/json'}});}};
  return {state,events,opts};
}
test('schema 3 is explicit, off by default, and binds exact personal target digest',async()=>{
  assert.equal(preparePrivateAIConfig({schemaVersion:3,enabled:false}),null);
  const a=preparePrivateAIConfig(config);
  assert.deepEqual(a.target,target);assert.ok(Object.isFrozen(a.target));
  assert.equal(a.fingerprint,preparePrivateAIConfig({...config,target:{version:2,definitionSha256:target.definitionSha256,phoneId:7}}).fingerprint);
  assert.notEqual(a.fingerprint,preparePrivateAIConfig({...config,target:{...target,version:3}}).fingerprint);
  for(const raw of [{...config,target:undefined},{...config,target:{...target,phoneId:0}},{...config,target:{...target,definitionSha256:'bad'}},{...config,transport:'openrouter'},{...config,schemaVersion:2}])assert.throws(()=>preparePrivateAIConfig(raw),e=>e.code==='invalid_configuration');
});
test('pinned target must be an explicitly approved matching adult personal version',async()=>{
  for(const change of [f=>{f.state.approvedVersion=3;},f=>{f.state.snapshot=null;},f=>{f.state.snapshot={...f.state.snapshot,workspaceKey:null};},f=>{f.state.snapshot={...f.state.snapshot,definition:{...definition,voice:{...definition.voice,style:'Changed'}}};},f=>{f.state.snapshot={...f.state.snapshot,definition:{...definition,identity:{...definition.identity,adultStatus:'unknown'}}};}]){
    const f=fixture();change(f);await reject(createPrivateAIPilotRuntime(f.opts),'forbidden');assert.deepEqual(f.events,[]);
  }
});
test('only the pinned target is admitted; successful request preserves accounting',async()=>{
  const f=fixture(),runtime=await createPrivateAIPilotRuntime(f.opts);
  assert.deepEqual(runtime.target,target);
  assert.equal(await runtime.admit(admission),true);
  assert.equal(await runtime.admit({...admission,phoneId:8}),false);
  assert.equal(await runtime.admit({...admission,version:1}),false);
  assert.equal(await runtime.inputPolicy({...admission,phoneId:8,text:'Fixture'}),false);
  assert.equal(await runtime.outputPolicy({...admission,version:1,text:'Fixture'}),false);
  assert.equal((await runtime.gateway.generate(args)).text,'Reply');
  assert.deepEqual(f.events,[['reserve',29],['dispatch',c.endpoint],['settle','completed',13]]);
});
test('approval changes block new calls; revocation after reserve releases without dispatch',async()=>{
  const f=fixture(),runtime=await createPrivateAIPilotRuntime(f.opts);
  f.state.approvedVersion=3;
  assert.equal(await runtime.admit(admission),false);
  await reject(runtime.gateway.generate(args),'forbidden');
  assert.deepEqual(f.events,[]);
  f.state.approvedVersion=2;f.state.changeAfterReserve=true;
  await reject(runtime.gateway.generate(args),'forbidden');
  assert.deepEqual(f.events,[['reserve',29],['settle','released',undefined]]);
});

test('optional lore grant is explicit, immutable, fingerprinted and scoped to pinned target',async()=>{
  const grant={asOf:3,recipientAllowedIds:['z','a']},raw={...config,loreAccess:grant};
  const plan=preparePrivateAIConfig(raw);
  assert.deepEqual(plan.loreAccess,{asOf:3,recipientAllowedIds:['a','z']});
  assert.ok(Object.isFrozen(plan.loreAccess.recipientAllowedIds));
  assert.equal(plan.fingerprint,preparePrivateAIConfig({...raw,loreAccess:{asOf:3,recipientAllowedIds:['a','z']}}).fingerprint);
  assert.notEqual(plan.fingerprint,preparePrivateAIConfig(config).fingerprint);
  assert.notEqual(plan.fingerprint,preparePrivateAIConfig({...raw,loreAccess:{...grant,asOf:4}}).fingerprint);
  for(const g of [{asOf:-1,recipientAllowedIds:[]},{asOf:3,recipientAllowedIds:['a','a']},{asOf:3,recipientAllowedIds:['bad id']},{...grant,extra:true}])assert.throws(()=>preparePrivateAIConfig({...config,loreAccess:g}),e=>e.code==='invalid_configuration');
  const f=fixture();f.opts.config=raw;f.opts.workspace.store.lore={loadContext:async()=>null};f.opts.policy.review=async p=>p.fingerprint===plan.fingerprint;
  const runtime=await createPrivateAIPilotRuntime(f.opts);
  const binding={workspaceKey:scope,characterWorkspaceKey:scope,phoneId:7,version:2,sessionId:'fixture'};
  assert.deepEqual(await runtime.loreAccess(binding),plan.loreAccess);
  await reject(runtime.loreAccess({...binding,phoneId:8}),'forbidden');
  await reject(runtime.loreAccess({...binding,characterWorkspaceKey:null}),'forbidden');
  f.state.approvedVersion=3;await reject(runtime.loreAccess(binding),'forbidden');
});

test('provider-direct runtime rejects wrong policy and issues only the selected GPT request',async()=>{
  const direct={...config,contentHandling:'provider-direct'};
  const f=fixture();f.opts.config=direct;
  await reject(createPrivateAIPilotRuntime(f.opts),'invalid_configuration');
  const policy=createDirectPilotDialoguePolicy({config:direct,verifyEvidence:()=>true});
  f.opts.policy=policy;
  const runtime=await createPrivateAIPilotRuntime(f.opts);
  assert.equal(await runtime.admit(admission),true);
  assert.equal(await runtime.inputPolicy({...admission,text:'Привет'}),true);
  assert.equal(await runtime.outputPolicy({...admission,text:'Здравствуйте'}),true);
  assert.equal((await runtime.gateway.generate(args)).text,'Reply');
  assert.deepEqual(f.events,[['reserve',29],['dispatch',c.endpoint],['settle','completed',13]]);
  const normal=fixture();normal.opts.policy=policy;
  await reject(createPrivateAIPilotRuntime(normal.opts),'invalid_configuration');
});
