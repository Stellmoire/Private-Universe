// #235: pure private interlocutor state. No storage, transport or automatic extraction.
// Actor, target, binding and current state MUST originate from authenticated server state.
export class InterlocutorError extends Error{
  constructor(code){super(code);this.name='InterlocutorError';this.code=code;}
}
const fail=code=>{throw new InterlocutorError(code);};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const rev=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const object=v=>v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const exact=(v,ks)=>object(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const subset=(v,ks)=>object(v)&&Object.keys(v).every(k=>ks.includes(k));
const bytes=v=>Buffer.byteLength(JSON.stringify(v),'utf8');
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){for(const v of Object.values(o))freeze(v);Object.freeze(o);}return o;};
const profileLimits=Object.freeze({displayName:150,pronouns:100,ageLabel:80,description:1500,interests:1000,communication:1000,preferredAddress:150,boundaries:1500});
const relationshipLimits=Object.freeze({initialSituation:1200,relationship:600,sharedHistory:1600,characterKnows:1600,preferredAddress:150,boundaries:1000});
export const INTERLOCUTOR_PROFILE_FIELDS=Object.freeze(Object.keys(profileLimits));
export const INTERLOCUTOR_RELATIONSHIP_FIELDS=Object.freeze(Object.keys(relationshipLimits));
function fields(v,limits,max){
  if(!subset(v,Object.keys(limits)))fail('invalid_definition');
  const result={};
  for(const [k,limit] of Object.entries(limits)){
    const value=Object.hasOwn(v,k)?v[k]:'';
    if(typeof value!=='string'||!value.isWellFormed()||value.includes('\0')||Buffer.byteLength(value,'utf8')>limit)fail('invalid_definition');
    result[k]=value.trim();
  }
  if(bytes(result)>max)fail('invalid_definition');
  return result;
}
export function normalizeInterlocutorDefinition(raw){
  if(!subset(raw,['schemaVersion','mode',...INTERLOCUTOR_PROFILE_FIELDS])||
    (Object.hasOwn(raw,'schemaVersion')&&raw.schemaVersion!==1)||!['self','fictional'].includes(raw.mode))fail('invalid_definition');
  const {schemaVersion,mode,...data}=raw;
  const normalized=fields(data,profileLimits,6144);
  if(!normalized.displayName)fail('invalid_definition');
  return freeze({schemaVersion:1,mode,...normalized});
}
export function normalizeRelationshipDefinition(raw){
  return freeze(fields(raw,relationshipLimits,4096));
}
function ownWorkspace(actor,workspaceKey){
  if(!key(workspaceKey)||actor?.role!=='personal-owner'||actor.workspaceKey!==workspaceKey)fail('forbidden');
}
function personalTarget(workspaceKey,target){
  if(!target||target.workspaceKey!==workspaceKey||target.isCanonGuest!==false||
    !positive(target.phoneId)||!positive(target.version)||target.version>64)fail('forbidden');
  return {workspaceKey,phoneId:target.phoneId,version:target.version};
}
function sessionBinding(binding,target){
  if(!binding||!key(binding.workspaceKey)||binding.characterWorkspaceKey!==binding.workspaceKey||!id(binding.sessionId))fail('binding_mismatch');
  const t=personalTarget(binding.workspaceKey,target);
  if(t.phoneId!==binding.phoneId||t.version!==binding.version)fail('binding_mismatch');
  return {...t,sessionId:binding.sessionId};
}
const matches=(state,b)=>Boolean(state&&Object.entries(b).every(([k,v])=>state[k]===v));
function profileState(state,b){
  if(!exact(state,[...Object.keys(b),'revision','definition'])||!matches(state,b)||!positive(state.revision)||!rev(state.revision))fail('invalid_state');
  return { ...b,revision:state.revision,definition:normalizeInterlocutorDefinition(state.definition)};
}
function relationshipState(state,b){
  if(!exact(state,[...Object.keys(b),'revision','definition'])||!matches(state,b)||!positive(state.revision)||!rev(state.revision))fail('invalid_state');
  return {...b,revision:state.revision,definition:normalizeRelationshipDefinition(state.definition)};
}
function nextRevision(current,expected){
  if(!rev(expected)||expected!==current||!rev(current+1))fail('conflict');
  return current+1;
}
// Persistence must perform an atomic compare-and-swap; these are pure transitions.
export function saveInterlocutorProfile({actor,workspaceKey,personaId,current=null,expectedRevision,definition}={}){
  ownWorkspace(actor,workspaceKey);
  if(!id(personaId))fail('invalid_definition');
  const b={workspaceKey,personaId},old=current===null?null:profileState(current,b);
  const normalized=normalizeInterlocutorDefinition(definition);
  if(old&&old.definition.mode!==normalized.mode)fail('conflict');
  return freeze({...b,revision:nextRevision(old?.revision??0,expectedRevision),definition:normalized});
}
export function saveInterlocutorRelationship({actor,target,profile,current=null,expectedRevision,definition}={}){
  ownWorkspace(actor,actor?.workspaceKey);
  const t=personalTarget(actor.workspaceKey,target);
  if(!id(profile?.personaId))fail('invalid_state');
  const p=profileState(profile,{workspaceKey:t.workspaceKey,personaId:profile.personaId});
  const b={...t,personaId:p.personaId},old=current===null?0:relationshipState(current,b).revision;
  return freeze({...b,revision:nextRevision(old,expectedRevision),definition:normalizeRelationshipDefinition(definition)});
}
function selectedFields(value,allowed){
  if(!Array.isArray(value)||value.length>allowed.length||value.some(x=>!allowed.includes(x))||new Set(value).size!==value.length)fail('invalid_grant');
  return allowed.filter(k=>value.includes(k));
}
const grantKeys=['workspaceKey','phoneId','version','sessionId','personaId','revision','enabled','profileRevision','relationshipRevision','profileFields','relationshipFields'];
function grantState(value,b){
  if(!exact(value,grantKeys)||!matches(value,b)||!positive(value.revision)||!rev(value.revision)||
    typeof value.enabled!=='boolean'||!rev(value.profileRevision)||!rev(value.relationshipRevision)||!id(value.personaId))fail('invalid_grant');
  const profileFields=selectedFields(value.profileFields,INTERLOCUTOR_PROFILE_FIELDS);
  const relationshipFields=selectedFields(value.relationshipFields,INTERLOCUTOR_RELATIONSHIP_FIELDS);
  if(value.enabled?(!positive(value.profileRevision)||!(profileFields.length||relationshipFields.length)||
      (relationshipFields.length?!positive(value.relationshipRevision):value.relationshipRevision!==0)):
      (value.profileRevision!==0||value.relationshipRevision!==0||profileFields.length!==0||relationshipFields.length!==0))fail('invalid_grant');
  return {...value,profileFields,relationshipFields};
}
// Restore/backup validation accepts stale consent metadata, but never uses
// it as an authorization or as a provider-facing projection.
export function validateStoredInterlocutorGrant({binding,grant}={}){
  const b=sessionBinding(binding,{workspaceKey:binding?.workspaceKey,phoneId:binding?.phoneId,version:binding?.version,isCanonGuest:false});
  return freeze(grantState(grant,b));
}
// One persona per session. A different persona requires a new session so old
// transcript and memories cannot silently be attributed to a different person.
export function setInterlocutorGrant({actor,binding,target,profile=null,relationship=null,current=null,expectedRevision,
  enabled,profileFields=[],relationshipFields=[]}={}){
  const b=sessionBinding(binding,target);
  ownWorkspace(actor,b.workspaceKey);
  const old=current===null?null:grantState(current,b);
  if(typeof enabled!=='boolean')fail('invalid_grant');
  const revision=nextRevision(old?.revision??0,expectedRevision);
  const selected=selectedFields(profileFields,INTERLOCUTOR_PROFILE_FIELDS),relations=selectedFields(relationshipFields,INTERLOCUTOR_RELATIONSHIP_FIELDS);
  if(!enabled){
    if(!old||selected.length||relations.length)fail('invalid_grant');
    return freeze({...b,personaId:old.personaId,revision,enabled:false,profileRevision:0,relationshipRevision:0,profileFields:[],relationshipFields:[]});
  }
  if(!id(profile?.personaId)||old&&old.personaId!==profile.personaId)fail('invalid_grant');
  const p=profileState(profile,{workspaceKey:b.workspaceKey,personaId:profile.personaId});
  const r=relations.length?relationshipState(relationship,{workspaceKey:b.workspaceKey,phoneId:b.phoneId,version:b.version,personaId:p.personaId}):null;
  return freeze(grantState({...b,personaId:p.personaId,revision,enabled:true,profileRevision:p.revision,
    relationshipRevision:r?.revision??0,profileFields:selected,relationshipFields:relations},b));
}
function projection(definition,names){return Object.fromEntries(names.filter(k=>definition[k]!== '').map(k=>[k,definition[k]]));}
// Only current server-loaded state may reach this function. No grant or revoked
// grant = no disclosure; stale or mismatched active grants fail closed.
export function projectInterlocutorContext({binding,context=null}={}){
  if(context===null)return null;
  if(!exact(context,['target','profile','relationship','grant']))fail('invalid_grant');
  const b=sessionBinding(binding,context.target);
  if(context.grant===null)return null;
  const g=grantState(context.grant,b);
  if(!g.enabled)return null;
  const p=profileState(context.profile,{workspaceKey:b.workspaceKey,personaId:g.personaId});
  if(p.revision!==g.profileRevision)fail('stale_grant');
  let r=null;
  if(g.relationshipFields.length){
    r=relationshipState(context.relationship,{workspaceKey:b.workspaceKey,phoneId:b.phoneId,version:b.version,personaId:g.personaId});
    if(r.revision!==g.relationshipRevision)fail('stale_grant');
  }
  return freeze({mode:p.definition.mode,profile:projection(p.definition,g.profileFields),
    ...(r?{relationship:projection(r.definition,g.relationshipFields)}:{})});
}
