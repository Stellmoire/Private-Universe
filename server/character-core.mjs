// Pure Character Core v1. No persistence, HTTP, provider or public publication.
// Actors and targets MUST come from authenticated server-side authorization,
// never directly from client request bodies.
export const CHARACTER_SCHEMA_VERSION=1;
export class CharacterCoreError extends Error {
  constructor(code){super(code);this.name='CharacterCoreError';this.code=code;}
}
const reject=code=>{throw new CharacterCoreError(code);};
const own=(o,k)=>Object.hasOwn(o,k);
function object(v,keys){
  if(v===null||typeof v!=='object'||Array.isArray(v)||
    ![Object.prototype,null].includes(Object.getPrototypeOf(v)))reject('invalid_definition');
  if(Object.keys(v).some(k=>!keys.includes(k)))reject('invalid_definition');
  return v;
}
function str(v,max=2000){
  if(typeof v!=='string'||v.length>max||v.includes('\u0000'))reject('invalid_definition');
  return v.trim();
}
function choice(v,allowed){if(!allowed.includes(v))reject('invalid_definition');return v;}
function flag(v){if(typeof v!=='boolean')reject('invalid_definition');return v;}
function items(v,max,parse){
  if(!Array.isArray(v)||v.length>max)reject('invalid_definition');
  return Array.from(v,parse);
}
function get(o,k,d){return own(o,k)?o[k]:d;}
function section(o,k,keys){return object(get(o,k,{}),keys);}
function textFields(o,limits){
  return Object.fromEntries(Object.entries(limits).map(([k,max])=>[k,str(get(o,k,''),max)]));
}
function deepFreeze(o){
  if(o&&typeof o==='object'&&!Object.isFrozen(o)){
    for(const value of Object.values(o))deepFreeze(value);
    Object.freeze(o);
  }
  return o;
}
export function normalizeCharacterDefinition(raw){
  const root=object(raw,['schemaVersion','identity','personality','voice','behavior','lore','relationships','memory','boundaries','examples']);
  if(get(root,'schemaVersion',1)!==1)reject('unsupported_schema');
  const i=section(root,'identity',['name','biography','ageLabel','adultStatus','occupation','language']);
  const identity={...textFields(i,{name:150,biography:6000,ageLabel:80,occupation:200,language:35}),
    adultStatus:choice(get(i,'adultStatus','unknown'),['unknown','adult','minor'])};
  if(!identity.name)reject('invalid_definition');
  const p=section(root,'personality',['description','motivations','values','weaknesses','habits']);
  const v=section(root,'voice',['style','greeting','avoid','format']);
  const b=section(root,'behavior',['description','reactions']);
  const l=section(root,'lore',['background','references']);
  const r=section(root,'relationships',['initial','guidance']);
  const m=section(root,'memory',['rememberFacts','rememberEvents','rememberPreferences','trackRelationships']);
  const z=section(root,'boundaries',['description','romance']);
  const result={
    schemaVersion:1,identity,
    personality:textFields(p,{description:4000,motivations:2000,values:2000,weaknesses:2000,habits:2000}),
    voice:{...textFields(v,{style:3000,greeting:2000,avoid:2000}),format:choice(get(v,'format','chat'),['chat','literary','adaptive'])},
    behavior:{...textFields(b,{description:4000}),reactions:items(get(b,'reactions',[]),32,x=>{
      const o=object(x,['situation','response']);
      const value={situation:str(o.situation,200),response:str(o.response,1000)};
      if(!value.situation||!value.response)reject('invalid_definition');return value;
    })},
    lore:{...textFields(l,{background:6000}),references:items(get(l,'references',[]),64,x=>{
      if(typeof x!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(x))reject('invalid_definition');return x;
    })},
    relationships:textFields(r,{initial:1000,guidance:3000}),
    memory:Object.fromEntries(['rememberFacts','rememberEvents','rememberPreferences','trackRelationships'].map(k=>[k,flag(get(m,k,false))])),
    boundaries:{...textFields(z,{description:3000}),romance:choice(get(z,'romance','off'),['off','non_explicit'])},
    examples:items(get(root,'examples',[]),20,x=>{
      const o=object(x,['user','character']);
      const value={user:str(o.user,1500),character:str(o.character,2000)};
      if(!value.user||!value.character)reject('invalid_definition');return value;
    })
  };
  if(new Set(result.lore.references).size!==result.lore.references.length||
    Buffer.byteLength(JSON.stringify(result),'utf8')>65536)reject('invalid_definition');
  return deepFreeze(result);
}
const phoneId=v=>Number.isSafeInteger(v)&&v>0;
const workspace=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function canManageCharacter(actor,target,action){
  if(!actor||!target||!['read','edit','approve'].includes(action)||
    !phoneId(target.phoneId)||target.isCanonGuest!==false)return false;
  if(target.workspaceKey===null){
    if(actor.workspaceKey!==null)return false;
    if(actor.role==='author')return true;
    return action!=='approve'&&actor.role==='reader'&&Array.isArray(actor.editablePhones)&&
      actor.editablePhones.includes(target.phoneId);
  }
  return workspace(target.workspaceKey)&&actor.workspaceKey===target.workspaceKey&&
    actor.role==='personal-owner';
}
function authorized(actor,target,action){
  if(!canManageCharacter(actor,target,action))reject('forbidden');
}
function binding(target){return {workspaceKey:target.workspaceKey,phoneId:target.phoneId};}
function sameTarget(state,target){
  if(!state||state.workspaceKey!==target.workspaceKey||state.phoneId!==target.phoneId)reject('forbidden');
}
function revision(v){
  if(!Number.isSafeInteger(v)||v<0||v>=Number.MAX_SAFE_INTEGER)reject('invalid_revision');
  return v;
}
// Current state is trusted repository data; callers must persist compare-and-swap
// atomically and never accept it from the request body.
export function readCharacterDraft({actor,target,current}){
  authorized(actor,target,'read');sameTarget(current,target);
  return deepFreeze({...binding(target),revision:revision(current.revision),
    approvedVersion:revision(current.approvedVersion),
    definition:normalizeCharacterDefinition(current.definition)});
}
export function saveCharacterDraft({actor,target,current=null,expectedRevision,definition}){
  authorized(actor,target,'edit');
  if(current)sameTarget(current,target);
  const old=revision(current?.revision??0);
  if(revision(expectedRevision)!==old)reject('conflict');
  return deepFreeze({...binding(target),revision:old+1,
    approvedVersion:revision(current?.approvedVersion??0),
    definition:normalizeCharacterDefinition(definition)});
}
export function approveCharacterDraft({actor,target,current,expectedRevision}){
  authorized(actor,target,'approve');sameTarget(current,target);
  const old=revision(current.revision);
  if(revision(expectedRevision)!==old)reject('conflict');
  const version=revision(current.approvedVersion)+1;
  const definition=normalizeCharacterDefinition(current.definition);
  return deepFreeze({
    state:{...binding(target),revision:old+1,approvedVersion:version,definition},
    snapshot:{...binding(target),version,sourceRevision:old,definition}
  });
}
