import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPersonalOriginalReadCache} from '../server/personal-original-read-cache.mjs';
import {MediaUnavailable} from '../server/media-storage.mjs';

const one='a'.repeat(64),two='b'.repeat(64);
const digest=b=>createHash('sha256').update(b).digest('hex');
function fixture(config={}){
  const rows=new Map(),calls=new Map();
  let at=0,loader=null;
  const cache=createPersonalOriginalReadCache({maxBytes:8,maxEntries:2,ttlMs:100,
    maxPending:2,maxOriginalBytes:64,now:()=>at,...config});
  const put=(workspace,bytes,identity='receipt-v1')=>{
    const value=Buffer.from(bytes),sha=digest(value),key=workspace+':'+sha;
    rows.set(key,{identity,bytes:value});
    return sha;
  };
  const read=(workspace,sha)=>{
    const key=workspace+':'+sha;
    return cache.read(workspace,sha,
      async()=>{const r=rows.get(key);if(!r)throw new MediaUnavailable('revoked');return r.identity;},
      async()=>{calls.set(key,(calls.get(key)??0)+1);const value=rows.get(key).bytes;
        return loader?loader(key,value):Buffer.from(value);});
  };
  const count=(workspace,sha)=>calls.get(workspace+':'+sha)??0;
  return {cache,rows,put,read,count,advance:n=>at+=n,loader:fn=>loader=fn};
}
test('viewing cache coalesces identical requests, protects cached copies, and reduces Telegram reads',async()=>{
  const f=fixture(),sha=f.put(one,'frame');
  const [a,b,c]=await Promise.all([f.read(one,sha),f.read(one,sha),f.read(one,sha)]);
  assert.equal(f.count(one,sha),1);
  assert.deepEqual(a,Buffer.from('frame'));assert.deepEqual(b,a);
  a.fill(0);
  assert.deepEqual(await f.read(one,sha),Buffer.from('frame'));
  assert.equal(f.count(one,sha),1);
});
test('same original SHA in two My Space accounts never shares a decrypted cache entry',async()=>{
  const f=fixture({maxBytes:12}),sha1=f.put(one,'frame'),sha2=f.put(two,'frame');
  assert.equal(sha1,sha2);
  assert.deepEqual(await f.read(one,sha1),await f.read(two,sha2));
  assert.equal(f.count(one,sha1),1);assert.equal(f.count(two,sha2),1);
  await f.read(one,sha1);await f.read(two,sha2);
  assert.equal(f.count(one,sha1),1);assert.equal(f.count(two,sha2),1);
  f.rows.delete(two+':'+sha2);
  await assert.rejects(f.read(two,sha2),MediaUnavailable);
  assert.deepEqual(await f.read(one,sha1),Buffer.from('frame'));
});
test('receipt substitution, revoked confirmation and TTL force remote integrity verification',async()=>{
  const f=fixture(),sha=f.put(one,'frame');
  await f.read(one,sha);f.advance(99);await f.read(one,sha);
  assert.equal(f.count(one,sha),1);
  f.rows.get(one+':'+sha).identity='receipt-v2';
  await f.read(one,sha);assert.equal(f.count(one,sha),2);
  f.advance(101);await f.read(one,sha);assert.equal(f.count(one,sha),3);
  f.rows.delete(one+':'+sha);
  await assert.rejects(f.read(one,sha),MediaUnavailable);
});
test('LRU global budget evicts older decrypted originals without persisting to disk',async()=>{
  const f=fixture(),a=f.put(one,'aaaa'),b=f.put(one,'bbbb'),c=f.put(two,'cccc');
  await f.read(one,a);await f.read(one,b);await f.read(one,a);await f.read(two,c);
  await f.read(one,a);assert.equal(f.count(one,a),1);
  await f.read(one,b);assert.equal(f.count(one,b),2);
  f.cache.clear();await f.read(one,a);assert.equal(f.count(one,a),2);
});
test('corrupt Telegram bytes never enter the cache, and changed receipts during fetch fail closed',async()=>{
  const f=fixture(),sha=f.put(one,'frame');
  f.loader(()=>Buffer.from('wrong'));
  await assert.rejects(f.read(one,sha),MediaUnavailable);assert.equal(f.count(one,sha),1);
  f.loader(null);await f.read(one,sha);assert.equal(f.count(one,sha),2);
  f.cache.clear();
  let release;f.loader(()=>new Promise(resolve=>{release=resolve;}));
  const pending=f.read(one,sha);
  for(let i=0;i<20&&!release;i++)await new Promise(r=>setImmediate(r));
  assert.equal(typeof release,'function');
  f.rows.get(one+':'+sha).identity='replaced';
  release(Buffer.from('frame'));
  await assert.rejects(pending,MediaUnavailable);
  f.loader(null);await f.read(one,sha);assert.equal(f.count(one,sha),4);
});
test('distinct expensive reads respect the concurrency bound',async()=>{
  const f=fixture(),a=f.put(one,'aaaa'),b=f.put(one,'bbbb'),c=f.put(two,'cccc');
  const waits=[];f.loader((_,value)=>new Promise(resolve=>waits.push(()=>resolve(Buffer.from(value)))));
  const x=f.read(one,a),y=f.read(one,b);
  for(let i=0;i<20&&waits.length<2;i++)await new Promise(r=>setImmediate(r));
  assert.equal(waits.length,2);
  await assert.rejects(f.read(two,c),MediaUnavailable);
  for(const release of waits)release();
  await Promise.all([x,y]);assert.equal(f.count(two,c),0);
});
test('rejects invalid scope, SHA and oversized objects',async()=>{
  const f=fixture(),s=f.put(one,'x'.repeat(65));
  await assert.rejects(f.read(one,s),MediaUnavailable);
  await assert.rejects(f.read('bad',s),MediaUnavailable);
  await assert.rejects(f.read(one,'not-sha'),MediaUnavailable);
  assert.throws(()=>createPersonalOriginalReadCache({maxBytes:200*1024*1024}),TypeError);
});

test('bounded My Space decrypted cache verifies a 24 MiB remote video but rejects beyond 32 MiB',async()=>{
  const large=Buffer.alloc(24*1024*1024,0x5a);
  const f=fixture({maxBytes:32*1024*1024,maxOriginalBytes:32*1024*1024});
  const sha=f.put(one,large);
  const value=await f.read(one,sha);
  assert.equal(value.length,large.length);
  assert.equal(digest(value),sha);
  value.fill(0);
  assert.equal(digest(await f.read(one,sha)),sha);
  assert.equal(f.count(one,sha),1);
  f.rows.delete(one+':'+sha);
  await assert.rejects(f.read(one,sha),MediaUnavailable);
  assert.throws(()=>createPersonalOriginalReadCache({maxOriginalBytes:32*1024*1024+1}),TypeError);
});
