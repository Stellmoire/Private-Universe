import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createOriginalReadCache} from '../server/original-read-cache.mjs';
import {MediaUnavailable} from '../server/media-storage.mjs';

function fixture(options={}){
  const rows=new Map(),remote=new Map();
  let calls=0,clock=0,load=null;
  const add=(value)=>{
    const bytes=Buffer.from(value),sha=createHash('sha256').update(bytes).digest('hex');
    rows.set(sha,{sha,size:bytes.length,mime:'image/png',state:'confirmed',chatId:'-1001',
      threadId:2,messageId:rows.size+1,fileId:'fixture_'+rows.size,fileUniqueId:'unique_'+rows.size});
    remote.set(sha,bytes);return sha;
  };
  const cache=createOriginalReadCache({journal:{get:sha=>rows.get(sha)},now:()=>clock,
    fetchOriginal:async sha=>{calls++;return load?load(sha):Buffer.from(remote.get(sha));},
    maxBytes:8,maxEntries:2,ttlMs:100,maxOriginalBytes:64,...options});
  return {rows,remote,add,read:cache.read,get calls(){return calls;},advance:n=>{clock+=n;},loader:fn=>{load=fn;}};
}
test('exact verified reads are cached; callers cannot mutate cached bytes',async()=>{
  const f=fixture(),a=f.add('aaaa');
  const bytes=await f.read(a);bytes.fill(0);
  assert.deepEqual(await f.read(a),Buffer.from('aaaa'));assert.equal(f.calls,1);
});
test('absolute TTL requires a fresh verified fetch, even after a hit',async()=>{
  const f=fixture(),a=f.add('aaaa');
  await f.read(a);f.advance(99);await f.read(a);assert.equal(f.calls,1);
  f.advance(1);await f.read(a);assert.equal(f.calls,2);
});
test('byte and entry budgets evict least recently used originals',async()=>{
  const f=fixture(),a=f.add('aaaa'),b=f.add('bbbb'),c=f.add('cccc');
  await f.read(a);await f.read(b);await f.read(a);await f.read(c);await f.read(a);
  assert.equal(f.calls,3);await f.read(b);assert.equal(f.calls,4);
  const g=fixture({maxBytes:100,maxEntries:1}),x=g.add('x'),y=g.add('y');
  await g.read(x);await g.read(y);await g.read(x);assert.equal(g.calls,3);
});
test('large objects are served without caching, and unconfirmed or oversized rows are rejected',async()=>{
  const f=fixture(),a=f.add('123456789'),b=f.add('b'),c=f.add('c'.repeat(65));
  await f.read(a);await f.read(a);assert.equal(f.calls,2);
  f.rows.get(b).state='received';
  await assert.rejects(f.read(b),MediaUnavailable);await assert.rejects(f.read(c),MediaUnavailable);
  await assert.rejects(f.read('not-a-sha'),MediaUnavailable);assert.equal(f.calls,2);
});
test('changed or missing receipts invalidate hits; corruption never populates cache',async()=>{
  const f=fixture(),a=f.add('aaaa');
  await f.read(a);f.rows.get(a).messageId++;
  await f.read(a);assert.equal(f.calls,2);
  f.rows.get(a).state='uncertain';await assert.rejects(f.read(a),MediaUnavailable);
  f.rows.get(a).state='confirmed';f.loader(()=>Buffer.from('xxxx'));
  await assert.rejects(f.read(a),MediaUnavailable);f.loader(null);
  assert.deepEqual(await f.read(a),Buffer.from('aaaa'));assert.equal(f.calls,4);
  f.rows.delete(a);await assert.rejects(f.read(a),MediaUnavailable);
});
test('identical misses coalesce; distinct misses queue within a strict bound',async()=>{
  const f=fixture({maxPending:2}),a=f.add('aaaa'),b=f.add('bbbb'),c=f.add('cccc');
  let release;f.loader(sha=>sha===a?new Promise(resolve=>{release=resolve;}):Buffer.from(f.remote.get(sha)));
  const first=f.read(a),second=f.read(a),third=f.read(b);
  await Promise.resolve();
  assert.equal(f.calls,1);
  await assert.rejects(f.read(c),MediaUnavailable);
  release(Buffer.from('aaaa'));
  const [x,y,z]=await Promise.all([first,second,third]);x.fill(0);
  assert.deepEqual(y,Buffer.from('aaaa'));assert.deepEqual(z,Buffer.from('bbbb'));assert.equal(f.calls,2);
});
test('a queued receipt changed before its turn is never fetched',async()=>{
  const f=fixture(),a=f.add('aaaa'),b=f.add('bbbb');
  let release;f.loader(()=>new Promise(resolve=>{release=resolve;}));
  const first=f.read(a),second=f.read(b);
  await Promise.resolve();
  f.rows.get(b).state='uncertain';release(Buffer.from('aaaa'));
  await first;await assert.rejects(second,MediaUnavailable);assert.equal(f.calls,1);
});
test('a stale queued miss expires without contacting remote storage',async()=>{
  const f=fixture({maxQueueWaitMs:5}),a=f.add('aaaa'),b=f.add('bbbb');
  let release;f.loader(()=>new Promise(resolve=>{release=resolve;}));
  const first=f.read(a),second=f.read(b);
  await Promise.resolve();f.advance(6);release(Buffer.from('aaaa'));
  await first;await assert.rejects(second,MediaUnavailable);assert.equal(f.calls,1);
});
test('a receipt changed during a remote read cannot yield bytes or cache entries',async()=>{
  const f=fixture(),a=f.add('aaaa');
  let release;f.loader(()=>new Promise(resolve=>{release=resolve;}));
  const reading=f.read(a);await Promise.resolve();
  f.rows.get(a).messageId++;release(Buffer.from('aaaa'));
  await assert.rejects(reading,MediaUnavailable);f.loader(null);
  assert.deepEqual(await f.read(a),Buffer.from('aaaa'));assert.equal(f.calls,2);
});
