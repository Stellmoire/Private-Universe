import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createSupervisedDirectPilotDependencies,createReviewedDirectPilotDependencies} from '../server/pilot-direct-dependencies.mjs';
import {preparePrivateAIConfig,createPrivateAIPilotRuntime,approvedDefinitionDigest} from '../server/private-ai-runtime.mjs';
import {normalizeCharacterDefinition} from '../server/character-core.mjs';
import {SUPERVISED_INPUT_BUDGET_ID,BILLING_ENDPOINT,createWaveSpeedSupervisedBilling} from '../server/wavespeed-supervised-billing.mjs';
import {createWaveSpeedGPTProfile,WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';

const workspaceKey='a'.repeat(64),keyUuid='b'.repeat(32);
const definition=normalizeCharacterDefinition({identity:{name:'Synthetic fixture',adultStatus:'adult'},voice:{style:'Calm'}});
const target={phoneId:7,version:1,definitionSha256:approvedDefinitionDigest(definition)};
const since=Math.floor(Date.now()/1000)-60;
const config={schemaVersion:3,enabled:true,transport:'wavespeed',contentHandling:'provider-direct',workspaceKey,
  profile:{id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,contextTokens:32768,
    outputTokens:1024,inputMicrosPerMillion:480000,outputMicrosPerMillion:1000000,tokenizerId:SUPERVISED_INPUT_BUDGET_ID},
  limitMicros:90000,target,supervisedBilling:{keyUuid,since,baselineMicros:21,acceptExternalRisk:true},
  evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'c'.repeat(64)]))};
const messages=[{role:'system',content:'Synthetic service guidance.'},{role:'user',content:'Hello.'}];
const args={scopeId:workspaceKey,profileId:c.id,requestId:'fixture-request',messages};
const wire=body=>new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
const ts=()=>new Date().toISOString();
const bill=(id,requestId,charge,inputTokens=28,outputTokens=5)=>({
  uuid:id,access_key_uuid:keyUuid,billing_type:'deduct',price:charge/1e6,created_at:ts(),
  consumption:{service:'llm-server',type:'llm',consumption_type:'llm',model_name:c.model,request_id:requestId,
    input_tokens:inputTokens,output_tokens:outputTokens,total_tokens:inputTokens+outputTokens,timestamp:ts()}
});
const priorBill=bill('prior-bill','prior-request',21);
const complete={id:'fixture-completion',model:'gpt-6-luna',
  choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Hello.'}}],
  usage:{prompt_tokens:28,completion_tokens:5,total_tokens:33}};

function fixture({mutateNew=rows=>rows,mutatePage=page=>page,delayRead=false,missing=false,unexpectedPrior=false,headerId=false}={}){
  const events=[],ids=new Set(),rows=[structuredClone(priorBill)],state={spent:0,held:0,outstanding:0,requests:0,posts:0,reads:0};
  const budget={
    status:async()=>({currency:'USD',limitMicros:config.limitMicros,spentMicros:state.spent,
      heldMicros:state.held,outstanding:state.outstanding,usedMicros:state.spent+state.held,requests:state.requests}),
    reserve:async r=>{
      events.push(['reserve',r.ceilingMicros]);if(ids.has(r.requestId)||state.outstanding||state.spent+r.ceilingMicros>config.limitMicros)return false;
      ids.add(r.requestId);state.held=r.ceilingMicros;state.outstanding=1;state.requests++;return true;
    },
    settle:async r=>{
      events.push(['settle',r.outcome,r.actualMicros]);
      if(r.outcome==='uncertain')return true;
      state.spent+=r.actualMicros??0;state.held=0;state.outstanding=0;return true;
    }
  };
  const store={characters:{
    readDraft:async()=>({workspaceKey,phoneId:7,approvedVersion:1}),
    readVersion:async()=>({workspaceKey,phoneId:7,version:1,definition})
  },dialogues:{},memory:{},aiBudget:()=>budget};
  let lastCount=0,delayed=0;
  const fetchImpl=async(url,init)=>{
    assert.equal(init.redirect,'error');
    if(url===BILLING_ENDPOINT){
      state.reads++;events.push(['billing']);
      const q=JSON.parse(init.body);
      assert.equal(q.access_key_uuid,keyUuid);assert.equal(q.page,1);
      assert.equal(q.start_time,new Date(since*1000).toISOString());
      assert.ok(!JSON.stringify(q).includes('Hello.'));
      if(unexpectedPrior&&state.posts===0&&state.reads===2)rows.push(bill('foreign-bill','foreign-request',7));
      let list=structuredClone(rows);
      if(state.posts>0){
        if(delayRead&&delayed!==state.posts){delayed=state.posts;list=list.slice(0,-1);}
        else if(missing)list=list.slice(0,lastCount);
        else list=mutateNew(list);
      }
      return wire({code:200,data:mutatePage({page:1,has_more:false,items:list})});
    }
    assert.equal(url,c.endpoint);
    assert.deepEqual(JSON.parse(init.body).messages,messages);
    events.push(['dispatch']);lastCount=rows.length;state.posts++;
    const responseId='fixture-completion-'+state.posts;
    const billedId=headerId?'req-fixture-'+state.posts:responseId;
    rows.push(bill('bill-'+state.posts,billedId,17));
    return new Response(JSON.stringify({...complete,id:responseId}),{headers:{
      'Content-Type':'application/json',...(headerId?{'x-request-id':billedId}:{})}});
  };
  const deps=createSupervisedDirectPilotDependencies({config,verifyEvidence:()=>true});
  const options={config,workspace:{key:workspaceKey,store},...deps,apiKey:'fixture-test-value-not-a-key',fetchImpl};
  return {events,state,options,budget,rows};
}
const reject=(p,code)=>assert.rejects(p,e=>e.code===code);

