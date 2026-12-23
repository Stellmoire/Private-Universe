import {createHash} from 'node:crypto';
import {MediaUnavailable,DEFAULT_MEDIA_LIMIT} from './media-storage.mjs';

const positive=n=>Number.isSafeInteger(n)&&n>0;
const validSha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);

// Internal, process-local cache for interactive reads only. Callers must
// authorize the gallery/device reference before every call and after awaits.
// Never use this cache for migration, receipt confirmation or backup proofs.
export function createOriginalReadCache({journal,fetchOriginal,maxBytes=32*1024*1024,
  maxEntries=128,ttlMs=300000,maxOriginalBytes=DEFAULT_MEDIA_LIMIT,maxPending=8,maxQueueWaitMs=10000,asyncJournal=false,now=()=>performance.now()}){
  if(typeof journal?.get!=='function'||typeof fetchOriginal!=='function'||typeof now!=='function'||
    !positive(maxBytes)||!positive(maxEntries)||!positive(ttlMs)||!positive(maxOriginalBytes)||!positive(maxPending)||!positive(maxQueueWaitMs))
    throw new TypeError('Invalid original cache configuration');
  const cache=new Map();
  let total=0,tail=Promise.resolve();
  const pending=new Map();
  function identityOf(sha,r){
    if(!r||r.state!=='confirmed'||r.sha!==sha||!positive(r.size)||r.size>maxOriginalBytes)
      throw new MediaUnavailable('Original is not confirmed or exceeds bound');
    return {size:r.size,key:JSON.stringify([r.sha,r.size,r.mime,r.chatId,r.threadId,r.messageId,r.fileId,r.fileUniqueId])};
  }
  function identity(sha){
    if(!validSha(sha))throw new MediaUnavailable('Invalid original reference');
    return asyncJournal?Promise.resolve(journal.get(sha)).then(r=>identityOf(sha,r)):identityOf(sha,journal.get(sha));
  }
  function remove(sha){
    const value=cache.get(sha);
    if(value){total-=value.bytes.length;cache.delete(sha);}
  }
  function prune(at){
    for(const [sha,value] of cache)if(at>=value.expiresAt)remove(sha);
  }
  async function read(sha){
    let before;
    try{before=asyncJournal?await identity(sha):identity(sha);}catch(e){remove(sha);throw e;}
    const at=now();
    prune(at);
    const hit=cache.get(sha);
    if(hit&&hit.key===before.key){
      cache.delete(sha);cache.set(sha,hit);
      return Buffer.from(hit.bytes);
    }
    remove(sha);
    const existing=pending.get(sha);
    if(existing){
      if(existing.key!==before.key)throw new MediaUnavailable('Original receipt changed');
      const bytes=await existing.promise;
      if((asyncJournal?await identity(sha):identity(sha)).key!==before.key)throw new MediaUnavailable('Original receipt changed');
      return Buffer.from(bytes);
    }
    // Bounded FIFO of distinct misses, one network fetch at a time.
    // Identical requests coalesce; no unbounded parallel original buffers.
    if(pending.size>=maxPending)throw new MediaUnavailable('Original reader busy');
    const queuedAt=now();
    const job=tail.then(async()=>{
      if(now()-queuedAt>maxQueueWaitMs)throw new MediaUnavailable('Original reader busy');
      if((asyncJournal?await identity(sha):identity(sha)).key!==before.key)throw new MediaUnavailable('Original receipt changed');
      const bytes=await fetchOriginal(sha);
      if(!Buffer.isBuffer(bytes)||bytes.length!==before.size||
        createHash('sha256').update(bytes).digest('hex')!==sha)
        throw new MediaUnavailable('Original integrity check failed');
      if((asyncJournal?await identity(sha):identity(sha)).key!==before.key)throw new MediaUnavailable('Original receipt changed');
      const stable=Buffer.from(bytes);
      if(stable.length<=maxBytes){
        const at=now();
        prune(at);
        while(cache.size>=maxEntries||total+stable.length>maxBytes)remove(cache.keys().next().value);
        cache.set(sha,{key:before.key,bytes:stable,expiresAt:at+ttlMs});total+=stable.length;
      }
      return stable;
    });
    pending.set(sha,{key:before.key,promise:job});
    tail=job.then(()=>{},()=>{});
    try{
      const bytes=await job;
      if((asyncJournal?await identity(sha):identity(sha)).key!==before.key)throw new MediaUnavailable('Original receipt changed');
      return Buffer.from(bytes);
    }finally{if(pending.get(sha)?.promise===job)pending.delete(sha);}
  }
  return {read};
}
