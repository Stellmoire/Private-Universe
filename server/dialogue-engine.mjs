// Server-only private dialogue use case. Repository mutations must be durable
// atomic compare-and-swap, not implemented with a process-local Map in production.
import {compileCharacterContext} from './context-compiler.mjs';
import {randomUUID,createHash} from 'node:crypto';
export class DialogueError extends Error{
  constructor(code){super(code);this.name='DialogueError';this.code=code;}
}
const fail=code=>{throw new DialogueError(code);};
const workspace=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const validRevision=v=>Number.isSafeInteger(v)&&v>=0;
const validText=v=>typeof v==='string'&&Boolean(v.trim())&&!v.includes('\u0000')&&Buffer.byteLength(v,'utf8')<=8192;
const digest=v=>createHash('sha256').update(v,'utf8').digest('hex');
// Preserve the existing durable provider request identity for legacy and shared turns.
export const dialogueProviderRequestId=(sessionId,requestId)=>digest(sessionId+'\\0'+requestId);
const MAX_ATTEMPTS=100,MAX_SESSION_BYTES=524288;
const size=v=>Buffer.byteLength(JSON.stringify(v),'utf8');
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){for(const v of Object.values(o))freeze(v);Object.freeze(o);}return o;};
const publicState=s=>freeze({sessionId:s.sessionId,phoneId:s.phoneId,version:s.version,profileId:s.profileId,
  revision:s.revision,pending:s.pending?{requestId:s.pending.requestId}:null,
  turns:s.turns.map(t=>({...t}))});
