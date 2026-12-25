// #188: explicitly confirmed, source-bound private memories. No persistence,
// automatic extraction, embedding provider, or implicit user consent.
import {normalizeCharacterDefinition} from './character-core.mjs';
export class MemoryError extends Error{
  constructor(code){super(code);this.name='MemoryError';this.code=code;}
}
const fail=code=>{throw new MemoryError(code);};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const int=v=>Number.isSafeInteger(v)&&v>0;
const rev=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const text=(v,max)=>typeof v==='string'&&Boolean(v.trim())&&!v.includes('\u0000')&&Buffer.byteLength(v,'utf8')<=max;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const bytes=v=>Buffer.byteLength(JSON.stringify(v),'utf8');
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){for(const v of Object.values(o))freeze(v);Object.freeze(o);}return o;};
export const MEMORY_RECORD_LIMIT=128;
export const MEMORY_STATE_BYTES=65536;
export const MEMORY_RETRIEVAL_BYTES=4096;
const preferences=Object.freeze({fact:'rememberFacts',event:'rememberEvents',preference:'rememberPreferences',relationship:'trackRelationships'});
function bindingFor(b){
  if(!b||!key(b.workspaceKey)||!id(b.sessionId)||!(b.characterWorkspaceKey===null||b.characterWorkspaceKey===b.workspaceKey)||
    !int(b.phoneId)||!int(b.version)||b.version>64)fail('binding_mismatch');
  return {workspaceKey:b.workspaceKey,sessionId:b.sessionId,characterWorkspaceKey:b.characterWorkspaceKey,phoneId:b.phoneId,version:b.version};
}
function matches(a,b){return a&&Object.entries(b).every(([k,v])=>a[k]===v);}
function definitionFor(snapshot,b){
  if(!snapshot||snapshot.workspaceKey!==b.characterWorkspaceKey||snapshot.phoneId!==b.phoneId||snapshot.version!==b.version)fail('binding_mismatch');
  return normalizeCharacterDefinition(snapshot.definition);
}
function sources(session,b){
  if(!matches(session,b)||!Array.isArray(session.turns)||session.turns.length>100)fail('binding_mismatch');
  const map=new Map();
  for(const t of session.turns){
    if(!t||!id(t.requestId)||map.has(t.requestId)||!text(t.user,8192)||!text(t.assistant,8192))fail('invalid_source');
    map.set(t.requestId,t.user);
  }
  return map;
}
function record(r){
  if(!exact(r,['id','kind','quote','sourceRequestId','pinned','confirmedRevision'])||!id(r.id)||
    !Object.hasOwn(preferences,r.kind)||!text(r.quote,1024)||!id(r.sourceRequestId)||
    typeof r.pinned!=='boolean'||!int(r.confirmedRevision))fail('invalid_record');
  return {id:r.id,kind:r.kind,quote:r.quote,sourceRequestId:r.sourceRequestId,pinned:r.pinned,confirmedRevision:r.confirmedRevision};
}
function checked(state,b){
  if(!exact(state,[...Object.keys(b),'revision','records'])||!matches(state,b)||!rev(state.revision)||
    !Array.isArray(state.records)||state.records.length>MEMORY_RECORD_LIMIT)fail('invalid_state');
  const records=state.records.map(record),ids=new Set();
  for(const r of records){
    if(ids.has(r.id)||r.confirmedRevision>state.revision)fail('invalid_state');ids.add(r.id);
  }
  const normalized={...b,revision:state.revision,records};
  if(bytes(normalized)>MEMORY_STATE_BYTES)fail('memory_limit');
  return normalized;
}
export function validateMemoryState({state,binding,sourceSession}){
  const b=bindingFor(binding),value=checked(state,b),source=sources(sourceSession,b);
  for(const r of value.records)if(!source.get(r.sourceRequestId)?.includes(r.quote))fail('invalid_source');
  return freeze(value);
}
export function createMemoryState(binding){
  return freeze({...bindingFor(binding),revision:0,records:[]});
}
function writable(state,binding,expectedRevision){
  const b=bindingFor(binding),current=checked(state,b);
  if(!rev(expectedRevision)||current.revision!==expectedRevision)fail('conflict');
  return {b,current};
}
// Confirmed text must be an exact substring of a committed USER message.
// The caller authenticates the user, confirms the explicit action and obtains
// current consent from server state. Model output never becomes a fact here.
export function confirmMemory({state,binding,snapshot,sourceSession,consent=false,expectedRevision,input}={}){
  const {b,current}=writable(state,binding,expectedRevision);
  if(consent!==true)fail('consent_required');
  if(!exact(input,['id','kind','quote','sourceRequestId','pinned']))fail('invalid_record');
  const r=record({...input,confirmedRevision:current.revision+1});
  if(!definitionFor(snapshot,b).memory[preferences[r.kind]])fail('category_disabled');
  const source=sources(sourceSession,b).get(r.sourceRequestId);
  if(!source||!source.includes(r.quote))fail('invalid_source');
  if(current.records.some(x=>x.id===r.id||x.kind===r.kind&&x.sourceRequestId===r.sourceRequestId&&x.quote===r.quote))fail('conflict');
  const next={...current,revision:current.revision+1,records:[...current.records,r]};
  return freeze(checked(next,b));
}
export function forgetMemory({state,binding,expectedRevision,memoryId}={}){
  const {b,current}=writable(state,binding,expectedRevision);
  if(!id(memoryId)||!current.records.some(r=>r.id===memoryId))fail('not_found');
  return freeze(checked({...current,revision:current.revision+1,records:current.records.filter(r=>r.id!==memoryId)},b));
}
export function clearMemory({state,binding,expectedRevision}={}){
  const {b,current}=writable(state,binding,expectedRevision);
  return freeze(checked({...current,revision:current.revision+1,records:[]},b));
}
function terms(v){
  return new Set((v.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).filter(t=>t.length>=3).slice(0,256));
}
// Retrieval is deterministic, version- and session-pinned. No source = no
// memory. Revocation suppresses every record, even those previously pinned.
export function retrieveMemory({state,binding,snapshot,sourceSession,consent=false,query,maxBytes=MEMORY_RETRIEVAL_BYTES,maxItems=8}={}){
  if(consent!==true||state==null)return freeze([]);
  const b=bindingFor(binding),current=checked(state,b),definition=definitionFor(snapshot,b),source=sources(sourceSession,b);
  if(!text(query,8192)||!Number.isSafeInteger(maxBytes)||maxBytes<2||maxBytes>MEMORY_RETRIEVAL_BYTES||
    !Number.isSafeInteger(maxItems)||maxItems<1||maxItems>8)fail('invalid_budget');
  const words=terms(query),ranked=[];
  for(const r of current.records){
    if(!definition.memory[preferences[r.kind]]||!source.get(r.sourceRequestId)?.includes(r.quote))continue;
    let score=0;for(const w of terms(r.quote))if(words.has(w))score++;
    if(score||r.pinned)ranked.push({r,score});
  }
  ranked.sort((a,b)=>Number(b.r.pinned)-Number(a.r.pinned)||b.score-a.score||
    b.r.confirmedRevision-a.r.confirmedRevision||(a.r.id<b.r.id?-1:a.r.id>b.r.id?1:0));
  const result=[];
  for(const {r} of ranked){
    const value={kind:r.kind,quote:r.quote}; // No internal IDs or source hashes sent.
    if(result.length>=maxItems)break;
    if(bytes([...result,value])<=maxBytes)result.push(value);
  }
  return freeze(result);
}
