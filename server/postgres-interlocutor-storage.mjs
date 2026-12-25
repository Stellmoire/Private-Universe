// #235: PostgreSQL repository. Caller supplies registered workspace
// read/write transactions (write serialized by the existing workspace lock).
import {InterlocutorError,normalizeInterlocutorDefinition,normalizeRelationshipDefinition,
  saveInterlocutorProfile,saveInterlocutorRelationship,setInterlocutorGrant,projectInterlocutorContext,validateStoredInterlocutorGrant} from './interlocutor-core.mjs';
import {decodeDialogueState} from './postgres-dialogue-storage.mjs';
const fail=code=>{throw new InterlocutorError(code);};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const rev=v=>Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;
const positive=v=>Number.isSafeInteger(v)&&v>0;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const PROFILE_LIMIT=64,RELATIONSHIP_LIMIT=1024;
function checked(row,binding,normalize,max){
  if(!row||row.state===null)return null;
  let state;
  if(typeof row.state!=='string'||Buffer.byteLength(row.state,'utf8')>max||!positive(row.revision)||!rev(row.revision))fail('invalid_state');
  try{state=JSON.parse(row.state);}catch{fail('invalid_state');}
  const keys=[...Object.keys(binding),'revision','definition'];
  if(!exact(state,keys)||state.revision!==row.revision||!Object.entries(binding).every(([k,v])=>state[k]===v))fail('invalid_state');
  return {...binding,revision:row.revision,definition:normalize(state.definition)};
}
export function createPostgresInterlocutorStorage({key:scope,read,write}={}){
  if(!key(scope)||typeof read!=='function'||typeof write!=='function')fail('invalid_configuration');
  function guard(actor){
    if(actor?.role!=='personal-owner'||actor.workspaceKey!==scope)fail('forbidden');
  }
  function persona(personaId){if(!id(personaId))fail('invalid_definition');return personaId;}
  function sessionIdOf(sessionId){if(!id(sessionId))fail('invalid_definition');return sessionId;}
  function expected(n){if(!rev(n))fail('conflict');}
  async function profileRow(q,personaId){
    return q.one('SELECT revision,state FROM ai_interlocutor_profiles WHERE persona_id=$1',personaId);
  }
  function decodeProfile(row,personaId){
    return checked(row,{workspaceKey:scope,personaId},normalizeInterlocutorDefinition,8192);
  }
  async function requireProfile(q,personaId){
    const p=decodeProfile(await profileRow(q,personaId),personaId);
    if(!p)fail('not_found');return p;
  }
  async function approvedTarget(q,phoneId,version){
    if(!positive(phoneId)||!positive(version)||version>64)fail('forbidden');
    const row=await q.one("SELECT p.id FROM phones p JOIN character_drafts d ON d.phone_id=p.id JOIN character_versions v ON v.phone_id=p.id AND v.version=d.approved_version WHERE p.id=$1 AND d.approved_version=$2 AND p.device_kind='character' AND NOT EXISTS(SELECT 1 FROM personal_canon_contacts g WHERE g.phone_id=p.id)",phoneId,version);
    if(!row)fail('forbidden');return {workspaceKey:scope,phoneId,version,isCanonGuest:false};
  }
  async function relationshipRow(q,personaId,phoneId,version){
    return q.one('SELECT revision,state FROM ai_interlocutor_relationships WHERE persona_id=$1 AND phone_id=$2 AND version=$3',personaId,phoneId,version);
  }
  function decodeRelationship(row,personaId,phoneId,version){
    return checked(row,{workspaceKey:scope,phoneId,version,personaId},normalizeRelationshipDefinition,6144);
  }
  async function session(q,sessionId){
    const row=await q.one('SELECT revision,state FROM ai_dialogue_sessions WHERE session_id=$1',sessionId);
    const s=row?decodeDialogueState(row.state,scope,sessionId,row.revision):null;
    if(!s||s.characterWorkspaceKey!==scope)fail('not_found');
    return s;
  }
  async function grantRow(q,sessionId){
    return q.one('SELECT persona_id,revision,state FROM ai_interlocutor_grants WHERE session_id=$1',sessionId);
  }
  function decodeGrant(row){
    if(!row)return null;
    let value;
    if(typeof row.state!=='string'||Buffer.byteLength(row.state,'utf8')>4096)fail('invalid_state');
    try{value=JSON.parse(row.state);}catch{fail('invalid_state');}
    if(!value||value.personaId!==row.persona_id||value.revision!==row.revision)fail('invalid_state');
    return value;
  }
  async function contextForBinding(q,binding){
    // A grant can never exist for a canonical dialogue. Preserve the existing
    // canonical/no-grant behavior while rejecting corrupted foreign bindings.
    if(binding.workspaceKey!==scope)fail('forbidden');
    const grant=decodeGrant(await grantRow(q,binding.sessionId));
    if(!grant)return null;
    if(binding.characterWorkspaceKey!==scope)fail('forbidden');
    const target=grant.enabled===true?await approvedTarget(q,binding.phoneId,binding.version):
      {workspaceKey:scope,phoneId:binding.phoneId,version:binding.version,isCanonGuest:false};
    const profile=grant.enabled===true?await requireProfile(q,persona(grant.personaId)):null;
    const relationship=grant.enabled===true&&grant.relationshipFields?.length?
      decodeRelationship(await relationshipRow(q,grant.personaId,binding.phoneId,binding.version),grant.personaId,binding.phoneId,binding.version):null;
    const context={target,profile,relationship,grant};
    projectInterlocutorContext({binding,context});
    return context;
  }
  const success=count=>{if(count!==1)fail('conflict');};
  async function limited(q,table,max){
    // Table names are fixed internal literals only.
    if((await q.one('SELECT count(*)::int AS n FROM '+table)).n>=max)fail('storage_limit');
  }
  return Object.freeze({
    async listProfiles(actor){
      guard(actor);
      return read(async q=>{
        const rows=await q.all('SELECT persona_id,revision,state FROM ai_interlocutor_profiles WHERE state IS NOT NULL ORDER BY persona_id LIMIT '+(PROFILE_LIMIT+1));
        if(rows.length>PROFILE_LIMIT)fail('storage_limit');
        return rows.map(r=>decodeProfile(r,r.persona_id));
      });
    },
    async loadProfile(actor,personaId){
      guard(actor);persona(personaId);
      return read(q=>requireProfile(q,personaId));
    },
    async saveProfile(actor,{personaId,expectedRevision,definition}={}){
      guard(actor);persona(personaId);expected(expectedRevision);
      return write(async q=>{
        const row=await profileRow(q,personaId);
        if(row?.state===null)fail('conflict'); // never reuse a deleted ID
        const current=decodeProfile(row,personaId);
        const next=saveInterlocutorProfile({actor,workspaceKey:scope,personaId,current,expectedRevision,definition});
        if(!row)await limited(q,'ai_interlocutor_profiles',PROFILE_LIMIT);
        success(row?
          await q.run('UPDATE ai_interlocutor_profiles SET revision=$1,state=$2 WHERE persona_id=$3 AND revision=$4',next.revision,JSON.stringify(next),personaId,expectedRevision):
          await q.run('INSERT INTO ai_interlocutor_profiles(persona_id,revision,state) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',personaId,next.revision,JSON.stringify(next)));
        return next;
      });
    },
    async deleteProfile(actor,{personaId,expectedRevision}={}){
      guard(actor);persona(personaId);expected(expectedRevision);
      return write(async q=>{
        const row=await profileRow(q,personaId);
        if(!decodeProfile(row,personaId))fail('not_found');
        if(row.revision!==expectedRevision||!rev(expectedRevision+1))fail('conflict');
        success(await q.run('UPDATE ai_interlocutor_profiles SET revision=revision+1,state=NULL WHERE persona_id=$1 AND revision=$2',personaId,expectedRevision));
        await q.run('DELETE FROM ai_interlocutor_relationships WHERE persona_id=$1',personaId);
        // Keep only grant binding/revision metadata; never permit a new persona
        // to inherit this session. Prior dialogue and provider data are separate.
        await q.run("UPDATE ai_interlocutor_grants SET revision=revision+1,state=(state::jsonb || jsonb_build_object('revision',revision+1,'enabled',false,'profileRevision',0,'relationshipRevision',0,'profileFields','[]'::jsonb,'relationshipFields','[]'::jsonb))::text WHERE persona_id=$1 AND (state::jsonb->>'enabled')='true'",personaId);
        return {deleted:true};
      });
    },
    async loadRelationship(actor,{personaId,phoneId,version}={}){
      guard(actor);persona(personaId);
      return read(async q=>{
        await requireProfile(q,personaId);await approvedTarget(q,phoneId,version);
        return decodeRelationship(await relationshipRow(q,personaId,phoneId,version),personaId,phoneId,version);
      });
    },
    async saveRelationship(actor,{personaId,phoneId,version,expectedRevision,definition}={}){
      guard(actor);persona(personaId);expected(expectedRevision);
      return write(async q=>{
        const profile=await requireProfile(q,personaId),target=await approvedTarget(q,phoneId,version);
        const row=await relationshipRow(q,personaId,phoneId,version);
        const next=saveInterlocutorRelationship({actor,target,profile,current:decodeRelationship(row,personaId,phoneId,version),expectedRevision,definition});
        if(!row)await limited(q,'ai_interlocutor_relationships',RELATIONSHIP_LIMIT);
        success(row?
          await q.run('UPDATE ai_interlocutor_relationships SET revision=$1,state=$2 WHERE persona_id=$3 AND phone_id=$4 AND version=$5 AND revision=$6',next.revision,JSON.stringify(next),personaId,phoneId,version,expectedRevision):
          await q.run('INSERT INTO ai_interlocutor_relationships(persona_id,phone_id,version,revision,state) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',personaId,phoneId,version,next.revision,JSON.stringify(next)));
        return next;
      });
    },
    async setGrant(actor,{sessionId,personaId=null,expectedRevision,enabled,profileFields=[],relationshipFields=[],expectedProfileRevision,expectedRelationshipRevision}={}){
      guard(actor);sessionIdOf(sessionId);expected(expectedRevision);
      return write(async q=>{
        const binding=await session(q,sessionId);
        const row=await grantRow(q,sessionId),current=decodeGrant(row);
        // Do not block revocation while a request is pending. Future runtime wiring
        // must independently recheck consent and discard a now-stale reply.
        if(binding.pending&&enabled!==false)fail('conflict');
        if(enabled===true&&!current&&binding.attempts.length)fail('conflict');
        // Enabling always checks actual approved personal character. Revoking
        // is allowed even after approval/target availability changes.
        const target=enabled===true?await approvedTarget(q,binding.phoneId,binding.version):
          {workspaceKey:scope,phoneId:binding.phoneId,version:binding.version,isCanonGuest:false};
        const profile=enabled===true?await requireProfile(q,persona(personaId)):null;
        const relationship=enabled===true&&Array.isArray(relationshipFields)&&relationshipFields.length?
          decodeRelationship(await relationshipRow(q,personaId,binding.phoneId,binding.version),personaId,binding.phoneId,binding.version):null;
        // HTTP consent must refer to the exact content the owner reviewed.
        // Trusted existing internal callers may omit both revision arguments.
        if(expectedProfileRevision!==undefined||expectedRelationshipRevision!==undefined){
          if(enabled!==true||!positive(expectedProfileRevision)||!rev(expectedProfileRevision)||
            !rev(expectedRelationshipRevision)||profile?.revision!==expectedProfileRevision||
            (relationship?.revision??0)!==expectedRelationshipRevision)fail('conflict');
        }
        const next=setInterlocutorGrant({actor,binding,target,profile,relationship,current,expectedRevision,enabled,profileFields,relationshipFields});
        success(row?
          await q.run('UPDATE ai_interlocutor_grants SET revision=$1,state=$2 WHERE session_id=$3 AND revision=$4',next.revision,JSON.stringify(next),sessionId,expectedRevision):
          await q.run('INSERT INTO ai_interlocutor_grants(session_id,persona_id,revision,state) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',sessionId,next.personaId,next.revision,JSON.stringify(next)));
        return next;
      });
    },
    async loadGrant(actor,sessionId){
      guard(actor);sessionIdOf(sessionId);
      return read(async q=>{
        const binding=await session(q,sessionId),raw=decodeGrant(await grantRow(q,sessionId));
        if(!raw)return null;
        const grant=validateStoredInterlocutorGrant({binding,grant:raw});
        if(!grant.enabled)return {grant,status:'revoked'};
        try{
          const target=await approvedTarget(q,binding.phoneId,binding.version);
          const profile=await requireProfile(q,persona(grant.personaId));
          const relationship=grant.relationshipFields.length?
            decodeRelationship(await relationshipRow(q,grant.personaId,binding.phoneId,binding.version),grant.personaId,binding.phoneId,binding.version):null;
          projectInterlocutorContext({binding,context:{target,profile,relationship,grant}});
          return {grant,status:'current'};
        }catch(error){
          if(error instanceof InterlocutorError&&['forbidden','not_found','stale_grant'].includes(error.code))
            return {grant,status:'stale'};
          throw error;
        }
      });
    },
    async loadContext(actor,sessionId){
      guard(actor);sessionIdOf(sessionId);
      return read(async q=>contextForBinding(q,await session(q,sessionId)));
    },
    // Internal only: invoked within the dialogue CAS's workspace transaction.
    async matchesContextInTransaction(q,binding,expected){
      try{return JSON.stringify(await contextForBinding(q,binding))===JSON.stringify(expected);}
      catch(error){if(error instanceof InterlocutorError)return false;throw error;}
    }
  });
}

