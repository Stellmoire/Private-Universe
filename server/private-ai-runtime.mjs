// #210: explicit operator-side assembly. No environment reads, dynamic imports,
// network probes, account secrets, or production activation at module load.
import {createHash} from 'node:crypto';
import {createOpenRouterProfile} from './openrouter-adapter.mjs';
import {createWaveSpeedGPTProfile,waveSpeedGPTProfileValid} from './wavespeed-gpt-adapter.mjs';
import {CACHE_CONTRACT} from './prompt-cache.mjs';
import {createWaveSpeedSupervisedBilling,supervisedBillingValid,SUPERVISED_INPUT_BUDGET_ID,SUPERVISED_MAX_MICROS} from './wavespeed-supervised-billing.mjs';
import {normalizeCharacterDefinition} from './character-core.mjs';
import {createModelGateway,ModelGatewayError} from './model-gateway.mjs';
const fail=code=>{throw new ModelGatewayError(code);};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const exact=(v,ks)=>Boolean(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k)));
const evidenceKeys=['terms','privacy','pricing','tokenizer','moderation','restoreReconciliation'];
const profileKeys=['id','model','provider','providerLabel','contextTokens','outputTokens','inputMicrosPerMillion','outputMicrosPerMillion','tokenizerId'];
const profileValid=p=>exact(p,profileKeys)&&id(p.id)&&id(p.tokenizerId)&&
  typeof p.model==='string'&&p.model.length<=160&&/^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/.test(p.model)&&!p.model.startsWith('openrouter/')&&
  typeof p.provider==='string'&&p.provider.length<=100&&/^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)?$/.test(p.provider)&&
  typeof p.providerLabel==='string'&&p.providerLabel.trim().length>0&&p.providerLabel.length<=100&&
  int(p.contextTokens,2,2000000)&&int(p.outputTokens,1,32768)&&p.outputTokens<p.contextTokens&&
  int(p.inputMicrosPerMillion,1,1000000000)&&int(p.outputMicrosPerMillion,1,1000000000);
// The digest is computed from the exact normalized version, not a mutable draft.
export function approvedDefinitionDigest(definition){
  return createHash('sha256').update(JSON.stringify(normalizeCharacterDefinition(definition))).digest('hex');
}
const targetKeys=['phoneId','version','definitionSha256'];
const targetValid=t=>exact(t,targetKeys)&&int(t.phoneId,1,Number.MAX_SAFE_INTEGER)&&int(t.version,1,64)&&key(t.definitionSha256);
const loreAccessValid=a=>exact(a,['asOf','recipientAllowedIds'])&&int(a.asOf,0,1000000000)&&
  Array.isArray(a.recipientAllowedIds)&&a.recipientAllowedIds.length<=64&&a.recipientAllowedIds.every(id)&&
  new Set(a.recipientAllowedIds).size===a.recipientAllowedIds.length;