test('supervised mode is explicit, fingerprinted and cannot silently replace strict evidence',async()=>{
  const plan=preparePrivateAIConfig(config),deps=createSupervisedDirectPilotDependencies({config,verifyEvidence:()=>true});
  assert.equal(plan.supervisedBilling.acceptExternalRisk,true);
  assert.equal(Object.isFrozen(plan.supervisedBilling),true);
  assert.equal(await deps.tokenizer.countInput(messages,{model:c.model}),31744);
  assert.throws(()=>createReviewedDirectPilotDependencies({config,framingTokens:512,verifyEvidence:()=>true,verifyBound:()=>true}));
  const {supervisedBilling,...without}=config;
  for(const raw of [without,{...config,limitMicros:90001},{...config,profile:{...config.profile,inputMicrosPerMillion:300000}},
    {...config,profile:{...config.profile,tokenizerId:'unreviewed'}},{...config,contentHandling:'moderated'},
    {...config,supervisedBilling:{...supervisedBilling,acceptExternalRisk:false}},
    {...config,loreAccess:{asOf:0,recipientAllowedIds:[]}}])
    assert.throws(()=>preparePrivateAIConfig(raw));
  assert.notEqual(plan.fingerprint,preparePrivateAIConfig({...config,supervisedBilling:{...supervisedBilling,baselineMicros:22}}).fingerprint);
  await reject(deps.tokenizer.countInput([{role:'system',content:'x'.repeat(25000)},messages[1]],{model:c.model}),'context_limit');
  const denied=createSupervisedDirectPilotDependencies({config,verifyEvidence:()=>false});
  await reject(denied.tokenizer.countInput(messages,{model:c.model}),'forbidden');
});

