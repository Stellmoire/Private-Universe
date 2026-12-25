// #235: owner-only profile editor, independent from inference. No provider calls.
import {randomUUID} from 'node:crypto';
import {InterlocutorError} from './interlocutor-core.mjs';
const fail=code=>{throw new InterlocutorError(code);};
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const rev=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const exact=(v,ks)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==ks.length||ks.some(k=>!Object.hasOwn(v,k)))fail('invalid_request');return v;};
export const interlocutorModeValid=mode=>['off','owner'].includes(mode);
const prefix='/api/personal/interlocutors';
export function parseInterlocutorRoute(path){
  if(path===prefix)return {resource:'profiles'};
  const session=/^\/api\/personal\/interlocutors\/sessions\/([A-Za-z0-9_-]{1,80})\/grant$/.exec(path);
  if(session)return {resource:'grant',sessionId:session[1]};
  const match=/^\/api\/personal\/interlocutors\/([A-Za-z0-9_-]{1,80})(?:\/(delete|relationships\/([1-9][0-9]*)\/([1-9][0-9]*)))?$/.exec(path);
  if(!match||match[1]==='sessions')return null;
  const personaId=match[1];
  if(match[2]==='delete')return {resource:'delete',personaId};
  if(match[2]){
    const phoneId=Number(match[3]),version=Number(match[4]);
    return positive(phoneId)&&positive(version)&&version<=64?{resource:'relationship',personaId,phoneId,version}:null;
  }
  return {resource:'profile',personaId};
}
export function interlocutorErrorStatus(error){
  if(!(error instanceof InterlocutorError))return null;
  return {forbidden:404,not_found:404,disabled:404,invalid_request:400,invalid_definition:400,invalid_grant:400,
    conflict:409,stale_grant:409,method:405,storage_limit:507}[error.code]??null;
}
// Explicit projections: no internal workspace key, raw storage or unrelated
// user/character data ever enters the browser response.
const publicProfile=p=>({personaId:p.personaId,revision:p.revision,definition:p.definition});
const publicRelationship=r=>r?{personaId:r.personaId,phoneId:r.phoneId,version:r.version,revision:r.revision,definition:r.definition}:null;
function publicGrant(g,status){
  if(!g)return null;
  return {sessionId:g.sessionId,personaId:g.personaId,phoneId:g.phoneId,version:g.version,revision:g.revision,
    enabled:g.enabled,profileRevision:g.profileRevision,relationshipRevision:g.relationshipRevision,
    profileFields:g.profileFields,relationshipFields:g.relationshipFields,status};
}
export async function dispatchInterlocutor({route,method,workspace,mode='off',guard,readJson,makeId=randomUUID}={}){
  if(mode!=='owner'||!workspace?.store?.interlocutors||!route)fail('disabled');
  const scope=workspace.key;
  if(typeof scope!=='string'||!/^[a-f0-9]{64}$/.test(scope))fail('forbidden');
  const actor={role:'personal-owner',workspaceKey:scope},store=workspace.store.interlocutors;
  await guard();
  const body=async keys=>{const d=exact(await readJson(),keys);await guard();return d;};
  const {resource,personaId,phoneId,version,sessionId}=route;
  if(resource==='profiles'){
    if(method==='GET')return {status:200,body:{items:(await store.listProfiles(actor)).map(publicProfile)}};
    if(method==='POST'){
      const d=await body(['definition']),id=makeId();
      if(!opaque(id)||id==='sessions')fail('invalid_request');
      return {status:201,body:{profile:publicProfile(await store.saveProfile(actor,{personaId:id,expectedRevision:0,definition:d.definition}))}};
    }
  }else if(resource==='profile'){
    if(method==='GET')return {status:200,body:{profile:publicProfile(await store.loadProfile(actor,personaId))}};
    if(method==='POST'){
      const d=await body(['expectedRevision','definition']);
      if(!positive(d.expectedRevision)||!rev(d.expectedRevision))fail('invalid_request');
      return {status:200,body:{profile:publicProfile(await store.saveProfile(actor,{personaId,expectedRevision:d.expectedRevision,definition:d.definition}))}};
    }
  }else if(resource==='delete'&&method==='POST'){
    const d=await body(['expectedRevision']);
    if(!positive(d.expectedRevision)||!rev(d.expectedRevision))fail('invalid_request');
    await store.deleteProfile(actor,{personaId,expectedRevision:d.expectedRevision});
    return {status:200,body:{deleted:true}};
  }else if(resource==='relationship'){
    if(method==='GET')return {status:200,body:{relationship:publicRelationship(await store.loadRelationship(actor,{personaId,phoneId,version}))}};
    if(method==='POST'){
      const d=await body(['expectedRevision','definition']);
      if(!rev(d.expectedRevision))fail('invalid_request');
      return {status:200,body:{relationship:publicRelationship(await store.saveRelationship(actor,{personaId,phoneId,version,expectedRevision:d.expectedRevision,definition:d.definition}))}};
    }
  }else if(resource==='grant'){
    if(method==='GET'){
      const row=await store.loadGrant(actor,sessionId);
      return {status:200,body:{grant:row?publicGrant(row.grant,row.status):null}};
    }
    if(method==='POST'){
      const d=await readJson();
      if(d?.enabled===true){
        exact(d,['enabled','personaId','expectedRevision','expectedProfileRevision','expectedRelationshipRevision','profileFields','relationshipFields']);
        if(!opaque(d.personaId)||!rev(d.expectedRevision)||!positive(d.expectedProfileRevision)||!rev(d.expectedProfileRevision)||
          !rev(d.expectedRelationshipRevision)||!Array.isArray(d.profileFields)||!Array.isArray(d.relationshipFields)||
          (!d.relationshipFields.length&&d.expectedRelationshipRevision!==0)||(d.relationshipFields.length&&!positive(d.expectedRelationshipRevision)))fail('invalid_request');
      }else{
        exact(d,['enabled','expectedRevision']);
        if(d.enabled!==false||!positive(d.expectedRevision)||!rev(d.expectedRevision))fail('invalid_request');
      }
      await guard();
      const g=await store.setGrant(actor,{...d,sessionId});
      return {status:200,body:{grant:publicGrant(g,g.enabled?'current':'revoked')}};
    }
  }
  fail('method');
}
