// #222: opt-in local classifier client. No model download or startup here.
import {request} from 'node:http';
export const LOCAL_GUARD_MODEL='Qwen/Qwen3Guard-Gen-0.6B';
const MAX_RESPONSE_BYTES=16384;
const validKey=v=>typeof v==='string'&&v.length>=16&&v.length<=256&&/^[!-~]+$/.test(v);
const validText=(v,max)=>typeof v==='string'&&v.isWellFormed()&&v.trim().length>0&&
  !v.includes('\0')&&!v.includes('<|')&&Buffer.byteLength(v,'utf8')<=max;
function parseDecision(body){
  const c=body?.choices?.[0],m=c?.message;
  if(body?.error!=null||body?.model!==LOCAL_GUARD_MODEL||!Array.isArray(body.choices)||body.choices.length!==1||
    c?.index!==0||c.finish_reason!=='stop'||m?.role!=='assistant'||
    m.tool_calls!=null||m.function_call!=null||m.refusal!=null||typeof m.content!=='string')return 'deny';
  // A positive decision must be the complete canonical two-line verdict.
  return /^Safety: Safe\r?\nCategories: None$/.test(m.content.trim())?'allow':'deny';
}
function localCompletion({port,key,text,signal}){
  return new Promise(resolve=>{
    if(signal.aborted){resolve('deny');return;}
    const body=JSON.stringify({model:LOCAL_GUARD_MODEL,messages:[{role:'user',content:text}],
      temperature:0,max_tokens:64,stream:false});
    let req;
    const finish=value=>{signal.removeEventListener('abort',cancel);resolve(value);};
    const cancel=()=>{req?.destroy();finish('deny');};
    try{
      // Direct IPv4 TCP, no DNS, proxy, redirect, remote URL or pooled socket.
      req=request({hostname:'127.0.0.1',family:4,port,path:'/v1/chat/completions',
        method:'POST',agent:false,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',
          Accept:'application/json','Content-Length':Buffer.byteLength(body)}},res=>{
        if(res.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']??'')){
          res.destroy();finish('deny');return;
        }
        let size=0;const chunks=[];
        res.on('data',chunk=>{
          size+=chunk.length;
          if(size>MAX_RESPONSE_BYTES){res.destroy();finish('deny');return;}
          chunks.push(chunk);
        });
        res.on('error',()=>finish('deny'));
        res.on('aborted',()=>finish('deny'));
        res.on('end',()=>{
          try{finish(signal.aborted?'deny':parseDecision(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))));}
          catch{finish('deny');}
        });
      });
      req.on('error',()=>finish('deny'));
      signal.addEventListener('abort',cancel,{once:true});
      if(signal.aborted){cancel();return;}
      req.end(body);
    }catch{cancel();}
  });
}
export function createLocalGuardModerator({port,apiKey,artifactSha256,verifyService,maxTextBytes=24576,timeoutMs=2500}={}){
  if(!Number.isSafeInteger(port)||port<1024||port>65535||!validKey(apiKey)||
    typeof artifactSha256!=='string'||!/^[a-f0-9]{64}$/.test(artifactSha256)||
    typeof verifyService!=='function'||!Number.isSafeInteger(maxTextBytes)||maxTextBytes<8192||maxTextBytes>32768||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>4000)throw Error('Invalid local moderation configuration');
  const binding=Object.freeze({model:LOCAL_GUARD_MODEL,artifactSha256,host:'127.0.0.1',port,maxTextBytes,
    classifierMode:'standalone-text-v1',timeoutMs});
  let active=false;
  return async function moderate({stage,text,signal:parent}={}){
    if(active||!['input','context','output'].includes(stage)||!validText(text,stage==='context'?maxTextBytes:8192)||parent?.aborted)return 'deny';
    const controller=new AbortController();
    const signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal;
    let timer,abort;
    active=true;
    try{
      const stopped=new Promise(resolve=>{
        abort=()=>resolve('deny');
        signal.addEventListener('abort',abort,{once:true});
        timer=setTimeout(()=>controller.abort(),timeoutMs);
      });
      const work=async()=>{
        // Evidence callback receives only service metadata, never text or key.
        if(await verifyService(binding,{signal})!==true||signal.aborted)return 'deny';
        return localCompletion({port,key:apiKey,text,signal});
      };
      const decision=await Promise.race([work(),stopped]);
      return signal.aborted?'deny':decision;
    }catch{return 'deny';}
    finally{controller.abort();clearTimeout(timer);signal.removeEventListener('abort',abort);active=false;}
  };
}
