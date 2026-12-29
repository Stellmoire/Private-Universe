// #278/#283: server-only signed turn quote. This is not a wallet hold,
// reservation or authority to call a provider. The caller must consume it
// under durable admission, and recheck consent immediately before dispatch.
import {createHash} from 'node:crypto';
import {validId} from './auth.mjs';
import {dialogueProviderRequestId} from './dialogue-engine.mjs';
import {createPostgresDialogueStorage} from './postgres-dialogue-storage.mjs';
import {createPostgresAITargetAccess} from './postgres-ai-target-access.mjs';
const deny=()=>{throw Error('ai_turn_quote_forbidden');};
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
const key=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const digest=x=>createHash('sha256').update(x,'utf8').digest('hex');
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const textValid=x=>typeof x==='string'&&Boolean(x.trim())&&!x.includes('\u0000')&&Buffer.byteLength(x,'utf8')<=8192;
export function createPostgresAITurnQuotes({userId,guard,read,quoteContract}={}){
  if(!validId(userId)||typeof guard!=='function'||typeof read!=='function'||
    typeof quoteContract?.issue!=='function'||typeof quoteContract?.verify!=='function')deny();
  const scope=digest('velour-personal-v1:'+userId);
  async function check(q){if(await guard(userId,q)!==true)deny();}
  async function context(q,input,pending){
    await check(q);
    if(!exact(input,['sessionId','expectedRevision','requestId','text','selection'])||
      !id(input.sessionId)||!id(input.requestId)||!Number.isSafeInteger(input.expectedRevision)||
      input.expectedRevision<0||input.expectedRevision>198||!textValid(input.text))deny();
    const registered=await q.one('SELECT schema_name FROM vu_registry.workspaces WHERE workspace_key=$1',scope);
    if(registered?.schema_name!=='vu_p_'+scope.slice(0,52))deny();
    const store=createPostgresDialogueStorage({key:scope,read:fn=>fn(q),write:()=>deny()});
    const state=await store.load(scope,input.sessionId);
    if(!state||state.revision!==input.expectedRevision+(pending?1:0))deny();
    const payloadSha256=digest(input.text);
    const attempt=state.attempts.find(a=>a.requestId===input.requestId);
    if(pending){
      if(state.pending?.requestId!==input.requestId||attempt?.status!=='pending'||attempt.textHash!==payloadSha256)deny();
    }else if(state.pending!==null||attempt||state.attempts.length>=100)deny();
    const resolver=createPostgresAITargetAccess({read:fn=>fn(q),userId,guard:(actor,inner)=>guard(actor,inner??q)});
    const resolved=await resolver.resolve(input.selection);
    if(resolved.workspaceKey!==scope||resolved.target.characterWorkspaceKey!==state.characterWorkspaceKey||
      resolved.target.phoneId!==state.phoneId||resolved.target.version!==state.version||
      resolved.profileId!==state.profileId)deny();
    const e=resolved.entitlement;
    const binding={workspaceKey:scope,characterWorkspaceKey:state.characterWorkspaceKey,phoneId:state.phoneId,
      characterVersion:state.version,definitionSha256:resolved.definitionSha256,profileId:state.profileId,
      sessionId:state.sessionId,sessionRevision:input.expectedRevision,requestId:input.requestId,payloadSha256};
    const grant={workspaceKey:scope,characterWorkspaceKey:binding.characterWorkspaceKey,phoneId:binding.phoneId,
      characterVersion:binding.characterVersion,definitionSha256:binding.definitionSha256,profileId:binding.profileId,
      revision:e.revision,mode:e.mode,enabled:true};
    const tariff={profileId:binding.profileId,revision:e.revision,priceVL:e.tariffPriceVL,enabled:true};
    await check(q);
    return {binding,grant,tariff,limitMicros:e.limitMicros};
  }
  return Object.freeze({
    async issue(input){
      await check();
      return read(async q=>{
        const {binding,grant,tariff}=await context(q,input,false);
        const offer=quoteContract.issue({binding,grant,tariff});
        await check(q);
        return offer; // internal envelope only; not a public HTTP response
      });
    },
    // q must be the same locked canonical+personal transaction used by the
    // future admission writer. No nested acquisition or external IO here.
    async verifyPending(q,{input,offer,consent}={}){
      if(!exact(consent,['provider','accepted','offerSignature'])||consent.provider!=='wavespeed'||
        consent.accepted!==true||!key(consent.offerSignature)||consent.offerSignature!==offer?.signature)deny();
      const {binding,grant,tariff,limitMicros}=await context(q,input,true);
      const quote=quoteContract.verify({offer,binding,grant,tariff});
      await check(q);
      return Object.freeze({quote,limitMicros,providerRequestId:dialogueProviderRequestId(binding.sessionId,binding.requestId)});
    }
  });
}
