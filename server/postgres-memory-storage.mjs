// #191: all methods are server-only. Authenticate the owner and resolve
// workspace scope before invoking. Consent is distinct from model admission.
import {createMemoryState,confirmMemory,forgetMemory,clearMemory,validateMemoryState,MemoryError,MEMORY_STATE_BYTES} from './memory-engine.mjs';
import {decodeDialogueState} from './postgres-dialogue-storage.mjs';
const fail=code=>{throw new MemoryError(code);};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const revision=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
export function decodeStoredMemory(row,session){
  if(!session)fail('not_found');
  if(!row)return {consent:false,state:createMemoryState(session)};
  if(![0,1].includes(row.consent)||!revision(row.revision)||row.revision===0||
    typeof row.state!=='string'||Buffer.byteLength(row.state,'utf8')>MEMORY_STATE_BYTES)fail('invalid_state');
  let raw;try{raw=JSON.parse(row.state);}catch{fail('invalid_state');}
  const state=validateMemoryState({state:raw,binding:session,sourceSession:session});
  if(state.revision!==row.revision||(!row.consent&&state.records.length))fail('invalid_state');
  return {consent:row.consent===1,state};
}
export function createPostgresMemoryStorage({read,write,key:scope}){
  if(!key(scope)||typeof read!=='function'||typeof write!=='function')fail('invalid_configuration');
  function guard(workspace,sessionId){if(workspace!==scope||!id(sessionId))fail('forbidden');}
  async function current(q,sessionId){
    const row=await q.one('SELECT revision,state FROM ai_dialogue_sessions WHERE session_id=$1',sessionId);
    const session=row?decodeDialogueState(row.state,scope,sessionId,row.revision):null;
    if(!session)return null;
    const saved=await q.one('SELECT consent,revision,state FROM ai_dialogue_memory WHERE session_id=$1',sessionId);
    return {session,saved,value:decodeStoredMemory(saved,session)};
  }
  async function snapshot(q,s){
    const table=s.characterWorkspaceKey===null?'vu_canonical.character_versions':'character_versions';
    const row=await q.one('SELECT definition FROM '+table+' WHERE phone_id=$1 AND version=$2',s.phoneId,s.version);
    if(!row)fail('not_found');
    return {workspaceKey:s.characterWorkspaceKey,phoneId:s.phoneId,version:s.version,definition:JSON.parse(row.definition)};
  }
  async function mutate(workspace,sessionId,expectedRevision,operation){
    guard(workspace,sessionId);
    if(!revision(expectedRevision))fail('conflict');
    return write(async q=>{
      const c=await current(q,sessionId);
      if(!c)fail('not_found');
      if(c.value.state.revision!==expectedRevision)fail('conflict');
      const next=await operation(q,c);
      const encoded=JSON.stringify(next.state);
      const count=c.saved?
        await q.run('UPDATE ai_dialogue_memory SET consent=$1,revision=$2,state=$3 WHERE session_id=$4 AND revision=$5',Number(next.consent),next.state.revision,encoded,sessionId,expectedRevision):
        await q.run('INSERT INTO ai_dialogue_memory(session_id,consent,revision,state) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',sessionId,Number(next.consent),next.state.revision,encoded);
      if(count!==1)fail('conflict');
      return next;
    });
  }
  return Object.freeze({
    async load(workspace,sessionId){
      guard(workspace,sessionId);
      return read(async q=>{const c=await current(q,sessionId);return c?.value??null;});
    },
    async setConsent(workspace,sessionId,expectedRevision,consent){
      if(typeof consent!=='boolean')fail('invalid_state');
      return mutate(workspace,sessionId,expectedRevision,async(q,c)=>{
        // Every explicit toggle advances revision; revocation discards records.
        const state=consent?validateMemoryState({state:{...c.value.state,revision:expectedRevision+1},binding:c.session,sourceSession:c.session}):
          clearMemory({state:c.value.state,binding:c.session,expectedRevision});
        return {consent,state};
      });
    },
    async confirm(workspace,sessionId,expectedRevision,input){
      return mutate(workspace,sessionId,expectedRevision,async(q,c)=>{
        if(!c.value.consent)fail('consent_required');
        return {consent:true,state:confirmMemory({state:c.value.state,binding:c.session,sourceSession:c.session,
          snapshot:await snapshot(q,c.session),consent:true,expectedRevision,input})};
      });
    },
    async forget(workspace,sessionId,expectedRevision,memoryId){
      return mutate(workspace,sessionId,expectedRevision,async(q,c)=>({consent:c.value.consent,
        state:forgetMemory({state:c.value.state,binding:c.session,expectedRevision,memoryId})}));
    },
    async clear(workspace,sessionId,expectedRevision){
      return mutate(workspace,sessionId,expectedRevision,async(q,c)=>({consent:c.value.consent,
        state:clearMemory({state:c.value.state,binding:c.session,expectedRevision})}));
    }
  });
}
