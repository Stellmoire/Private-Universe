// #173: exact private editor routes; no provider, publication or client actor inputs.
import {CharacterCoreError} from './character-core.mjs';
export const studioModeValid=value=>['off','canonical','personal'].includes(value);
// #222: personal Studio is an author-only review surface; never expose it
// to public readers or silently enable canonical/coauthor Studio as a side effect.
export function studioAccessAllowed({mode,personal,authenticatedRole,phoneKind=null}={}){
  if(!studioModeValid(mode)||typeof personal!=='boolean')return false;
  if(!personal)return mode==='canonical';
  return mode==='personal'&&authenticatedRole==='author'&&
    (phoneKind===null||phoneKind==='character');
}
export function parseStudioRoute(path){
  const m=/^\/api\/(personal\/)?phones\/([1-9][0-9]{0,14})\/studio\/(draft|approve|versions)(?:\/([1-9][0-9]{0,14}))?$/.exec(path);
  if(!m||(m[4]&&m[3]!=='versions'))return null;
  return {personal:Boolean(m[1]),phoneId:Number(m[2]),resource:m[3],version:m[4]?Number(m[4]):null};
}
const fail=code=>{throw new CharacterCoreError(code);};
function exact(value,keys){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||
    keys.some(k=>!Object.hasOwn(value,k)))fail('invalid_definition');
  return value;
}
const publicDraft=value=>value?{phoneId:value.phoneId,revision:value.revision,approvedVersion:value.approvedVersion,definition:value.definition}:null;
const publicVersion=value=>value?{phoneId:value.phoneId,version:value.version,sourceRevision:value.sourceRevision,definition:value.definition}:null;
export function studioErrorStatus(error){
  if(!(error instanceof CharacterCoreError))return null;
  return {forbidden:404,missing_draft:404,missing_version:404,conflict:409,
    invalid_definition:400,invalid_revision:400,unsupported_schema:400,method:405,
    version_limit:507,storage_limit:507}[error.code]??null;
}
export async function dispatchStudio({route,method,actor,storage,guard,readJson}){
  const {phoneId,resource,version}=route;
  const canApprove=actor.role==='author'||actor.role==='personal-owner';
  await guard();
  if(resource==='draft'){
    if(method==='GET')return {status:200,body:{draft:publicDraft(await storage.readDraft(actor,phoneId)),canApprove}};
    if(method==='POST'){
      const d=exact(await readJson(),['expectedRevision','definition']);
      await guard();
      return {status:200,body:{draft:publicDraft(await storage.saveDraft(actor,phoneId,d.expectedRevision,d.definition)),canApprove}};
    }
  }
  if(resource==='approve'&&method==='POST'){
    if(!canApprove)fail('forbidden');
    const d=exact(await readJson(),['expectedRevision']);
    await guard();
    return {status:201,body:{version:publicVersion(await storage.approveDraft(actor,phoneId,d.expectedRevision))}};
  }
  if(resource==='versions'&&method==='GET'){
    if(version===null)return {status:200,body:{items:await storage.listVersions(actor,phoneId)}};
    const item=await storage.readVersion(actor,phoneId,version);
    if(!item)fail('missing_version');
    return {status:200,body:{version:publicVersion(item)}};
  }
  fail('method');
}
