// #171: only called inside the existing authenticated workspace repository.
// No route or provider may construct actors from untrusted client JSON.
import {canManageCharacter,readCharacterDraft,saveCharacterDraft,approveCharacterDraft,normalizeCharacterDefinition,CharacterCoreError} from './character-core.mjs';

export const CHARACTER_VERSION_LIMIT=64;
export const CHARACTER_STORAGE_LIMIT=8*1024*1024;
const fail=code=>{throw new CharacterCoreError(code);};
const decode=(row,key)=>row?{workspaceKey:key,phoneId:row.phone_id,revision:row.revision,
  approvedVersion:row.approved_version??0,definition:JSON.parse(row.definition)}:null;

export function createPostgresCharacterStorage({read,write,key,phone,guest}){
  async function targetFor(q,actor,id,action){
    const target={workspaceKey:key,phoneId:id,isCanonGuest:false};
    if(!canManageCharacter(actor,target,action))fail('forbidden');
    if(!await phone(q,id)||await guest(q,id))fail('forbidden');
    if(key!==null&&!await q.one("SELECT 1 FROM phones WHERE id=$1 AND device_kind='character'",id))fail('forbidden');
    return target;
  }
  async function draft(q,id){return decode(await q.one('SELECT phone_id,revision,approved_version,definition FROM character_drafts WHERE phone_id=$1',id),key);}
  async function quota(q,additional){
    const {used}=await q.one(`SELECT
      (SELECT coalesce(sum(octet_length(definition)),0) FROM character_drafts)+
      (SELECT coalesce(sum(octet_length(definition)),0) FROM character_versions) AS used`);
    if(!Number.isSafeInteger(used)||used+additional>CHARACTER_STORAGE_LIMIT)fail('storage_limit');
  }
  return Object.freeze({
    async readDraft(actor,id){
      return read(async q=>{
        const target=await targetFor(q,actor,id,'read'),current=await draft(q,id);
        return current?readCharacterDraft({actor,target,current}):null;
      });
    },
    async saveDraft(actor,id,expectedRevision,definition){
      return write(async q=>{
        const target=await targetFor(q,actor,id,'edit'),current=await draft(q,id);
        const next=saveCharacterDraft({actor,target,current,expectedRevision,definition});
        const data=JSON.stringify(next.definition);
        await quota(q,Buffer.byteLength(data)-(current?Buffer.byteLength(JSON.stringify(current.definition)):0));
        const count=current?
          await q.run('UPDATE character_drafts SET revision=$1,definition=$2 WHERE phone_id=$3 AND revision=$4',next.revision,data,id,expectedRevision):
          await q.run('INSERT INTO character_drafts(phone_id,revision,definition) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',id,next.revision,data);
        if(count!==1)fail('conflict');
        return next;
      });
    },
    async approveDraft(actor,id,expectedRevision){
      return write(async q=>{
        const target=await targetFor(q,actor,id,'approve'),current=await draft(q,id);
        if(!current)fail('missing_draft');
        const {state,snapshot}=approveCharacterDraft({actor,target,current,expectedRevision});
        if(snapshot.version>CHARACTER_VERSION_LIMIT)fail('version_limit');
        const data=JSON.stringify(snapshot.definition);
        await quota(q,Buffer.byteLength(data));
        if(await q.run('INSERT INTO character_versions(phone_id,version,source_revision,definition) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',id,snapshot.version,snapshot.sourceRevision,data)!==1)fail('conflict');
        if(await q.run('UPDATE character_drafts SET revision=$1,approved_version=$2 WHERE phone_id=$3 AND revision=$4',state.revision,snapshot.version,id,expectedRevision)!==1)fail('conflict');
        return snapshot;
      });
    },
    async listVersions(actor,id){
      return read(async q=>{
        await targetFor(q,actor,id,'read');
        return (await q.all('SELECT version,source_revision FROM character_versions WHERE phone_id=$1 ORDER BY version DESC LIMIT 64',id))
          .map(row=>Object.freeze({version:row.version,sourceRevision:row.source_revision}));
      });
    },
    async readVersion(actor,id,version){
      return read(async q=>{
        await targetFor(q,actor,id,'read');
        if(!Number.isSafeInteger(version)||version<1||version>CHARACTER_VERSION_LIMIT)fail('invalid_revision');
        const row=await q.one('SELECT version,source_revision,definition FROM character_versions WHERE phone_id=$1 AND version=$2',id,version);
        return row?Object.freeze({workspaceKey:key,phoneId:id,version:row.version,
          sourceRevision:row.source_revision,definition:normalizeCharacterDefinition(JSON.parse(row.definition))}):null;
      });
    }
  });
}
