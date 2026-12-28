// #203: scoped, durable, operator-funded provider-cost reservations.
// No HTTP exposure. Caller supplies a trusted currency and lifetime cap.
import {ModelGatewayError} from './model-gateway.mjs';
import {AI_BUDGET_MAX_ROWS,AI_BUDGET_MAX_MICROS} from './ai-budget-schema.mjs';
import {CACHE_PROFILE,validateCacheUsage} from './prompt-cache.mjs';
const fail=()=>{throw new ModelGatewayError('accounting_unavailable');};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const currencyValid=v=>typeof v==='string'&&/^[A-Z]{3}$/.test(v);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const amount=v=>integer(v,0,AI_BUDGET_MAX_MICROS);
const unresolved=s=>s==='pending'||s==='uncertain';
const checkSignal=signal=>{if(signal?.aborted)fail();};
export function budgetSummary(rows,currency=null){
  if(!Array.isArray(rows)||rows.length>AI_BUDGET_MAX_ROWS||!(currency===null||currencyValid(currency)))fail();
  let actualCurrency=currency,spentMicros=0,heldMicros=0,outstanding=0;const ids=new Set();
  for(const r of rows){
    if(!r||!id(r.request_id)||ids.has(r.request_id)||!id(r.profile_id)||!currencyValid(r.currency)||!amount(r.ceiling_micros)||
      !['pending','uncertain','completed','released','reconciled'].includes(r.status))fail();
    ids.add(r.request_id);
    actualCurrency??=r.currency;
    if(r.currency!==actualCurrency)fail();
    if(r.status==='completed'){
      if(!amount(r.actual_micros)||r.actual_micros>r.ceiling_micros||!integer(r.input_tokens,1,2000000)||!integer(r.output_tokens,1,32768)||r.evidence_sha!==null)fail();
      spentMicros+=r.actual_micros;
    }else if(r.status==='reconciled'){
      if(!amount(r.actual_micros)||r.input_tokens!==null||r.output_tokens!==null||!key(r.evidence_sha))fail();
      spentMicros+=r.actual_micros;
    }else{
      if(r.actual_micros!==null||r.input_tokens!==null||r.output_tokens!==null||r.evidence_sha!==null)fail();
      if(unresolved(r.status)){heldMicros+=r.ceiling_micros;outstanding++;}
    }
  }
  if(outstanding>1||!Number.isSafeInteger(spentMicros+heldMicros))fail();
  return {currency:actualCurrency,spentMicros,heldMicros,usedMicros:spentMicros+heldMicros,outstanding,requests:rows.length};
}
export const cacheRowsSQL='SELECT c.request_id,c.read_tokens,c.write_tokens,c.estimated_micros,r.profile_id,r.currency,r.status,r.input_tokens,r.output_tokens FROM ai_budget_cache_usage c LEFT JOIN ai_budget_requests r ON r.request_id=c.request_id LIMIT '+(AI_BUDGET_MAX_ROWS+1);
export function cacheUsageSummary(rows){
  if(!Array.isArray(rows)||rows.length>AI_BUDGET_MAX_ROWS)fail();
  const ids=new Set(),sum={requests:rows.length,inputTokens:0,knownReadRequests:0,knownReadInputTokens:0,readTokens:0,knownWriteRequests:0,writeTokens:0,estimatedRequests:0,estimatedMicros:0};
  for(const r of rows){
    if(!r||!id(r.request_id)||ids.has(r.request_id)||r.profile_id!==CACHE_PROFILE||r.currency!=='USD'||r.status!=='completed')fail();
    ids.add(r.request_id);
    let c;try{c=validateCacheUsage({readTokens:r.read_tokens,writeTokens:r.write_tokens,estimatedMicros:r.estimated_micros},r.input_tokens,r.output_tokens);}catch{fail();}
    sum.inputTokens+=r.input_tokens;
    if(c.readTokens!==null){sum.knownReadRequests++;sum.knownReadInputTokens+=r.input_tokens;sum.readTokens+=c.readTokens;}
    if(c.writeTokens!==null){sum.knownWriteRequests++;sum.writeTokens+=c.writeTokens;}
    if(c.estimatedMicros!==null){sum.estimatedRequests++;sum.estimatedMicros+=c.estimatedMicros;}
  }
  return sum;
}
export function createPostgresAIBudget({read,write,key:scope,currency,limitMicros,admitReservation=null}){
  if(!key(scope)||!currencyValid(currency)||!amount(limitMicros)||typeof read!=='function'||typeof write!=='function'||
    (admitReservation!==null&&typeof admitReservation!=='function'))fail();
  const columns='request_id,profile_id,currency,ceiling_micros,status,actual_micros,input_tokens,output_tokens,evidence_sha';
  const all=q=>q.all('SELECT '+columns+' FROM ai_budget_requests ORDER BY request_id LIMIT '+(AI_BUDGET_MAX_ROWS+1));
  function guard(args){
    if(args?.scopeId!==scope||!id(args.requestId)||!id(args.profileId))fail();
    checkSignal(args.signal);
  }
  return Object.freeze({
    async status(){
      return read(async q=>{const summary=budgetSummary(await all(q),currency);cacheUsageSummary(await q.all(cacheRowsSQL));return Object.freeze({...summary,limitMicros});});
    },
    async cacheStatus(){return read(async q=>Object.freeze(cacheUsageSummary(await q.all(cacheRowsSQL))));},
    async reserve(args){
      guard(args);
      if(!amount(args.ceilingMicros))fail();
      return write(async q=>{
        const rows=await all(q),s=budgetSummary(rows,currency);
        checkSignal(args.signal);
        // No automatic reuse of an identifier, even after release. One
        // unresolved reservation per workspace blocks new dispatches.
        if(rows.some(r=>r.request_id===args.requestId)||s.requests>=AI_BUDGET_MAX_ROWS||s.outstanding||
          s.usedMicros+args.ceilingMicros>limitMicros)return false;
        // Shared-mode admission participates in this same locked write transaction.
        if(admitReservation&&await admitReservation(q,args)!==true)return false;
        checkSignal(args.signal);
        const n=await q.run("INSERT INTO ai_budget_requests(request_id,profile_id,currency,ceiling_micros,status) VALUES($1,$2,$3,$4,'pending') ON CONFLICT DO NOTHING",
          args.requestId,args.profileId,currency,args.ceilingMicros);
        return n===1;
      });
    },
    async settle(args){
      guard(args);
      const {outcome}=args;
      if(!['completed','released','uncertain'].includes(outcome))fail();
      let actual=null,input=null,output=null,cache=null;
      if(outcome==='completed'){
        if(!amount(args.actualMicros)||!integer(args.inputTokens,1,2000000)||!integer(args.outputTokens,1,32768))fail();
        actual=args.actualMicros;input=args.inputTokens;output=args.outputTokens;
        if(args.profileId===CACHE_PROFILE){
          if(currency!=='USD')fail();
          try{cache=validateCacheUsage(args.cache,input,output);}catch{fail();}
        }else if(args.cache!==undefined)fail();
      }else if(args.actualMicros!==undefined||args.inputTokens!==undefined||args.outputTokens!==undefined||args.cache!==undefined)fail();
      return write(async q=>{
        const rows=await all(q);budgetSummary(rows,currency);
        const row=rows.find(r=>r.request_id===args.requestId);
        if(!row||row.profile_id!==args.profileId)return false;
        if(actual!==null&&actual>row.ceiling_micros)return false;
        // Exact repeat is safe; no conflicting terminal outcome or automatic
        // transition from uncertainty. Only offline reconciliation can resolve it.
        const saved=await q.one('SELECT read_tokens,write_tokens,estimated_micros FROM ai_budget_cache_usage WHERE request_id=$1',args.requestId);
        const sameCache=cache===null?!saved:Boolean(saved&&saved.read_tokens===cache.readTokens&&saved.write_tokens===cache.writeTokens&&saved.estimated_micros===cache.estimatedMicros);
        if(row.status!=='pending')return row.status===outcome&&row.actual_micros===actual&&row.input_tokens===input&&row.output_tokens===output&&sameCache;
        if(saved)fail();
        checkSignal(args.signal);
        const updated=await q.run("UPDATE ai_budget_requests SET status=$1,actual_micros=$2,input_tokens=$3,output_tokens=$4 WHERE request_id=$5 AND status='pending'",
          outcome,actual,input,output,args.requestId);
        if(updated!==1)return false;
        if(cache&&await q.run('INSERT INTO ai_budget_cache_usage(request_id,read_tokens,write_tokens,estimated_micros) VALUES($1,$2,$3,$4)',
          args.requestId,cache.readTokens,cache.writeTokens,cache.estimatedMicros)!==1)fail();
        return true;
      });
    }
  });
}
