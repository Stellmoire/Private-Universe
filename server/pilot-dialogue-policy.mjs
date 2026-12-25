// #222: trusted operator-side policy adapter; no network or activation here.
import {preparePrivateAIConfig} from './private-ai-runtime.mjs';
const utf8=value=>Buffer.byteLength(value,'utf8');
const validText=(value,max)=>typeof value==='string'&&value.trim().length>0&&!value.includes('\0')&&utf8(value)<=max;
const exact=(value,keys)=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)));
const requestId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);

export function createPilotDialoguePolicy({config,verifyEvidence,moderate,timeoutMs=3000}={}){
  const plan=preparePrivateAIConfig(config);
  if(!plan||plan.schemaVersion!==3||plan.transport!=='wavespeed'||plan.contentHandling==='provider-direct'||typeof verifyEvidence!=='function'||
    typeof moderate!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>5000)
    throw Error('Invalid pilot dialogue policy configuration');
  // Do not log raw content, classifier errors, or evidence. Cancel on timeout;
  // an injected implementation must also honor the signal and avoid retention.
  async function bounded(operation,parent){
    const controller=new AbortController();
    const signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal;
    if(signal.aborted)return false;
    let timer,abort;
    try{
      const stopped=new Promise(resolve=>{
        abort=()=>resolve(false);
        signal.addEventListener('abort',abort,{once:true});
        timer=setTimeout(()=>controller.abort(),timeoutMs);
      });
      const result=await Promise.race([Promise.resolve().then(()=>signal.aborted?false:operation(signal)),stopped]);
      return signal.aborted?false:result;
    }catch{return false;}
    finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
  }
  const pinned=args=>args?.fingerprint===plan.fingerprint;
  const target=args=>pinned(args)&&args.workspaceKey===plan.workspaceKey&&
    args.phoneId===plan.target.phoneId&&args.version===plan.target.version;
  const dispatch=args=>pinned(args)&&args.scopeId===plan.workspaceKey&&args.profileId===plan.profile.id&&
    requestId(args.requestId)&&!args.signal?.aborted;
  const screen=async(stage,text,signal)=>await bounded(
    s=>moderate(Object.freeze({stage,text,signal:s})),signal)==='allow';
  return Object.freeze({
    async review(candidate){
      if(candidate?.fingerprint!==plan.fingerprint)return false;
      return await bounded(signal=>verifyEvidence(Object.freeze({plan,signal})))===true;
    },
    admit(args){return target(args)&&args.profileId===plan.profile.id&&['create','send'].includes(args.action);},
    authorizeDispatch(args){return dispatch(args);},
    async inputPolicy(args){
      return target(args)&&validText(args.text,8192)&&await screen('input',args.text,args.signal);
    },
    async outputPolicy(args){
      return target(args)&&validText(args.text,8192)&&await screen('output',args.text,args.signal);
    },
    async contextPolicy(args){
      if(!dispatch(args)||!Array.isArray(args.messages)||args.messages.length!==2)return false;
      const [system,user]=args.messages;
      if(!exact(system,['role','content'])||system.role!=='system'||!validText(system.content,131072)||
        !exact(user,['role','content'])||user.role!=='user'||!validText(user.content,131072))return false;
      const text=JSON.stringify(args.messages);
      if(utf8(text)>131072)return false;
      return screen('context',text,args.signal);
    }
  });
}
