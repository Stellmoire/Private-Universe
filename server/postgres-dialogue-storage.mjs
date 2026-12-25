// #186. The caller must pass a server-resolved personal scope; repository
// membership does not authorize canonical character use or external inference.
import {createHash} from 'node:crypto';
import {DialogueError} from './dialogue-engine.mjs';
export const DIALOGUE_MAX_BYTES=524288;
export const DIALOGUE_WORKSPACE_BYTES=8*1024*1024;
export const DIALOGUE_ACTIVE_LIMIT=64;
export const DIALOGUE_ID_LIMIT=4096;
const fail=code=>{throw new DialogueError(code);};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const rev=v=>Number.isSafeInteger(v)&&v>=0&&v<=200;
const text=v=>typeof v==='string'&&Boolean(v.trim())&&!v.includes('\u0000')&&Buffer.byteLength(v,'utf8')<=8192;
const digest=v=>createHash('sha256').update(v,'utf8').digest('hex');
const shape=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validateDialogueState(raw,scope,session,revision){
  if(!shape(raw,['workspaceKey','sessionId','characterWorkspaceKey','phoneId','version','profileId','revision','turns','attempts','pending'])||
    !key(scope)||!id(session)||!rev(revision)||raw.workspaceKey!==scope||raw.sessionId!==session||raw.revision!==revision||
    !(raw.characterWorkspaceKey===null||raw.characterWorkspaceKey===scope)||
    !Number.isSafeInteger(raw.phoneId)||raw.phoneId<1||!Number.isSafeInteger(raw.version)||raw.version<1||raw.version>64||
    !id(raw.profileId)||!Array.isArray(raw.turns)||!Array.isArray(raw.attempts)||
    raw.attempts.length>100||raw.turns.length>100)fail('invalid_state');
  const seen=new Set(),turns=[],attempts=[];let completed=0,pending=null;
  for(const a of raw.attempts){
    if(!shape(a,['requestId','textHash','status'])||!id(a.requestId)||!key(a.textHash)||seen.has(a.requestId)||
      !['pending','completed','failed'].includes(a.status)||pending!==null)fail('invalid_state');
    seen.add(a.requestId);
    attempts.push({requestId:a.requestId,textHash:a.textHash,status:a.status});
    if(a.status==='pending'){pending={requestId:a.requestId};continue;}
    if(a.status==='completed'){
      const t=raw.turns[completed++];
      if(!shape(t,['requestId','user','assistant'])||t.requestId!==a.requestId||!text(t.user)||!text(t.assistant)||digest(t.user)!==a.textHash)fail('invalid_state');
      turns.push({requestId:t.requestId,user:t.user,assistant:t.assistant});
    }
  }
  if(completed!==raw.turns.length||revision!==2*attempts.length-(pending?1:0)||
    (pending?(!shape(raw.pending,['requestId'])||raw.pending.requestId!==pending.requestId):raw.pending!==null))fail('invalid_state');
  const state={workspaceKey:scope,sessionId:session,characterWorkspaceKey:raw.characterWorkspaceKey,phoneId:raw.phoneId,version:raw.version,
    profileId:raw.profileId,revision,turns,attempts,pending};
  if(Buffer.byteLength(JSON.stringify(state),'utf8')>DIALOGUE_MAX_BYTES)fail('session_limit');
  return state;
}
export function decodeDialogueState(state,scope,session,revision){
  if(state===null)return null;
  if(typeof state!=='string'||Buffer.byteLength(state,'utf8')>DIALOGUE_MAX_BYTES)fail('invalid_state');
  let raw;try{raw=JSON.parse(state);}catch{fail('invalid_state');}
  return validateDialogueState(raw,scope,session,revision);
}
function transition(old,next){
  if(next.characterWorkspaceKey!==old.characterWorkspaceKey||next.phoneId!==old.phoneId||
    next.version!==old.version||next.profileId!==old.profileId)fail('invalid_state');
  if(old.pending===null){
    if(!next.pending||next.attempts.length!==old.attempts.length+1||
      !equal(next.attempts.slice(0,-1),old.attempts)||!equal(next.turns,old.turns))fail('invalid_state');
  }else{
    const before=old.attempts.at(-1),after=next.attempts.at(-1);
    if(next.pending!==null||next.attempts.length!==old.attempts.length||!equal(next.attempts.slice(0,-1),old.attempts.slice(0,-1))||
      after.requestId!==before.requestId||after.textHash!==before.textHash||
      !equal(next.turns.slice(0,old.turns.length),old.turns)||next.turns.length!==old.turns.length+(after.status==='completed'?1:0))fail('invalid_state');
  }
}
export function createPostgresDialogueStorage({read,write,key:scope,verifyInterlocutorContext=null}){
  if(!key(scope)||typeof read!=='function'||typeof write!=='function'||(verifyInterlocutorContext!==null&&typeof verifyInterlocutorContext!=='function'))fail('invalid_configuration');
  function guard(workspace,session){if(workspace!==scope||!id(session))fail('forbidden');}
  async function row(q,session){return q.one('SELECT revision,state FROM ai_dialogue_sessions WHERE session_id=$1',session);}
  async function quota(q,additional,insert=false){
    const usage=await q.one('SELECT count(*) AS ids,count(state) AS active,coalesce(sum(octet_length(state)),0) AS bytes FROM ai_dialogue_sessions');
    if((insert&&(usage.ids>=DIALOGUE_ID_LIMIT||usage.active>=DIALOGUE_ACTIVE_LIMIT))||usage.bytes+additional>DIALOGUE_WORKSPACE_BYTES)fail('storage_limit');
  }
  return Object.freeze({
    async list(workspace){
      if(workspace!==scope)fail('forbidden');
      return read(async q=>{
        const rows=await q.all('SELECT session_id,revision,state FROM ai_dialogue_sessions WHERE state IS NOT NULL ORDER BY session_id LIMIT 65');
        if(rows.length>DIALOGUE_ACTIVE_LIMIT)fail('storage_limit');
        return rows.map(r=>{
          const s=decodeDialogueState(r.state,scope,r.session_id,r.revision);
          return {sessionId:s.sessionId,characterWorkspaceKey:s.characterWorkspaceKey,phoneId:s.phoneId,version:s.version,
            revision:s.revision,pending:Boolean(s.pending),turnCount:s.turns.length};
        });
      });
    },
    async insert(raw){
      guard(raw?.workspaceKey,raw?.sessionId);
      const s=validateDialogueState(raw,scope,raw.sessionId,0),encoded=JSON.stringify(s);
      return write(async q=>{
        if(await row(q,s.sessionId))return false;
        // A personal target must be an existing approved owned character,
        // never the self phone or an imported canonical guest.
        if(s.characterWorkspaceKey!==null&&!await q.one(
          "SELECT 1 FROM character_versions v JOIN phones p ON p.id=v.phone_id LEFT JOIN personal_canon_contacts g ON g.phone_id=p.id WHERE v.phone_id=$1 AND v.version=$2 AND p.device_kind='character' AND g.phone_id IS NULL",s.phoneId,s.version))fail('forbidden');
        // Explicit schema, no private canonical definition is read here.
        if(s.characterWorkspaceKey===null&&!await q.one('SELECT 1 FROM vu_canonical.character_versions WHERE phone_id=$1 AND version=$2',s.phoneId,s.version))fail('forbidden');
        await quota(q,Buffer.byteLength(encoded),true);
        return await q.run('INSERT INTO ai_dialogue_sessions(session_id,revision,state) VALUES($1,0,$2) ON CONFLICT DO NOTHING',s.sessionId,encoded)===1;
      });
    },
    async load(workspace,session){
      guard(workspace,session);
      return read(async q=>{const r=await row(q,session);return r?decodeDialogueState(r.state,scope,session,r.revision):null;});
    },
    async compareAndSwap(workspace,session,expectedRevision,raw,options){
      guard(workspace,session);
      if(!rev(expectedRevision)||expectedRevision===200)fail('invalid_state');
      const s=validateDialogueState(raw,scope,session,expectedRevision+1),encoded=JSON.stringify(s);
      return write(async q=>{
        const r=await row(q,session);
        if(!r||r.state===null||r.revision!==expectedRevision)return false;
        const old=decodeDialogueState(r.state,scope,session,r.revision);
        transition(old,s);
        if(options!==undefined){
          if(!shape(options,['interlocutorContext'])||!verifyInterlocutorContext)fail('invalid_configuration');
          if(await verifyInterlocutorContext(q,old,options.interlocutorContext)!==true)return false;
        }
        await quota(q,Buffer.byteLength(encoded)-Buffer.byteLength(r.state,'utf8'));
        return await q.run('UPDATE ai_dialogue_sessions SET revision=$1,state=$2 WHERE session_id=$3 AND revision=$4 AND state IS NOT NULL',s.revision,encoded,session,expectedRevision)===1;
      });
    },
    async remove(workspace,session,expectedRevision){
      guard(workspace,session);
      if(!rev(expectedRevision))fail('invalid_state');
      return write(async q=>{
        const count=await q.run('UPDATE ai_dialogue_sessions SET revision=revision+1,state=NULL WHERE session_id=$1 AND revision=$2 AND state IS NOT NULL',session,expectedRevision);
        if(count===1){
          await q.run('DELETE FROM ai_dialogue_memory WHERE session_id=$1',session);
          await q.run('DELETE FROM ai_interlocutor_grants WHERE session_id=$1',session);
        }
        return count===1;
      });
    }
  });
}
