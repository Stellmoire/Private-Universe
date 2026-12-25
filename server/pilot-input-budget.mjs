// #222: conservative reservation candidate, NOT a provider tokenizer.
// Operator must independently establish the byte/framing and billing bounds.
import {preparePrivateAIConfig} from './private-ai-runtime.mjs';
import {ModelGatewayError} from './model-gateway.mjs';
import {WAVESPEED_GPT6_LUNA as MODEL} from './wavespeed-gpt-adapter.mjs';

export const PILOT_INPUT_BUDGET_ID='wavespeed-luna-full-reservation-v1';
const fail=code=>{throw new ModelGatewayError(code);};
const validText=s=>typeof s==='string'&&s.trim().length>0&&!s.includes('\0')&&s.isWellFormed();
export function createPilotInputBudget({config,framingTokens,verifyBound}={}){
  const plan=preparePrivateAIConfig(config),p=plan?.profile;
  if(plan?.schemaVersion!==3||plan.transport!=='wavespeed'||p.tokenizerId!==PILOT_INPUT_BUDGET_ID||
    !Number.isSafeInteger(framingTokens)||framingTokens<1||framingTokens>=p.contextTokens-p.outputTokens||
    typeof verifyBound!=='function')fail('invalid_configuration');
  const ceiling=p.contextTokens-p.outputTokens;
  // The verifier receives no private text. It must bind the evidence to
  // this exact model, framing allowance and configured ceiling.
  const bound=Object.freeze({plan,framingTokens,inputCeiling:ceiling,method:'utf8-envelope-plus-reviewed-framing-v1'});
  return Object.freeze({id:PILOT_INPUT_BUDGET_ID,async countInput(messages,{model,signal}={}){
    if(signal?.aborted)fail('cancelled');
    if(model!==MODEL.model||!Array.isArray(messages)||messages.length!==2)fail('context_limit');
    for(let i=0;i<2;i++){
      const m=messages[i];
      if(!m||typeof m!=='object'||Array.isArray(m)||Object.keys(m).length!==2||
        !Object.hasOwn(m,'role')||!Object.hasOwn(m,'content')||
        m.role!==(i===0?'system':'user')||!validText(m.content))fail('context_limit');
    }
    const size=Buffer.byteLength(JSON.stringify(messages.map(({role,content})=>({role,content}))),'utf8');
    if(size+framingTokens>ceiling)fail('context_limit');
    let reviewed=false;
    try{reviewed=await verifyBound(bound,{signal});}catch{fail('forbidden');}
    if(signal?.aborted)fail('cancelled');
    if(reviewed!==true)fail('forbidden');
    // Reserve the entire input allowance. The gateway rejects usage above
    // this ceiling and retains an uncertain hold if dispatch occurred.
    // The byte guard is an admission constraint, not a measured token count.
    return ceiling;
  }});
}
