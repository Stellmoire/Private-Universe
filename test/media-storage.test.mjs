import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMediaJournal, createVerifiedMediaStorage, MediaUnavailable } from '../server/media-storage.mjs';

const mime='image/png';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function setup(t){
  const dir=mkdtempSync(join(tmpdir(),'pu-media-contract-'));
  const file=join(dir,'journal.sqlite');
  let db=new DatabaseSync(file);
  const remote=new Map();let sends=0,reads=0,loseResponse=false,failRead=false,corrupt=false;
  const transport={
    async sendDocument(bytes,d){
      sends++;
      const r={chatId:'-1001',messageId:sends,fileId:'fixture_'+sends,fileUniqueId:'unique_'+sends,size:d.size};
      remote.set(r.fileId,Buffer.from(bytes));
      if(loseResponse)throw Error('synthetic timeout after remote accept');
      return r;
    },
    async fetchOriginal(r,{maxBytes}){
      reads++;
      if(failRead)throw Error('synthetic read failure');
      const bytes=remote.get(r.fileId);
      assert.equal(maxBytes,r.size);
      if(!bytes||bytes.length>maxBytes)throw Error('invalid size');
      return corrupt?Buffer.alloc(bytes.length):Buffer.from(bytes);
    }
  };
  let journal=createMediaJournal(db);
  let storage=createVerifiedMediaStorage({journal,transport,maxBytes:128});
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  return {
    get journal(){return journal;},get storage(){return storage;},
    get sends(){return sends;},get reads(){return reads;},
    loseResponse(v){loseResponse=v;},failRead(v){failRead=v;},corrupt(v){corrupt=v;},
    reopen(){db.close();db=new DatabaseSync(file);journal=createMediaJournal(db);storage=createVerifiedMediaStorage({journal,transport,maxBytes:128});}
  };
}

test('verified receipt survives restart and exact duplicate does not upload again',async t=>{
  const f=setup(t),bytes=Buffer.from('synthetic media A');
  const first=await f.storage.saveOriginal(bytes,mime);
  assert.equal(first.state,'confirmed');assert.equal(first.sha,sha(bytes));assert.equal(f.sends,1);assert.equal(f.reads,1);
  f.reopen();
  assert.deepEqual(await f.storage.saveOriginal(bytes,mime),first);
  assert.equal(f.sends,1);
  assert.deepEqual(await f.storage.readOriginal(first.sha),bytes);
  f.corrupt(true);
  await assert.rejects(f.storage.readOriginal(first.sha),MediaUnavailable);
});

test('readback failure persists receipt and retry verifies without resending',async t=>{
  const f=setup(t),bytes=Buffer.from('synthetic media B');
  f.failRead(true);
  await assert.rejects(f.storage.saveOriginal(bytes,mime),MediaUnavailable);
  assert.equal(f.journal.get(sha(bytes)).state,'received');
  await assert.rejects(f.storage.readOriginal(sha(bytes)),MediaUnavailable);
  f.reopen();f.failRead(false);f.corrupt(true);
  await assert.rejects(f.storage.saveOriginal(bytes,mime),MediaUnavailable);
  assert.equal(f.journal.get(sha(bytes)).state,'received');
  f.corrupt(false);
  assert.equal((await f.storage.saveOriginal(bytes,mime)).state,'confirmed');
  assert.equal(f.sends,1);
});

test('uncertain send and interrupted reservation never silently upload twice',async t=>{
  const f=setup(t),bytes=Buffer.from('synthetic media C');
  f.loseResponse(true);
  await assert.rejects(f.storage.saveOriginal(bytes,mime),MediaUnavailable);
  assert.equal(f.journal.get(sha(bytes)).state,'uncertain');
  f.reopen();f.loseResponse(false);
  await assert.rejects(f.storage.saveOriginal(bytes,mime),MediaUnavailable);
  assert.equal(f.sends,1);
  const interrupted=Buffer.from('synthetic interrupted upload');
  assert.equal(f.journal.reserve(sha(interrupted),interrupted.length,mime),true);
  f.reopen();
  await assert.rejects(f.storage.saveOriginal(interrupted,mime),MediaUnavailable);
  assert.equal(f.sends,1);
});

test('concurrent exact duplicates reserve one upload and bounds fail before transport',async t=>{
  const f=setup(t),bytes=Buffer.from('synthetic media D');
  const results=await Promise.allSettled([f.storage.saveOriginal(bytes,mime),f.storage.saveOriginal(bytes,mime)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(f.sends,1);
  await assert.rejects(f.storage.saveOriginal(Buffer.alloc(129),mime),MediaUnavailable);
  await assert.rejects(f.storage.saveOriginal(Buffer.alloc(0),mime),MediaUnavailable);
  await assert.rejects(f.storage.saveOriginal(bytes,'text/plain'),MediaUnavailable);
  assert.equal(f.sends,1);
});

test('malformed receipt cannot become confirmed',async t=>{
  const f=setup(t),bytes=Buffer.from('synthetic media E');
  f.journal.reserve(sha(bytes),bytes.length,mime);
  assert.throws(()=>f.journal.record(sha(bytes),{chatId:'-1001',messageId:1,fileId:'fixture',fileUniqueId:'unique',size:1}),MediaUnavailable);
  assert.throws(()=>f.journal.confirm(sha(bytes)),MediaUnavailable);
  assert.equal(f.journal.get(sha(bytes)).state,'pending');
});
