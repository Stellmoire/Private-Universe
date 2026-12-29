import test from 'node:test';
import assert from 'node:assert/strict';
import {createWaveSpeedGPTProfile,WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';
import {createModelGateway} from '../server/model-gateway.mjs';
import {preparePrivateAIConfig,createPrivateAIPilotRuntime} from '../server/private-ai-runtime.mjs';
const profile={id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,contextTokens:200,outputTokens:20,inputMicrosPerMillion:300000,outputMicrosPerMillion:1000000,tokenizerId:'fixture-tokenizer'};
const messages=[{role:'system',content:'Service fixture'},{role:'user',content:'Neutral fixture'}];
const scope='a'.repeat(64),args={scopeId:scope,requestId:'fixture-request',profileId:c.id,messages};
const complete={id:'fixture-completion',model:c.model,choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Привет!',reasoning_content:'not forwarded'}}],
  usage:{prompt_tokens:28,completion_tokens:4,total_tokens:32,prompt_tokens_details:{cached_tokens:8},completion_tokens_details:{reasoning_tokens:1}}};
function response(body=complete,options={}){
  const wire=new TextEncoder().encode(' \n\t'+(typeof body==='string'?body:JSON.stringify(body)));
  return new Response(new ReadableStream({start(s){for(let i=0;i<wire.length;i+=7)s.enqueue(wire.slice(i,i+7));s.close();}}),
    {status:options.status??200,headers:{'Content-Type':options.contentType??'application/json; charset=utf-8'}});
}
const config={schemaVersion:2,enabled:true,transport:'wavespeed',workspaceKey:scope,profile,limitMicros:1000,evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)]))};
const settings={...profile,enabled:true,apiKey:'fixture-test-value-not-a-key',countInput:async()=>30};
async function run(body=complete,options={}){
  const seen=[],accounting=[];
  const p=createWaveSpeedGPTProfile({...settings,fetchImpl:async(url,init)=>{seen.push({url,init});return response(body,options);}});
  const gateway=createModelGateway({profiles:[p],enabled:true,authorize:async()=>true,
    budget:{reserve:async r=>{accounting.push(['reserve',r.ceilingMicros]);return true;},settle:async r=>{accounting.push(['settle',r.outcome,r.actualMicros]);return true;}}});
  let value,error;try{value=await gateway.generate(args);}catch(e){error=e;}
  return {value,error,seen,accounting};
}
test('WaveSpeed model and origin are pinned; fragmented JSON, token usage, conservative tariff',async()=>{
  const {value,error,seen,accounting}=await run();
  assert.equal(error,undefined);
  assert.deepEqual(value,{text:'Привет!',usage:{inputTokens:28,outputTokens:4,costMicros:13,cache:{readTokens:8,writeTokens:null,estimatedMicros:null}},profileId:c.id});
  assert.deepEqual(accounting,[['reserve',29],['settle','completed',13]]);
  assert.equal(seen.length,1);const {url,init}=seen[0];assert.equal(url,c.endpoint);
  assert.equal(init.redirect,'error');assert.equal(init.method,'POST');
  assert.deepEqual(JSON.parse(init.body),{model:c.model,messages,stream:false,max_completion_tokens:20});
});
test('wrong model, errors in HTTP 200, incomplete replies, missing or excess usage never retry',async()=>{
  for(const [body,options] of [[{error:{message:'private detail'}},{}],[{...complete,model:'other/model'},{}],
    [{...complete,choices:[{...complete.choices[0],finish_reason:'length'}]},{}],
    [{...complete,choices:[{...complete.choices[0],message:{role:'assistant',content:'Reply',tool_calls:[{}]}}]},{}],
    [{...complete,usage:null},{}],[{...complete,usage:{prompt_tokens:31,completion_tokens:4,total_tokens:35}},{}],
    [{...complete,usage:{prompt_tokens:28,completion_tokens:21,total_tokens:49}},{}],
    [{...complete,usage:{...complete.usage,completion_tokens_details:{reasoning_tokens:5}}},{}],
    [{...complete,usage:{...complete.usage,prompt_tokens_details:{cached_tokens:8,cache_read_input_tokens:9}}},{}],
    [{...complete,usage:{...complete.usage,prompt_tokens_details:{cached_tokens:20,cache_creation_input_tokens:9}}},{}],
    ['{',{}],[' '.repeat(262145),{}],[complete,{status:429}],[complete,{contentType:'text/html'}]]){
    const r=await run(body,options);assert.ok(r.error);assert.equal(r.seen.length,1);
    assert.deepEqual(r.accounting,[['reserve',29],['settle','uncertain',undefined]]);
    assert.ok(!r.error.message.includes('private detail'));
  }
});
test('only the exact observed WaveSpeed Luna upstream response alias is accepted',async()=>{
  // The trusted endpoint and request model remain provider-prefixed.
  const alias=await run({...complete,model:'gpt-6-luna'});
  assert.equal(alias.error,undefined);
  assert.equal(alias.value.text,'Привет!');
  assert.deepEqual(alias.accounting,[['reserve',29],['settle','completed',13]]);
  assert.equal(JSON.parse(alias.seen[0].init.body).model,c.model);
  for(const other of ['other/gpt-6-luna','gpt-6-luna-extra','Gpt-6-luna','openai/gpt-6-luna-extra']){
    const result=await run({...complete,model:other});
    assert.equal(result.error?.code,'invalid_provider_response');
    assert.deepEqual(result.accounting,[['reserve',29],['settle','uncertain',undefined]]);
  }
});

