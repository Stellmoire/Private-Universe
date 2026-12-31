// #278: internal, read-only context evidence. No dispatch or durable receipt.
// Only the already-authorized snapshot and this session's completed turns
// participate; optional memory, external lore and interlocutor grants are
// deliberately excluded until their separate consent/revalidation contract.
import {createHash} from 'node:crypto';
import {compileCharacterContext,DEFAULT_CONTEXT_BYTES} from './context-compiler.mjs';
import {DialogueError} from './dialogue-engine.mjs';
export const SHARED_AI_CONTEXT_CONSENT='shared-ai-dialogue-context-v1';
const digest=value=>createHash('sha256').update(value,'utf8').digest('hex');
const fail=()=>{throw new DialogueError('invalid_context');};

export function compileSharedAITurnContext({binding,grant,tariff,state,snapshot,turn,consentVersion}={}){
  if(consentVersion!==SHARED_AI_CONTEXT_CONSENT||turn?.providerConsent!==true||
    typeof turn.text!=='string'||!turn.text.isWellFormed()||
    !binding||!state||!snapshot||!grant||!tariff||
    turn.sessionId!==binding.sessionId||turn.expectedRevision!==binding.sessionRevision||
    turn.requestId!==binding.requestId||turn.definitionSha256!==binding.definitionSha256||
    digest(turn.text)!==binding.payloadSha256||
    state.workspaceKey!==binding.workspaceKey||state.sessionId!==binding.sessionId||
    state.characterWorkspaceKey!==binding.characterWorkspaceKey||state.phoneId!==binding.phoneId||
    state.version!==binding.characterVersion||state.profileId!==binding.profileId||
    state.revision!==binding.sessionRevision||state.pending!==null||
    turn.policyRevision!==grant.revision||grant.revision!==tariff.revision||
    grant.enabled!==true||tariff.enabled!==true||grant.profileId!==binding.profileId||
    tariff.profileId!==binding.profileId||!['free','paid'].includes(grant.mode)||
    grant.workspaceKey!==binding.workspaceKey||grant.characterWorkspaceKey!==binding.characterWorkspaceKey||
    grant.phoneId!==binding.phoneId||grant.characterVersion!==binding.characterVersion||
    grant.definitionSha256!==binding.definitionSha256||
    digest(JSON.stringify(snapshot.definition))!==binding.definitionSha256||
    !Array.isArray(state.turns)||!Array.isArray(state.attempts)||
    state.attempts.some(a=>a.requestId===binding.requestId))fail();

  const compilerBinding={workspaceKey:binding.workspaceKey,sessionId:binding.sessionId,
    characterWorkspaceKey:binding.characterWorkspaceKey,phoneId:binding.phoneId,version:binding.characterVersion};
  const transcript=[];
  const row=(role,content)=>({workspaceKey:binding.workspaceKey,sessionId:binding.sessionId,
    sequence:transcript.length+1,role,content});
  for(const t of state.turns){
    transcript.push(row('user',t.user));
    transcript.push(row('assistant',t.assistant));
  }
  transcript.push(row('user',turn.text));
  // No caller-supplied compiler, transcript, consented memory or byte limit.
  const context=compileCharacterContext({binding:compilerBinding,snapshot,transcript,maxBytes:DEFAULT_CONTEXT_BYTES});
  const encoded=JSON.stringify(context.messages);
  const contextBytes=Buffer.byteLength(encoded,'utf8');
  if(context.usage.utf8Bytes!==contextBytes)fail();
  // Canonical field order, domain-separated digests; no raw message, snapshot,
  // user ID, credentials or provider response in the evidence record.
  const evidenceBinding=Object.freeze({workspaceKey:binding.workspaceKey,
    characterWorkspaceKey:binding.characterWorkspaceKey,phoneId:binding.phoneId,
    characterVersion:binding.characterVersion,definitionSha256:binding.definitionSha256,
    profileId:binding.profileId,sessionId:binding.sessionId,sessionRevision:binding.sessionRevision,
    requestId:binding.requestId,payloadSha256:binding.payloadSha256});
  const evidence=Object.freeze({schemaVersion:1,consentVersion,providerConsent:true,binding:evidenceBinding,
    grantRevision:grant.revision,tariffRevision:tariff.revision,mode:grant.mode,
    priceVL:grant.mode==='free'?0:tariff.priceVL,
    compilerVersion:context.compilerVersion,contextBytes,
    contextSha256:digest('velour-shared-ai-context-v1\0'+encoded)});
  return Object.freeze({context,evidence,evidenceSha256:digest('velour-shared-ai-evidence-v1\0'+JSON.stringify(evidence))});
}
