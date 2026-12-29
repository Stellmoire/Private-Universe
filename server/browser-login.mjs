import {readFileSync,statSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {createHash,timingSafeEqual} from 'node:crypto';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {validId,newSession,sessionHash,readSessionCookie} from './auth.mjs';

const ISSUER='https://oauth.telegram.org';
const CALLBACK='/api/browser-login/callback';
const FLOW_COOKIE='__Host-pu-login';
const TTL=300,MAX_FLOWS=1024,MAX_TOKEN_BYTES=65536;
const OPAQUE=/^[A-Za-z0-9_-]{43}$/;
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&
  timingSafeEqual(Buffer.from(a),Buffer.from(b));
function readFlowCookie(header){
  const values=(header||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(FLOW_COOKIE+'='));
  if(values.length!==1)return null;
  const value=values[0].slice(FLOW_COOKIE.length+1);
  return OPAQUE.test(value)?value:null;
}
function flowCookie(value,maxAge=TTL){
  return FLOW_COOKIE+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+maxAge;
}
export const clearBrowserFlowCookie=()=>flowCookie('',0);
async function boundedJSON(response){
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>MAX_TOKEN_BYTES)
    throw Error('Token exchange rejected');
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_TOKEN_BYTES)throw Error('Token response too large');
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

// Only the server composition may inject a verifier key/fetch/clock (synthetic tests).
// Production endpoints are constant; caller input never selects an issuer or key.
export function createBrowserLogin({clientId,clientSecret,origin,
  fetchToken=globalThis.fetch,verificationKey=createRemoteJWKSet(new URL(ISSUER+'/.well-known/jwks.json'),
    {timeoutDuration:5000,cooldownDuration:30000,cacheMaxAge:600000}),
  now=()=>Math.floor(Date.now()/1000),maxFlows=MAX_FLOWS}){
  if(!validId(clientId)||typeof clientSecret!=='string'||!/^[\x21-\x7e]{16,512}$/.test(clientSecret)||
    typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||
    !Number.isSafeInteger(maxFlows)||maxFlows<1||maxFlows>MAX_FLOWS)throw Error('Invalid browser login configuration');
  const redirectUri=origin+CALLBACK,flows=new Map();
  function prune(){
    const at=now();
    for(const [key,flow] of flows)if(flow.expires<=at)flows.delete(key);
  }
  function start(cookieHeader,{personal=false}={}){
    prune();
    const previousFlow=readFlowCookie(cookieHeader);
    if(previousFlow)flows.delete(sessionHash(previousFlow));
    if(flows.size>=maxFlows)return null;
    const token=newSession(),state=newSession(),nonce=newSession(),verifier=newSession();
    const previous=readSessionCookie(cookieHeader);
    flows.set(sessionHash(token),{state,nonce,verifier,expires:now()+TTL,
      previousSessionHash:previous?sessionHash(previous):null,returnTo:personal?'/?space=personal':'/'});
    const url=new URL(ISSUER+'/auth');
    url.search=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:'code',
      scope:'openid profile',state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method:'S256'}).toString();
    return {authorizationUrl:url.href,cookie:flowCookie(token)};
  }
  async function complete(cookieHeader,params){
    prune();
    const token=readFlowCookie(cookieHeader);
    if(!token||params.getAll('state').length!==1)return null;
    const state=params.get('state'),key=sessionHash(token),flow=flows.get(key);
    if(!flow||!OPAQUE.test(state)||!equal(state,flow.state))return null;
    // Consume before any network I/O; concurrent or later callbacks cannot replay.
    flows.delete(key);
    const code=params.get('code');
    if(params.has('error')||params.getAll('code').length!==1||!code||
      !/^[\x21-\x7e]{1,4096}$/.test(code))return null;
    try{
      const response=await fetchToken(ISSUER+'/token',{method:'POST',redirect:'error',
        signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/x-www-form-urlencoded',
          'Authorization':'Basic '+Buffer.from(clientId+':'+clientSecret).toString('base64')},
        body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:redirectUri,
          client_id:clientId,code_verifier:flow.verifier})});
      const data=await boundedJSON(response);
      if(typeof data?.id_token!=='string'||data.id_token.length>16384)return null;
      const {payload}=await jwtVerify(data.id_token,verificationKey,{algorithms:['RS256'],issuer:ISSUER,
        audience:clientId,requiredClaims:['sub','iat','exp','nonce','id'],maxTokenAge:TTL,clockTolerance:30,
        currentDate:new Date(now()*1000)});
      // Telegram's OIDC subject is not necessarily the numeric Bot API user ID.
      // Only the signed profile claim id may enter the pre-existing role policy.
      if(payload.aud!==clientId||typeof payload.sub!=='string'||!payload.sub||
        !OPAQUE.test(payload.nonce)||!equal(payload.nonce,flow.nonce)||
        !(typeof payload.id==='number'&&Number.isSafeInteger(payload.id)||typeof payload.id==='string'))return null;
      const id=String(payload.id);
      if(!validId(id))return null;
      return {id,previousSessionHash:flow.previousSessionHash,returnTo:flow.returnTo};
    }catch{return null;}
  }
  return Object.freeze({start,complete});
}

export function browserLoginFromEnv(env,{botId,origin}){
  const mode=env.VELOUR_BROWSER_LOGIN??'0';
  if(!['0','1'].includes(mode))throw Error('Invalid VELOUR_BROWSER_LOGIN');
  if(mode==='0')return null;
  const file=env.TELEGRAM_LOGIN_CLIENT_SECRET_FILE;
  if(!file||!isAbsolute(file))throw Error('Configure an absolute Telegram Login client secret file');
  const stat=statSync(file);
  if(!stat.isFile()||stat.size<16||stat.size>1024)throw Error('Invalid Telegram Login client secret file');
  return createBrowserLogin({clientId:botId,clientSecret:readFileSync(file,'utf8').trim(),origin});
}