test('one completion is accepted only after matching actual invoice, then next may dispatch',async()=>{
  for(const headerId of [false,true]){
    const f=fixture({headerId,delayRead:true});
    const runtime=await createPrivateAIPilotRuntime(f.options);
    const first=await runtime.gateway.generate(args);
    assert.equal(first.text,'Hello.');assert.equal(first.usage.costMicros,17);
    assert.equal(f.state.spent,17);assert.equal(f.state.outstanding,0);
    assert.deepEqual(f.events,[['billing'],['reserve',16262],['billing'],['dispatch'],['billing'],['billing'],['settle','completed',17]]);
    const second=await runtime.gateway.generate({...args,requestId:'second'});
    assert.equal(second.usage.costMicros,17);assert.equal(f.state.spent,34);assert.equal(f.state.posts,2);
    // Duplicate request identifiers remain refused by durable ledger.
    await reject(runtime.gateway.generate(args),'budget_exhausted');assert.equal(f.state.posts,2);
  }
});
test('wrong invoice identity, tokens, key, amount, multiple new debits or refund fail closed across restart',async()=>{
  const variants=[
    rows=>{rows.at(-1).consumption.request_id='other-request';return rows;},
    rows=>{rows.at(-1).consumption.input_tokens++;rows.at(-1).consumption.total_tokens++;return rows;},
    rows=>{rows.at(-1).access_key_uuid='d'.repeat(32);return rows;},
    rows=>{rows.at(-1).price=0.025;return rows;},
    rows=>{rows.push(bill('second-bill','second-request',1));return rows;},
    rows=>{rows.at(-1).billing_type='refund';return rows;},
    rows=>{rows[0].price=0.000022;return rows;},
    rows=>{rows.at(-1).price=0.0000171;return rows;}
  ];
  for(const mutateNew of variants){
    const f=fixture({mutateNew}),runtime=await createPrivateAIPilotRuntime(f.options);
    await reject(runtime.gateway.generate(args),'usage_unverified');
    assert.equal(f.state.posts,1);assert.equal(f.state.outstanding,1);
    assert.equal(f.state.spent,0);assert.deepEqual(f.events.at(-1),['settle','uncertain',undefined]);
    await reject(runtime.gateway.generate({...args,requestId:'second'}),'budget_exhausted');
    await reject(createPrivateAIPilotRuntime(f.options),'accounting_unavailable');
    assert.equal(f.state.posts,1);
  }
});
test('missing invoice never triggers another paid POST; missing baseline prevents first dispatch',async()=>{
  const f=fixture({missing:true}),runtime=await createPrivateAIPilotRuntime(f.options);
  await reject(runtime.gateway.generate(args),'usage_unverified');
  assert.equal(f.state.posts,1);assert.equal(f.state.outstanding,1);
  await reject(runtime.gateway.generate({...args,requestId:'second'}),'budget_exhausted');
  const other=fixture({unexpectedPrior:true}),run=await createPrivateAIPilotRuntime(other.options);
  await reject(run.gateway.generate(args),'usage_unverified');
  assert.equal(other.state.posts,0);assert.equal(other.state.outstanding,1);
});
test('incomplete or inconsistent invoice pages block startup',async()=>{
  for(const mutatePage of [d=>({...d,has_more:true}),d=>({...d,page:2}),d=>({...d,items:[]}),d=>({...d,items:[...d.items,...d.items]})]){
    const f=fixture({mutatePage});await reject(createPrivateAIPilotRuntime(f.options),'accounting_unavailable');
    assert.equal(f.state.posts,0);
  }
});
test('billing factory performs no IO and refuses an expired history window',async()=>{
  let reads=0;
  const billing=createWaveSpeedSupervisedBilling({config:config.supervisedBilling,limitMicros:90000,
    apiKey:'fixture-test-value-not-a-key',now:()=>since+8*86400,
    readBudgetStatus:async()=>({currency:'USD',limitMicros:90000,spentMicros:0,heldMicros:0,outstanding:0,usedMicros:0}),
    fetchImpl:async()=>{reads++;throw Error('unexpected network');}});
  assert.equal(reads,0);
  await reject(billing.verifyStartup(),'usage_unverified');assert.equal(reads,0);
});

test('revoked per-turn consent during invoice preflight prevents the actual paid POST',async()=>{
  const f=fixture(),runtime=await createPrivateAIPilotRuntime(f.options);
  let checks=0;
  await reject(runtime.gateway.generate({...args,requestGuard:async()=>++checks===1}),'forbidden');
  assert.equal(checks,2);assert.equal(f.state.posts,0);
  assert.equal(f.state.outstanding,1);
  assert.deepEqual(f.events.at(-1),['settle','uncertain',undefined]);
});
test('a concurrent request cannot start while the first invoice is still pending',async()=>{
  const f=fixture(),fetchOriginal=f.options.fetchImpl;
  let entered,release;
  const waiting=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
  f.options.fetchImpl=async(url,init)=>{
    if(url===BILLING_ENDPOINT&&f.state.posts===1&&f.state.reads===2){entered();await gate;}
    return fetchOriginal(url,init);
  };
  const runtime=await createPrivateAIPilotRuntime(f.options);
  const first=runtime.gateway.generate(args);
  await waiting;
  try{
    await reject(runtime.gateway.generate({...args,requestId:'second'}),'busy');
    assert.equal(f.state.posts,1);assert.equal(f.state.outstanding,1);
  }finally{release();}
  assert.equal((await first).usage.costMicros,17);
  assert.equal(f.state.outstanding,0);
});

