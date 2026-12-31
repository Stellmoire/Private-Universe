// #214: WaveSpeed GPT dialogue pilot, fixed endpoint and model. No live config.
import {ModelGatewayError} from './model-gateway.mjs';
import {createHash} from 'node:crypto';
import {parseWaveSpeedCacheUsage} from './prompt-cache.mjs';
const fail=code=>{throw new ModelGatewayError(code);};
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
// WaveSpeed's Luna chat-completions response reports its upstream model name
// "gpt-6-luna" even when the pinned request uses "openai/gpt-6-luna".
// Accept only this exact, observed alias, never arbitrary provider/model suffixes.
const matchesResponseModel=(returned,requested)=>returned===requested||
  (requested==='openai/gpt-6-luna'&&returned==='gpt-6-luna');
export const WAVESPEED_GPT6_LUNA=Object.freeze({
  id:'wavespeed-gpt6-luna-v1',model:'openai/gpt-6-luna',
  provider:'wavespeed',providerLabel:'WaveSpeedAI',
  endpoint:'https://llm.wavespeed.ai/v1/chat/completions',
  maxContextTokens:32768,maxOutputTokens:1024,
  minInputMicrosPerMillion:300000,minOutputMicrosPerMillion:1000000
});
// These floors are deliberately conservative pilot accounting parameters,
// not a promise of actual billed prices or an invoice. Review still required.
export function waveSpeedGPTProfileValid(p){
  const c=WAVESPEED_GPT6_LUNA;
  return Boolean(p&&p.id===c.id&&p.model===c.model&&p.provider===c.provider&&p.providerLabel===c.providerLabel&&
    int(p.contextTokens,2,c.maxContextTokens)&&int(p.outputTokens,1,c.maxOutputTokens)&&p.outputTokens<p.contextTokens&&
    int(p.inputMicrosPerMillion,c.minInputMicrosPerMillion,1000000000)&&
    int(p.outputMicrosPerMillion,c.minOutputMicrosPerMillion,1000000000));
}
function messagesFor(messages){
  if(!Array.isArray(messages)||messages.length!==2||messages[0]?.role!=='system'||messages[1]?.role!=='user')fail('invalid_context');
  const safe=messages.map(m=>{
    if(Object.keys(m).length!==2||typeof m.content!=='string'||!m.content.trim()||m.content.includes('\u0000'))fail('invalid_context');
    return {role:m.role,content:m.content};
  });
  if(Buffer.byteLength(JSON.stringify(safe),'utf8')>131072)fail('invalid_context');
  return safe;
}
// WaveSpeed can keep a non-streaming response alive with leading whitespace.
// Bound the complete body and inspect the JSON error field even for HTTP 200.
async function readJSON(body,signal){
  if(!body||typeof body.getReader!=='function')fail('invalid_provider_response');
  const reader=body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,text='',done=false;
  try{
    while(true){
      if(signal?.aborted)fail('provider_unavailable');
      const part=await reader.read();
      if(part.done){done=true;text+=decoder.decode();break;}
      if(!(part.value instanceof Uint8Array))fail('invalid_provider_response');
      bytes+=part.value.byteLength;if(bytes>262144)fail('invalid_provider_response');
      text+=decoder.decode(part.value,{stream:true});
    }
    try{return JSON.parse(text);}catch{fail('invalid_provider_response');}
  }finally{try{if(!done)await reader.cancel();}catch{}finally{reader.releaseLock();}}
}
export function createWaveSpeedGPTProfile({enabled=false,id,model,provider,providerLabel,apiKey,contextTokens,outputTokens,inputMicrosPerMillion,outputMicrosPerMillion,countInput,fetchImpl=globalThis.fetch,billing=null,sharedBilling=null}={}){
  if(enabled!==true)fail('disabled');
  if(!waveSpeedGPTProfileValid({id,model,provider,providerLabel,contextTokens,outputTokens,inputMicrosPerMillion,outputMicrosPerMillion})||
    typeof apiKey!=='string'||apiKey.length<16||apiKey.length>1024||!/^[!-~]+$/.test(apiKey)||
    typeof countInput!=='function'||typeof fetchImpl!=='function'||
    (billing!==null&&(typeof billing.begin!=='function'||typeof billing.reconcile!=='function'))||
    (sharedBilling!==null&&(billing!==null||typeof sharedBilling.billing?.begin!=='function'||
      typeof sharedBilling.billing?.reconcile!=='function'||typeof sharedBilling.fenceBeforeProvider!=='function')))fail('invalid_registry');
  const invoice=sharedBilling===null?billing:sharedBilling.billing;
  async function* stream(args){
    if(args?.model!==model||args.maxOutputTokens!==outputTokens)fail('invalid_context');
    const messages=messagesFor(args.messages),signal=args.signal;
    if(signal?.aborted)fail('provider_unavailable');
    let response;
    try{
      // A durable reservation already exists. Before a paid POST, confirm
      // the dedicated provider key has no unexplained previous charges.
      const prior=invoice?await invoice.begin(signal):null;
      if(invoice&&(typeof args.recheckBeforeProvider!=='function'||
        await args.recheckBeforeProvider()!==true))fail('forbidden');
      if(sharedBilling&&await sharedBilling.fenceBeforeProvider(messages,signal)!==true)fail('forbidden');
      if(signal?.aborted)fail('provider_unavailable');
      response=await fetchImpl(WAVESPEED_GPT6_LUNA.endpoint,{method:'POST',redirect:'error',cache:'no-store',signal,
        headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json',Accept:'application/json'},
        body:JSON.stringify({model,messages,stream:false,max_completion_tokens:outputTokens})});
      if(!response?.ok||!/^application\/json(?:\s*;|$)/i.test(response.headers?.get('content-type')??''))fail('provider_unavailable');
      const body=await readJSON(response.body,signal);
      if(!body||typeof body!=='object'||Array.isArray(body)||body.error)fail('provider_unavailable');
      if(typeof body.id!=='string'||!body.id||body.id.length>200||!matchesResponseModel(body.model,model)||
        !Array.isArray(body.choices)||body.choices.length!==1)fail('invalid_provider_response');
      const c=body.choices[0],m=c?.message,u=body.usage;
      if(c?.index!==0||c.finish_reason!=='stop'||c.error||m?.role!=='assistant'||
        m.refusal!=null||m.tool_calls!=null||m.function_call!=null||
        typeof m.content!=='string'||!m.content.trim()||m.content.includes('\u0000')||Buffer.byteLength(m.content,'utf8')>8192)fail('invalid_provider_response');
      if(!int(u?.prompt_tokens,1,contextTokens)||!int(u?.completion_tokens,1,outputTokens)||
        u.total_tokens!==u.prompt_tokens+u.completion_tokens||u.total_tokens>contextTokens)fail('usage_unverified');
      // When these details are supplied they must be subsets of the total.
      // No cache discounts, tools or separate reasoning output are forwarded.
      const pd=u.prompt_tokens_details,cd=u.completion_tokens_details;
      if(pd!=null&&(typeof pd!=='object'||Array.isArray(pd)))fail('usage_unverified');
      if(cd!=null&&(typeof cd!=='object'||Array.isArray(cd)))fail('usage_unverified');
      let cache;
      try{cache=parseWaveSpeedCacheUsage(pd,u.prompt_tokens,u.completion_tokens);}catch{fail('usage_unverified');}
      if(cd?.reasoning_tokens!==undefined&&!int(cd.reasoning_tokens,0,u.completion_tokens))fail('usage_unverified');
      // In supervised mode the exact invoice is required BEFORE yielding
      // either output or terminal usage. No implicit tariff settlement.
      const chargedMicros=invoice?await invoice.reconcile(prior,{responseId:body.id,
        headerRequestId:response.headers.get('x-request-id'),inputTokens:u.prompt_tokens,
        outputTokens:u.completion_tokens,signal,
        ...(sharedBilling?{responseSha256:createHash('sha256').update(m.content,'utf8').digest('hex')}:{})}):null;
      if(invoice&&!int(chargedMicros,1,1000000000000))fail('usage_unverified');
      if(signal?.aborted)fail('provider_unavailable');
      yield {type:'delta',text:m.content};
      yield {type:'usage',inputTokens:u.prompt_tokens,outputTokens:u.completion_tokens,cache,
        ...(invoice?{chargedMicros}:{})};
    }catch(error){
      if(error instanceof ModelGatewayError)throw error;
      fail('provider_unavailable');
    }finally{try{if(response?.body&&!response.body.locked)await response.body.cancel();}catch{}}
  }
  return Object.freeze({id,model,contextTokens,outputTokens,inputMicrosPerMillion,outputMicrosPerMillion,countInput,stream,usageCost:invoice?'reported':'tariff',...(invoice?{recheckBeforeProvider:true}:{})});
}
