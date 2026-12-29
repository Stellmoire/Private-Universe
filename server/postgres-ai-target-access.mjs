// #278: request-scoped server-only character selection for shared AI.
// read() must supply a single consistent DB snapshot; guard() binds the
// authenticated principal, not a caller-provided archive role. No paid IO.
import {createHash} from 'node:crypto';
import {validId} from './auth.mjs';
import {normalizeCharacterDefinition} from './character-core.mjs';
import {decodeAIPolicyHistory,resolveAIPolicy,MAX_POLICY_REVISIONS} from './ai-access-policy.mjs';
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const deny=()=>{throw Error('ai_target_forbidden');};
const hash=d=>createHash('sha256').update(JSON.stringify(d)).digest('hex');
const query='SELECT revision,state,state_sha FROM vu_canonical.ai_access_policy_versions ORDER BY revision LIMIT '+(MAX_POLICY_REVISIONS+1);
const sameTarget=(a,b)=>a.kind===b.kind&&a.phoneId===b.phoneId&&a.version===b.version&&a.definitionSha256===b.definitionSha256;
const selectionKeys=['kind','phoneId','version','definitionSha256','profileId','policyRevision'];
function validSelection(s){
  return exact(s,selectionKeys)&&['canonical','personal'].includes(s.kind)&&positive(s.phoneId)&&
    positive(s.version)&&s.version<=64&&key(s.definitionSha256)&&id(s.profileId)&&
    positive(s.policyRevision)&&s.policyRevision<MAX_POLICY_REVISIONS;
}
export function createPostgresAITargetAccess({read,userId,guard}={}){
  if(typeof read!=='function'||typeof guard!=='function'||!validId(userId))deny();
  const scope=createHash('sha256').update('velour-personal-v1:'+userId).digest('hex');
  const personalSchema='vu_p_'+scope.slice(0,52);
  async function allowed(q){if(await guard(userId,q)!==true)deny();}
  async function current(q){
    const registered=await q.one('SELECT schema_name FROM vu_registry.workspaces WHERE workspace_key=$1',scope);
    if(!registered||registered.schema_name!==personalSchema)deny();
    // Legacy databases without the optional table remain default deny.
    const exists=await q.one("SELECT to_regclass('vu_canonical.ai_access_policy_versions')::text AS name");
    if(!exists?.name)return null;
    return decodeAIPolicyHistory(await q.all(query));
  }
  async function approved(q,target){
    if(target.kind==='personal'&&target.workspaceKey!==scope)return null;
    if(target.kind==='canonical'&&target.workspaceKey!==null)return null;
    const schema=target.kind==='canonical'?'vu_canonical':personalSchema;
    // Identifiers constructed only from constant or authenticated scope hash.
    const table='"'+schema+'".';
    const extra=target.kind==='personal'?" AND p.device_kind='character' AND NOT EXISTS(SELECT 1 FROM "+table+"personal_canon_contacts g WHERE g.phone_id=p.id)":"";
    const row=await q.one('SELECT p.id AS phone_id,v.version,v.source_revision,v.definition FROM '+table+'phones p JOIN '+table+'character_drafts d ON d.phone_id=p.id JOIN '+table+'character_versions v ON v.phone_id=p.id AND v.version=d.approved_version WHERE p.id=$1 AND d.approved_version=$2'+extra,target.phoneId,target.version);
    if(!row||row.phone_id!==target.phoneId||row.version!==target.version||!Number.isSafeInteger(row.source_revision)||row.source_revision<0||typeof row.definition!=='string'||Buffer.byteLength(row.definition)>65536)return null;
    const definition=normalizeCharacterDefinition(JSON.parse(row.definition));
    if(definition.identity.adultStatus!=='adult'||hash(definition)!==target.definitionSha256)return null;
    return Object.freeze({workspaceKey:target.workspaceKey,phoneId:target.phoneId,version:target.version,sourceRevision:row.source_revision,definition});
  }
  function publicOffer(entitlement,snapshot){
    const t=entitlement.target;
    return Object.freeze({kind:t.kind,phoneId:t.phoneId,version:t.version,definitionSha256:t.definitionSha256,
      profileId:entitlement.profileId,policyRevision:entitlement.revision,name:snapshot.definition.identity.name,
      mode:entitlement.mode,priceVL:entitlement.priceVL});
  }
  return Object.freeze({
    async catalog(){
      await allowed();
      return read(async q=>{
        await allowed(q);const state=await current(q);
        if(!state)return Object.freeze([]);
        const items=[];
        for(const grant of state.policy.grants){
          if(!grant.enabled||grant.workspaceKey!==scope)continue;
          const e=resolveAIPolicy(state,{workspaceKey:scope,target:grant.target,profileId:grant.profileId});
          if(!e)continue;
          const snapshot=await approved(q,e.target);
          if(snapshot)items.push(publicOffer(e,snapshot));
        }
        await allowed(q);return Object.freeze(items);
      });
    },
    // Input is only a catalog selection, never an identity, price or role.
    // Return is internal server data, not a response body.
    async resolve(selection){
      if(!validSelection(selection))deny();
      await allowed();
      return read(async q=>{
        await allowed(q);const state=await current(q);
        if(!state||state.revision!==selection.policyRevision)deny();
        const grant=state.policy.grants.find(g=>g.workspaceKey===scope&&g.profileId===selection.profileId&&sameTarget(g.target,selection));
        if(!grant)deny();
        const e=resolveAIPolicy(state,{workspaceKey:scope,target:grant.target,profileId:selection.profileId});
        if(!e)deny();
        const snapshot=await approved(q,e.target);
        if(!snapshot)deny();
        await allowed(q);
        return Object.freeze({workspaceKey:scope,policyRevision:state.revision,
          target:Object.freeze({characterWorkspaceKey:e.target.workspaceKey,phoneId:e.target.phoneId,version:e.target.version}),
          profileId:e.profileId,definitionSha256:e.target.definitionSha256,
          entitlement:e,snapshot});
      });
    }
  });
}
