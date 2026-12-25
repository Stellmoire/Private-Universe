import test from 'node:test';
import assert from 'node:assert/strict';
import {createOpenRouterProfile,reportedCostMicros} from '../server/openrouter-adapter.mjs';
import {createModelGateway} from '../server/model-gateway.mjs';
const messages=[{role:'system',content:'Service fixture'},{role:'user',content:'Neutral fixture'}];
const config={enabled:true,id:'fixture',model:'fixture/text',provider:'fixture-host',providerLabel:'Fixture Host',apiKey:'fixture-test-value-not-a-key',contextTokens:200,outputTokens:20,inputMicrosPerMillion:1000000,outputMicrosPerMillion:2000000,countInput:async()=>30};
const envelope={id:'fixture-generation',model:config.model,provider:config.providerLabel};
const delta=(content,finish_reason=null)=>({...envelope,choices:[{index:0,delta:{content},finish_reason}]});
const usage=(cost=0.0000123)=>({...envelope,choices:[],usage:{prompt_tokens:28,completion_tokens:4,total_tokens:32,cost}});
const encode=(records)=>records.map(r=>'data: '+(typeof r==='string'?r:JSON.stringify(r))+'\r\n\r\n').join('');
const complete=[delta('Привет '),delta('мир','stop'),usage(),'[DONE]'];
function response(records,{status=200,type='text/event-stream; charset=utf-8'}={}){
  const wire=new TextEncoder().encode(': fixture heartbeat\r\n\r\n'+encode(records));
  return new Response(new ReadableStream({start(c){for(let i=0;i<wire.length;i+=7)c.enqueue(wire.slice(i,i+7));c.close();}}),{status,headers:{'Content-Type':type}});
}
async function run(records,options={}){
  const seen=[],accounting=[];
  const profile=createOpenRouterProfile({...config,fetchImpl:async(url,init)=>{seen.push({url,init});return response(records,options);}});
  const gateway=createModelGateway({profiles:[profile],enabled:true,authorize:async()=>true,
    budget:{reserve:async r=>{accounting.push(['reserve',r.ceilingMicros]);return true;},settle:async r=>{accounting.push(['settle',r.outcome,r.actualMicros]);return true;}}});
  let value,error;try{value=await gateway.generate({scopeId:'fixture_scope',requestId:'fixture_request',profileId:'fixture',messages});}catch(e){error=e;}
  return {value,error,seen,accounting};
}
test('pinned model and privacy routing, split UTF-8 SSE, reported cost reserved and settled',async()=>{
  const {value,error,seen,accounting}=await run(complete);
  assert.equal(error,undefined);
  assert.deepEqual(value,{text:'Привет мир',usage:{inputTokens:28,outputTokens:4,costMicros:13},profileId:'fixture'});
  assert.equal(seen.length,1);const {url,init}=seen[0];assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(init.redirect,'error');assert.equal(init.method,'POST');
  assert.deepEqual(JSON.parse(init.body),{model:config.model,messages,stream:true,max_tokens:20,provider:{only:['fixture-host'],allow_fallbacks:false,require_parameters:true,data_collection:'deny',zdr:true}});
  assert.deepEqual(accounting,[['reserve',70],['settle','completed',13]]);
});
test('strict opt in and concrete model and provider configuration',()=>{
  assert.throws(()=>createOpenRouterProfile({...config,enabled:false}),e=>e.code==='disabled');
  for(const model of ['openrouter/auto','fixture/text:free','https://invalid.example','fixture/text?x=1'])assert.throws(()=>createOpenRouterProfile({...config,model}),e=>e.code==='invalid_registry');
  assert.throws(()=>createOpenRouterProfile({...config,provider:'*'}),e=>e.code==='invalid_registry');
});
test('provider failures and invalid terminal usage leave a single uncertain reservation',async()=>{
  const cases=[
    [complete.slice(0,-1),{}],
    [[delta('partial','length'),usage(),'[DONE]'],{}],
    [[delta('partial','content_filter'),usage(),'[DONE]'],{}],
    [[delta('partial','stop'),'[DONE]'],{}],
    [[delta('reply','stop'),usage(0.001),'[DONE]'],{}],
    [[delta('reply','stop'),{...usage(),provider:'Unexpected host'},'[DONE]'],{}],
    [[{...delta('reply'),error:{message:'private detail'}}],{}],
    [[{...envelope,choices:[{index:0,delta:{tool_calls:[{}]},finish_reason:null}]}],{}],
    [complete,{status:429}],
    [complete,{type:'application/json'}]
  ];
  for(const [records,options] of cases){
    const r=await run(records,options);assert.ok(r.error);assert.equal(r.seen.length,1);
    assert.deepEqual(r.accounting,[['reserve',70],['settle','uncertain',undefined]]);
    assert.ok(!r.error.message.includes('private detail'));
  }
});
test('decimal cost rounding avoids floating multiplication drift',()=>{
  for(const [v,expected] of [[0,0],[0.000001,1],[0.00000101,2],[0.0000123,13],[1.23,1230000],[1e-20,1]])assert.equal(reportedCostMicros(v),expected);
  for(const v of [undefined,null,-1,Infinity,'0.01'])assert.throws(()=>reportedCostMicros(v),e=>e.code==='usage_unverified');
});
