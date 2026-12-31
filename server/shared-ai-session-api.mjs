// #278: lifecycle-only HTTP contract. No generation/payment route.
import {DialogueError} from './dialogue-engine.mjs';
const fail=code=>{throw new DialogueError(code);};
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
export function parseSharedAISessionRoute(path){
  if(path==='/api/personal/ai/shared/catalog')return {resource:'catalog',sessionId:null};
  const m=/^\/api\/personal\/ai\/shared\/sessions(?:\/([A-Za-z0-9_-]{1,80})(?:\/(delete|quote|send))?)?$/.exec(path);
  return m?{resource:m[2]??'sessions',sessionId:m[1]??null}:null;
}
export function sharedAISessionErrorStatus(error){
  if(error?.message==='ai_target_forbidden')return 404;
  if(!(error instanceof DialogueError))return null;
  return {forbidden:404,not_found:404,disabled:404,invalid_request:400,invalid_session:400,
    conflict:409,pending:409,request_conflict:409,invalid_consent:409,quote_unavailable:409,wallet_unavailable:409,
    invalid_context:400,budget_unavailable:429,accounting_unavailable:503,journal_unavailable:503,
    storage_limit:507,session_limit:507,method:405}[error.code]??null;
}
export async function dispatchSharedAISessions({route,method,sessions,guard,readJson,turns=null,signal}={}){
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
  }else if(['quote','send'].includes(resource)&&opaque(sessionId)){
    if(!turns||typeof turns.quote!=='function'||typeof turns.submitQuoted!=='function')fail('disabled');
    if(method!=='POST')fail('method');
    const d=await readJson(32768),fields=['expectedRevision','requestId','text','policyRevision','definitionSha256'];
    if(!exact(d,resource==='quote'?fields:[...fields,'providerConsent','offer','consent'])||
      !Number.isSafeInteger(d.expectedRevision)||d.expectedRevision<0||d.expectedRevision>200||
      !opaque(d.requestId)||!positive(d.policyRevision)||!sha(d.definitionSha256)||
      typeof d.text!=='string'||!d.text.isWellFormed()||!d.text.trim()||d.text.includes('\0')||Buffer.byteLength(d.text)>8192)fail('invalid_request');
    const turn={sessionId,...Object.fromEntries(fields.map(k=>[k,d[k]]))};
    await guard();
    if(resource==='quote'){
      const q=await turns.quote(turn,{signal});
      reply={status:200,body:{currency:q.currency,priceVL:q.priceVL,mode:q.mode,
        offer:{issuedAt:q.offer.issuedAt,expiresAt:q.offer.expiresAt,signature:q.offer.signature},
        consent:{version:q.consent.version,audience:{
          profileId:q.consent.audience.profileId,provider:q.consent.audience.provider,
          operation:q.consent.audience.operation,model:q.consent.audience.model},evidenceSha256:q.consent.evidenceSha256}}};
    }else{
      if(d.providerConsent!==true||!exact(d.offer,['issuedAt','expiresAt','signature'])||
        !positive(d.offer.issuedAt)||!positive(d.offer.expiresAt)||!sha(d.offer.signature)||
        !exact(d.consent,['version','audience','evidenceSha256'])||
        !exact(d.consent.audience,['profileId','provider','operation','model'])||!sha(d.consent.evidenceSha256))fail('invalid_request');
      const r=await turns.submitQuoted({turn:{...turn,providerConsent:true},offer:d.offer,consent:d.consent},{signal});
      if(r.sessionId!==sessionId||r.requestId!==turn.requestId)fail('accounting_unavailable');
      if(r.status==='recovery_required')reply={status:202,body:{sessionId,requestId:turn.requestId,status:r.status}};
      else if(r.status==='reconciled'&&['completed','failed','deleted'].includes(r.dialogue)&&r.revision===turn.expectedRevision+2)
        reply={status:200,body:{sessionId,requestId:turn.requestId,status:r.status,dialogue:r.dialogue,revision:r.revision}};
      else fail('accounting_unavailable');
    }
  }else fail('method');
  await guard();return reply;
}
