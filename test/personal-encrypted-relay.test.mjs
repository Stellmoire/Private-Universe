import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {createStorageRelay,createRelayTransport} from '../server/storage-relay.mjs';
import {createPersonalEncryptedRelay} from '../server/personal-encrypted-relay.mjs';

const key='e'.repeat(64),botId='1234567',chatId='-1001';
const masterKey=randomBytes(32),one='a'.repeat(64),two='b'.repeat(64);
async function setup(t){
  const db=new DatabaseSync(':memory:');
  const originals=new Map();let sends=0;
  const upstream={botId,chatId,async verifyIdentity(){},
    async createTopic(){return {chatId,threadId:200+db.prepare('SELECT count(*) AS n FROM media_device_topics').get().n};},
    async sendDocument(bytes,d){
      sends++;
      const fileId='fixture_'+sends;
      originals.set(fileId,Buffer.from(bytes));
      return {chatId,threadId:d.threadId,messageId:100+sends,fileId,fileUniqueId:'unique_'+sends,size:bytes.length};
    },
    async fetchOriginal(r){return Buffer.from(originals.get(r.fileId));}
  };
  const server=createStorageRelay({db,transport:upstream,key,maxBytes:4096});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));db.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const transport=createRelayTransport({key,botId,chatId,maxBytes:4096,
    fetchImpl:(url,opts)=>fetch(base+new URL(url).pathname,opts)});
  const a=createPersonalEncryptedRelay({masterKey,workspace:one,transport});
  const b=createPersonalEncryptedRelay({masterKey,workspace:two,transport});
  return {a,b,originals,db,counts:()=>sends,transport};
}
test('two My Space scopes share exactly one forum, encrypted payloads, distinct topics, verified reads',async t=>{
  const f=await setup(t),bytes=Buffer.from('fixture secret - contents must not appear in Telegram storage');
  await f.transport.verifyIdentity();
  const preparedA=f.a.prepareOriginal(bytes,'image/png');
  const preparedB=f.b.prepareOriginal(bytes,'image/png');
  assert.notEqual(preparedA.cipherSha,preparedB.cipherSha);
  assert.notEqual(preparedA.originalSha,preparedA.cipherSha);
  const a=await f.a.uploadOnce(preparedA),b=await f.b.uploadOnce(preparedB);
  await assert.rejects(f.a.uploadOnce(preparedA),/reconciliation/,
    'an ambiguous upload can never be blindly retried');
  assert.equal(a.receipt.chatId,chatId);assert.equal(b.receipt.chatId,chatId);
  assert.notEqual(a.receipt.threadId,b.receipt.threadId);
  assert.notEqual(a.cipherSha,b.cipherSha);
  assert.deepEqual(await f.a.readOriginal(a),bytes);
  assert.deepEqual(await f.b.readOriginal(b),bytes);
  assert.deepEqual(f.counts(),2);
  for(const payload of f.originals.values()){
    assert.notDeepEqual(payload,bytes);
    assert.ok(!payload.includes(Buffer.from('fixture secret')));
    assert.ok(payload.subarray(0,22).toString().startsWith('VELOUR-PERSONAL-AEAD1'));
  }
  assert.throws(()=>f.b.prepareOriginal(bytes,'text/plain'),/Invalid personal original/);
  await assert.rejects(f.b.readOriginal(a),/unavailable/);
  await assert.rejects(f.a.readOriginal({...a,topicDeviceId:f.b.topic.deviceId}),/unavailable/);
  await assert.rejects(f.a.readOriginal({...a,receipt:{...a.receipt,fileId:'unknown'}}),/unavailable/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM media_receipts WHERE mime=?').get('application/octet-stream').n,2);
});
test('tampering with stored Telegram ciphertext is rejected; old unencrypted media stays separate',async t=>{
  const f=await setup(t),bytes=Buffer.from('fixture photo pixels');
  const record=await f.a.uploadOnce(f.a.prepareOriginal(bytes,'image/jpeg'));
  const damaged=Buffer.from(f.originals.get(record.receipt.fileId));
  damaged[damaged.length-17]^=1;
  f.originals.set(record.receipt.fileId,damaged);
  await assert.rejects(f.a.readOriginal(record),/unavailable/);
  await assert.rejects(f.a.readOriginal({...record,originalSha:'0'.repeat(64)}),/unavailable/);
  const standard=await f.transport.createTopic('Velour · Canonical fixture',3);
  assert.equal(standard.chatId,chatId);
  // Canonical media remains valid and is not mislabeled as encrypted.
  const {createHash}=await import('node:crypto');
  const sha=createHash('sha256').update(bytes).digest('hex');
  const old=await f.transport.sendDocument(bytes,{sha,size:bytes.length,mime:'image/jpeg',threadId:standard.threadId});
  assert.deepEqual(await f.transport.fetchOriginal(old,{maxBytes:bytes.length}),bytes);
  assert.equal(f.counts(),2);
});
