import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePrivateAIConfig,createPrivateAIPilotRuntime} from '../server/private-ai-runtime.mjs';
import {privateAIRuntimeValid,dispatchPrivateAI} from '../server/private-ai-api.mjs';
const scope='a'.repeat(64),profile={id:'fixture',model:'fixture/text',provider:'fixture-host',providerLabel:'Fixture Host',contextTokens:200,outputTokens:20,inputMicrosPerMillion:1000000,outputMicrosPerMillion:2000000,tokenizerId:'fixture-tokenizer'};
const config={schemaVersion:1,enabled:true,workspaceKey:scope,profile,limitMicros:1000,evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)]))};
const args={scopeId:scope,profileId:'fixture',requestId:'fixture-request',messages:[{role:'system',content:'Fixture system'},{role:'user',content:'Fixture user'}]};
const target={workspaceKey:scope,profileId:'fixture',phoneId:1,version:1,action:'create'};
const reject=(p,code)=>assert.rejects(p,e=>e.code===code);
function fixture(){
  const events=[],state={approved:true,dispatch:true,denyAfterReserve:false,held:0,spent:0,requests:0};
  const budget={
    status:async()=>({currency:'USD',limitMicros:1000,outstanding:state.held?1:0,heldMicros:state.held,spentMicros:state.spent,usedMicros:state.spent+state.held,requests:state.requests}),
    reserve:async r=>{events.push(['reserve',r.ceilingMicros]);if(state.held)return false;state.held=r.ceilingMicros;state.requests++;return true;},
    settle:async r=>{events.push(['settle',r.outcome,r.actualMicros]);if(r.outcome==='uncertain')return true;state.held=0;state.spent+=r.actualMicros??0;return true;}
  };
  const workspace={key:scope,store:{characters:{},dialogues:{},memory:{},aiBudget:opts=>{assert.deepEqual(opts,{currency:'USD',limitMicros:1000});return budget;}}};
  const fingerprint=preparePrivateAIConfig(config).fingerprint;
  const policy={review:async p=>state.approved&&p.fingerprint===fingerprint,admit:async a=>a.fingerprint===fingerprint,
    authorizeDispatch:async a=>state.dispatch&&a.fingerprint===fingerprint&&(!state.denyAfterReserve||!state.held),
    inputPolicy:async a=>a.text==='Allowed',outputPolicy:async a=>a.text==='Reply'};
  const tokenizer={id:'fixture-tokenizer',countInput:async()=>30};
  const fetchImpl=async()=>{
    events.push(['dispatch']);
    const e={id:'fixture-generation',model:profile.model,provider:profile.providerLabel};
    const body=[{...e,choices:[{index:0,delta:{content:'Reply'},finish_reason:'stop'}]},
      {...e,choices:[],usage:{prompt_tokens:28,completion_tokens:4,total_tokens:32,cost:0.0000123}},'[DONE]'].map(v=>'data: '+(typeof v==='string'?v:JSON.stringify(v))+'\n\n').join('');
    return new Response(body,{headers:{'Content-Type':'text/event-stream'}});
  };
  return {events,state,budget,workspace,policy,tokenizer,options:{config,workspace,policy,tokenizer,apiKey:'fixture-test-value-not-a-key',fetchImpl}};
}
test('configuration defaults off and binds deterministic review fingerprint',async()=>{
  assert.equal(preparePrivateAIConfig(),null);
  assert.equal(await createPrivateAIPilotRuntime(),null);
  assert.equal(await createPrivateAIPilotRuntime({config:{schemaVersion:1,enabled:false}}),null);
  const reversed=Object.fromEntries(Object.entries(config.profile).reverse());
  const a=preparePrivateAIConfig(config);
  assert.equal(a.fingerprint,preparePrivateAIConfig({...config,profile:reversed}).fingerprint);
  assert.notEqual(a.fingerprint,preparePrivateAIConfig({...config,limitMicros:1001}).fingerprint);
  assert.ok(Object.isFrozen(a.profile)&&Object.isFrozen(a.evidence));
  for(const raw of [{...config,apiKey:'not accepted'},{...config,limitMicros:0},{...config,profile:{...profile,inputMicrosPerMillion:0}},
    {...config,profile:{...profile,model:'openrouter/auto'}},{...config,evidence:{...config.evidence,privacy:''}}]){
    assert.throws(()=>preparePrivateAIConfig(raw),e=>e.code==='invalid_configuration');
  }
});
test('runtime requires exact owner scope, reviewed tokenizer, current approval and clean accounting',async()=>{
  const f=fixture();
  await reject(createPrivateAIPilotRuntime({...f.options,workspace:{...f.workspace,key:'c'.repeat(64)}}),'invalid_configuration');
  await reject(createPrivateAIPilotRuntime({...f.options,tokenizer:{...f.tokenizer,id:'wrong'}}),'invalid_configuration');
  await reject(createPrivateAIPilotRuntime({...f.options,policy:{...f.policy,review:async()=>false}}),'forbidden');
  f.state.held=70;
  await reject(createPrivateAIPilotRuntime(f.options),'accounting_unavailable');
  f.state.held=0;f.state.spent=1001;
  await reject(createPrivateAIPilotRuntime(f.options),'accounting_unavailable');
  assert.deepEqual(f.events,[]);
});
test('owner runtime composes policies, reported cost, and durable ledger interface',async()=>{
  const f=fixture(),runtime=await createPrivateAIPilotRuntime(f.options);
  assert.equal(privateAIRuntimeValid(runtime),true);
  assert.equal(await runtime.admit(target),true);
  assert.equal(await runtime.admit({...target,workspaceKey:'c'.repeat(64)}),false);
  assert.equal(await runtime.inputPolicy({...target,text:'Allowed'}),true);
  assert.equal(await runtime.inputPolicy({...target,text:'Blocked'}),false);
  assert.equal(await runtime.outputPolicy({...target,text:'Reply'}),true);
  const result=await runtime.gateway.generate(args);
  assert.equal(result.usage.costMicros,13);
  assert.deepEqual(f.events,[['reserve',70],['dispatch'],['settle','completed',13]]);
  assert.equal(f.state.held,0);
  await reject(dispatchPrivateAI({route:{sessionId:null,resource:null},method:'GET',workspace:{...f.workspace,key:'c'.repeat(64)},runtime}),'forbidden');
});
test('revoked review or post-reservation policy denial never dispatches',async()=>{
  const f=fixture(),runtime=await createPrivateAIPilotRuntime(f.options);
  f.state.approved=false;
  await reject(runtime.gateway.generate(args),'forbidden');
  assert.deepEqual(f.events,[]);
  f.state.approved=true;f.state.denyAfterReserve=true;
  await reject(runtime.gateway.generate(args),'forbidden');
  assert.deepEqual(f.events,[['reserve',70],['settle','released',undefined]]);
  assert.equal(f.state.held,0);
});
