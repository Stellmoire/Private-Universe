// #283: server-issued VL quote contract. No wallet access or dispatch.
// A valid quote is NOT a durable reservation. The future orchestration layer
// must recheck authority and persist an idempotent operation before paid IO.
import {createHmac,timingSafeEqual} from 'node:crypto';

const VERSION=1;
const MAX_TTL=300;
const MAX_VL=1000000000;
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const exact=(v,ks)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const reject=()=>{throw new Error('vl_quote_unavailable');};
const bindingKeys=['workspaceKey','characterWorkspaceKey','phoneId','characterVersion',
  'definitionSha256','profileId','sessionId','sessionRevision','requestId','payloadSha256'];
const grantKeys=['workspaceKey','characterWorkspaceKey','phoneId','characterVersion',
  'definitionSha256','profileId','revision','mode','enabled'];
const tariffKeys=['profileId','revision','priceVL','enabled'];
const quoteKeys=['schemaVersion','currency','binding','grantRevision','tariffRevision',
  'mode','priceVL','issuedAt','expiresAt'];

function normalizeBinding(v){
  if(!exact(v,bindingKeys)||!key(v.workspaceKey)||!(v.characterWorkspaceKey===null||v.characterWorkspaceKey===v.workspaceKey)||
     !integer(v.phoneId,1,Number.MAX_SAFE_INTEGER)||!integer(v.characterVersion,1,64)||
     !key(v.definitionSha256)||!id(v.profileId)||!id(v.sessionId)||
     !integer(v.sessionRevision,0,Number.MAX_SAFE_INTEGER)||!id(v.requestId)||
     !key(v.payloadSha256))reject();
  return Object.freeze(Object.fromEntries(bindingKeys.map(k=>[k,v[k]])));
}

function currentAuthority(binding,grant,tariff){
  // These records must come from trusted server storage, never request JSON.
  if(!exact(grant,grantKeys)||grant.enabled!==true||
     !integer(grant.revision,1,Number.MAX_SAFE_INTEGER)||
     !['free','paid'].includes(grant.mode))reject();
  for(const k of ['workspaceKey','characterWorkspaceKey','phoneId','characterVersion',
    'definitionSha256','profileId'])if(grant[k]!==binding[k])reject();
  if(!exact(tariff,tariffKeys)||tariff.enabled!==true||
     tariff.profileId!==binding.profileId||
     !integer(tariff.revision,1,Number.MAX_SAFE_INTEGER)||
     !integer(tariff.priceVL,1,MAX_VL))reject();
  return {grantRevision:grant.revision,tariffRevision:tariff.revision,
    mode:grant.mode,priceVL:grant.mode==='free'?0:tariff.priceVL};
}

function normalizeQuote(v){
  if(!exact(v,quoteKeys)||v.schemaVersion!==VERSION||v.currency!=='VL'||
    !integer(v.grantRevision,1,Number.MAX_SAFE_INTEGER)||
    !integer(v.tariffRevision,1,Number.MAX_SAFE_INTEGER)||
    !['free','paid'].includes(v.mode)||
    !integer(v.priceVL,v.mode==='free'?0:1,v.mode==='free'?0:MAX_VL)||
    !integer(v.issuedAt,1,4102444800)||!integer(v.expiresAt,1,4102444800)||
    v.expiresAt<=v.issuedAt||v.expiresAt-v.issuedAt>MAX_TTL)reject();
  return Object.freeze({schemaVersion:VERSION,currency:'VL',binding:normalizeBinding(v.binding),
    grantRevision:v.grantRevision,tariffRevision:v.tariffRevision,mode:v.mode,
    priceVL:v.priceVL,issuedAt:v.issuedAt,expiresAt:v.expiresAt});
}

export function createVLQuoteContract({signingKey,now=()=>Math.floor(Date.now()/1000),ttlSeconds=120}={}){
  if(!Buffer.isBuffer(signingKey)||signingKey.length!==32||
    typeof now!=='function'||!integer(ttlSeconds,1,MAX_TTL))reject();
  const secret=Buffer.from(signingKey);
  const mac=q=>createHmac('sha256',secret).update('velour-ai-vl-quote-v1\0').update(JSON.stringify(q)).digest();
  const time=()=>{const t=now();if(!integer(t,1,4102444800))reject();return t;};
  return Object.freeze({
    issue({binding,grant,tariff}={}){
      const b=normalizeBinding(binding),a=currentAuthority(b,grant,tariff),issuedAt=time();
      const quote=normalizeQuote({schemaVersion:VERSION,currency:'VL',binding:b,...a,
        issuedAt,expiresAt:issuedAt+ttlSeconds});
      return Object.freeze({quote,signature:mac(quote).toString('hex')});
    },
    verify({offer,binding,grant,tariff}={}){
      if(!exact(offer,['quote','signature'])||!key(offer.signature))reject();
      const q=normalizeQuote(offer.quote);
      if(!timingSafeEqual(mac(q),Buffer.from(offer.signature,'hex')))reject();
      const b=normalizeBinding(binding),a=currentAuthority(b,grant,tariff),at=time();
      if(JSON.stringify(q.binding)!==JSON.stringify(b)||at<q.issuedAt||at>=q.expiresAt||
        q.grantRevision!==a.grantRevision||q.tariffRevision!==a.tariffRevision||
        q.mode!==a.mode||q.priceVL!==a.priceVL)reject();
      return q;
    }
  });
}
