// #222: trusted, explicit dependency assembly for the owner-only direct pilot.
// No environment reads, private-file reads, network, provider calls or activation.
import {preparePrivateAIConfig} from './private-ai-runtime.mjs';
import {ModelGatewayError} from './model-gateway.mjs';
import {createDirectPilotDialoguePolicy} from './pilot-direct-policy.mjs';
import {createPilotInputBudget,PILOT_INPUT_BUDGET_ID} from './pilot-input-budget.mjs';
import {WAVESPEED_GPT6_LUNA as MODEL} from './wavespeed-gpt-adapter.mjs';
import {SUPERVISED_INPUT_BUDGET_ID,SUPERVISED_MAX_BYTES} from './wavespeed-supervised-billing.mjs';

const fail=()=>{throw new ModelGatewayError('invalid_configuration');};
export function createReviewedDirectPilotDependencies({
  config,framingTokens,verifyEvidence,verifyBound,timeoutMs=3000
}={}){
  // Both independent callbacks are REQUIRED. A checksum, signed config,
  // always-allow test stub or protected approval is not actual evidence.
  const plan=preparePrivateAIConfig(config);
  if(plan?.schemaVersion!==3||plan.transport!=='wavespeed'||
    plan.contentHandling!=='provider-direct'||plan.profile.id!==MODEL.id||
    plan.profile.model!==MODEL.model||plan.profile.provider!==MODEL.provider||
    plan.profile.tokenizerId!==PILOT_INPUT_BUDGET_ID||
    typeof verifyEvidence!=='function'||typeof verifyBound!=='function')fail();

  // Bind both verifiers to the same canonical approved plan. The provider
  // policy and input upper bound remain independent checks on every request.
  const evidence=async ({plan:reviewed,signal})=>{
    if(reviewed?.fingerprint!==plan.fingerprint)return false;
    return verifyEvidence(Object.freeze({plan:reviewed,signal}));
  };
  const bound=async (contract,{signal}={})=>{
    if(contract?.plan?.fingerprint!==plan.fingerprint)return false;
    return verifyBound(contract,{signal});
  };
  const policy=createDirectPilotDialoguePolicy({config,verifyEvidence:evidence,timeoutMs});
  const tokenizer=createPilotInputBudget({config,framingTokens,verifyBound:bound});
  return Object.freeze({policy,tokenizer});
}

// Distinct, explicitly owner-approved estimated-reservation mode. It is not
// an independent upstream tokenizer bound, and cannot construct strict mode.
// The runtime requires matched provider billing before completing the hold.
export function createSupervisedDirectPilotDependencies({config,verifyEvidence,timeoutMs=3000}={}){
  const plan=preparePrivateAIConfig(config),p=plan?.profile;
  if(plan?.schemaVersion!==3||plan.contentHandling!=='provider-direct'||!plan.supervisedBilling||
    p.id!==MODEL.id||p.model!==MODEL.model||p.tokenizerId!==SUPERVISED_INPUT_BUDGET_ID||
    typeof verifyEvidence!=='function')fail();
  const evidence=async ({plan:reviewed,signal})=>{
    if(reviewed?.fingerprint!==plan.fingerprint)return false;
    return verifyEvidence(Object.freeze({plan:reviewed,signal}));
  };
  const policy=createDirectPilotDialoguePolicy({config,verifyEvidence:evidence,timeoutMs});
  const inputCeiling=p.contextTokens-p.outputTokens;
  const tokenizer=Object.freeze({
    id:SUPERVISED_INPUT_BUDGET_ID,
    async countInput(messages,{model,signal}={}){
      if(signal?.aborted)throw new ModelGatewayError('cancelled');
      if(model!==MODEL.model||!Array.isArray(messages)||messages.length!==2||
        messages.some((m,i)=>!m||typeof m!=='object'||Array.isArray(m)||Object.keys(m).length!==2||
          !Object.hasOwn(m,'role')||!Object.hasOwn(m,'content')||
          m.role!==(i===0?'system':'user')||typeof m.content!=='string'||!m.content.isWellFormed()||
          !m.content.trim()||m.content.includes('\0')))
        throw new ModelGatewayError('context_limit');
      const bytes=Buffer.byteLength(JSON.stringify(messages.map(({role,content})=>({role,content}))),'utf8');
      if(bytes>Math.min(SUPERVISED_MAX_BYTES,inputCeiling))throw new ModelGatewayError('context_limit');
      if(!await policy.review({...plan,signal}))throw new ModelGatewayError('forbidden');
      if(signal?.aborted)throw new ModelGatewayError('cancelled');
      // Reserve all configured input allowance; actual usage and invoice must
      // still match. No inference about provider-specific framing.
      return inputCeiling;
    }
  });
  return Object.freeze({policy,tokenizer});
}
