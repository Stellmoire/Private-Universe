import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {makeAcceptanceFixture,runAcceptance} from '../server/telegram-storage-acceptance.mjs';

test('synthetic acceptance fixture is deterministic valid BMP above cloud ceiling',()=>{
  const bytes=makeAcceptanceFixture();
  assert.ok(bytes.length>20*1024*1024 && bytes.length<100*1024*1024);
  assert.equal(bytes.toString('ascii',0,2),'BM');
  assert.equal(bytes.readUInt32LE(2),bytes.length);
  assert.equal(bytes.readUInt32LE(10),54);
  assert.equal(bytes.readInt32LE(18),3072);
  assert.equal(bytes.readInt32LE(22),2560);
  assert.equal(bytes.readUInt16LE(28),24);
  assert.equal(bytes.readUInt32LE(34),bytes.length-54);
  assert.ok(bytes.equals(makeAcceptanceFixture()));
});

test('acceptance runner verifies identity, reads back and does not resend on repeat',async()=>{
  const db=new DatabaseSync(':memory:');
  const botId='1234567',chatId='-1001';
  let remote,sends=0,checks=0,reads=0;
  const transport={
    botId,chatId,
    async verifyIdentity(){checks++;},
    async sendDocument(bytes,d){
      sends++;
      assert.equal(d.mime,'image/bmp');
      remote=Buffer.from(bytes);
      return {chatId,messageId:1,fileId:'fixture_file',fileUniqueId:'fixture_unique',size:bytes.length};
    },
    async fetchOriginal(receipt,{maxBytes}){
      reads++;
      assert.equal(receipt.size,maxBytes);
      return Buffer.from(remote);
    }
  };
  try{
    const first=await runAcceptance({db,transport});
    const second=await runAcceptance({db,transport});
    assert.deepEqual(first,second);
    assert.equal(first.sha256,createHash('sha256').update(remote).digest('hex'));
    assert.equal(first.size,remote.length);
    assert.equal(sends,1);assert.equal(checks,2);assert.equal(reads,3);
  }finally{db.close();}
});

test('forum acceptance creates one synthetic topic and reuses it and its original on rerun',async()=>{
  const db=new DatabaseSync(':memory:');
  const botId='1234567',chatId='-1001';
  let remote,topics=0,sends=0,reads=0;
  const transport={botId,chatId,
    async verifyIdentity(){},
    async createTopic(title){assert.equal(title,'Velour · Synthetic acceptance');topics++;return {chatId,threadId:101};},
    async sendDocument(bytes,d){
      sends++;assert.equal(d.threadId,101);remote=Buffer.from(bytes);
      return {chatId,threadId:101,messageId:102,fileId:'fixture_file',fileUniqueId:'fixture_unique',size:bytes.length};
    },
    async fetchOriginal(r){reads++;assert.equal(r.threadId,101);return Buffer.from(remote);}
  };
  try{
    const first=await runAcceptance({db,transport,forum:true});
    const second=await runAcceptance({db,transport,forum:true});
    assert.deepEqual(first,second);
    assert.equal(topics,1);assert.equal(sends,1);assert.equal(reads,3);
  }finally{db.close();}
});
