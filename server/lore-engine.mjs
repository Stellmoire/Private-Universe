// #193: approved lore, not a source of authority. Server-only bounded selection.
import {normalizeCharacterDefinition} from './character-core.mjs';
export class LoreError extends Error{
  constructor(code){super(code);this.name='LoreError';this.code=code;}
}
const fail=code=>{throw new LoreError(code);};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const phone=v=>integer(v,1,Number.MAX_SAFE_INTEGER);
const point=v=>integer(v,0,1000000000);
const text=(v,max)=>typeof v==='string'&&Boolean(v.trim())&&!v.includes('\u0000')&&Buffer.byteLength(v,'utf8')<=max;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const bytes=v=>Buffer.byteLength(JSON.stringify(v),'utf8');
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){for(const v of Object.values(o))freeze(v);Object.freeze(o);}return o;};
export const LORE_MAX_ENTRIES=64;
export const LORE_MAX_CONTEXT_BYTES=131072;
export const LORE_RETRIEVAL_BYTES=6144;
function uniqueList(v,max,valid){
  if(!Array.isArray(v)||v.length>max||v.some(x=>!valid(x))||new Set(v).size!==v.length)fail('invalid_lore');
  return v;
}
function bindingFor(b){
  if(!b||!key(b.workspaceKey)||!id(b.sessionId)||!(b.characterWorkspaceKey===null||b.characterWorkspaceKey===b.workspaceKey)||
    !phone(b.phoneId)||!integer(b.version,1,64))fail('binding_mismatch');
  return {workspaceKey:b.workspaceKey,sessionId:b.sessionId,characterWorkspaceKey:b.characterWorkspaceKey,phoneId:b.phoneId,version:b.version};
}
export function validateLoreEntry(r,scope){
  if(!exact(r,['id','workspaceKey','status','kind','title','text','keywords','knownBy','from','until','always'])||
    !id(r.id)||r.workspaceKey!==scope||!['draft','approved','revoked'].includes(r.status)||
    !['canon','rumor','belief'].includes(r.kind)||!text(r.title,160)||!text(r.text,4096)||
    !point(r.from)||!(r.until===null||point(r.until)&&r.until>r.from)||typeof r.always!=='boolean')fail('invalid_lore');
  uniqueList(r.keywords,12,x=>text(x,80));
  uniqueList(r.knownBy,128,phone);
  return r;
}
function terms(v){
  return new Set((v.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).filter(t=>t.length>=3).slice(0,256));
}
// Context is assembled by a trusted server loader from the current approved
// lorebook, story position and recipient disclosure grants. No client data.
export function retrieveLore({binding,snapshot,context=null,query,maxBytes=LORE_RETRIEVAL_BYTES,maxItems=6}={}){
  if(context===null)return freeze([]);
  const b=bindingFor(binding);
  if(!snapshot||snapshot.workspaceKey!==b.characterWorkspaceKey||snapshot.phoneId!==b.phoneId||snapshot.version!==b.version)fail('binding_mismatch');
  if(!exact(context,['binding','revision','asOf','recipientAllowedIds','entries'])||
    !exact(context.binding,Object.keys(b))||!Object.entries(b).every(([k,v])=>context.binding[k]===v))fail('binding_mismatch');
  if(!integer(context.revision,1,Number.MAX_SAFE_INTEGER)||!point(context.asOf)||
    !Array.isArray(context.entries)||context.entries.length>LORE_MAX_ENTRIES||
    !text(query,8192)||!integer(maxBytes,2,LORE_RETRIEVAL_BYTES)||!integer(maxItems,1,6))fail('invalid_lore');
  const recipient=new Set(uniqueList(context.recipientAllowedIds,LORE_MAX_ENTRIES,id));
  const refs=new Set(normalizeCharacterDefinition(snapshot.definition).lore.references);
  const seen=new Set(),words=terms(query),ranked=[];
  for(const raw of context.entries){
    const r=validateLoreEntry(raw,b.characterWorkspaceKey);
    if(seen.has(r.id))fail('invalid_lore');seen.add(r.id);
    // All four gates are independent: author approval, approved snapshot
    // reference, character knowledge/time, current recipient permission.
    if(r.status!=='approved'||!refs.has(r.id)||!recipient.has(r.id)||!r.knownBy.includes(b.phoneId)||
      context.asOf<r.from||(r.until!==null&&context.asOf>=r.until))continue;
    let score=0;
    for(const word of terms([r.title,...r.keywords].join(' ')))if(words.has(word))score++;
    if(score||r.always)ranked.push({r,score});
  }
  if(bytes(context)>LORE_MAX_CONTEXT_BYTES)fail('invalid_lore');
  ranked.sort((a,b)=>Number(b.r.always)-Number(a.r.always)||b.score-a.score||(a.r.id<b.r.id?-1:a.r.id>b.r.id?1:0));
  const out=[];
  for(const {r} of ranked){
    const value={kind:r.kind,title:r.title,text:r.text};
    if(out.length>=maxItems)break;
    if(bytes([...out,value])<=maxBytes)out.push(value);
  }
  return freeze(out);
}
