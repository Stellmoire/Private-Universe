// #278: authenticated shared-AI session lifecycle, without generation.
// Each supplied transaction binds the authenticated user's registered scope.
// Admission writes additionally hold canonical then personal workspace locks.
import {createHash} from 'node:crypto';
import {validId} from './auth.mjs';
import {createDialogueEngine,DialogueError} from './dialogue-engine.mjs';
import {createPostgresDialogueStorage} from './postgres-dialogue-storage.mjs';
import {createPostgresAITargetAccess} from './postgres-ai-target-access.mjs';
import {SHARED_AI_CONTEXT_CONSENT,compileSharedAITurnContext} from './shared-ai-turn-context.mjs';
const fail=code=>{throw new DialogueError(code);};
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const kind=t=>t.characterWorkspaceKey===null?'canonical':'personal';
const positive=v=>Number.isSafeInteger(v)&&v>0;
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const turnKeys=['sessionId','expectedRevision','requestId','text','policyRevision','definitionSha256','providerConsent'];
function validTurn(v){
  return exact(v,turnKeys)&&opaque(v.sessionId)&&opaque(v.requestId)&&
    Number.isSafeInteger(v.expectedRevision)&&v.expectedRevision>=0&&v.expectedRevision<=200&&
    positive(v.policyRevision)&&digest(v.definitionSha256)&&v.providerConsent===true&&
    typeof v.text==='string'&&v.text.isWellFormed()&&Boolean(v.text.trim())&&
    !v.text.includes('\0')&&Buffer.byteLength(v.text,'utf8')<=8192;
}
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
  // Both operations use one authenticated, consistently scoped snapshot.
  async function prepareTurn(input,withContext=false,consentVersion=null,reserved=false){
    if(!validTurn(input))fail('invalid_request');
    // Copy validated primitive values before any await.
    const d=Object.freeze(Object.fromEntries(turnKeys.map(k=>[k,input[k]])));
    return execute(read,async q=>{
      let state=await storage(q).load(scope,d.sessionId);
      if(!state)fail('not_found');
      if(reserved){
        // Reconstruct ONLY the exact previous completed snapshot. The
        // persisted final attempt and revision must bind this exact text.
        const last=state.attempts.at(-1);
        if(state.revision!==d.expectedRevision+1||state.pending?.requestId!==d.requestId||
          last?.status!=='pending'||last.requestId!==d.requestId||
          last.textHash!==createHash('sha256').update(d.text,'utf8').digest('hex'))fail('conflict');
        state={...state,revision:d.expectedRevision,pending:null,attempts:state.attempts.slice(0,-1)};
      }
      if(state.pending)fail('pending');
      if(state.attempts.some(a=>a.requestId===d.requestId))fail('request_conflict');
      if(state.revision!==d.expectedRevision)fail('conflict');
      if(state.attempts.length>=100)fail('session_limit');
      const resolver=createPostgresAITargetAccess({read:fn=>fn(q),userId,guard:(id,inner)=>guard(id,inner??q)});
      const resolved=await resolver.resolve({kind:kind(state),phoneId:state.phoneId,version:state.version,
        definitionSha256:d.definitionSha256,profileId:state.profileId,policyRevision:d.policyRevision});
      const t=resolved.target,e=resolved.entitlement;
      if(resolved.workspaceKey!==scope||t.characterWorkspaceKey!==state.characterWorkspaceKey||
        t.phoneId!==state.phoneId||t.version!==state.version||resolved.profileId!==state.profileId)fail('forbidden');
      const binding=Object.freeze({workspaceKey:scope,characterWorkspaceKey:state.characterWorkspaceKey,
        phoneId:state.phoneId,characterVersion:state.version,definitionSha256:resolved.definitionSha256,
        profileId:state.profileId,sessionId:state.sessionId,sessionRevision:state.revision,
        requestId:d.requestId,payloadSha256:createHash('sha256').update(d.text,'utf8').digest('hex')});
      const grant=Object.freeze({workspaceKey:scope,characterWorkspaceKey:binding.characterWorkspaceKey,
        phoneId:binding.phoneId,characterVersion:binding.characterVersion,definitionSha256:binding.definitionSha256,
        profileId:binding.profileId,revision:e.revision,mode:e.mode,enabled:true});
      const tariff=Object.freeze({profileId:binding.profileId,revision:e.revision,priceVL:e.tariffPriceVL,enabled:true});
      // Internal metadata, never serialize this object as an HTTP response.
      const prepared=Object.freeze({binding,grant,tariff,limitMicros:e.limitMicros,priceVL:e.priceVL,
        requiresReservation:true,dispatchAllowed:false});
      if(!withContext)return prepared;
      return Object.freeze({...prepared,...compileSharedAITurnContext({binding,grant,tariff,
        state,snapshot:resolved.snapshot,turn:d,consentVersion}),persisted:false});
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
    // Internal quote preparation only. Neither reservation nor dispatch.
    async prepareTurn(input){return prepareTurn(input);},
    // No HTTP route. The explicit consent scope covers ONLY the approved
    // character snapshot and this chat's own bounded dialogue. Evidence is
    // a candidate for a future durable journal, not an authorization receipt.
    async prepareTurnContext(input){
      if(!exact(input,['turn','consentVersion'])||input.consentVersion!==SHARED_AI_CONTEXT_CONSENT)fail('invalid_request');
      return prepareTurn(input.turn,true,input.consentVersion);
    },
    // Internal candidate only, never HTTP or authorization to send.
    async prepareReservedTurnContext(input){
      if(!exact(input,['turn','consentVersion'])||input.consentVersion!==SHARED_AI_CONTEXT_CONSENT)fail('invalid_request');
      return prepareTurn(input.turn,true,input.consentVersion,true);
    },
    async remove(input){
      if(!exact(input,['sessionId','expectedRevision'])||!opaque(input.sessionId)||
        !Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)fail('invalid_request');
      return execute(write,async q=>engine(q).remove({workspaceKey:scope,
        sessionId:input.sessionId,expectedRevision:input.expectedRevision}));
    }
  });
}
