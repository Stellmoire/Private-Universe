import test from 'node:test';
import assert from 'node:assert/strict';
import {createReviewedDirectPilotDependencies} from '../server/pilot-direct-dependencies.mjs';
import {preparePrivateAIConfig,createPrivateAIPilotRuntime,approvedDefinitionDigest} from '../server/private-ai-runtime.mjs';
import {normalizeCharacterDefinition} from '../server/character-core.mjs';
import {PILOT_INPUT_BUDGET_ID} from '../server/pilot-input-budget.mjs';
import {WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';

const workspaceKey='a'.repeat(64);
const definition=normalizeCharacterDefinition({identity:{name:'Synthetic fixture',adultStatus:'adult'},voice:{style:'Calm'}});
const target={phoneId:7,version:2,definitionSha256:approvedDefinitionDigest(definition)};
const config={schemaVersion:3,enabled:true,transport:'wavespeed',contentHandling:'provider-direct',workspaceKey,
  profile:{id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,contextTokens:32768,
    outputTokens:1024,inputMicrosPerMillion:300000,outputMicrosPerMillion:1000000,tokenizerId:PILOT_INPUT_BUDGET_ID},
  limitMicros:50000,target,evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)]))};
const plan=preparePrivateAIConfig(config),messages=[
  {role:'system',content:'Synthetic service guidance.'},
  {role:'user',content:'Hello. Can we talk about books?'}
];
const options={model:c.model};
const make=(opts={})=>createReviewedDirectPilotDependencies({
  config,framingTokens:512,verifyEvidence:()=>true,verifyBound:()=>true,...opts
});
const rejects=(p,code)=>assert.rejects(p,e=>e.code===code);

test('factory is inert, immutable and pins independently verified plan for both callbacks',async()=>{
  let evidence=0,bounds=0,reviewed;
  const dependencies=make({
    verifyEvidence:({plan:current,signal})=>{
      evidence++;assert.equal(signal.aborted,false);
      assert.equal(current.fingerprint,plan.fingerprint);
      reviewed=JSON.stringify(current);
      return true;
    },
    verifyBound:(contract,{signal})=>{
      bounds++;assert.equal(signal?.aborted??false,false);
      assert.equal(contract.plan.fingerprint,plan.fingerprint);
      assert.equal(contract.framingTokens,512);
      assert.equal(contract.inputCeiling,31744);
      assert.equal(contract.method,'utf8-envelope-plus-reviewed-framing-v1');
      assert.ok(!JSON.stringify(contract).includes('Hello. Can we talk'));
      return true;
    }
  });
  assert.equal(Object.isFrozen(dependencies),true);
  assert.equal(Object.isFrozen(dependencies.tokenizer),true);
  assert.equal(Object.isFrozen(dependencies.policy),true);
  assert.equal(dependencies.policy.contentHandling,'provider-direct');
  assert.equal(dependencies.tokenizer.id,PILOT_INPUT_BUDGET_ID);
  assert.equal(evidence,0);assert.equal(bounds,0,'no verifier or remote request during assembly');
  assert.equal(await dependencies.policy.review(plan),true);
  assert.equal(await dependencies.tokenizer.countInput(messages,options),31744);
  assert.equal(evidence,1);assert.equal(bounds,1);
  assert.ok(!reviewed.includes('Hello. Can we talk'));
});

test('same explicit dependencies pass pinned private runtime and generate one mocked GPT request',async()=>{
  const deps=make(),events=[];
  const budget={
    status:async()=>({currency:'USD',limitMicros:50000,outstanding:0,heldMicros:0,spentMicros:0,usedMicros:0,requests:0}),
    reserve:async r=>{events.push(['reserve',r.ceilingMicros]);return true;},
    settle:async r=>{events.push(['settle',r.outcome,r.actualMicros]);return true;}
  };
  const store={characters:{
    readDraft:async()=>({workspaceKey,phoneId:7,approvedVersion:2}),
    readVersion:async()=>({workspaceKey,phoneId:7,version:2,definition})
  },dialogues:{},memory:{},aiBudget:()=>budget};
  const runtime=await createPrivateAIPilotRuntime({config,workspace:{key:workspaceKey,store},tokenizer:deps.tokenizer,
    policy:deps.policy,apiKey:'fixture-test-value-not-a-key',
    fetchImpl:async(url,args)=>{
      events.push(['dispatch',url]);
      assert.equal(args.method,'POST');
      assert.equal(JSON.parse(args.body).model,c.model);
      assert.deepEqual(JSON.parse(args.body).messages,messages);
      return new Response(JSON.stringify({id:'synthetic-completion',model:c.model,
        choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'We can talk.'}}],
        usage:{prompt_tokens:28,completion_tokens:4,total_tokens:32}}),{headers:{'Content-Type':'application/json'}});
    }});
  const admit={workspaceKey,phoneId:7,version:2,profileId:c.id,action:'create'};
  assert.equal(await runtime.admit(admit),true);
  assert.equal(await runtime.admit({...admit,phoneId:8}),false);
  assert.equal(await runtime.inputPolicy({...admit,text:'Can we talk?'}),true);
  assert.equal(await runtime.outputPolicy({...admit,text:'Yes.'}),true);
  assert.equal((await runtime.gateway.generate({scopeId:workspaceKey,profileId:c.id,requestId:'fixture-request',messages})).text,'We can talk.');
  assert.deepEqual(events,[['reserve',10548],['dispatch',c.endpoint],['settle','completed',13]]);
});
test('unknown or moderated configuration cannot construct dependencies',()=>{
  const {contentHandling,...moderated}=config;
  for(const changed of [
    moderated,{...config,contentHandling:'moderated'},
    {...config,profile:{...config.profile,tokenizerId:'unreviewed'}},
    {...config,profile:{...config.profile,model:'other/model'}},
    {...config,profile:{...config.profile,provider:'not-wavespeed'}},
    {...config,limitMicros:0},{...config,target:{...target,version:0}}
  ])assert.throws(()=>make({config:changed}),e=>e.code==='invalid_configuration');
  for(const override of [
    {verifyEvidence:undefined},{verifyBound:undefined},
    {verifyEvidence:true},{verifyBound:true},
    {framingTokens:0},{framingTokens:40000},
    {timeoutMs:0},{timeoutMs:5001}
  ])assert.throws(()=>make(override));
});
test('denied, wrong-type or thrown evidence and bounds prevent any provider call',async()=>{
  for(const review of [()=>false,()=>({approved:true}),()=>{throw Error('private review data');}]){
    const dependencies=make({verifyEvidence:review});
    assert.equal(await dependencies.policy.review(plan),false);
  }
  for(const review of [()=>false,()=>({approved:true}),()=>{throw Error('private bound data');}]){
    const dependencies=make({verifyBound:review});
    await rejects(dependencies.tokenizer.countInput(messages,options),'forbidden');
  }
  const dependencies=make();
  const controller=new AbortController();controller.abort();
  assert.equal(await dependencies.policy.review({...plan,signal:controller.signal}),false);
  await rejects(dependencies.tokenizer.countInput(messages,{...options,signal:controller.signal}),'cancelled');
  await rejects(dependencies.tokenizer.countInput([...messages,{role:'assistant',content:'extra'}],options),'context_limit');
  assert.equal(await dependencies.policy.review({...plan,fingerprint:'f'.repeat(64)}),false);
});
