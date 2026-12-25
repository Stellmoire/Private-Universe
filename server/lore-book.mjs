// #195. Owner-controlled lorebook transitions. No recipient admission here.
import {validateLoreEntry,LoreError,LORE_MAX_ENTRIES} from './lore-engine.mjs';
const fail=code=>{throw new LoreError(code);};
const key=v=>v===null||typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const rev=v=>Number.isSafeInteger(v)&&v>=0&&v<=1000000;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const bytes=v=>Buffer.byteLength(JSON.stringify(v),'utf8');
export const LORE_BOOK_BYTES=524288;
export const LORE_VERSION_LIMIT=8;
function frozen(v){if(v&&typeof v==='object'&&!Object.isFrozen(v)){for(const x of Object.values(v))frozen(x);Object.freeze(v);}return v;}
function content(v,scope,entryId,status){
  if(!exact(v,['entry','disclosure'])||!['closed','admitted'].includes(v.disclosure))fail('invalid_lore');
  const e=validateLoreEntry(v.entry,scope);
  if(e.id!==entryId||e.status!==status)fail('invalid_lore');
  return {entry:structuredClone(e),disclosure:v.disclosure};
}
export function emptyLoreBook(scope){
  if(!key(scope))fail('binding_mismatch');
  return frozen({workspaceKey:scope,revision:0,records:[]});
}
export function validateLoreBook(raw,scope){
  if(!key(scope)||!exact(raw,['workspaceKey','revision','records'])||raw.workspaceKey!==scope||!rev(raw.revision)||
    !Array.isArray(raw.records)||raw.records.length>LORE_MAX_ENTRIES||bytes(raw)>LORE_BOOK_BYTES)fail('invalid_lore_book');
  const ids=new Set(),versionsSeen=new Set();
  const records=raw.records.map(r=>{
    if(!exact(r,['id','draft','approvedRevision','versions'])||!id(r.id)||ids.has(r.id)||
      !Array.isArray(r.versions)||r.versions.length>LORE_VERSION_LIMIT)fail('invalid_lore_book');
    ids.add(r.id);let previous=0;
    const versions=r.versions.map(v=>{
      if(!exact(v,['revision','entry','disclosure'])||!rev(v.revision)||v.revision<=previous||v.revision>raw.revision||versionsSeen.has(v.revision))fail('invalid_lore_book');
      previous=v.revision;versionsSeen.add(previous);
      return {revision:v.revision,...content({entry:v.entry,disclosure:v.disclosure},scope,r.id,'approved')};
    });
    if(r.approvedRevision!==null&&(r.approvedRevision!==previous||!previous))fail('invalid_lore_book');
    return {id:r.id,draft:content(r.draft,scope,r.id,'draft'),approvedRevision:r.approvedRevision,versions};
  });
  return frozen({workspaceKey:scope,revision:raw.revision,records});
}
export function canManageLore(actor,scope){
  return key(scope)&&actor?.workspaceKey===scope&&actor.role===(scope===null?'author':'personal-owner');
}
export function changeLoreBook({actor,scope,current,expectedRevision,action,entryId,draft}={}){
  if(!canManageLore(actor,scope))fail('forbidden');
  const book=validateLoreBook(current,scope);
  if(!rev(expectedRevision)||book.revision!==expectedRevision)fail('conflict');
  if(book.revision===1000000)fail('version_limit');
  if(!id(entryId)||!['save','approve','revoke'].includes(action))fail('invalid_lore');
  const next=structuredClone(book),r=next.records.find(x=>x.id===entryId);next.revision++;
  if(action==='save'){
    // Explicit closed default. Never accept caller scope or approved status.
    const normalized=content(draft,scope,entryId,'draft');
    if(r)r.draft=normalized;
    else next.records.push({id:entryId,draft:normalized,approvedRevision:null,versions:[]});
  }else{
    if(!r)fail('not_found');
    if(action==='approve'){
      if(r.versions.length>=LORE_VERSION_LIMIT)fail('version_limit');
      r.versions.push({revision:next.revision,entry:{...r.draft.entry,status:'approved'},disclosure:r.draft.disclosure});
      r.approvedRevision=next.revision;
    }else{
      if(r.approvedRevision===null)fail('not_found');
      r.approvedRevision=null;
    }
  }
  return validateLoreBook(next,scope);
}
// Only the current approved version can leave the authoring book.
export function approvedLoreEntries(book,scope){
  return validateLoreBook(book,scope).records.flatMap(r=>r.approvedRevision===null?[]:[r.versions.at(-1)]);
}
