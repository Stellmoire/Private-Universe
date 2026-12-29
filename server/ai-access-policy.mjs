// #278/#283: server-side policy. No identities, prompts or prices in source.
// Every accepted policy replacement advances one global revision; old quotes
// are deliberately invalidated even if a different user's grant changed.
import {createHash} from 'node:crypto';
export const MAX_POLICY_REVISIONS=512;
export const MAX_POLICY_BYTES=65536;
const key=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const exact=(x,ks)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const need=ok=>{if(!ok)throw Error('ai_policy_invalid');};
const freeze=xs=>Object.freeze(xs.map(x=>Object.freeze(x)));
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const unique=(xs,identity)=>{need(new Set(xs.map(identity)).size===xs.length);return xs.sort((a,b)=>cmp(identity(a),identity(b)));};
const targetKeys=['kind','workspaceKey','phoneId','version','definitionSha256'];
const userKeys=['workspaceKey','enabled','mode','limitMicros'];
const grantKeys=['workspaceKey','target','profileId','enabled'];
const tariffKeys=['profileId','enabled','priceVL'];
function target(v){
  need(exact(v,targetKeys)&&['canonical','personal'].includes(v.kind)&&
    (v.kind==='canonical'?v.workspaceKey===null:key(v.workspaceKey))&&
    int(v.phoneId,1,Number.MAX_SAFE_INTEGER)&&int(v.version,1,64)&&key(v.definitionSha256));
  return Object.freeze(Object.fromEntries(targetKeys.map(k=>[k,v[k]])));
}
const targetIdentity=t=>JSON.stringify([t.kind,t.workspaceKey,t.phoneId,t.version,t.definitionSha256]);
const grantIdentity=g=>JSON.stringify([g.workspaceKey,targetIdentity(g.target),g.profileId]);
export function normalizeAIPolicy(raw){
  need(exact(raw,['users','grants','tariffs'])&&Array.isArray(raw.users)&&raw.users.length<=32&&
    Array.isArray(raw.grants)&&raw.grants.length<=512&&Array.isArray(raw.tariffs)&&raw.tariffs.length<=32);
  const users=unique(raw.users.map(u=>{
    need(exact(u,userKeys)&&key(u.workspaceKey)&&typeof u.enabled==='boolean'&&
      ['free','paid'].includes(u.mode)&&int(u.limitMicros,0,1000000000000));
    return Object.fromEntries(userKeys.map(k=>[k,u[k]]));
  }),u=>u.workspaceKey);
  const tariffs=unique(raw.tariffs.map(t=>{
    need(exact(t,tariffKeys)&&id(t.profileId)&&typeof t.enabled==='boolean'&&int(t.priceVL,1,1000000000));
    return Object.fromEntries(tariffKeys.map(k=>[k,t[k]]));
  }),t=>t.profileId);
  const userSet=new Set(users.map(u=>u.workspaceKey)),profileSet=new Set(tariffs.map(t=>t.profileId));
  const grants=unique(raw.grants.map(g=>{
    need(exact(g,grantKeys)&&userSet.has(g.workspaceKey)&&profileSet.has(g.profileId)&&typeof g.enabled==='boolean');
    const t=target(g.target);
    // An owner grant is not permission to read another user's private data.
    need(t.kind==='canonical'||t.workspaceKey===g.workspaceKey);
    return {workspaceKey:g.workspaceKey,target:t,profileId:g.profileId,enabled:g.enabled};
  }),grantIdentity);
  const policy=Object.freeze({users:freeze(users),grants:freeze(grants),tariffs:freeze(tariffs)});
  need(Buffer.byteLength(JSON.stringify(policy))<=MAX_POLICY_BYTES);
  return policy;
}
export function emptyAIPolicy(){return normalizeAIPolicy({users:[],grants:[],tariffs:[]});}
export function encodeAIPolicy(raw){
  const state=JSON.stringify(normalizeAIPolicy(raw));
  return Object.freeze({state,sha256:createHash('sha256').update(state).digest('hex')});
}
// Database rows have contiguous immutable revisions. Internal gaps and invalid
// content digests fail closed; this is not an external anti-truncation proof.
// Revision zero is virtual, not a row.
export function decodeAIPolicyHistory(rows){
  need(Array.isArray(rows)&&rows.length<=MAX_POLICY_REVISIONS);
  let policy=emptyAIPolicy(),revision=0;
  for(const row of rows){
    need(row&&int(row.revision,1,MAX_POLICY_REVISIONS)&&row.revision===revision+1&&
      typeof row.state==='string'&&Buffer.byteLength(row.state)<=MAX_POLICY_BYTES&&key(row.state_sha));
    const encoded=encodeAIPolicy(JSON.parse(row.state));
    need(encoded.state===row.state&&encoded.sha256===row.state_sha);
    policy=normalizeAIPolicy(JSON.parse(row.state));revision=row.revision;
    if(revision===MAX_POLICY_REVISIONS)need(policy.users.length===0&&policy.grants.length===0&&policy.tariffs.length===0);
  }
  return Object.freeze({revision,policy});
}
// The caller must independently verify authenticated principal and current
// approved character/publication. This is entitlement lookup, not authorization
// to read a snapshot, send text, or spend funds.
export function resolveAIPolicy(snapshot,binding){
  if(!snapshot||!int(snapshot.revision,1,MAX_POLICY_REVISIONS-1)||
    !exact(binding,['workspaceKey','target','profileId'])||!key(binding.workspaceKey)||!id(binding.profileId))return null;
  let p,t;try{p=normalizeAIPolicy(snapshot.policy);t=target(binding.target);}catch{return null;}
  const user=p.users.find(u=>u.workspaceKey===binding.workspaceKey&&u.enabled&&u.limitMicros>0);
  const tariff=p.tariffs.find(v=>v.profileId===binding.profileId&&v.enabled);
  const grant=p.grants.find(g=>g.enabled&&g.workspaceKey===binding.workspaceKey&&g.profileId===binding.profileId&&targetIdentity(g.target)===targetIdentity(t));
  if(!user||!tariff||!grant)return null;
  return Object.freeze({revision:snapshot.revision,workspaceKey:user.workspaceKey,mode:user.mode,
    limitMicros:user.limitMicros,target:t,profileId:tariff.profileId,priceVL:user.mode==='free'?0:tariff.priceVL,
    tariffPriceVL:tariff.priceVL});
}
