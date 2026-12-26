// #222: trusted, explicit dependency assembly for the owner-only direct pilot.
// No environment reads, private-file reads, network, provider calls or activation.
import {preparePrivateAIConfig} from './private-ai-runtime.mjs';
import {ModelGatewayError} from './model-gateway.mjs';
import {createDirectPilotDialoguePolicy} from './pilot-direct-policy.mjs';
import {createPilotInputBudget,PILOT_INPUT_BUDGET_ID} from './pilot-input-budget.mjs';
import {WAVESPEED_GPT6_LUNA as MODEL} from './wavespeed-gpt-adapter.mjs';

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
