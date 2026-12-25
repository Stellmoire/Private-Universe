// #195. Server-side only. Actor and recipient grants must be resolved from
// authenticated server policy; no raw client input may authorize these methods.
import {emptyLoreBook,validateLoreBook,canManageLore,changeLoreBook,approvedLoreEntries,LORE_BOOK_BYTES} from './lore-book.mjs';
import {LoreError,LORE_MAX_CONTEXT_BYTES,LORE_MAX_ENTRIES} from './lore-engine.mjs';
import {normalizeCharacterDefinition} from './character-core.mjs';
const fail=code=>{throw new LoreError(code);};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
export function decodeLoreBook(row,scope){
  if(!row)return emptyLoreBook(scope);
  if(row.id!==1||!positive(row.revision)||typeof row.state!=='string'||Buffer.byteLength(row.state,'utf8')>LORE_BOOK_BYTES)fail('invalid_lore_book');
  let raw;try{raw=JSON.parse(row.state);}catch{fail('invalid_lore_book');}
  const book=validateLoreBook(raw,scope);
  if(book.revision!==row.revision)fail('invalid_lore_book');
  return book;
}
export function createPostgresLoreStorage({read,write,key:scope}){
  if(!(scope===null||key(scope))||typeof read!=='function'||typeof write!=='function')fail('invalid_configuration');
  const guard=actor=>{if(!canManageLore(actor,scope))fail('forbidden');};
  const row=q=>q.one('SELECT id,revision,state FROM ai_lore_book WHERE id=1');
  async function character(q,phoneId){
    if(scope===null)return Boolean(await q.one('SELECT 1 FROM phones WHERE id=$1',phoneId));
    return Boolean(await q.one("SELECT 1 FROM phones p LEFT JOIN personal_canon_contacts g ON g.phone_id=p.id WHERE p.id=$1 AND p.device_kind='character' AND g.phone_id IS NULL",phoneId));
  }
  return Object.freeze({
    async readBook(actor){
      guard(actor);return read(async q=>decodeLoreBook(await row(q),scope));
    },
    async change(actor,{expectedRevision,action,entryId,draft}={}){
      guard(actor);
      return write(async q=>{
        const stored=await row(q),current=decodeLoreBook(stored,scope);
        const next=changeLoreBook({actor,scope,current,expectedRevision,action,entryId,draft});
        if(action!=='revoke'){
          const entry=next.records.find(r=>r.id===entryId).draft.entry;
          for(const phoneId of entry.knownBy)if(!await character(q,phoneId))fail('forbidden');
        }
        const encoded=JSON.stringify(next),n=stored?
          await q.run('UPDATE ai_lore_book SET revision=$1,state=$2 WHERE id=1 AND revision=$3',next.revision,encoded,expectedRevision):
          await q.run('INSERT INTO ai_lore_book(id,revision,state) VALUES(1,$1,$2) ON CONFLICT DO NOTHING',next.revision,encoded);
        if(n!==1)fail('conflict');
        return next;
      });
    },
    // The upstream use case MUST authorize this exact binding and compute
    // recipientAllowedIds and asOf from current trusted server state. This
    // method grants neither conversation access nor public disclosure.
    async loadContext(binding,access){
      if(!exact(binding,['workspaceKey','sessionId','characterWorkspaceKey','phoneId','version'])||
        !key(binding.workspaceKey)||!id(binding.sessionId)||binding.characterWorkspaceKey!==scope||
        (scope!==null&&scope!==binding.workspaceKey)||!positive(binding.phoneId)||
        !positive(binding.version)||binding.version>64)fail('binding_mismatch');
      if(!exact(access,['asOf','recipientAllowedIds'])||!Number.isSafeInteger(access.asOf)||access.asOf<0||access.asOf>1000000000||
        !Array.isArray(access.recipientAllowedIds)||access.recipientAllowedIds.length>LORE_MAX_ENTRIES||
        access.recipientAllowedIds.some(x=>!id(x))||new Set(access.recipientAllowedIds).size!==access.recipientAllowedIds.length)fail('invalid_lore');
      return read(async q=>{
        if(!await character(q,binding.phoneId))fail('forbidden');
        const version=await q.one('SELECT definition FROM character_versions WHERE phone_id=$1 AND version=$2',binding.phoneId,binding.version);
        if(!version)fail('not_found');
        const refs=new Set(normalizeCharacterDefinition(JSON.parse(version.definition)).lore.references);
        const book=decodeLoreBook(await row(q),scope);
        if(!book.revision)return null;
        const allowed=new Set(access.recipientAllowedIds);
        const entries=approvedLoreEntries(book,scope).filter(v=>v.disclosure==='admitted'&&refs.has(v.entry.id)&&allowed.has(v.entry.id)&&
          v.entry.knownBy.includes(binding.phoneId)&&access.asOf>=v.entry.from&&(v.entry.until===null||access.asOf<v.entry.until)).map(v=>v.entry);
        const context={binding:{...binding},revision:book.revision,asOf:access.asOf,recipientAllowedIds:entries.map(e=>e.id),entries};
        if(Buffer.byteLength(JSON.stringify(context),'utf8')>LORE_MAX_CONTEXT_BYTES)fail('lore_limit');
        return context;
      });
    }
  });
}
