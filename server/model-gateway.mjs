// Server-only contract. No concrete HTTP transport or provider secrets.
import {CACHE_PROFILE,validateCacheUsage} from './prompt-cache.mjs';
export class ModelGatewayError extends Error{
  constructor(code){super(code);this.name='ModelGatewayError';this.code=code;}
}
const fail=code=>{throw new ModelGatewayError(code);};
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const identifier=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
function envelope(messages){
  if(!Array.isArray(messages)||messages.length!==2||messages[0]?.role!=='system'||messages[1]?.role!=='user')fail('invalid_context');
  const safe=messages.map(m=>{
    if(Object.keys(m).length!==2||typeof m.content!=='string'||!m.content.trim()||m.content.includes('\u0000'))fail('invalid_context');
    return Object.freeze({role:m.role,content:m.content});
  });
  if(Buffer.byteLength(JSON.stringify(safe),'utf8')>131072)fail('invalid_context');
  return Object.freeze(safe);
}
function profile(raw){
  if(!raw||!identifier(raw.id)||typeof raw.model!=='string'||!raw.model.trim()||raw.model.length>200||
    !integer(raw.contextTokens,2,2000000)||!integer(raw.outputTokens,1,32768)||raw.outputTokens>=raw.contextTokens||
    !integer(raw.inputMicrosPerMillion,0,1000000000)||!integer(raw.outputMicrosPerMillion,0,1000000000)||
    typeof raw.countInput!=='function'||typeof raw.stream!=='function'||
    (raw.usageCost!==undefined&&!['tariff','reported'].includes(raw.usageCost))||
    (raw.recheckBeforeProvider!==undefined&&typeof raw.recheckBeforeProvider!=='boolean'))fail('invalid_registry');
  return Object.freeze({id:raw.id,model:raw.model,contextTokens:raw.contextTokens,outputTokens:raw.outputTokens,
    inputMicrosPerMillion:raw.inputMicrosPerMillion,outputMicrosPerMillion:raw.outputMicrosPerMillion,
    countInput:raw.countInput,stream:raw.stream,usageCost:raw.usageCost??'tariff',
    recheckBeforeProvider:raw.recheckBeforeProvider===true});
}
function cost(p,input,output){
  return Number((BigInt(input)*BigInt(p.inputMicrosPerMillion)+BigInt(output)*BigInt(p.outputMicrosPerMillion)+999999n)/1000000n);
}
function raceSignal(task,signal){
  if(signal.aborted)return Promise.reject(signal.reason);
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(signal.reason);
    signal.addEventListener('abort',stop,{once:true});
    Promise.resolve().then(()=>{if(signal.aborted)throw signal.reason;return task();}).then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop));
  });
}
function deadline(ms,external){
  const controller=new AbortController();
  const cancel=()=>controller.abort(new ModelGatewayError('cancelled'));
  const timer=setTimeout(()=>controller.abort(new ModelGatewayError('deadline')),ms);
  if(external?.aborted)cancel();else external?.addEventListener('abort',cancel,{once:true});
  return {signal:controller.signal,close(){clearTimeout(timer);external?.removeEventListener('abort',cancel);},cancel};
}
function normalized(error,signal){
  if(signal.aborted)return signal.reason instanceof ModelGatewayError?signal.reason:new ModelGatewayError('cancelled');
  // Never propagate provider-supplied error messages, including credentials.
  return error instanceof ModelGatewayError&&['forbidden','context_limit','budget_exhausted','accounting_unavailable','invalid_provider_response','output_limit','usage_unverified'].includes(error.code)
    ?new ModelGatewayError(error.code):new ModelGatewayError('provider_unavailable');
}
export function createModelGateway({profiles=[],authorize,beforeDispatch=null,budget,enabled=false,maxConcurrent=4,deadlineMs=30000,settlementMs=5000,maxOutputBytes=65536}={}){
  if(!Array.isArray(profiles)||profiles.length>32||typeof authorize!=='function'||!budget||
    typeof budget.reserve!=='function'||typeof budget.settle!=='function'||typeof enabled!=='boolean'||
    (beforeDispatch!==null&&typeof beforeDispatch!=='function')||
    !integer(maxConcurrent,1,32)||!integer(deadlineMs,10,120000)||!integer(settlementMs,10,30000)||
    !integer(maxOutputBytes,1,262144))fail('invalid_configuration');
  const registry=new Map();
  for(const raw of profiles){const p=profile(raw);if(registry.has(p.id))fail('invalid_registry');registry.set(p.id,p);}
  let active=0,accountingBlocked=false;
  async function generate({scopeId,requestId,profileId,messages,signal,requestGuard=null}={}){
    if(!enabled)fail('disabled');
    if(accountingBlocked)fail('accounting_unavailable');
    if(requestGuard!==null&&typeof requestGuard!=='function')fail('invalid_request');
    if(!identifier(scopeId)||!identifier(requestId)||!identifier(profileId))fail('invalid_request');
    const p=registry.get(profileId);
    if(!p)fail('model_unavailable');
    const context=envelope(messages);
    if(signal?.aborted)fail('cancelled');
    if(active>=maxConcurrent)fail('busy');
    active++;
    const limit=deadline(deadlineMs,signal);
    let reserved=false,denied=false,dispatched=false,iterator=null,settlement=null,answer=null,failure=null,phase='admission';
    const invoke=task=>raceSignal(task,limit.signal);
    try{
      const allowed=await invoke(()=>authorize({scopeId,requestId,profileId,messages:context,signal:limit.signal}));
      if(allowed!==true)fail('forbidden');
      phase='count';
      const inputTokens=await invoke(()=>p.countInput(context,{model:p.model,signal:limit.signal}));
      if(!integer(inputTokens,1,p.contextTokens)||inputTokens+p.outputTokens>p.contextTokens)fail('context_limit');
      const ceiling=cost(p,inputTokens,p.outputTokens);
      if(accountingBlocked)fail('accounting_unavailable');
      phase='reserve';
      const reservation=await invoke(()=>budget.reserve({scopeId,requestId,profileId,ceilingMicros:ceiling,signal:limit.signal}));
      if(reservation===false){denied=true;fail('budget_exhausted');}
      // True means a newly acquired durable reservation, uniquely keyed by scope and request.
      if(reservation!==true)fail('accounting_unavailable');
      reserved=true;
      phase='dispatch';
      // A current policy/review gate may be rechecked after the durable hold.
      // A denial here is known to precede provider dispatch and releases the hold.
      if(beforeDispatch&&await invoke(()=>beforeDispatch({scopeId,requestId,profileId,messages:context,signal:limit.signal}))!==true)fail('forbidden');
      // Trusted per-request server gate follows policy, token counting and
      // durable reservation. No raw client input can supply this callback.
      if(requestGuard&&await invoke(()=>requestGuard())!==true)fail('forbidden');
      if(accountingBlocked)fail('accounting_unavailable');
      if(limit.signal.aborted)throw limit.signal.reason;
      dispatched=true;
      // A supervised adapter performs a read-only invoice preflight after
      // entering stream(). It must recheck the trusted gates immediately
      // after that await, before its actual provider POST.
      const recheckBeforeProvider=async()=>{
        if(beforeDispatch&&await invoke(()=>beforeDispatch({scopeId,requestId,profileId,messages:context,signal:limit.signal}))!==true)return false;
        if(requestGuard&&await invoke(()=>requestGuard())!==true)return false;
        return !limit.signal.aborted&&!accountingBlocked;
      };
      const stream=await invoke(()=>p.stream({model:p.model,messages:context,maxOutputTokens:p.outputTokens,signal:limit.signal,
        ...(p.recheckBeforeProvider?{recheckBeforeProvider}:{})}));
      if(!stream||typeof stream[Symbol.asyncIterator]!=='function')fail('invalid_provider_response');
      iterator=stream[Symbol.asyncIterator]();
      let text='',outputBytes=0,events=0,usage=null;
      for(;;){
        const part=await invoke(()=>iterator.next());
        if(!part||typeof part.done!=='boolean')fail('invalid_provider_response');
        if(part.done)break;
        if(++events>16384||usage)fail('invalid_provider_response');
        const event=part.value;
        if(event?.type==='delta'){
          if(typeof event.text!=='string'||!event.text||event.text.includes('\u0000'))fail('invalid_provider_response');
          outputBytes+=Buffer.byteLength(event.text,'utf8');
          if(outputBytes>maxOutputBytes)fail('output_limit');
          text+=event.text;
        }else if(event?.type==='usage'){
          if(!integer(event.inputTokens,1,inputTokens)||!integer(event.outputTokens,0,p.outputTokens))fail('usage_unverified');
          if(p.usageCost==='reported'&&!integer(event.chargedMicros,0,ceiling))fail('usage_unverified');
          usage={inputTokens:event.inputTokens,outputTokens:event.outputTokens};
          if(p.usageCost==='reported')usage.chargedMicros=event.chargedMicros;
          if(p.id===CACHE_PROFILE){
            try{usage.cache=validateCacheUsage(event.cache,event.inputTokens,event.outputTokens);}catch{fail('usage_unverified');}
          }else if(event.cache!==undefined)fail('usage_unverified');
        }else fail('invalid_provider_response');
      }
      if(!usage||!text.trim()||!usage.outputTokens)fail('usage_unverified');
      const actualMicros=p.usageCost==='reported'?usage.chargedMicros:cost(p,usage.inputTokens,usage.outputTokens);
      // Cache estimates are informational. Never discount the durable hold
      // or settle the provider debit from unverified cache-billing semantics.
      const verified={inputTokens:usage.inputTokens,outputTokens:usage.outputTokens,...(usage.cache?{cache:usage.cache}:{})};
      settlement={outcome:'completed',actualMicros,...verified};
      answer={text,usage:{...verified,costMicros:actualMicros},profileId};
    }catch(error){
      failure=normalized(error,limit.signal);
      // An ambiguous reservation may have committed; block new calls until reconciliation.
      if(phase==='reserve'&&!reserved&&!denied)accountingBlocked=true;
      if(reserved)settlement={outcome:dispatched?'uncertain':'released'};
    }finally{
      if(failure){
        limit.cancel();
        if(iterator&&typeof iterator.return==='function')Promise.resolve().then(()=>iterator.return()).catch(()=>{});
      }
      limit.close();
      if(reserved){
        const guard=deadline(settlementMs);
        try{
          const settled=await raceSignal(()=>budget.settle({scopeId,requestId,profileId,...settlement,signal:guard.signal}),guard.signal);
          if(settled!==true)throw new Error('Unconfirmed settlement');
        }catch{
          accountingBlocked=true;
          failure=new ModelGatewayError('accounting_unavailable');
        }finally{guard.close();}
      }
      active--;
    }
    if(failure)throw failure;
    return Object.freeze({...answer,usage:Object.freeze(answer.usage)});
  }
  return Object.freeze({generate,status:()=>Object.freeze({enabled,active,accountingBlocked})});
}
