// #199: closed owner-only pilot. No concrete provider or environment switch.
import {createDialogueEngine,DialogueError} from './dialogue-engine.mjs';
import {CharacterCoreError} from './character-core.mjs';
import {MemoryError} from './memory-engine.mjs';
import {ContextCompilerError} from './context-compiler.mjs';
import {LoreError} from './lore-engine.mjs';
import {InterlocutorError} from './interlocutor-core.mjs';
const fail=code=>{throw new DialogueError(code);};
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const exact=(v,ks)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==ks.length||ks.some(k=>!Object.hasOwn(v,k)))fail('invalid_request');return v;};
export function privateAIRuntimeValid(r){
  return r===null||Boolean(r&&opaque(r.profileId)&&(r.workspaceKey===undefined||typeof r.workspaceKey==='string'&&/^[a-f0-9]{64}$/.test(r.workspaceKey))&&typeof r.admit==='function'&&typeof r.inputPolicy==='function'&&typeof r.outputPolicy==='function'&&typeof r.gateway?.generate==='function'&&(r.loreAccess===undefined||typeof r.loreAccess==='function'));
}
export function parsePrivateAIRoute(path){
  const m=/^\/api\/personal\/ai\/sessions(?:\/([A-Za-z0-9_-]{1,80})(?:\/(send|delete|memory(?:\/(?:consent|confirm|forget|clear))?))?)?$/.exec(path);
  return m?{sessionId:m[1]??null,resource:m[2]??null}:null;
}
export function privateAIErrorStatus(error){
  if(!(error instanceof DialogueError||error instanceof CharacterCoreError||error instanceof MemoryError||error instanceof ContextCompilerError||error instanceof LoreError||error instanceof InterlocutorError))return null;
  return {forbidden:404,not_found:404,missing_draft:404,missing_version:404,disabled:404,
    invalid_request:400,invalid_message:400,invalid_session:400,invalid_definition:400,invalid_revision:400,invalid_record:400,invalid_source:400,invalid_budget:400,invalid_transcript:400,
    category_disabled:403,consent_required:403,input_rejected:403,method:405,
    conflict:409,interlocutor_changed:409,stale_grant:409,invalid_interlocutor:409,pending:409,request_conflict:409,previous_attempt_failed:409,recovery_required:409,
    cancelled:409,session_limit:507,storage_limit:507,memory_limit:507,core_exceeds_budget:413,generation_failed:503}[error.code]??null;
}
const publicMemory=v=>v?{consent:v.consent,revision:v.state.revision,records:v.state.records.map(r=>({id:r.id,kind:r.kind,quote:r.quote,sourceRequestId:r.sourceRequestId,pinned:r.pinned,confirmedRevision:r.confirmedRevision}))}:null;
export async function dispatchPrivateAI({route,method,workspace,runtime,guard,readJson,signal,interlocutorMode='off'}){
  if(!runtime||!privateAIRuntimeValid(runtime)||!workspace?.store?.dialogues||!workspace.store.characters||!workspace.store.memory)fail('disabled');
  const scope=workspace.key,store=workspace.store,actor={role:'personal-owner',workspaceKey:scope};
  if(runtime.workspaceKey!==undefined&&runtime.workspaceKey!==scope)fail('forbidden');
  if(interlocutorMode==='owner'&&typeof store.interlocutors?.loadContext!=='function')fail('disabled');
  const {sessionId,resource}=route;
  const scopeInput={workspaceKey:scope,sessionId};
  const pinned=runtime.target??null;
  const matchesTarget=t=>!pinned||t.phoneId===pinned.phoneId&&t.version===pinned.version;
  async function pilotInfo(action){
    if(!pinned)return {};
    await guard();
    const available=await runtime.admit({workspaceKey:scope,action,phoneId:pinned.phoneId,version:pinned.version,profileId:runtime.profileId})===true;
    await guard();
    return {pilot:{phoneId:pinned.phoneId,version:pinned.version,available,provider:'WaveSpeed'}};
  }
  const loadSnapshot=async t=>{
    if(t.workspaceKey!==scope||t.characterWorkspaceKey!==scope)fail('forbidden');
    return store.characters.readVersion(actor,t.phoneId,t.version);
  };
  async function authorize({workspaceKey,action,target}){
    await guard();
    if(workspaceKey!==scope)return false;
    if(action==='access')return true;
    if(!target||target.characterWorkspaceKey!==scope)return false;
    // Private read/delete remain available after character/model revocation.
    if(action==='read'||action==='delete')return true;
    if(!['create','send'].includes(action)||target.profileId!==runtime.profileId||!matchesTarget(target))return false;
    if(!await loadSnapshot({workspaceKey:scope,...target}))return false;
    const allowed=await runtime.admit({workspaceKey:scope,action,phoneId:target.phoneId,version:target.version,profileId:runtime.profileId});
    await guard();return allowed===true;
  }
  const engine=createDialogueEngine({enabled:true,repository:store.dialogues,authorize,loadSnapshot,
    loadMemory:async b=>store.memory.load(b.workspaceKey,b.sessionId),
    loadLore:typeof runtime.loreAccess==='function'?async binding=>{
      await guard();
      if(!pinned||binding.workspaceKey!==scope||binding.characterWorkspaceKey!==scope||!matchesTarget(binding)||typeof store.lore?.loadContext!=='function')fail('forbidden');
      const access=await runtime.loreAccess(binding);
      if(access===null)fail('forbidden');
      const context=await store.lore.loadContext(binding,access);
      await guard();return context;
    }:null,
    loadInterlocutor:store.interlocutors?async b=>{
      await guard();
      if(b.workspaceKey!==scope||b.characterWorkspaceKey!==scope)fail('forbidden');
      const context=await store.interlocutors.loadContext(actor,b.sessionId);
      if(context!==null&&interlocutorMode!=='owner')fail('interlocutor_changed');
      await guard();return context;
    }:null,
    outputPolicy:async ({workspaceKey,target,text})=>{
      await guard();
      const ok=await runtime.outputPolicy({workspaceKey,phoneId:target.phoneId,version:target.version,text});
      await guard();return ok===true;
    },
    gateway:{generate:async args=>{
      // Authorization again immediately before the configured gateway. The
      // gateway itself must also enforce durable budget and admission.
      await guard();
      if(signal?.aborted)fail('cancelled');
      return runtime.gateway.generate(args);
    }}});
  await guard();
  if(sessionId===null){
    if(method==='GET')return {status:200,body:{items:(await store.dialogues.list(scope)).filter(s=>s.characterWorkspaceKey===scope).map(s=>({
      sessionId:s.sessionId,phoneId:s.phoneId,version:s.version,revision:s.revision,pending:s.pending,turnCount:s.turnCount
    })),...await pilotInfo('create')}};
    if(method==='POST'){
      const d=exact(await readJson(),['phoneId']);
      if(!positive(d.phoneId))fail('invalid_request');
      if(pinned&&d.phoneId!==pinned.phoneId)fail('forbidden');
      await guard();
      const draft=await store.characters.readDraft(actor,d.phoneId);
      if(!draft?.approvedVersion)fail('not_found');
      const target={characterWorkspaceKey:scope,phoneId:d.phoneId,version:draft.approvedVersion};
      return {status:201,body:{session:await engine.create({workspaceKey:scope,target,profileId:runtime.profileId})}};
    }
  }else if(resource===null&&method==='GET'){
    return {status:200,body:{session:await engine.read(scopeInput),...await pilotInfo('send')}};
  }else if(resource==='send'&&method==='POST'){
    const raw=await readJson();
    const d=exact(raw,['requestId','expectedRevision','text','consent',...(Object.hasOwn(raw,'expectedInterlocutorRevision')?['expectedInterlocutorRevision']:[])]);
    if(Object.hasOwn(d,'expectedInterlocutorRevision')&&(!Number.isSafeInteger(d.expectedInterlocutorRevision)||d.expectedInterlocutorRevision<0))fail('invalid_request');
    if(d.consent!==true)fail('consent_required');
    if(!opaque(d.requestId)||!Number.isSafeInteger(d.expectedRevision)||d.expectedRevision<0||
      typeof d.text!=='string'||!d.text.trim()||d.text.includes('\u0000')||Buffer.byteLength(d.text,'utf8')>8192)fail('invalid_message');
    const current=await engine.read(scopeInput);
    if(!matchesTarget(current))fail('forbidden');
    await guard();
    if(await runtime.inputPolicy({workspaceKey:scope,phoneId:current.phoneId,version:current.version,text:d.text})!==true)fail('input_rejected');
    await guard();
    return {status:200,body:await engine.send({...scopeInput,requestId:d.requestId,expectedRevision:d.expectedRevision,text:d.text,signal,expectedInterlocutorRevision:d.expectedInterlocutorRevision})};
  }else if(resource==='delete'&&method==='POST'){
    const d=exact(await readJson(),['expectedRevision']);await guard();
    return {status:200,body:await engine.remove({...scopeInput,expectedRevision:d.expectedRevision})};
  }else if(resource==='memory'||resource?.startsWith('memory/')){
    // Reject sessions originating outside the pilot before exposing memory.
    await engine.read(scopeInput);
    if(resource==='memory'&&method==='GET'){
      const value=await store.memory.load(scope,sessionId);if(!value)fail('not_found');
      return {status:200,body:{memory:publicMemory(value)}};
    }
    if(method==='POST'){
      let value;
      if(resource==='memory/consent'){
        const d=exact(await readJson(),['expectedRevision','consent']);await guard();
        if(typeof d.consent!=='boolean')fail('invalid_request');
        value=await store.memory.setConsent(scope,sessionId,d.expectedRevision,d.consent);
      }else if(resource==='memory/confirm'){
        const d=exact(await readJson(),['expectedRevision','input']);await guard();
        value=await store.memory.confirm(scope,sessionId,d.expectedRevision,d.input);
      }else if(resource==='memory/forget'){
        const d=exact(await readJson(),['expectedRevision','memoryId']);await guard();
        value=await store.memory.forget(scope,sessionId,d.expectedRevision,d.memoryId);
      }else if(resource==='memory/clear'){
        const d=exact(await readJson(),['expectedRevision']);await guard();
        value=await store.memory.clear(scope,sessionId,d.expectedRevision);
      }else fail('method');
      return {status:200,body:{memory:publicMemory(value)}};
    }
  }
  fail('method');
}
