// #222: explicit operator-reviewed provider-direct pilot. No separate moderation.
// This is NOT a provider safety bypass or a general public chat mode.
import {preparePrivateAIConfig} from './private-ai-runtime.mjs';
const utf8=text=>Buffer.byteLength(text,'utf8');
const exact=(value,keys)=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)));
const validText=(text,max)=>typeof text==='string'&&text.isWellFormed()&&
  text.trim().length>0&&!text.includes('\0')&&utf8(text)<=max;
const requestId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);

export function createDirectPilotDialoguePolicy({config,verifyEvidence,timeoutMs=3000}={}){
  const plan=preparePrivateAIConfig(config);
  if(!plan||plan.schemaVersion!==3||plan.transport!=='wavespeed'||
    plan.contentHandling!=='provider-direct'||typeof verifyEvidence!=='function'||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>5000)
    throw Error('Invalid direct pilot policy configuration');

  // Retain a bounded, fresh operator-evidence verification. This does not
  // screen user content or send text to another provider.
  async function reviewEvidence(parent){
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
      const result=await Promise.race([
        Promise.resolve().then(()=>signal.aborted?false:verifyEvidence(Object.freeze({plan,signal}))),
        stopped
      ]);
      return !signal.aborted&&result===true;
    }catch{return false;}
    finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
  }

  const pinned=args=>args?.fingerprint===plan.fingerprint&&!args.signal?.aborted;
  const target=args=>pinned(args)&&args.workspaceKey===plan.workspaceKey&&
    args.phoneId===plan.target.phoneId&&args.version===plan.target.version;
  const dispatch=args=>pinned(args)&&args.scopeId===plan.workspaceKey&&
    args.profileId===plan.profile.id&&requestId(args.requestId);
  return Object.freeze({
    contentHandling:'provider-direct',
    review(candidate){return pinned(candidate)?reviewEvidence(candidate.signal):Promise.resolve(false);},
    admit(args){return target(args)&&args.profileId===plan.profile.id&&['create','send'].includes(args.action);},
    authorizeDispatch(args){return dispatch(args);},
    inputPolicy(args){return target(args)&&validText(args.text,8192);},
    outputPolicy(args){return target(args)&&validText(args.text,8192);},
    contextPolicy(args){
      if(!dispatch(args)||!Array.isArray(args.messages)||args.messages.length!==2)return false;
      const [system,user]=args.messages;
      if(!exact(system,['role','content'])||system.role!=='system'||!validText(system.content,131072)||
        !exact(user,['role','content'])||user.role!=='user'||!validText(user.content,131072))return false;
      return utf8(JSON.stringify(args.messages))<=131072;
    }
  });
}
