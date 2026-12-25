import test from 'node:test';
import assert from 'node:assert/strict';
import {createNeutralSmoke,neutralSmokeMessages,runNeutralSmoke,NEUTRAL_SMOKE_TOKENIZER,NEUTRAL_SMOKE_DEFINITION,NEUTRAL_SMOKE_DEFINITION_SHA256} from '../server/private-ai-neutral-smoke.mjs';
import {preparePrivateAIConfig,createPrivateAIPilotRuntime} from '../server/private-ai-runtime.mjs';
import {WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';
const scope='a'.repeat(64),profile={id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,contextTokens:32768,outputTokens:128,inputMicrosPerMillion:300000,outputMicrosPerMillion:1000000,tokenizerId:NEUTRAL_SMOKE_TOKENIZER};
const target={phoneId:7,version:2,definitionSha256:NEUTRAL_SMOKE_DEFINITION_SHA256};
const config={schemaVersion:3,enabled:true,transport:'wavespeed',workspaceKey:scope,profile,limitMicros:50000,target,evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)]))};
function fixture(){
  const events=[],ids=new Set();
  const budget={status:async()=>({currency:'USD',limitMicros:50000,outstanding:0,heldMicros:0,spentMicros:0,usedMicros:0,requests:0}),
    reserve:async r=>{events.push(['reserve',r.ceilingMicros]);if(ids.has(r.requestId))return false;ids.add(r.requestId);return true;},
    settle:async r=>{events.push(['settle',r.outcome,r.actualMicros]);return true;}};
  const characters={readDraft:async()=>({workspaceKey:scope,phoneId:7,approvedVersion:2}),readVersion:async()=>({workspaceKey:scope,phoneId:7,version:2,definition:NEUTRAL_SMOKE_DEFINITION})};
  let reply='VELOUR_SMOKE_OK';
  const fetchImpl=async(url,init)=>{events.push(['dispatch',url]);const req=JSON.parse(init.body);assert.equal(req.model,c.model);assert.equal(req.max_completion_tokens,128);assert.ok(req.messages[1].content.includes('Synthetic inventory row 160'));
    return new Response(JSON.stringify({id:'fixture-completion',model:c.model,choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:reply}}],usage:{prompt_tokens:3000,completion_tokens:8,total_tokens:3008,prompt_tokens_details:{cached_tokens:1024,cache_creation_input_tokens:0}}}),{headers:{'Content-Type':'application/json'}});};
  return {events,opts:{config,workspace:{key:scope,store:{characters,dialogues:{},memory:{},aiBudget:()=>budget}},apiKey:'fixture-test-value-not-a-key',fetchImpl},setReply:v=>{reply=v;}};
}
test('neutral smoke exact prefix and distinct deterministic case IDs',async()=>{
  const a=neutralSmokeMessages('cold'),b=neutralSmokeMessages('warm');
  assert.equal(a[0].content,b[0].content);assert.equal(a[1].content.split('Test suffix:')[0],b[1].content.split('Test suffix:')[0]);
  assert.ok(a[1].content.length>8000);assert.notDeepEqual(a,b);assert.throws(()=>neutralSmokeMessages('arbitrary'));
  const plan=preparePrivateAIConfig(config),cold=createNeutralSmoke('cold'),warm=createNeutralSmoke('warm'),again=createNeutralSmoke('cold');
  for(const s of [cold,warm,again])assert.equal(await s.dependencies.policy.review(plan),true);
  assert.notEqual(cold.request().requestId,warm.request().requestId);
  assert.equal(cold.request().requestId,again.request().requestId);
  assert.equal(await cold.dependencies.tokenizer.countInput(a,{model:c.model}),32640);
  await assert.rejects(cold.dependencies.tokenizer.countInput(b,{model:c.model}));
  assert.equal(await cold.dependencies.policy.admit({}),false);
  assert.equal(await cold.dependencies.policy.review(preparePrivateAIConfig({...config,target:{...target,definitionSha256:'c'.repeat(64)}})),false);
  assert.equal(await cold.dependencies.policy.review(preparePrivateAIConfig({...config,limitMicros:50001})),false);
});
test('metered neutral runner rejects arbitrary context and duplicate request; no raw output',async()=>{
  const f=fixture(),smoke=createNeutralSmoke('cold'),runtime=await createPrivateAIPilotRuntime({...f.opts,...smoke.dependencies});
  await assert.rejects(runtime.gateway.generate({...smoke.request(),messages:neutralSmokeMessages('warm')}),e=>e.code==='forbidden');
  assert.deepEqual(f.events,[]);
  const result=await runNeutralSmoke({runtime,smoke});
  assert.equal(result.markerMatched,true);assert.equal(result.inputTokens,3000);assert.equal(result.conservativeCostMicros,908);
  assert.equal(result.cache.readTokens,1024);assert.equal(Object.hasOwn(result,'text'),false);
  assert.deepEqual(f.events,[['reserve',9920],['dispatch',c.endpoint],['settle','completed',908]]);
  await assert.rejects(runNeutralSmoke({runtime,smoke}),e=>e.code==='budget_exhausted');
  assert.equal(f.events.filter(e=>e[0]==='dispatch').length,1);
});
test('wrong marker is failed acceptance after actual settlement, not an automatic retry',async()=>{
  const f=fixture(),smoke=createNeutralSmoke('warm'),runtime=await createPrivateAIPilotRuntime({...f.opts,...smoke.dependencies});
  f.setReply('Neutral fixture different answer');
  const result=await runNeutralSmoke({runtime,smoke});
  assert.equal(result.markerMatched,false);assert.equal(JSON.stringify(result).includes('different answer'),false);
  assert.equal(f.events.filter(e=>e[0]==='dispatch').length,1);assert.deepEqual(f.events.at(-1),['settle','completed',908]);
});
