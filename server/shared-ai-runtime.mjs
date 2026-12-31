// #278: explicit server-only composition. Not wired to app/startup.
// Never use the legacy gateway: admission already owns the durable hold.
import {createHash} from 'node:crypto';
import {validId} from './auth.mjs';
import {DialogueError} from './dialogue-engine.mjs';
import {createWaveSpeedGPTProfile,waveSpeedGPTProfileValid,WAVESPEED_GPT6_LUNA as MODEL} from './wavespeed-gpt-adapter.mjs';
import {createWaveSpeedSupervisedBilling,supervisedBillingValid,SUPERVISED_MAX_BYTES,SUPERVISED_MAX_MICROS} from './wavespeed-supervised-billing.mjs';
import {SHARED_AI_CONTEXT_CONSENT} from './shared-ai-turn-context.mjs';
const fail=code=>{throw new DialogueError(code);};
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
const audience=Object.freeze({profileId:MODEL.id,provider:MODEL.provider,operation:'chat-completions',model:MODEL.model});
const allowedPreflight=new Set(['forbidden','not_found','conflict','pending','request_conflict','session_limit','invalid_request',
  'invalid_context','invalid_consent','quote_unavailable','wallet_unavailable','budget_unavailable','journal_unavailable']);
const safePreflight=e=>{if(e?.message==='ai_target_forbidden')fail('forbidden');if(allowedPreflight.has(e?.code))fail(e.code);fail('accounting_unavailable');};
function policy(fn,args){try{return fn(Object.freeze(args))===true;}catch{return false;}}