// Offline caller must have selected the verified personal schema. No changes,
// network calls, approval decisions, or logging; stale grants remain stale.
export async function validatePostgresInterlocutorSnapshot({client,workspaceKey:scope}={}){
  if(!key(scope)||typeof client?.query!=='function')fail('invalid_configuration');
  const profiles=(await client.query('SELECT persona_id,revision,state FROM ai_interlocutor_profiles LIMIT '+(PROFILE_LIMIT+1))).rows;
  if(profiles.length>PROFILE_LIMIT)fail('storage_limit');
  const people=new Map(),relationships=new Map();
  for(const raw of profiles){
    const row={...raw,revision:Number(raw.revision)};
    if(!id(row.persona_id)||!positive(row.revision)||!rev(row.revision)||people.has(row.persona_id))fail('invalid_state');
    const value=checked(row,{workspaceKey:scope,personaId:row.persona_id},normalizeInterlocutorDefinition,8192);
    people.set(row.persona_id,value);
  }
  const relations=(await client.query('SELECT persona_id,phone_id,version,revision,state FROM ai_interlocutor_relationships LIMIT '+(RELATIONSHIP_LIMIT+1))).rows;
  if(relations.length>RELATIONSHIP_LIMIT)fail('storage_limit');
  const relationKey=(personaId,phoneId,version)=>JSON.stringify([personaId,phoneId,version]);
  for(const raw of relations){
    const row={...raw,revision:Number(raw.revision),phone_id:Number(raw.phone_id),version:Number(raw.version)};
    if(!people.get(row.persona_id)||!positive(row.phone_id)||!positive(row.version)||row.version>64)fail('invalid_state');
    const b={workspaceKey:scope,phoneId:row.phone_id,version:row.version,personaId:row.persona_id};
    const value=checked(row,b,normalizeRelationshipDefinition,6144);
    const k=relationKey(row.persona_id,row.phone_id,row.version);
    if(!value||relationships.has(k))fail('invalid_state');relationships.set(k,value);
  }
  const grants=(await client.query('SELECT g.session_id,g.persona_id,g.revision,g.state,d.revision AS dialogue_revision,d.state AS dialogue_state FROM ai_interlocutor_grants g LEFT JOIN ai_dialogue_sessions d ON d.session_id=g.session_id LIMIT 65')).rows;
  if(grants.length>64)fail('storage_limit');
  for(const row of grants){
    if(!id(row.session_id)||!people.has(row.persona_id)||row.dialogue_state==null||
      typeof row.state!=='string'||Buffer.byteLength(row.state,'utf8')>4096)fail('invalid_state');
    const binding=decodeDialogueState(row.dialogue_state,scope,row.session_id,Number(row.dialogue_revision));
    let raw;try{raw=JSON.parse(row.state);}catch{fail('invalid_state');}
    const grant=validateStoredInterlocutorGrant({binding,grant:raw});
    if(grant.personaId!==row.persona_id||grant.revision!==Number(row.revision))fail('invalid_state');
    if(grant.enabled){
      const p=people.get(grant.personaId);
      const r=relationships.get(relationKey(grant.personaId,grant.phoneId,grant.version));
      if(!p||grant.profileRevision>p.revision||
        (grant.relationshipFields.length&&(!r||grant.relationshipRevision>r.revision)))fail('invalid_state');
    }
  }
  return {profiles:profiles.length,relationships:relations.length,grants:grants.length};
}