export function preparePrivateAIConfig(raw=null){
  if(raw===null||(exact(raw,['schemaVersion','enabled'])&&[1,2,3].includes(raw.schemaVersion)&&raw.enabled===false))return null;
  const legacy=raw?.schemaVersion===1;
  const transport=legacy?'openrouter':raw?.transport,pinned=raw?.schemaVersion===3;
  const hasLore=pinned&&Object.hasOwn(raw,'loreAccess');
  const providerDirect=pinned&&Object.hasOwn(raw,'contentHandling');
  const supervised=Boolean(raw&&Object.hasOwn(raw,'supervisedBilling'));
  const keys=['schemaVersion','enabled','workspaceKey','profile','limitMicros','evidence',...(legacy?[]:['transport']),...(pinned?['target']:[]),...(hasLore?['loreAccess']:[]),...(providerDirect?['contentHandling']:[]),...(supervised?['supervisedBilling']:[])];
  if(!exact(raw,keys)||![1,2,3].includes(raw.schemaVersion)||!['openrouter','wavespeed'].includes(transport)||
    (pinned&&(transport!=='wavespeed'||!targetValid(raw.target)))||(hasLore&&!loreAccessValid(raw.loreAccess))||
    (providerDirect&&raw.contentHandling!=='provider-direct')||
    (supervised!== (raw.profile?.tokenizerId===SUPERVISED_INPUT_BUDGET_ID))||
    (supervised&&(!pinned||!providerDirect||hasLore||!supervisedBillingValid(raw.supervisedBilling)||
      raw.limitMicros>SUPERVISED_MAX_MICROS||raw.profile?.inputMicrosPerMillion<480000))||
    raw.enabled!==true||!key(raw.workspaceKey)||!profileValid(raw.profile)||
    (transport==='wavespeed'&&!waveSpeedGPTProfileValid(raw.profile))||
    !int(raw.limitMicros,1,1000000000000)||!exact(raw.evidence,evidenceKeys)||!evidenceKeys.every(k=>key(raw.evidence[k])))fail('invalid_configuration');
  // Stable field order, independent of JSON input key order. Fingerprint is
  // a review binding, not evidence that the underlying review is correct.
  const profile=Object.freeze(Object.fromEntries(profileKeys.map(k=>[k,raw.profile[k]])));
  const evidence=Object.freeze(Object.fromEntries(evidenceKeys.map(k=>[k,raw.evidence[k]])));
  const plan={schemaVersion:raw.schemaVersion,enabled:true,workspaceKey:raw.workspaceKey,currency:'USD',profile,limitMicros:raw.limitMicros,evidence,...(legacy?{}:{transport}),...(transport==='wavespeed'?{cacheContract:CACHE_CONTRACT}:{}),...(pinned?{target:Object.freeze(Object.fromEntries(targetKeys.map(k=>[k,raw.target[k]])))}:{}),...(hasLore?{loreAccess:Object.freeze({asOf:raw.loreAccess.asOf,recipientAllowedIds:Object.freeze([...raw.loreAccess.recipientAllowedIds].sort())})}:{}),...(providerDirect?{contentHandling:raw.contentHandling}:{}),...(supervised?{supervisedBilling:Object.freeze({keyUuid:raw.supervisedBilling.keyUuid,since:raw.supervisedBilling.since,baselineMicros:raw.supervisedBilling.baselineMicros,acceptExternalRisk:true})}:{})};
  return Object.freeze({...plan,fingerprint:createHash('sha256').update(JSON.stringify(plan)).digest('hex')});
}
export async function createPrivateAIPilotRuntime({config=null,workspace,apiKey,tokenizer,policy,fetchImpl=globalThis.fetch}={}){
  const plan=preparePrivateAIConfig(config);
  if(!plan)return null;
  const scope=plan.workspaceKey,p=plan.profile,store=workspace?.store;
  if((plan.contentHandling==='provider-direct')!==(policy?.contentHandling==='provider-direct'))fail('invalid_configuration');
  if(workspace?.key!==scope||!store?.characters||!store.dialogues||!store.memory||typeof store.aiBudget!=='function'||
    (plan.loreAccess&&typeof store.lore?.loadContext!=='function')||
    tokenizer?.id!==p.tokenizerId||typeof tokenizer.countInput!=='function'||
    !policy||['review','admit','authorizeDispatch','inputPolicy','outputPolicy'].some(k=>typeof policy[k]!=='function')||
    (policy.contextPolicy!==undefined&&typeof policy.contextPolicy!=='function'))fail('invalid_configuration');
  // Bind the reviewed function references once. They may consult current
  // authoritative policy/evidence state on each call.
  const currentReview=policy.review.bind(policy),admit=policy.admit.bind(policy),dispatch=policy.authorizeDispatch.bind(policy);
  const inputPolicy=policy.inputPolicy.bind(policy),outputPolicy=policy.outputPolicy.bind(policy);
  const contextPolicy=policy.contextPolicy?.bind(policy)??null;
  const countInput=tokenizer.countInput.bind(tokenizer);
  // No automatic approval, copying, or use of a canonical/guest snapshot.
  // Read only the explicitly selected personal version through the repository ACL.
  async function targetCurrent(){
    if(!plan.target)return true;
    const t=plan.target,actor={role:'personal-owner',workspaceKey:scope};
    try{
      const draft=await store.characters.readDraft(actor,t.phoneId);
      if(!draft||draft.workspaceKey!==scope||draft.phoneId!==t.phoneId||draft.approvedVersion!==t.version)return false;
      const snapshot=await store.characters.readVersion(actor,t.phoneId,t.version);
      return Boolean(snapshot&&snapshot.workspaceKey===scope&&snapshot.phoneId===t.phoneId&&snapshot.version===t.version&&
        snapshot.definition?.identity?.adultStatus==='adult'&&approvedDefinitionDigest(snapshot.definition)===t.definitionSha256);
    }catch{return false;}
  }
  async function reviewed(){
    try{return await currentReview(plan)===true&&await targetCurrent();}catch{return false;}
  }
  if(!await reviewed())fail('forbidden');
  const budget=store.aiBudget({currency:'USD',limitMicros:plan.limitMicros});
  if(!budget||typeof budget.status!=='function'||typeof budget.reserve!=='function'||typeof budget.settle!=='function')fail('accounting_unavailable');
  const status=await budget.status();
  if(status?.currency!=='USD'||status.limitMicros!==plan.limitMicros||
    status.outstanding!==0||status.heldMicros!==0||!int(status.spentMicros,0,plan.limitMicros)||
    status.usedMicros!==status.spentMicros||!int(status.requests,0,4095))fail('accounting_unavailable');
  // This separately approved mode settles from itemized provider debits,
  // not a claim that the byte reservation is a proven tokenizer bound.
  const billing=plan.supervisedBilling?createWaveSpeedSupervisedBilling({config:plan.supervisedBilling,
    limitMicros:plan.limitMicros,apiKey,fetchImpl,readBudgetStatus:()=>budget.status()}):null;
  if(billing){try{if(await billing.verifyStartup()!==true)fail('accounting_unavailable');}catch{fail('accounting_unavailable');}}
  const factory=plan.transport==='wavespeed'?createWaveSpeedGPTProfile:createOpenRouterProfile;
  const profile=factory({enabled:true,id:p.id,model:p.model,provider:p.provider,providerLabel:p.providerLabel,
    apiKey,contextTokens:p.contextTokens,outputTokens:p.outputTokens,inputMicrosPerMillion:p.inputMicrosPerMillion,
    outputMicrosPerMillion:p.outputMicrosPerMillion,countInput,fetchImpl,...(billing?{billing}:{})});
  const bound=args=>args?.workspaceKey===scope&&int(args.phoneId,1,Number.MAX_SAFE_INTEGER)&&int(args.version,1,64)&&
    (!plan.target||args.phoneId===plan.target.phoneId&&args.version===plan.target.version);
  async function dispatchAllowed(args){
    if(args?.scopeId!==scope||args.profileId!==p.id||args.signal?.aborted||!await reviewed()||args.signal?.aborted)return false;
    try{
      const {messages,...metadata}=args;
      if(await dispatch({...metadata,fingerprint:plan.fingerprint})!==true||args.signal?.aborted)return false;
      if(contextPolicy){
        if(await contextPolicy({...metadata,messages,fingerprint:plan.fingerprint})!==true||args.signal?.aborted)return false;
        // Recheck after potentially slow policy evaluation, still before dispatch.
        if(!await reviewed())return false;
      }
      return !args.signal?.aborted;
    }catch{return false;}
  }
  const gateway=createModelGateway({enabled:true,profiles:[profile],budget,maxConcurrent:1,maxOutputBytes:8192,
    ...(billing?{deadlineMs:60000}:{}),
    authorize:dispatchAllowed,beforeDispatch:dispatchAllowed});
  return Object.freeze({workspaceKey:scope,profileId:p.id,gateway,...(plan.target?{target:plan.target}:{}),
    ...(plan.loreAccess?{async loreAccess(binding){
      if(!bound(binding)||binding.characterWorkspaceKey!==scope||!id(binding.sessionId)||!await reviewed())fail('forbidden');
      return plan.loreAccess;
    }}:{}),
    async admit(args){
      if(!bound(args)||args.profileId!==p.id||!['create','send'].includes(args.action)||!await reviewed())return false;
      try{return await admit({...args,fingerprint:plan.fingerprint})===true;}catch{return false;}
    },
    async inputPolicy(args){
      if(!bound(args)||typeof args.text!=='string'||!await reviewed())return false;
      try{return await inputPolicy({...args,fingerprint:plan.fingerprint})===true;}catch{return false;}
    },
    async outputPolicy(args){
      if(!bound(args)||typeof args.text!=='string'||!await reviewed())return false;
      try{return await outputPolicy({...args,fingerprint:plan.fingerprint})===true;}catch{return false;}
    }
  });
}