export function createSharedAIRuntime({enabled=false,repository,quoteContract,profile,supervisedBilling,globalLimitMicros,
  apiKey,verifyEvidence,inputPolicy,outputPolicy,fetchImpl=globalThis.fetch,now=()=>Math.floor(Date.now()/1000),deadlineMs=30000}={}){
  if(enabled!==true)fail('disabled');
  if(!repository||['aiSessions','aiTurnAdmission','sharedAiBudget'].some(k=>typeof repository[k]!=='function')||
    typeof quoteContract?.verify!=='function'||typeof quoteContract?.issue!=='function'||!waveSpeedGPTProfileValid(profile)||
    profile.inputMicrosPerMillion<480000||!supervisedBillingValid(supervisedBilling)||
    !int(globalLimitMicros,1,SUPERVISED_MAX_MICROS)||!int(deadlineMs,100,120000)||
    [verifyEvidence,inputPolicy,outputPolicy,fetchImpl,now].some(fn=>typeof fn!=='function'))fail('invalid_configuration');
  // Project only reviewed parameters. Full allowance is a conservative
  // reservation estimate, not a measured tokenizer or provider hard cap.
  const p=Object.freeze({id:profile.id,model:profile.model,provider:profile.provider,providerLabel:profile.providerLabel,
    contextTokens:profile.contextTokens,outputTokens:profile.outputTokens,inputMicrosPerMillion:profile.inputMicrosPerMillion,
    outputMicrosPerMillion:profile.outputMicrosPerMillion});
  const inputCeiling=p.contextTokens-p.outputTokens;
  const ceilingMicros=Number((BigInt(inputCeiling)*BigInt(p.inputMicrosPerMillion)+
    BigInt(p.outputTokens)*BigInt(p.outputMicrosPerMillion)+999999n)/1000000n);
  if(!int(ceilingMicros,1,globalLimitMicros))fail('invalid_configuration');
  const config=Object.freeze({...supervisedBilling});
  const core={schemaVersion:1,audience,profile:p,globalLimitMicros,ceilingMicros,
    keyScopeSha256:hash('velour-shared-key-v1\0'+config.keyUuid.replaceAll('-','')),
    since:config.since,baselineMicros:config.baselineMicros,
    requiredEvidence:Object.freeze(['dedicated-shared-key','legacy-writer-disabled','restore-reconciled','pricing','privacy','terms','moderation'])};
  const plan=Object.freeze({...core,fingerprint:hash('velour-shared-runtime-v1\0'+JSON.stringify(core))});
  const budget=repository.sharedAiBudget({limitMicros:globalLimitMicros});
  const billing=createWaveSpeedSupervisedBilling({config,limitMicros:globalLimitMicros,apiKey,
    readBudgetStatus:()=>budget.status(),fetchImpl,now});
  async function review(parent){
    const signal=AbortSignal.any([parent,AbortSignal.timeout(3000)]);
    if(signal.aborted)return false;
    let stop;
    try{
      const cancelled=new Promise(resolve=>{stop=()=>resolve(false);signal.addEventListener('abort',stop,{once:true});});
      const result=await Promise.race([Promise.resolve().then(()=>signal.aborted?false:verifyEvidence(Object.freeze({plan,signal}))),cancelled]);
      return !signal.aborted&&result===true;
    }catch{return false;}
    finally{signal.removeEventListener('abort',stop);}
  }
  function contextOK(prepared){
    const messages=prepared?.context?.messages??prepared?.messages;
    return Array.isArray(messages)&&messages.length===2&&messages.every((m,i)=>exact(m,['role','content'])&&
      m.role===(i===0?'system':'user')&&typeof m.content==='string'&&m.content.isWellFormed()&&
      m.content.trim()&&!m.content.includes('\0'))&&
      Buffer.byteLength(JSON.stringify(messages),'utf8')<=Math.min(SUPERVISED_MAX_BYTES,inputCeiling);
  }
  return Object.freeze({
    // Trusted server binds the authenticated principal. No public factory,
    // caller-selected key/cap/model or externally supplied callback in submit.
    forPrincipal({userId,guard}={}){
      if(!validId(userId)||typeof guard!=='function')fail('invalid_configuration');
      const sessions=repository.aiSessions({userId,guard});
      async function prepareOffer(turn,signal){
        if(signal.aborted||!await review(signal))fail('forbidden');
        let pre;try{pre=await sessions.prepareTurnContext({turn,consentVersion:SHARED_AI_CONTEXT_CONSENT});}catch(e){safePreflight(e);}
        if(pre.binding.profileId!==p.id||!contextOK(pre))fail('invalid_context');
        if(pre.grant.mode!=='free'||pre.priceVL!==0)fail('wallet_unavailable');
        if(!policy(inputPolicy,{workspaceKey:pre.binding.workspaceKey,target:pre.binding,text:turn.text})||signal.aborted)fail('forbidden');
        return pre;
      }
      function deadline(external){return external?AbortSignal.any([external,AbortSignal.timeout(deadlineMs)]):AbortSignal.timeout(deadlineMs);}
      const service={
        // Preview only: no durable consent, budget mutation or provider IO.
        async quote(input,{signal:external}={}){
          if(!exact(input,['sessionId','expectedRevision','requestId','text','policyRevision','definitionSha256']))fail('invalid_request');
          const turn=Object.freeze({...input,providerConsent:true}),signal=deadline(external);
          const pre=await prepareOffer(turn,signal);
          let offer;try{offer=quoteContract.issue({binding:pre.binding,grant:pre.grant,tariff:pre.tariff});}catch{fail('quote_unavailable');}
          if(signal.aborted)fail('forbidden');
          return Object.freeze({currency:'VL',priceVL:0,mode:'free',
            offer:Object.freeze({issuedAt:offer.quote.issuedAt,expiresAt:offer.quote.expiresAt,signature:offer.signature}),
            consent:Object.freeze({version:SHARED_AI_CONTEXT_CONSENT,audience,evidenceSha256:pre.evidenceSha256})});
        },
        async submitQuoted(input,{signal:external}={}){
          if(!exact(input,['turn','offer','consent'])||input.turn?.providerConsent!==true||
            !exact(input.offer,['issuedAt','expiresAt','signature'])||!int(input.offer.issuedAt,1,4102444800)||
            !int(input.offer.expiresAt,1,4102444800)||!/^[a-f0-9]{64}$/.test(input.offer.signature??''))fail('invalid_request');
          let d;try{if(Buffer.byteLength(JSON.stringify(input),'utf8')>65536)fail('invalid_request');d=structuredClone(input);}catch{fail('invalid_request');}
          const signal=deadline(external),pre=await prepareOffer(d.turn,signal);
          if(d.consent?.version!==SHARED_AI_CONTEXT_CONSENT||JSON.stringify(d.consent?.audience)!==JSON.stringify(audience)||
            d.consent.evidenceSha256!==pre.evidenceSha256)fail('invalid_consent');
          const offer={quote:{schemaVersion:1,currency:'VL',binding:pre.binding,grantRevision:pre.grant.revision,
            tariffRevision:pre.tariff.revision,mode:'free',priceVL:0,issuedAt:d.offer.issuedAt,expiresAt:d.offer.expiresAt},
            signature:d.offer.signature};
          try{quoteContract.verify({offer,binding:pre.binding,grant:pre.grant,tariff:pre.tariff});}catch{fail('quote_unavailable');}
          return service.submit({turn:d.turn,offer,consent:d.consent},{signal});
        },
        async submit(input,{signal:external}={}){
          if(!exact(input,['turn','offer','consent']))fail('invalid_request');
          let d;
          try{if(Buffer.byteLength(JSON.stringify(input),'utf8')>65536)fail('invalid_request');d=structuredClone(input);}catch{fail('invalid_request');}
          if(d.consent?.version!==SHARED_AI_CONTEXT_CONSENT||JSON.stringify(d.consent?.audience)!==JSON.stringify(audience))fail('invalid_consent');
          const signal=external?AbortSignal.any([external,AbortSignal.timeout(deadlineMs)]):AbortSignal.timeout(deadlineMs);
          if(signal.aborted||!await review(signal))fail('forbidden');
          let pre;
          try{pre=await sessions.prepareTurnContext({turn:d.turn,consentVersion:d.consent.version});}catch(e){safePreflight(e);}
          if(pre.evidenceSha256!==d.consent.evidenceSha256||pre.binding.profileId!==p.id)fail('invalid_consent');
          if(!contextOK(pre))fail('invalid_context');
          const inputAllowed=()=>policy(inputPolicy,{workspaceKey:pre.binding.workspaceKey,target:pre.binding,text:d.turn.text});
          if(!inputAllowed()||signal.aborted)fail('forbidden');
          let allowOutput=false;
          const admission=repository.aiTurnAdmission({userId,guard,quoteContract,globalLimitMicros,ceilingMicros,
            providerAudience:audience,outputPolicy:args=>allowOutput&&policy(outputPolicy,args)});
          let held;
          try{held=await admission.reserve(d);}catch(e){safePreflight(e);}
          // From this point, no automatic release, retry or second reserve.
          // An aborted request still owns the durable hold until recovery.
          const recovery=()=>Object.freeze({sessionId:held.sessionId,requestId:held.requestId,status:'recovery_required'});
          try{
            if(signal.aborted)return recovery();
            const identity={reservationId:held.reservationId,journalSha256:held.journalSha256};
            const request={...d,...identity};
            const prepared=await admission.prepareReservedExecution(request);
            if(!contextOK(prepared)||prepared.dispatchAllowed!==false||prepared.scope!==pre.binding.workspaceKey||
              prepared.reservationId!==identity.reservationId||prepared.journalSha256!==identity.journalSha256)return recovery();
            const shared=billing.bindShared({...identity,scope:prepared.scope,encoded:prepared.encoded,
              readReservation:()=>admission.readReservedAccounting(identity),
              fence:()=>admission.fenceReserved(request)});
            const provider=createWaveSpeedGPTProfile({enabled:true,...p,apiKey,fetchImpl,sharedBilling:shared,countInput:()=>inputCeiling});
            let answer=null,usage=null;
            for await(const part of provider.stream({model:p.model,messages:prepared.messages,maxOutputTokens:p.outputTokens,signal,
              recheckBeforeProvider:async()=>!signal.aborted&&await review(signal)&&inputAllowed()&&!signal.aborted})){
              if(part?.type==='delta'&&answer===null&&usage===null)answer=part.text;
              else if(part?.type==='usage'&&answer!==null&&usage===null)usage=part;
              else return recovery();
            }
            if(typeof answer!=='string'||!answer.trim()||!usage||
              !int(usage.inputTokens,1,inputCeiling)||!int(usage.outputTokens,1,p.outputTokens)||
              !int(usage.chargedMicros,1,ceilingMicros))return recovery();
            const proof=shared.takeVerifiedReceipt();
            if(proof.actualMicros!==usage.chargedMicros||proof.inputTokens!==usage.inputTokens||proof.outputTokens!==usage.outputTokens)return recovery();
            // Even if cancelled/revoked after provider acceptance, settle the
            // verified debit. No reply is returned directly, including on success.
            allowOutput=!signal.aborted&&await review(signal)&&!signal.aborted;
            const result=await admission.settleVerified({proof,userText:d.turn.text,assistantText:answer});
            return Object.freeze({sessionId:result.sessionId,requestId:result.requestId,revision:result.revision,
              status:result.status,dialogue:result.dialogue});
          }catch{return recovery();}
        }
      };
      return Object.freeze(service);
    }
  });
}