function targetValid(scope,target){
  return target&&(target.characterWorkspaceKey===null||target.characterWorkspaceKey===scope)&&positive(target.phoneId)&&positive(target.version)&&target.version<=64;
}
function validateState(s,scope,session){
  if(!s||s.workspaceKey!==scope||s.sessionId!==session||!targetValid(scope,s)||!opaque(s.profileId)||
    !validRevision(s.revision)||!Array.isArray(s.turns)||!Array.isArray(s.attempts)||
    s.attempts.length>MAX_ATTEMPTS||s.turns.length>MAX_ATTEMPTS)fail('not_found');
  return s;
}
function transcript(s,userText){
  const messages=[];let sequence=0;
  for(const t of s.turns){
    messages.push({workspaceKey:s.workspaceKey,sessionId:s.sessionId,sequence:++sequence,role:'user',content:t.user},
      {workspaceKey:s.workspaceKey,sessionId:s.sessionId,sequence:++sequence,role:'assistant',content:t.assistant});
  }
  messages.push({workspaceKey:s.workspaceKey,sessionId:s.sessionId,sequence:++sequence,role:'user',content:userText});
  return messages;
}
export function createDialogueEngine({enabled=false,repository,authorize,loadSnapshot,gateway,outputPolicy,makeId=randomUUID,compile=compileCharacterContext,loadMemory=null,loadLore=null,loadInterlocutor=null}={}){
  if(typeof enabled!=='boolean'||!repository||['insert','load','compareAndSwap','remove'].some(k=>typeof repository[k]!=='function')||
    typeof authorize!=='function'||typeof loadSnapshot!=='function'||typeof gateway?.generate!=='function'||
    typeof outputPolicy!=='function'||typeof makeId!=='function'||typeof compile!=='function'||(loadMemory!==null&&typeof loadMemory!=='function')||(loadLore!==null&&typeof loadLore!=='function')||(loadInterlocutor!==null&&typeof loadInterlocutor!=='function'))fail('invalid_configuration');
  // Caller derives workspace from authenticated identity. Never accept scope or
  // authorization from raw client JSON. The policy must verify consent, current
  // character/version access, and model admission on every use.
  async function allowed(scope,action,target){
    if(!enabled)fail('disabled');
    if(!workspace(scope))fail('forbidden');
    if(await authorize({workspaceKey:scope,action,target})!==true)fail('forbidden');
  }
  async function lookup(scope,sessionId,action){
    if(!enabled)fail('disabled');
    if(!workspace(scope)||!opaque(sessionId))fail('forbidden');
    // Preliminary admission prevents querying even an opaque ID on behalf of an
    // unauthenticated or unrelated caller; target-specific access follows.
    await allowed(scope,'access',null);
    const s=validateState(await repository.load(scope,sessionId),scope,sessionId);
    await allowed(scope,action,s);
    return s;
  }
  async function snapshotFor(scope,target){
    const snapshot=await loadSnapshot({workspaceKey:scope,characterWorkspaceKey:target.characterWorkspaceKey,phoneId:target.phoneId,version:target.version});
    if(!snapshot||snapshot.workspaceKey!==target.characterWorkspaceKey||snapshot.phoneId!==target.phoneId||snapshot.version!==target.version)fail('not_found');
    return snapshot;
  }
  async function cas(s,next,options){
    if(await repository.compareAndSwap(s.workspaceKey,s.sessionId,s.revision,next,...(options===undefined?[]:[options]))!==true)fail('conflict');
    return next;
  }
  async function create({workspaceKey:scope,target,profileId}={}){
    if(!enabled)fail('disabled');
    if(!targetValid(scope,target)||!opaque(profileId))fail('invalid_session');
    const binding={characterWorkspaceKey:target.characterWorkspaceKey,phoneId:target.phoneId,version:target.version,profileId};
    await allowed(scope,'create',binding);
    await snapshotFor(scope,binding);
    const sessionId=makeId();if(!opaque(sessionId))fail('invalid_session');
    const s={workspaceKey:scope,sessionId,...binding,revision:0,turns:[],attempts:[],pending:null};
    if(await repository.insert(s)!==true)fail('conflict');
    return publicState(s);
  }
  async function read({workspaceKey:scope,sessionId}={}){
    return publicState(await lookup(scope,sessionId,'read'));
  }
  async function send({workspaceKey:scope,sessionId,requestId,expectedRevision,text,signal,expectedInterlocutorRevision}={}){
    if(!enabled)fail('disabled');
    if(!opaque(requestId)||!validRevision(expectedRevision)||!validText(text))fail('invalid_message');
    const s=await lookup(scope,sessionId,'send');
    const textHash=digest(text),prior=s.attempts.find(t=>t.requestId===requestId);
    if(prior){
      if(prior.textHash!==textHash)fail('request_conflict');
      if(prior.status==='completed'){
        const turn=s.turns.find(t=>t.requestId===requestId);
        if(!turn)fail('invalid_state');
        return freeze({session:publicState(s),turn:{...turn},replayed:true});
      }
      fail(prior.status==='pending'?'pending':'previous_attempt_failed');
    }
    if(s.pending)fail('pending');
    if(expectedRevision!==s.revision)fail('conflict');
    if(s.attempts.length>=MAX_ATTEMPTS)fail('session_limit');
    if(signal?.aborted)fail('cancelled');
    const snapshot=await snapshotFor(scope,s);
    // The injected loader must recheck current owner consent and read the
    // exact session memory from trusted storage. Absence means disabled.
    const memory=loadMemory?await loadMemory({workspaceKey:scope,sessionId:s.sessionId,characterWorkspaceKey:s.characterWorkspaceKey,phoneId:s.phoneId,version:s.version}):null;
    const loreBinding={workspaceKey:scope,sessionId:s.sessionId,characterWorkspaceKey:s.characterWorkspaceKey,phoneId:s.phoneId,version:s.version};
    const loadedLore=loadLore?await loadLore(loreBinding):null;
    const loreContext=loadedLore==null?null:structuredClone(loadedLore);
    // Only the authenticated, transaction-scoped repository supplies the
    // profile and exact grant. The browser can confirm a revision, never text.
    const loadedInterlocutor=loadInterlocutor?await loadInterlocutor(loreBinding):null;
    const interlocutorContext=loadedInterlocutor==null?null:structuredClone(loadedInterlocutor);
    const grantRevision=interlocutorContext?.grant?.revision??0;
    if((grantRevision!==0||expectedInterlocutorRevision!==undefined)&&
      (!validRevision(expectedInterlocutorRevision)||expectedInterlocutorRevision!==grantRevision))fail('interlocutor_changed');
    const consentOptions=loadInterlocutor?{interlocutorContext}:undefined;
    async function checkInterlocutor(){
      if(signal?.aborted)fail('cancelled');
      if(loadInterlocutor){
        const fresh=await loadInterlocutor(loreBinding);
        if(JSON.stringify(fresh??null)!==JSON.stringify(interlocutorContext))fail('interlocutor_changed');
      }
      if(signal?.aborted)fail('cancelled');
      return true;
    }
    // Revalidate all selected context after policy/token accounting and just
    // before dispatch. Profile consent alone is also atomic at completion CAS.
    async function checkSelectedContext(){
      if(memory?.consent===true&&memory.state!=null){
        const fresh=await loadMemory({workspaceKey:scope,sessionId:s.sessionId,characterWorkspaceKey:s.characterWorkspaceKey,phoneId:s.phoneId,version:s.version});
        // Consent revocation or a memory edit/delete before dispatch invalidates
        // the compiled envelope; never dispatch stale selected memory.
        if(fresh?.consent!==true||JSON.stringify(fresh.state)!==JSON.stringify(memory.state))fail('memory_changed');
      }
      if(loreContext!==null){
        const fresh=await loadLore(loreBinding);
        if(fresh==null||JSON.stringify(fresh)!==JSON.stringify(loreContext))fail('lore_changed');
      }
      if(signal?.aborted)fail('cancelled');
      await checkInterlocutor();
      return true;
    }
    const compiled=compile({binding:s,snapshot,transcript:transcript(s,text),
      memoryState:memory?.consent===true?memory.state:null,memoryConsent:memory?.consent===true,sourceSession:s,loreContext,...(loadInterlocutor?{interlocutorContext}:{})});
    const attempt={requestId,textHash,status:'pending'};
    const next={...s,revision:s.revision+1,attempts:[...s.attempts,attempt],pending:{requestId}};
    // Reserve room for worst-case escaped output before incurring provider cost.
    if(size(next)+size({requestId,user:text,assistant:'\u0001'.repeat(8192)})+1024>MAX_SESSION_BYTES)fail('session_limit');
    // Re-check admission immediately before reserving the turn. No external
    // call occurs on false/ambiguous CAS acknowledgement.
    await allowed(scope,'send',s);
    await checkInterlocutor();
    await cas(s,next,consentOptions);
    let response,reply;
    try{
      await allowed(scope,'send',next);
      if(signal?.aborted)fail('cancelled');
      await checkSelectedContext();
      response=await gateway.generate({scopeId:scope,requestId:dialogueProviderRequestId(sessionId,requestId),profileId:s.profileId,messages:compiled.messages,signal,
        ...(loadInterlocutor||loadMemory||loadLore?{requestGuard:checkSelectedContext}:{})});
      if(response?.profileId!==s.profileId||!validText(response.text))fail('invalid_reply');
      if(await outputPolicy({workspaceKey:scope,target:next,text:response.text})!==true)fail('reply_rejected');
      await allowed(scope,'send',next);
      if(signal?.aborted)fail('cancelled');
      await checkSelectedContext();
      reply={requestId,user:text,assistant:response.text};
    }catch{
      // Do not refund here or retry; the gateway/ledger owns charge reconciliation.
      // Failed/uncertain attempts are terminal for this request ID, never history.
      // If the write itself fails, pending remains locked for operator recovery.
      const failed={...next,revision:next.revision+1,pending:null,
        attempts:next.attempts.map(t=>t.requestId===requestId?{...t,status:'failed'}:t)};
      try{await cas(next,failed);}catch{fail('recovery_required');}
      fail('generation_failed');
    }
    const completed={...next,revision:next.revision+1,pending:null,turns:[...next.turns,reply],
      attempts:next.attempts.map(t=>t.requestId===requestId?{...t,status:'completed'}:t)};
    // A lost completion acknowledgment must not trigger another provider call.
    if(!loadInterlocutor){
      try{await cas(next,completed);}catch{fail('recovery_required');}
    }else{
      // The write lock also guards profile/grant mutation. A known CAS
      // rejection means no completion was written; terminalize without reply.
      // An ambiguous acknowledgement must never be treated as known failure.
      let committed;
      try{committed=await repository.compareAndSwap(scope,sessionId,next.revision,completed,consentOptions);}
      catch{fail('recovery_required');}
      if(committed!==true){
        if(committed!==false)fail('recovery_required');
        const failed={...next,revision:next.revision+1,pending:null,
          attempts:next.attempts.map(t=>t.requestId===requestId?{...t,status:'failed'}:t)};
        try{await cas(next,failed);}catch{fail('recovery_required');}
        fail('generation_failed');
      }
    }
    await allowed(scope,'read',completed);
    return freeze({session:publicState(completed),turn:{...reply},replayed:false});
  }
  async function remove({workspaceKey:scope,sessionId,expectedRevision}={}){
    const s=await lookup(scope,sessionId,'delete');
    if(!validRevision(expectedRevision)||s.revision!==expectedRevision)fail('conflict');
    if(await repository.remove(scope,sessionId,expectedRevision)!==true)fail('conflict');
    // Never resurrect deleted sessions. In-flight generation may have been
    // charged; deletion does not delete the accounting record.
    return {deleted:true};
  }
  return Object.freeze({create,read,send,remove});
}
