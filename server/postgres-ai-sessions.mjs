// #278: authenticated shared-AI session lifecycle, without generation.
// Each supplied transaction binds the authenticated user's registered scope.
// Admission writes additionally hold canonical then personal workspace locks.
import {createHash} from 'node:crypto';
import {validId} from './auth.mjs';
import {createDialogueEngine,DialogueError} from './dialogue-engine.mjs';
import {createPostgresDialogueStorage} from './postgres-dialogue-storage.mjs';
import {createPostgresAITargetAccess} from './postgres-ai-target-access.mjs';
const fail=code=>{throw new DialogueError(code);};
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const kind=t=>t.characterWorkspaceKey===null?'canonical':'personal';
export function createPostgresAISessions({userId,guard,read,write,writeAdmission,makeId}={}){
  if(!validId(userId)||[guard,read,write,writeAdmission].some(fn=>typeof fn!=='function')||
    (makeId!==undefined&&typeof makeId!=='function'))fail('invalid_configuration');
  const scope=createHash('sha256').update('velour-personal-v1:'+userId).digest('hex');
  async function check(q){if(await guard(userId,q)!==true)fail('forbidden');}
  async function execute(transaction,operation){
    await check();
    return transaction(async q=>{
      await check(q);
      const registered=await q.one('SELECT schema_name FROM vu_registry.workspaces WHERE workspace_key=$1',scope);
      if(registered?.schema_name!=='vu_p_'+scope.slice(0,52))fail('forbidden');
      const result=await operation(q);
      await check(q);return result;
    });
  }
  function storage(q){
    return createPostgresDialogueStorage({key:scope,read:fn=>fn(q),write:fn=>fn(q)});
  }
  function engine(q,resolved=null){
    return createDialogueEngine({enabled:true,repository:storage(q),
      ...(makeId===undefined?{}:{makeId}),
      authorize:async({workspaceKey,action,target})=>{
        await check(q);
        if(workspaceKey!==scope)return false;
        if(['access','read','delete'].includes(action))return true;
        return action==='create'&&resolved!==null&&
          target?.characterWorkspaceKey===resolved.target.characterWorkspaceKey&&
          target.phoneId===resolved.target.phoneId&&target.version===resolved.target.version&&
          target.profileId===resolved.profileId;
      },
      loadSnapshot:async t=>{
        await check(q);
        if(!resolved||t.workspaceKey!==scope||t.characterWorkspaceKey!==resolved.target.characterWorkspaceKey||
          t.phoneId!==resolved.target.phoneId||t.version!==resolved.target.version)return null;
        return resolved.snapshot;
      },
      gateway:{generate:async()=>fail('disabled')},outputPolicy:async()=>false
    });
  }
  const access=createPostgresAITargetAccess({read,userId,guard});
  return Object.freeze({
    async catalog(){return access.catalog();},
    async list(){
      return execute(read,async q=>Object.freeze((await storage(q).list(scope)).map(s=>Object.freeze({
        sessionId:s.sessionId,kind:kind(s),phoneId:s.phoneId,version:s.version,
        revision:s.revision,pending:s.pending,turnCount:s.turnCount
      }))));
    },
    async create(selection){
      return execute(writeAdmission,async q=>{
        // Resolve inside the locked write transaction. The canonical policy,
        // canonical approvals and own character cannot be replaced between
        // this check and the durable insert by normal repository writers.
        const resolver=createPostgresAITargetAccess({read:fn=>fn(q),userId,guard:(id,inner)=>guard(id,inner??q)});
        const resolved=await resolver.resolve(selection);
        if(resolved.workspaceKey!==scope)fail('forbidden');
        const session=await engine(q,resolved).create({workspaceKey:scope,target:resolved.target,profileId:resolved.profileId});
        return Object.freeze({...session,kind:kind(resolved.target)});
      });
    },
    async read(sessionId){
      if(!opaque(sessionId))fail('invalid_request');
      return execute(read,async q=>{
        const state=await storage(q).load(scope,sessionId);
        if(!state)fail('not_found');
        const session=await engine(q).read({workspaceKey:scope,sessionId});
        return Object.freeze({...session,kind:kind(state)});
      });
    },
    async remove(input){
      if(!exact(input,['sessionId','expectedRevision'])||!opaque(input.sessionId)||
        !Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)fail('invalid_request');
      return execute(write,async q=>engine(q).remove({workspaceKey:scope,
        sessionId:input.sessionId,expectedRevision:input.expectedRevision}));
    }
  });
}
