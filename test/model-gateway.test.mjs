import test from 'node:test';
import assert from 'node:assert/strict';
import {createModelGateway,ModelGatewayError} from '../server/model-gateway.mjs';
const request={scopeId:'fixture_scope',requestId:'fixture_request',profileId:'neutral',messages:[{role:'system',content:'Service instructions'},{role:'user',content:'Synthetic context'}]};
const profile=extra=>({id:'neutral',model:'fixture-model',contextTokens:100,outputTokens:20,inputMicrosPerMillion:1000000,outputMicrosPerMillion:2000000,countInput:async()=>30,
  stream:async function*(){yield {type:'delta',text:'Good '};yield {type:'delta',text:'evening.'};yield {type:'usage',inputTokens:30,outputTokens:4};},...extra});
function fixture(options={}){
  const events=[];
  const budget={reserve:async r=>{events.push(['reserve',r.ceilingMicros]);return true;},settle:async r=>{events.push(['settle',r.outcome,r.actualMicros]);return true;}};
  return {events,gateway:createModelGateway({profiles:[profile()],enabled:true,authorize:async()=>true,budget,...options})};
}
const rejects=(p,code)=>assert.rejects(p,e=>e instanceof ModelGatewayError&&e.code===code);
test('stream chunks normalized, exact integer budget reserved before dispatch and settled once',async()=>{
  const {gateway,events}=fixture();
  const result=await gateway.generate(request);
  assert.deepEqual(result,{text:'Good evening.',usage:{inputTokens:30,outputTokens:4,costMicros:38},profileId:'neutral'});
  assert.deepEqual(events,[['reserve',70],['settle','completed',38]]);
  assert.equal(gateway.status().active,0);
});
test('default-off, admission, allowlisted model, input and budget gates precede dispatch',async()=>{
  let sends=0;const p=profile({stream:async function*(){sends++;}});
  for(const [options,req,code] of [
    [{enabled:false},request,'disabled'],
    [{authorize:async()=>false},request,'forbidden'],
    [{}, {...request,profileId:'not_registered'},'model_unavailable'],
    [{profiles:[profile({countInput:async()=>90,stream:p.stream})]},request,'context_limit'],
    [{budget:{reserve:async()=>false,settle:async()=>{throw Error('must not settle');}}},request,'budget_exhausted'],
    [{}, {...request,messages:[{role:'assistant',content:'x'}]},'invalid_context']
  ]){
    const {gateway}=fixture({profiles:[p],...options});await rejects(gateway.generate(req),code);
  }
  assert.equal(sends,0);
});
test('provider errors sanitized, ambiguous charges held, no retry or fallback',async()=>{
  let sends=0;const {gateway,events}=fixture({profiles:[profile({stream:async function*(){sends++;yield {type:'delta',text:'partial'};throw Error('sensitive provider detail');}})]});
  await rejects(gateway.generate(request),'provider_unavailable');
  assert.equal(sends,1);assert.deepEqual(events,[['reserve',70],['settle','uncertain',undefined]]);
});
test('missing usage, oversized output and usage beyond reservation fail closed',async()=>{
  const cases=[
    [async function*(){yield {type:'delta',text:'partial'};},'usage_unverified',65536],
    [async function*(){yield {type:'delta',text:'123456789'};},'output_limit',8],
    [async function*(){yield {type:'delta',text:'reply'};yield {type:'usage',inputTokens:31,outputTokens:1};},'usage_unverified',65536]
  ];
  for(const [stream,code,maxOutputBytes] of cases){
    const {gateway,events}=fixture({profiles:[profile({stream})],maxOutputBytes});
    await rejects(gateway.generate(request),code);assert.equal(events.at(-1)[1],'uncertain');
  }
});
test('cancel and deadline interrupt an awaited provider, reserve retained as uncertain',async()=>{
  const never=()=>new Promise(()=>{});
  const first=fixture({profiles:[profile({stream:never})],deadlineMs:30});
  await rejects(first.gateway.generate(request),'deadline');assert.equal(first.events.at(-1)[1],'uncertain');
  const controller=new AbortController(),second=fixture({profiles:[profile({stream:async()=>{controller.abort();return never();}})]});
  await rejects(second.gateway.generate({...request,signal:controller.signal}),'cancelled');assert.equal(second.events.at(-1)[1],'uncertain');
});
test('concurrency and ambiguous settlement block further dispatches',async()=>{
  let release,entered;
  const gate=new Promise(r=>release=r),ready=new Promise(r=>entered=r);
  const {gateway}=fixture({maxConcurrent:1,authorize:async()=>{entered();await gate;return true;}});
  const first=gateway.generate(request);await ready;
  await rejects(gateway.generate({...request,requestId:'second'}),'busy');
  release();await first;
  const broken=fixture({budget:{reserve:async()=>true,settle:async()=>false}});
  await rejects(broken.gateway.generate(request),'accounting_unavailable');
  assert.equal(broken.gateway.status().accountingBlocked,true);
  await rejects(broken.gateway.generate({...request,requestId:'second'}),'accounting_unavailable');
  const uncertain=fixture({budget:{reserve:async()=>{throw Error('lost acknowledgement');},settle:async()=>true}});
  await rejects(uncertain.gateway.generate(request),'provider_unavailable');
  assert.equal(uncertain.gateway.status().accountingBlocked,true);
});

test('reported cost profiles require explicit bounded actual usage, not assumed tariff',async()=>{
  for(const [chargedMicros,valid] of [[13,true],[0,true],[71,false],[undefined,false]]){
    const {gateway,events}=fixture({profiles:[profile({usageCost:'reported',stream:async function*(){yield {type:'delta',text:'Reply'};yield {type:'usage',inputTokens:30,outputTokens:4,chargedMicros};}})]});
    if(valid){
      assert.equal((await gateway.generate(request)).usage.costMicros,chargedMicros);
      assert.deepEqual(events,[['reserve',70],['settle','completed',chargedMicros]]);
    }else{
      await rejects(gateway.generate(request),'usage_unverified');
      assert.deepEqual(events,[['reserve',70],['settle','uncertain',undefined]]);
    }
  }
});

test('request-specific consent is checked after durable hold and before provider dispatch',async()=>{
  let sends=0,reviewed=false;
  const {gateway,events}=fixture({profiles:[profile({stream:async function*(){sends++;yield {type:'delta',text:'Reply'};yield {type:'usage',inputTokens:30,outputTokens:1};}})],
    beforeDispatch:async()=>{reviewed=true;return true;}});
  await rejects(gateway.generate({...request,requestGuard:async()=>{
    assert.equal(reviewed,true);assert.deepEqual(events,[['reserve',70]]);return false;
  }}),'forbidden');
  assert.equal(sends,0);assert.deepEqual(events,[['reserve',70],['settle','released',undefined]]);
  const next=await gateway.generate({...request,requestId:'another',requestGuard:async()=>true});
  assert.equal(next.text,'Reply');assert.equal(sends,1);
});
