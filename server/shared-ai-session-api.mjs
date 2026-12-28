// #278: lifecycle-only HTTP contract. No generation/payment route.
import {DialogueError} from './dialogue-engine.mjs';
const fail=code=>{throw new DialogueError(code);};
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
export function parseSharedAISessionRoute(path){
  if(path==='/api/personal/ai/shared/catalog')return {resource:'catalog',sessionId:null};
  const m=/^\/api\/personal\/ai\/shared\/sessions(?:\/([A-Za-z0-9_-]{1,80})(?:\/(delete))?)?$/.exec(path);
  return m?{resource:m[2]??'sessions',sessionId:m[1]??null}:null;
}
export function sharedAISessionErrorStatus(error){
  if(error?.message==='ai_target_forbidden')return 404;
  if(!(error instanceof DialogueError))return null;
  return {forbidden:404,not_found:404,disabled:404,invalid_request:400,invalid_session:400,
    conflict:409,storage_limit:507,session_limit:507,method:405}[error.code]??null;
}
export async function dispatchSharedAISessions({route,method,sessions,guard,readJson}={}){
  if(!route||!sessions||typeof guard!=='function'||typeof readJson!=='function'||
    ['catalog','list','create','read','remove'].some(k=>typeof sessions[k]!=='function'))fail('disabled');
  const {resource,sessionId}=route;
  await guard();
  let reply;
  if(resource==='catalog'&&sessionId===null&&method==='GET')reply={status:200,body:{items:await sessions.catalog()}};
  else if(resource==='sessions'&&sessionId===null&&method==='GET')reply={status:200,body:{items:await sessions.list()}};
  else if(resource==='sessions'&&sessionId===null&&method==='POST'){
    const d=await readJson(4096);
    if(!exact(d,['kind','phoneId','version','definitionSha256','profileId','policyRevision'])||
      !['canonical','personal'].includes(d.kind)||!positive(d.phoneId)||!positive(d.version)||d.version>64||
      !sha(d.definitionSha256)||!opaque(d.profileId)||!positive(d.policyRevision))fail('invalid_request');
    await guard();reply={status:201,body:{session:await sessions.create(d)}};
  }else if(resource==='sessions'&&opaque(sessionId)&&method==='GET')reply={status:200,body:{session:await sessions.read(sessionId)}};
  else if(resource==='delete'&&opaque(sessionId)&&method==='POST'){
    const d=await readJson(4096);
    if(!exact(d,['expectedRevision'])||!Number.isSafeInteger(d.expectedRevision)||d.expectedRevision<0)fail('invalid_request');
    await guard();reply={status:200,body:await sessions.remove({sessionId,expectedRevision:d.expectedRevision})};
  }else fail('method');
  await guard();return reply;
}
