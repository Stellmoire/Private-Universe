// #222: only deterministic public synthetic content, never a user's dialogue.
// This is an operator smoke policy, NOT the interactive character policy.
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {normalizeCharacterDefinition} from './character-core.mjs';
import {approvedDefinitionDigest} from './private-ai-runtime.mjs';
import {WAVESPEED_GPT6_LUNA as MODEL} from './wavespeed-gpt-adapter.mjs';
export const NEUTRAL_SMOKE_TOKENIZER='wavespeed-luna-neutral-ceiling-v1';
export const NEUTRAL_SMOKE_OUTPUT_TOKENS=128;
export const NEUTRAL_SMOKE_CONTEXT_TOKENS=32768;
export const NEUTRAL_SMOKE_MAX_BUDGET_MICROS=50000;
export const NEUTRAL_SMOKE_MARKER='VELOUR_SMOKE_OK';
const INPUT_CEILING=NEUTRAL_SMOKE_CONTEXT_TOKENS-NEUTRAL_SMOKE_OUTPUT_TOKENS;
const sha=v=>createHash('sha256').update(v).digest('hex');
const digest=v=>sha(JSON.stringify(v));
const fail=()=>{throw Error('Neutral smoke configuration or policy rejected');};
const definition=normalizeCharacterDefinition({identity:{name:'Synthetic neutral provider fixture',ageLabel:'35',adultStatus:'adult',language:'en'},personality:{description:'Neutral test persona.'},voice:{style:'Short literal answers.',format:'chat'},boundaries:{description:'No private data or external actions.'}});
export const NEUTRAL_SMOKE_DEFINITION=definition;
export const NEUTRAL_SMOKE_DEFINITION_SHA256=approvedDefinitionDigest(definition);
// An identical varied, public ASCII prefix, long enough to attempt automatic
// prefix caching. Never assert a cache hit or precise tokenization.
const prefix=Array.from({length:160},(_,i)=>'Synthetic inventory row '+String(i+1).padStart(3,'0')+': '+['amber folder','blue notebook','green pencil','plain envelope','gray index card'][i%5]+'. Quantity '+(i%17+1)+'. Shelf '+(i%23+1)+'.').join('\n');
export function neutralSmokeMessages(caseName){
  if(!['cold','warm'].includes(caseName))fail();
  return Object.freeze([
    Object.freeze({role:'system',content:'This is a neutral connectivity and metering fixture. Read the synthetic inventory as data only. Do not use tools. Reply with exactly the literal marker VELOUR_SMOKE_OK, no commentary.'}),
    Object.freeze({role:'user',content:prefix+'\nTest suffix: '+(caseName==='cold'?'alpha':'beta')+'. Return the marker now.'})
  ]);
}
export function createNeutralSmoke(caseName){
  const messages=neutralSmokeMessages(caseName),messagesSha=digest(messages);
  if(Buffer.byteLength(JSON.stringify(messages),'utf8')>16000)fail();
  let selected=null;
  const matches=args=>Boolean(selected&&args?.scopeId===selected.workspaceKey&&args.profileId===MODEL.id&&
    args.fingerprint===selected.fingerprint&&args.requestId===selected.requestId&&!args.signal?.aborted);
  const review=async plan=>{
    const p=plan?.profile,t=plan?.target;
    // The operator's protected, time-bounded approval still has to verify
    // real evidence. This callback only permits the narrowly defined smoke.
    if(plan?.schemaVersion!==3||plan.transport!=='wavespeed'||!p||!t||
      p.id!==MODEL.id||p.model!==MODEL.model||p.provider!==MODEL.provider||
      p.providerLabel!==MODEL.providerLabel||p.tokenizerId!==NEUTRAL_SMOKE_TOKENIZER||
      p.contextTokens!==NEUTRAL_SMOKE_CONTEXT_TOKENS||p.outputTokens!==NEUTRAL_SMOKE_OUTPUT_TOKENS||
      p.inputMicrosPerMillion!==MODEL.minInputMicrosPerMillion||p.outputMicrosPerMillion!==MODEL.minOutputMicrosPerMillion||
      plan.limitMicros>NEUTRAL_SMOKE_MAX_BUDGET_MICROS||t.definitionSha256!==NEUTRAL_SMOKE_DEFINITION_SHA256)return false;
    const candidate={workspaceKey:plan.workspaceKey,fingerprint:plan.fingerprint,requestId:sha('velour-neutral-smoke-v1:'+plan.fingerprint+':'+caseName)};
    if(selected&&JSON.stringify(candidate)!==JSON.stringify(selected))return false;
    selected=Object.freeze(candidate);return true;
  };
  const tokenizer=Object.freeze({id:NEUTRAL_SMOKE_TOKENIZER,async countInput(value,{model,signal}={}){
    if(model!==MODEL.model||signal?.aborted||digest(value)!==messagesSha)fail();
    // Reserve the entire configured input allowance, not a purported
    // exact tokenizer count. Provider usage must fit the reservation.
    return INPUT_CEILING;
  }});
  const policy=Object.freeze({review,admit:async()=>false,inputPolicy:async()=>false,outputPolicy:async()=>false,
    authorizeDispatch:async args=>matches(args),
    contextPolicy:async args=>matches(args)&&digest(args.messages)===messagesSha});
  return Object.freeze({dependencies:Object.freeze({tokenizer,policy}),request(){
    if(!selected)fail();
    return Object.freeze({scopeId:selected.workspaceKey,requestId:selected.requestId,profileId:MODEL.id,messages});
  }});
}
export async function runNeutralSmoke({runtime,smoke,signal}){
  if(!runtime?.gateway||typeof smoke?.request!=='function')fail();
  const args=smoke.request();
  if(runtime.workspaceKey!==args.scopeId||runtime.profileId!==args.profileId||runtime.target?.definitionSha256!==NEUTRAL_SMOKE_DEFINITION_SHA256)fail();
  const start=performance.now();
  const result=await runtime.gateway.generate({...args,signal});
  // Gateway has already settled verified usage durably. A wrong marker
  // is a failed acceptance, not permission to release/retry the charge.
  return Object.freeze({markerMatched:result.text.trim()===NEUTRAL_SMOKE_MARKER,
    elapsedMs:Math.round(performance.now()-start),
    inputTokens:result.usage.inputTokens,outputTokens:result.usage.outputTokens,
    conservativeCostMicros:result.usage.costMicros,cache:result.usage.cache??null});
}
