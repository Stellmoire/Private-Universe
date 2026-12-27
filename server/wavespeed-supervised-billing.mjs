// #222: dedicated-key invoice reconciliation for the supervised Luna pilot.
// No model generation or IO at construction. Only the documented billing search.
// Uncertain invoices never authorize a second dispatch.
import {ModelGatewayError} from './model-gateway.mjs';
import {setTimeout as delay} from 'node:timers/promises';

export const SUPERVISED_INPUT_BUDGET_ID='wavespeed-luna-supervised-invoice-v1';
export const SUPERVISED_MAX_BYTES=24576;
export const SUPERVISED_MAX_MICROS=90000;
export const BILLING_ENDPOINT='https://api.wavespeed.ai/api/v3/billings/search';
const MODEL='openai/gpt-6-luna';
const id=s=>typeof s==='string'&&/^[A-Za-z0-9._:-]{1,200}$/.test(s);
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const keyUuid=s=>typeof s==='string'&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(s);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const fail=()=>{throw new ModelGatewayError('usage_unverified');};
const check=signal=>{if(signal?.aborted)fail();};
export function supervisedBillingValid(v){
  return Boolean(exact(v,['keyUuid','since','baselineMicros','acceptExternalRisk'])&&
    keyUuid(v.keyUuid)&&int(v.since,1,4102444800)&&int(v.baselineMicros,0,10000)&&
    v.acceptExternalRisk===true);
}
function micros(price){
  if(typeof price!=='number'||!Number.isFinite(price)||price<=0)fail();
  const m=Math.round(price*1e6);
  if(!int(m,1,1000000000000)||Math.abs(price*1e6-m)>1e-6)fail();
  return m;
}
async function boundedJSON(response,signal){
  if(!response?.ok||!/^application\/json(?:\s*;|$)/i.test(response.headers?.get('content-type')??'')||
    typeof response.body?.getReader!=='function')fail();
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,text='',done=false;
  try{
    for(;;){
      check(signal);
      const part=await reader.read();
      if(part.done){done=true;text+=decoder.decode();break;}
      if(!(part.value instanceof Uint8Array))fail();
      bytes+=part.value.byteLength;if(bytes>524288)fail();
      text+=decoder.decode(part.value,{stream:true});
    }
    return JSON.parse(text);
  }finally{try{if(!done)await reader.cancel();}catch{}finally{reader.releaseLock();}}
}
export function createWaveSpeedSupervisedBilling({config,limitMicros,apiKey,readBudgetStatus,fetchImpl=globalThis.fetch,now=()=>Math.floor(Date.now()/1000)}={}){
  if(!supervisedBillingValid(config)||!int(limitMicros,1,SUPERVISED_MAX_MICROS)||
    typeof apiKey!=='string'||!/^[!-~]{16,1024}$/.test(apiKey)||
    typeof readBudgetStatus!=='function'||typeof fetchImpl!=='function'||typeof now!=='function')
    throw new ModelGatewayError('invalid_configuration');
  // Copy the reviewed configuration so caller-side mutation cannot redirect a request.
  const {keyUuid:uuid,since,baselineMicros}=config;
  async function snapshot(signal){
    check(signal);
    const at=now();
    // Never silently accept a provider-truncated history window.
    if(!int(at,since,since+7*86400))fail();
    const rows=new Map(),requestIds=new Set();let total=0;
    for(let page=1;page<=10;page++){
      check(signal);
      const response=await fetchImpl(BILLING_ENDPOINT,{method:'POST',redirect:'error',cache:'no-store',signal,
        headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json',Accept:'application/json'},
        body:JSON.stringify({access_key_uuid:uuid,start_time:new Date(since*1000).toISOString(),
          end_time:new Date((at+1)*1000).toISOString(),page,page_size:100,sort:'created_at ASC'})});
      let body;
      try{body=await boundedJSON(response,signal);}
      finally{try{if(response?.body&&!response.body.locked)await response.body.cancel();}catch{}}
      const d=body?.data;
      if(body?.code!==200||d?.page!==page||typeof d.has_more!=='boolean'||!Array.isArray(d.items)||
        d.items.length>100||(d.has_more&&d.items.length!==100))fail();
      for(const row of d.items){
        const c=row?.consumption;
        // A dedicated key must not also generate other models/media. Refunds
        // or corrections require operator reconciliation; never grant credits.
        if(!id(row?.uuid)||rows.has(row.uuid)||row.access_key_uuid!==uuid||row.billing_type!=='deduct'||
          c?.service!=='llm-server'||c.type!=='llm'||(c.consumption_type!==undefined&&c.consumption_type!=='llm')||
          c.model_name!==MODEL||!id(c.request_id)||requestIds.has(c.request_id)||
          !int(c.input_tokens,1,2000000)||!int(c.output_tokens,0,32768)||c.total_tokens!==c.input_tokens+c.output_tokens)fail();
        const created=Date.parse(row.created_at),consumed=Date.parse(c.timestamp);
        if(!Number.isFinite(created)||!Number.isFinite(consumed)||created<since*1000||consumed<since*1000||
          created>(at+1)*1000||consumed>(at+1)*1000)fail();
        const charge=micros(row.price);
        const entry=Object.freeze({id:row.uuid,requestId:c.request_id,charge,inputTokens:c.input_tokens,
          outputTokens:c.output_tokens,created,consumed});
        total+=charge;
        if(!int(total,0,baselineMicros+limitMicros))fail();
        rows.set(row.uuid,entry);requestIds.add(c.request_id);
      }
      if(!d.has_more)return {rows,total};
    }
    fail();
  }
  async function baseline(outstanding,signal){
    check(signal);
    const budget=await readBudgetStatus();
    if(budget?.currency!=='USD'||budget.limitMicros!==limitMicros||budget.outstanding!==outstanding||
      !int(budget.spentMicros,0,limitMicros)||!int(budget.heldMicros,outstanding,limitMicros)||
      (outstanding===0&&budget.heldMicros!==0)||budget.usedMicros!==budget.spentMicros+budget.heldMicros||
      budget.usedMicros>limitMicros)fail();
    const list=await snapshot(signal);
    if(list.total!==baselineMicros+budget.spentMicros)fail();
    return {list,budget};
  }
  // Existing durable PG hold is acquired before begin(). If any check fails,
  // the gateway retains uncertainty and blocks subsequent dispatches.
  return Object.freeze({
    async verifyStartup(signal=AbortSignal.timeout(15000)){
      await baseline(0,signal);return true;
    },
    async begin(signal){
      const {list,budget}=await baseline(1,signal);
      return {list,hold:budget.heldMicros,spent:budget.spentMicros,started:now()*1000};
    },
    async reconcile(prior,{responseId,headerRequestId,inputTokens,outputTokens,signal}={}){
      check(signal);
      if(!prior?.list||!id(responseId)||!(headerRequestId===null||headerRequestId===undefined||id(headerRequestId))||
        !int(inputTokens,1,2000000)||!int(outputTokens,1,32768))fail();
      const identities=new Set([responseId,...(headerRequestId?[headerRequestId]:[])]);
      // Only billing READS may repeat for eventual consistency. Never repeat
      // the completion POST. A missing or ambiguous charge retains the hold.
      for(let attempt=0;attempt<4;attempt++){
        const next=await snapshot(signal);
        for(const [k,v] of prior.list.rows){
          if(JSON.stringify(next.rows.get(k))!==JSON.stringify(v))fail();
        }
        const added=[...next.rows.values()].filter(r=>!prior.list.rows.has(r.id));
        if(added.length===0){
          if(attempt<3){await delay(400*(attempt+1),undefined,{signal});continue;}
          fail();
        }
        if(added.length!==1)fail();
        const row=added[0];
        if(!identities.has(row.requestId)||row.inputTokens!==inputTokens||row.outputTokens!==outputTokens||
          row.consumed<prior.started-2000||next.total-prior.list.total!==row.charge||
          row.charge>prior.hold||prior.spent+row.charge>limitMicros)fail();
        check(signal);return row.charge;
      }
      fail();
    }
  });
}
