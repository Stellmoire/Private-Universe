// #206: reviewed, pinned server transport. No environment reads or automatic activation.
import {ModelGatewayError} from './model-gateway.mjs';
const URL='https://openrouter.ai/api/v1/chat/completions';
const MAX_WIRE_BYTES=2097152,MAX_LINE=131072,MAX_EVENTS=16384;
const fail=code=>{throw new ModelGatewayError(code);};
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const safeId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
const validModel=s=>typeof s==='string'&&s.length<=160&&/^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/.test(s)&&!s.startsWith('openrouter/');
const validProvider=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)?$/.test(s)&&s.length<=100;
// Convert the decimal representation of the JSON number without binary
// floating point multiplication. Round up fractional micro-units.
export function reportedCostMicros(n){
  if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>1000000)fail('usage_unverified');
  const match=/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(n));
  if(!match)fail('usage_unverified');
  const frac=match[2]??'',exponent=Number(match[3]??0)+6-frac.length;
  const digits=BigInt(match[1]+frac);
  const result=exponent>=0?digits*10n**BigInt(exponent):(digits+10n**BigInt(-exponent)-1n)/10n**BigInt(-exponent);
  const value=Number(result);
  if(!integer(value,0,1000000000000))fail('usage_unverified');
  return value;
}
function checkedMessages(messages){
  if(!Array.isArray(messages)||messages.length!==2||messages[0]?.role!=='system'||messages[1]?.role!=='user')fail('invalid_context');
  const safe=messages.map(m=>{
    if(Object.keys(m).length!==2||typeof m.content!=='string'||!m.content.trim()||m.content.includes('\u0000'))fail('invalid_context');
    return {role:m.role,content:m.content};
  });
  if(Buffer.byteLength(JSON.stringify(safe),'utf8')>131072)fail('invalid_context');
  return safe;
}
// SSE comments and CRLF supported, UTF-8 checked incrementally. Never parse
// unbounded response.text() or log third-party errors or raw messages.
async function* events(body,signal){
  if(!body||typeof body.getReader!=='function')fail('invalid_provider_response');
  const reader=body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let pending='',parts=[],total=0,count=0,eventBytes=0,ended=false;
  try{
    while(true){
      if(signal?.aborted)fail('provider_unavailable');
      const r=await reader.read();
      if(r.done){pending+=decoder.decode();ended=true;}
      else{
        if(!(r.value instanceof Uint8Array))fail('invalid_provider_response');
        total+=r.value.byteLength;if(total>MAX_WIRE_BYTES)fail('invalid_provider_response');
        pending+=decoder.decode(r.value,{stream:true});
      }
      let pos;
      while((pos=pending.indexOf('\n'))!==-1){
        let line=pending.slice(0,pos);pending=pending.slice(pos+1);
        if(line.endsWith('\r'))line=line.slice(0,-1);
        if(line.length>MAX_LINE||line.includes('\u0000'))fail('invalid_provider_response');
        if(!line){
          if(parts.length){
            if(++count>MAX_EVENTS)fail('invalid_provider_response');
            const value=parts.join('\n');parts=[];eventBytes=0;yield value;
          }
        }else if(line.startsWith('data:')||line==='data'){
          const value=line==='data'?'':line.slice(5).replace(/^ /,'');
          eventBytes+=value.length+1;if(eventBytes>MAX_LINE)fail('invalid_provider_response');
          parts.push(value);
        }else if(!line.startsWith(':'))fail('invalid_provider_response');
      }
      if(pending.length>MAX_LINE)fail('invalid_provider_response');
      if(ended)break;
    }
    // A disconnected or unterminated SSE frame is not a completion.
    if(pending.length||parts.length)fail('invalid_provider_response');
  }finally{
    try{if(!ended)await reader.cancel();}catch{}finally{reader.releaseLock();}
  }
}
export function createOpenRouterProfile({enabled=false,id,model,provider,providerLabel,apiKey,contextTokens,outputTokens,inputMicrosPerMillion,outputMicrosPerMillion,countInput,fetchImpl=globalThis.fetch}={}){
  if(enabled!==true)fail('disabled');
  if(!safeId(id)||!validModel(model)||!validProvider(provider)||typeof providerLabel!=='string'||
    !providerLabel.trim()||providerLabel.length>100||typeof apiKey!=='string'||apiKey.length<16||apiKey.length>1024||!/^[!-~]+$/.test(apiKey)||
    !integer(contextTokens,2,2000000)||!integer(outputTokens,1,32768)||outputTokens>=contextTokens||
    !integer(inputMicrosPerMillion,0,1000000000)||!integer(outputMicrosPerMillion,0,1000000000)||typeof countInput!=='function'||typeof fetchImpl!=='function')fail('invalid_registry');
  async function* stream(args){
    if(args?.model!==model||args.maxOutputTokens!==outputTokens)fail('invalid_context');
    const messages=checkedMessages(args.messages),signal=args.signal;
    if(signal?.aborted)fail('provider_unavailable');
    let response,done=false,finish=false,usage=null,generationId=null;
    try{
      response=await fetchImpl(URL,{method:'POST',redirect:'error',cache:'no-store',signal,
        headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json',Accept:'text/event-stream'},
        body:JSON.stringify({model,messages,stream:true,max_tokens:outputTokens,
          provider:{only:[provider],allow_fallbacks:false,require_parameters:true,data_collection:'deny',zdr:true}})});
      if(!response?.ok||!/^text\/event-stream(?:\s*;|$)/i.test(response.headers?.get('content-type')??''))fail('provider_unavailable');
      for await(const data of events(response.body,signal)){
        if(done)fail('invalid_provider_response');
        if(data==='[DONE]'){if(!finish||!usage)fail('usage_unverified');done=true;continue;}
        let chunk;try{chunk=JSON.parse(data);}catch{fail('invalid_provider_response');}
        if(!chunk||typeof chunk!=='object'||Array.isArray(chunk)||chunk.error)fail('provider_unavailable');
        if(typeof chunk.id!=='string'||!chunk.id||chunk.id.length>200||
          (generationId!==null&&generationId!==chunk.id)||chunk.model!==model||chunk.provider!==providerLabel)fail('invalid_provider_response');
        generationId=chunk.id;
        if(!Array.isArray(chunk.choices)||chunk.choices.length>1||usage)fail('invalid_provider_response');
        if(chunk.choices.length){
          if(finish)fail('invalid_provider_response');
          const c=chunk.choices[0],d=c?.delta;
          if(c?.index!==0||!d||typeof d!=='object'||Array.isArray(d)||
            (d.role!==undefined&&d.role!=='assistant')||d.tool_calls!=null||d.function_call!=null||d.refusal!=null||
            (d.content!=null&&typeof d.content!=='string'))fail('invalid_provider_response');
          if(c.finish_reason!=null){
            // A filtered or truncated answer is not a successful dialogue turn.
            if(c.finish_reason!=='stop')fail('invalid_provider_response');
            finish=true;
          }
          if(d.content)yield {type:'delta',text:d.content};
        }
        if(chunk.usage!=null){
          const u=chunk.usage;
          if(!finish||!integer(u.prompt_tokens,1,contextTokens)||!integer(u.completion_tokens,1,outputTokens)||
            u.total_tokens!==u.prompt_tokens+u.completion_tokens)fail('usage_unverified');
          usage={type:'usage',inputTokens:u.prompt_tokens,outputTokens:u.completion_tokens,chargedMicros:reportedCostMicros(u.cost)};
        }
      }
      if(!done||!finish||!usage)fail('usage_unverified');
      yield usage;
    }catch(error){
      if(error instanceof ModelGatewayError)throw error;
      fail('provider_unavailable');
    }finally{
      try{if(response?.body&&!response.body.locked)await response.body.cancel();}catch{}
    }
  }
  return Object.freeze({id,model,contextTokens,outputTokens,inputMicrosPerMillion,outputMicrosPerMillion,countInput,stream,usageCost:'reported'});
}
