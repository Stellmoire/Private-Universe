// #159: bounded, ephemeral, process-only decrypted viewing cache.
// No persistent plaintext originals. The calling HTTP route must authorize
// before and after each await; the source checks the confirmed receipt twice.
import {createHash} from 'node:crypto';
import {MediaUnavailable} from './media-storage.mjs';
import {MAX_VIDEO_BYTES} from './media-limits.mjs';

const SHA=/^[a-f0-9]{64}$/;
const valid=n=>Number.isSafeInteger(n)&&n>0;
const unavailable=()=>new MediaUnavailable('Private original unavailable');

export function createPersonalOriginalReadCache({
  maxBytes=32*1024*1024,maxEntries=6,ttlMs=90000,
  maxPending=2,maxOriginalBytes=MAX_VIDEO_BYTES,now=()=>performance.now()
}={}){
  if(![maxBytes,maxEntries,ttlMs,maxPending,maxOriginalBytes].every(valid)||
    maxBytes>64*1024*1024||maxPending>4||maxOriginalBytes>MAX_VIDEO_BYTES||
    typeof now!=='function')throw new TypeError('Invalid private read cache budget');
  const cache=new Map(),pending=new Map();
  let total=0;
  const scopeKey=(workspace,sha)=>{
    if(!SHA.test(workspace??'')||!SHA.test(sha??''))throw unavailable();
    return workspace+':'+sha;
  };
  const remove=key=>{
    const item=cache.get(key);
    if(item){total-=item.bytes.length;cache.delete(key);}
  };
  function prune(t){for(const [key,item] of cache)if(t>=item.expiresAt)remove(key);}
  async function read(workspace,sha,identityOf,fetchOriginal){
    const key=scopeKey(workspace,sha);
    if(typeof identityOf!=='function'||typeof fetchOriginal!=='function')throw unavailable();
    // A cached byte buffer is never a grant to read: identity is checked
    // against the *current* confirmed workspace receipt on each request.
    let identity;
    try{identity=await identityOf(sha);}
    catch{remove(key);throw unavailable();}
    if(typeof identity!=='string'||identity.length<1||identity.length>4096)throw unavailable();
    prune(now());
    const hit=cache.get(key);
    if(hit?.identity===identity){
      if(await identityOf(sha)!==identity){remove(key);throw unavailable();}
      cache.delete(key);cache.set(key,hit);
      return Buffer.from(hit.bytes);
    }
    remove(key);
    const running=pending.get(key);
    if(running){
      if(running.identity!==identity)throw unavailable();
      const bytes=await running.promise;
      if(await identityOf(sha)!==identity)throw unavailable();
      return Buffer.from(bytes);
    }
    // A distinct remote miss uses at most one full original in memory,
    // with three concurrent misses maximum. Same-object reads share the
    // existing Promise (video ranges, adjacent viewer requests).
    if(pending.size>=maxPending)throw unavailable();
    const job=(async()=>{
      if(await identityOf(sha)!==identity)throw unavailable();
      const value=await fetchOriginal(sha);
      if(!Buffer.isBuffer(value)||value.length<1||value.length>maxOriginalBytes||
        createHash('sha256').update(value).digest('hex')!==sha)throw unavailable();
      if(await identityOf(sha)!==identity)throw unavailable();
      const stable=Buffer.from(value);
      if(stable.length<=maxBytes){
        prune(now());
        while(cache.size>=maxEntries||total+stable.length>maxBytes)remove(cache.keys().next().value);
        cache.set(key,{identity,bytes:stable,expiresAt:now()+ttlMs});
        total+=stable.length;
      }
      return stable;
    })();
    pending.set(key,{identity,promise:job});
    try{
      const bytes=await job;
      if(await identityOf(sha)!==identity){remove(key);throw unavailable();}
      return Buffer.from(bytes);
    }finally{if(pending.get(key)?.promise===job)pending.delete(key);}
  }
  function clear(){for(const key of cache.keys())remove(key);}
  return Object.freeze({read,clear});
}
