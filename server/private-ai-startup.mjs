// #222: explicit operator startup boundary, default off.
// No dynamically selected executable module, implicit secret, or provider probe.
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,readSync,fstatSync,lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,relative,dirname} from 'node:path';
import {validId} from './auth.mjs';
import {preparePrivateAIConfig,createPrivateAIPilotRuntime} from './private-ai-runtime.mjs';
const fail=()=>{throw Error('Invalid private AI startup configuration');};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const isSha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const inside=(root,path)=>{const r=relative(root,path);return !r||r!=='..'&&!r.startsWith('../')&&!isAbsolute(r);};
function privateFile(path,max,roots){
  if(typeof path!=='string'||!isAbsolute(path)||roots.some(r=>inside(r,path))||realpathSync(path)!==path)fail();
  const dir=lstatSync(dirname(path));
  if(!dir.isDirectory()||dir.uid!==process.getuid()||(dir.mode&0o077)!==0)fail();
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const before=fstatSync(fd),entry=lstatSync(path);
    if(!before.isFile()||!entry.isFile()||before.dev!==entry.dev||before.ino!==entry.ino||
      before.uid!==process.getuid()||(before.mode&0o077)!==0||before.nlink!==1||before.size<1||before.size>max)fail();
    const bytes=Buffer.alloc(before.size);let offset=0;
    while(offset<bytes.length){const n=readSync(fd,bytes,offset,bytes.length-offset,null);if(!n)fail();offset+=n;}
    if(readSync(fd,Buffer.alloc(1),0,1,null)!==0)fail();
    const after=fstatSync(fd);
    if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)fail();
    return bytes;
  }finally{closeSync(fd);}
}
function jsonFile(path,max,roots){
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(privateFile(path,max,roots)));
}
function checkApproval(value,plan,credentialSha,now){
  if(!exact(value,['schemaVersion','fingerprint','credentialSha256','issuedAt','expiresAt'])||
    value.schemaVersion!==1||!isSha(value.fingerprint)||value.fingerprint!==plan.fingerprint||
    !isSha(value.credentialSha256)||value.credentialSha256!==credentialSha||
    !Number.isSafeInteger(value.issuedAt)||!Number.isSafeInteger(value.expiresAt)||
    value.issuedAt<0||value.issuedAt>now||value.expiresAt<=now||
    value.expiresAt-value.issuedAt>86400)return false;
  return true;
}
export async function openPrivateAIForServer({env=process.env,backend,studioMode,store,author,sourceRoot,dataDir,dependencies=null,prepareDependencies=null,fetchImpl=globalThis.fetch,now=()=>Math.floor(Date.now()/1000)}={}){
  const mode=env.VELOUR_AI_MODE??'off';
  if(mode==='off')return null;
  if(mode!=='pilot'||backend!=='postgresql'||studioMode!=='personal'||
    env.VELOUR_AI_ACTIVATION_CONFIRM!=='operator-approved-paid-pilot'||!validId(author)||
    typeof store?.registeredPersonalWorkspaces!=='function'||typeof now!=='function')fail();
  // Trusted dependencies are provided by reviewed code at the entrypoint,
  // never from environment paths, JSON, HTTP, or arbitrary module imports.
  if(prepareDependencies!==null){
    if(dependencies!==null||typeof prepareDependencies!=='function')fail();
    dependencies=await prepareDependencies();
  }
  const tokenizer=dependencies?.tokenizer,policy=dependencies?.policy;
  if(!tokenizer||typeof tokenizer.countInput!=='function'||!policy||
    ['review','admit','authorizeDispatch','inputPolicy','outputPolicy','contextPolicy'].some(k=>typeof policy[k]!=='function'))fail();
  const roots=[sourceRoot,dataDir,env.VELOUR_MEDIA_ROOT];
  if(roots.some(r=>typeof r!=='string'||!isAbsolute(r)||realpathSync(r)!==r))fail();
  const configPath=env.VELOUR_AI_CONFIG_FILE,approvalPath=env.VELOUR_AI_APPROVAL_FILE,keyPath=env.VELOUR_AI_KEY_FILE;
  if(new Set([configPath,approvalPath,keyPath]).size!==3)fail();
  const config=jsonFile(configPath,32768,roots),plan=preparePrivateAIConfig(config);
  if(!plan||plan.schemaVersion!==3||plan.transport!=='wavespeed'||
    plan.workspaceKey!==digest('velour-personal-v1:'+author)||tokenizer.id!==plan.profile.tokenizerId)fail();
  const apiKey=new TextDecoder('utf-8',{fatal:true}).decode(privateFile(keyPath,1026,roots)).replace(/\r?\n$/,'');
  if(apiKey.length<16||apiKey.length>1024||!/^[!-~]+$/.test(apiKey))fail();
  const credentialSha=digest(apiKey);
  const review=policy.review.bind(policy);
  const gate=async candidate=>{
    try{
      const current=preparePrivateAIConfig(jsonFile(configPath,32768,roots)),at=now();
      if(!Number.isSafeInteger(at)||at<0||!current||candidate.fingerprint!==plan.fingerprint||current.fingerprint!==plan.fingerprint||
        !checkApproval(jsonFile(approvalPath,4096,roots),plan,credentialSha,at))return false;
      // The private approval record is not a substitute for provider/policy evidence.
      return await review(candidate)===true;
    }catch{return false;}
  };
  if(!await gate(plan))fail();
  const spaces=await store.registeredPersonalWorkspaces();
  if(!Array.isArray(spaces)||spaces.length>32)fail();
  const matches=spaces.filter(s=>s?.key===plan.workspaceKey);
  if(matches.length!==1)fail();
  // No personalFor(): missing workspace must not be provisioned during startup.
  const guardedPolicy={review:gate,...(policy.contentHandling?{contentHandling:policy.contentHandling}:{}),
    ...Object.fromEntries(['admit','authorizeDispatch','inputPolicy','outputPolicy','contextPolicy'].map(k=>[k,policy[k].bind(policy)]))};
  return createPrivateAIPilotRuntime({config,workspace:matches[0],apiKey,tokenizer,policy:guardedPolicy,fetchImpl});
}

// A reviewed private launcher may explicitly opt into degraded core service.
// A failed pilot is absent for this process lifetime; no retry or auto-enable.
// Do not catch invalid core configuration, storage startup or server errors.
export async function openOptionalPrivateAIForServer(options,prepareDependencies){
  if(typeof prepareDependencies!=='function'||options.dependencies!=null)fail();
  const mode=(options.env??process.env).VELOUR_AI_MODE??'off';
  if(mode==='off')return null;
  if(mode!=='pilot')fail();
  try{
    return await openPrivateAIForServer({...options,prepareDependencies});
  }catch{
    // Do not leak paths, credentials, evidence or provider response bodies.
    console.warn('Private AI unavailable at startup; core service continues with AI disabled');
    return null;
  }
}