test('shared adapter refuses ambiguous debit and cannot replay a fenced attempt',async()=>{
  for(const variant of ['wrong-request','wrong-tokens','two-debits','revoked-before-fence','lost-response']){
    const sha=v=>createHash('sha256').update(v,'utf8').digest('hex');
    const binding={workspaceKey,characterWorkspaceKey:null,phoneId:7,characterVersion:1,
      definitionSha256:target.definitionSha256,profileId:c.id,sessionId:'fixture-chat',
      sessionRevision:0,requestId:'fixture-turn',payloadSha256:sha('Hello.')};
    const audience={profileId:c.id,provider:c.provider,operation:'chat-completions',model:c.model};
    const evidence={schemaVersion:1,consentVersion:'shared-ai-dialogue-context-v1',providerConsent:true,binding,
      grantRevision:1,tariffRevision:1,mode:'free',priceVL:0,compilerVersion:2,
      contextBytes:Buffer.byteLength(JSON.stringify(messages)),contextSha256:sha('velour-shared-ai-context-v1\0'+JSON.stringify(messages))};
    const reservationId=sha(JSON.stringify(['velour-shared-reservation-v1',workspaceKey,binding.sessionId,binding.requestId]));
    const record={schemaVersion:1,reservationId,ceilingMicros:20,audience,evidence,
      evidenceSha256:sha('velour-shared-ai-evidence-v1\0'+JSON.stringify(evidence)),quoteSha256:'c'.repeat(64),
      quoteIssuedAt:since,quoteExpiresAt:since+120};
    const encoded=JSON.stringify(record),journalSha256=sha('velour-shared-ai-journal-v1\0'+encoded);
    let status='pending',posts=0,fences=0,reads=0;
    const rows=[structuredClone(priorBill)],readReservation=async()=>({scope:workspaceKey,reservationId,journalSha256,
      status,ceilingMicros:20,profileId:c.id});
    const fetchImpl=async(url,init)=>{
      assert.equal(init.redirect,'error');
      if(url===BILLING_ENDPOINT){reads++;return wire({code:200,data:{page:1,has_more:false,items:rows}});}
      assert.equal(url,c.endpoint);posts++;
      assert.equal(status,'uncertain');
      if(variant==='lost-response')throw Error('fixture lost response');
      rows.push(bill('fixture-debit',variant==='wrong-request'?'wrong':complete.id,17,
        variant==='wrong-tokens'?29:28,5));
      if(variant==='two-debits')rows.push(bill('fixture-other','other-request',1));
      return wire(complete);
    };
    const billing=createWaveSpeedSupervisedBilling({config:config.supervisedBilling,limitMicros:90000,
      apiKey:'fixture-test-value-not-a-key',readBudgetStatus:async()=>({currency:'USD',limitMicros:90000,
        spentMicros:0,heldMicros:20,usedMicros:20,outstanding:1}),fetchImpl});
    const input={scope:workspaceKey,reservationId,journalSha256,encoded,readReservation,fence:async()=>{
      fences++;if(variant==='revoked-before-fence')throw Error('fixture denied');
      status='uncertain';
      return {reservationId,journalSha256,sessionId:binding.sessionId,revision:1,requestId:binding.requestId,
        status,dispatchAllowed:false,recoveryRequired:true};
    }};
    const sharedBilling=billing.bindShared(input);
    assert.throws(()=>billing.bindShared(input),e=>e.code==='usage_unverified');
    const profile=createWaveSpeedGPTProfile({enabled:true,...config.profile,apiKey:'fixture-test-value-not-a-key',
      countInput:()=>28,fetchImpl,sharedBilling});
    const run=async()=>{
      const output=[];
      for await(const part of profile.stream({model:c.model,messages,maxOutputTokens:1024,
        recheckBeforeProvider:async()=>true,signal:AbortSignal.timeout(10000)}))output.push(part);
      return output;
    };
    await reject(run(),['lost-response','revoked-before-fence'].includes(variant)?'provider_unavailable':'usage_unverified');
    assert.equal(posts,variant==='revoked-before-fence'?0:1);
    assert.equal(fences,1);assert.equal(status,variant==='revoked-before-fence'?'pending':'uncertain');
    assert.ok(reads>=1);assert.throws(()=>sharedBilling.takeVerifiedReceipt(),e=>e.code==='usage_unverified');
    await reject(run(),'usage_unverified');assert.equal(posts,variant==='revoked-before-fence'?0:1);
  }
});