test('profile is explicit, bounded and cannot route to a different provider',()=>{
  assert.throws(()=>createWaveSpeedGPTProfile({...settings,enabled:false}),e=>e.code==='disabled');
  for(const override of [{id:'other'},{model:'other/model'},{provider:'openrouter'},{contextTokens:32769},{outputTokens:1025},{inputMicrosPerMillion:100000}]){
    assert.throws(()=>createWaveSpeedGPTProfile({...settings,...override}),e=>e.code==='invalid_registry');
  }
  const plan=preparePrivateAIConfig(config);assert.equal(plan.transport,'wavespeed');
  assert.notEqual(plan.fingerprint,preparePrivateAIConfig({...config,transport:'openrouter'}).fingerprint);
  assert.throws(()=>preparePrivateAIConfig({...config,transport:'auto'}),e=>e.code==='invalid_configuration');
});
test('runtime selects WaveSpeed only on reviewed explicit transport and uses scoped ledger',async()=>{
  const plan=preparePrivateAIConfig(config),events=[];
  const budget={status:async()=>({currency:'USD',limitMicros:1000,outstanding:0,heldMicros:0,spentMicros:0,usedMicros:0,requests:0}),
    reserve:async r=>{events.push(['reserve',r.ceilingMicros]);return true;},settle:async r=>{events.push(['settle',r.outcome,r.actualMicros]);return true;}};
  const runtime=await createPrivateAIPilotRuntime({config,workspace:{key:scope,store:{characters:{},dialogues:{},memory:{},aiBudget:()=>budget}},
    apiKey:settings.apiKey,tokenizer:{id:profile.tokenizerId,countInput:settings.countInput},
    policy:{review:async p=>p.fingerprint===plan.fingerprint,admit:async()=>true,authorizeDispatch:async()=>true,inputPolicy:async()=>true,outputPolicy:async()=>true},
    fetchImpl:async url=>{events.push(['dispatch',url]);return response();}});
  const result=await runtime.gateway.generate(args);
  assert.equal(result.usage.costMicros,13);
  assert.deepEqual(result.usage.cache,{readTokens:8,writeTokens:null,estimatedMicros:null});
  assert.equal(plan.cacheContract,'wavespeed-luna-prefix-v1');
  assert.deepEqual(events,[['reserve',29],['dispatch',c.endpoint],['settle','completed',13]]);
});

test('cold, warm and missing cache counters retain full reservation; estimates never change settlement',async()=>{
  for(const [details,expected] of [
    [{cached_tokens:0,cache_creation_input_tokens:28},{readTokens:0,writeTokens:28,estimatedMicros:6}],
    [{cached_tokens:28,cache_creation_input_tokens:0},{readTokens:28,writeTokens:0,estimatedMicros:3}],
    [undefined,{readTokens:null,writeTokens:null,estimatedMicros:null}]
  ]){
    const r=await run({...complete,usage:{...complete.usage,prompt_tokens_details:details}});
    assert.equal(r.error,undefined);
    assert.deepEqual(r.value.usage.cache,expected);
    assert.deepEqual(r.accounting,[['reserve',29],['settle','completed',13]]);
  }
});
