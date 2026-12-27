import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,chmodSync,symlinkSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {openPrivateAIForServer,openOptionalPrivateAIForServer} from '../server/private-ai-startup.mjs';
import {preparePrivateAIConfig,approvedDefinitionDigest} from '../server/private-ai-runtime.mjs';
import {normalizeCharacterDefinition} from '../server/character-core.mjs';
import {WAVESPEED_GPT6_LUNA as c} from '../server/wavespeed-gpt-adapter.mjs';
import {createDirectPilotDialoguePolicy} from '../server/pilot-direct-policy.mjs';
const author='123456789',digest=v=>createHash('sha256').update(v).digest('hex'),scope=digest('velour-personal-v1:'+author);
const definition=normalizeCharacterDefinition({identity:{name:'Synthetic fixture',adultStatus:'adult'},voice:{style:'Calm'}});
const target={phoneId:7,version:2,definitionSha256:approvedDefinitionDigest(definition)};
const profile={id:c.id,model:c.model,provider:c.provider,providerLabel:c.providerLabel,contextTokens:200,outputTokens:20,inputMicrosPerMillion:300000,outputMicrosPerMillion:1000000,tokenizerId:'fixture-tokenizer'};
const config={schemaVersion:3,enabled:true,transport:'wavespeed',workspaceKey:scope,profile,limitMicros:1000,target,evidence:Object.fromEntries(['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'].map(k=>[k,'b'.repeat(64)]))};
const credential='fixture-test-value-not-a-key';
const args={scopeId:scope,profileId:c.id,requestId:'fixture-request',messages:[{role:'system',content:'Service fixture'},{role:'user',content:'Neutral fixture'}]};
const reject=(p,code)=>assert.rejects(p,e=>e.code===code);
function fixture(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'velour-pilot-')));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const sourceRoot=join(root,'source'),dataDir=join(root,'data'),media=join(root,'media'),secrets=join(root,'operator');
  for(const p of [sourceRoot,dataDir,media,secrets])mkdirSync(p,{mode:0o700});
  const configPath=join(secrets,'config.json'),approvalPath=join(secrets,'approval.json'),keyPath=join(secrets,'credential.txt');
  const write=(p,v)=>writeFileSync(p,typeof v==='string'?v:JSON.stringify(v),{mode:0o600});
  const approval={schemaVersion:1,fingerprint:preparePrivateAIConfig(config).fingerprint,credentialSha256:digest(credential),issuedAt:100,expiresAt:200};
  write(configPath,config);write(approvalPath,approval);write(keyPath,credential+'\n');
  const env={VELOUR_AI_MODE:'pilot',VELOUR_AI_ACTIVATION_CONFIRM:'operator-approved-paid-pilot',VELOUR_MEDIA_ROOT:media,VELOUR_AI_CONFIG_FILE:configPath,VELOUR_AI_APPROVAL_FILE:approvalPath,VELOUR_AI_KEY_FILE:keyPath};
  const events=[],state={at:150,approved:true,allowContext:true,denyAfterReserve:false,held:false};
  const budget={status:async()=>({currency:'USD',limitMicros:1000,outstanding:0,heldMicros:0,spentMicros:0,usedMicros:0,requests:0}),
    reserve:async r=>{events.push(['reserve',r.ceilingMicros]);state.held=true;return true;},
    settle:async r=>{events.push(['settle',r.outcome,r.actualMicros]);state.held=false;return true;}};
  const characters={readDraft:async()=>({workspaceKey:scope,phoneId:7,approvedVersion:2}),readVersion:async()=>({workspaceKey:scope,phoneId:7,version:2,definition})};
  const store={registeredPersonalWorkspaces:async()=>[{key:scope,store:{characters,dialogues:{},memory:{},aiBudget:()=>budget}}],personalFor:async()=>{throw Error('must never provision');}};
  const policy={review:async p=>state.approved&&p.fingerprint===approval.fingerprint,admit:async()=>true,authorizeDispatch:async()=>true,inputPolicy:async()=>true,outputPolicy:async()=>true,
    contextPolicy:async a=>Object.isFrozen(a.messages)&&a.messages[1].content==='Neutral fixture'&&state.allowContext&&(!state.denyAfterReserve||!state.held)};
  const dependencies={tokenizer:{id:profile.tokenizerId,countInput:async()=>30},policy};
  const fetchImpl=async url=>{events.push(['dispatch',url]);return new Response(JSON.stringify({id:'fixture-completion',model:c.model,choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Reply'}}],usage:{prompt_tokens:28,completion_tokens:4,total_tokens:32}}),{headers:{'Content-Type':'application/json'}});};
  return {options:{env,backend:'postgresql',studioMode:'personal',store,author,sourceRoot,dataDir,dependencies,fetchImpl,now:()=>state.at},events,state,write,approval,approvalPath,configPath,keyPath};
}
test('stock startup is inert without an explicit pilot and trusted dependencies',async t=>{
  assert.equal(await openPrivateAIForServer({env:{}}),null);
  const f=fixture(t);
  assert.equal(await openPrivateAIForServer({...f.options,env:{...f.options.env,VELOUR_AI_MODE:'off'},dependencies:null}),null);
  for(const override of [{dependencies:null},{backend:'sqlite'},{studioMode:'off'},{author:'234567890'},{env:{...f.options.env,VELOUR_AI_ACTIVATION_CONFIRM:'wrong'}},{store:{registeredPersonalWorkspaces:async()=>[]}}])await assert.rejects(openPrivateAIForServer({...f.options,...override}));
  assert.deepEqual(f.events,[]);
});
test('protected files, exact credential/config approval and expiry are mandatory',async t=>{
  const f=fixture(t);
  chmodSync(f.keyPath,0o644);await assert.rejects(openPrivateAIForServer(f.options));chmodSync(f.keyPath,0o600);
  const link=f.keyPath+'-link';symlinkSync(f.keyPath,link);
  await assert.rejects(openPrivateAIForServer({...f.options,env:{...f.options.env,VELOUR_AI_KEY_FILE:link}}));
  f.write(f.approvalPath,{...f.approval,credentialSha256:'c'.repeat(64)});await assert.rejects(openPrivateAIForServer(f.options));
  f.write(f.approvalPath,{...f.approval,expiresAt:100000});await assert.rejects(openPrivateAIForServer(f.options));
  f.write(f.approvalPath,f.approval);f.state.at=200;await assert.rejects(openPrivateAIForServer(f.options));
  f.state.at=150;f.write(f.configPath,{...config,limitMicros:999});await assert.rejects(openPrivateAIForServer(f.options));
  assert.deepEqual(f.events,[]);
});
test('approved startup has no provider traffic until generation; full context and expiry block dispatch',async t=>{
  const f=fixture(t),runtime=await openPrivateAIForServer(f.options);
  assert.deepEqual(f.events,[]);assert.deepEqual(runtime.target,target);
  await reject(runtime.gateway.generate({...args,messages:[...args.messages.slice(0,1),{role:'user',content:'Unapproved fixture'}]}),'forbidden');
  assert.deepEqual(f.events,[]);
  f.state.denyAfterReserve=true;await reject(runtime.gateway.generate(args),'forbidden');
  assert.deepEqual(f.events,[['reserve',29],['settle','released',undefined]]);
  f.state.denyAfterReserve=false;f.events.length=0;
  assert.equal((await runtime.gateway.generate(args)).text,'Reply');
  assert.deepEqual(f.events,[['reserve',29],['dispatch',c.endpoint],['settle','completed',13]]);
  f.events.length=0;f.state.at=200;
  await reject(runtime.gateway.generate(args),'forbidden');assert.deepEqual(f.events,[]);
  f.state.at=150;rmSync(f.approvalPath);
  await reject(runtime.gateway.generate(args),'forbidden');assert.deepEqual(f.events,[]);
});

test('protected startup requires fresh fingerprint and matching reviewed provider-direct policy',async t=>{
  const f=fixture(t),direct={...config,contentHandling:'provider-direct'};
  f.write(f.configPath,direct);
  await assert.rejects(openPrivateAIForServer(f.options),'old approval does not authorize direct mode');
  f.write(f.approvalPath,{...f.approval,fingerprint:preparePrivateAIConfig(direct).fingerprint});
  await assert.rejects(openPrivateAIForServer(f.options),'old policy does not authorize direct mode');
  f.options.dependencies.policy=createDirectPilotDialoguePolicy({config:direct,verifyEvidence:()=>true});
  const runtime=await openPrivateAIForServer(f.options);
  assert.deepEqual(f.events,[],'startup must never call GPT or moderation');
  assert.equal((await runtime.gateway.generate(args)).text,'Reply');
  assert.deepEqual(f.events,[['reserve',29],['dispatch',c.endpoint],['settle','completed',13]]);
});

test('optional trusted assembly fails closed on expired, missing, malformed or rejected evidence',async t=>{
  const f=fixture(t),{dependencies,...options}=f.options;
  let calls=0;
  const assemble=()=>{calls++;return dependencies;};
  f.state.at=200;
  assert.equal(await openOptionalPrivateAIForServer(options,assemble),null);
  f.state.at=150;f.state.approved=false;
  assert.equal(await openOptionalPrivateAIForServer(options,assemble),null);
  f.state.approved=true;f.write(f.approvalPath,'invalid json');
  assert.equal(await openOptionalPrivateAIForServer(options,assemble),null);
  rmSync(f.approvalPath);
  assert.equal(await openOptionalPrivateAIForServer(options,assemble),null);
  f.write(f.approvalPath,f.approval);
  assert.equal(await openOptionalPrivateAIForServer(options,()=>{throw Error('private evidence rejected');}),null);
  assert.equal(await openOptionalPrivateAIForServer(options,async()=>{throw Error('private assembly rejected');}),null);
  assert.equal(calls,4);
  assert.deepEqual(f.events,[]);
  assert.equal(await openOptionalPrivateAIForServer({...options,env:{}},assemble),null);
  assert.equal(await openOptionalPrivateAIForServer({...options,env:{...options.env,VELOUR_AI_MODE:'off'}},assemble),null);
  assert.equal(calls,4);
  await assert.rejects(openOptionalPrivateAIForServer({...options,env:{...options.env,VELOUR_AI_MODE:'unknown'}},assemble));
  await assert.rejects(openOptionalPrivateAIForServer(f.options,assemble));
  assert.equal(calls,4);
  const runtime=await openOptionalPrivateAIForServer(options,assemble);
  assert.deepEqual(runtime.target,target);
  assert.deepEqual(f.events,[]);
  f.state.at=200;
  await reject(runtime.gateway.generate(args),'forbidden');
  assert.deepEqual(f.events,[]);
});
