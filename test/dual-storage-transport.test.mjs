import test from 'node:test';
import assert from 'node:assert/strict';
import {createDualStorageBridge} from '../server/dual-storage-transport.mjs';
import {createRelayTransport} from '../server/storage-relay.mjs';
import {MediaUnavailable} from '../server/media-storage.mjs';

const key='a'.repeat(64);
function fixtures(){
  const calls=[];
  const one={botId:'1234567',chatId:'-1001',maxBytes:20*1024*1024,
    async verifyIdentity(){calls.push('legacy:verify');},
    async createTopic(){calls.push('legacy:create');throw Error('Legacy must never write');},
    async sendDocument(){calls.push('legacy:send');throw Error('Legacy must never write');},
    async fetchOriginal(r){calls.push('legacy:read');if(r.fileId!=='old_file')throw new MediaUnavailable('Not stored here');return Buffer.from('old-object');}};
  const two={botId:'7654321',chatId:'-1002',maxBytes:100*1024*1024,
    async verifyIdentity(){calls.push('primary:verify');},
    async createTopic(name,id){calls.push('primary:create');assert.equal(id,1);return {chatId:this.chatId,threadId:101};},
    async sendDocument(bytes,d){calls.push('primary:send');return {chatId:this.chatId,threadId:d.threadId,
      messageId:7,fileId:'new_file',fileUniqueId:'new_unique',size:bytes.length};},
    async fetchOriginal(r){calls.push('primary:read');if(r.fileId!=='new_file')throw new MediaUnavailable('Not stored here');return Buffer.from('new-object');}};
  return {one,two,calls};
}

test('two verified bot identities: old receipts remain readable, all writes use new relay',async()=>{
  const {one,two,calls}=fixtures(),bridge=createDualStorageBridge({legacy:one,primary:two});
  assert.equal(bridge.sendDocument,undefined);
  await assert.rejects(bridge.readByReceipt({chatId:one.chatId,fileId:'old_file'}),MediaUnavailable);
  await assert.rejects(bridge.sendToPrimary(Buffer.from('x'),{threadId:101}),MediaUnavailable);
  await bridge.verifyBoth();
  assert.equal(bridge.writeMaxBytes,100*1024*1024);
  assert.equal(bridge.legacyMaxBytes,20*1024*1024);
  assert.deepEqual(await bridge.readByReceipt({chatId:one.chatId,fileId:'old_file'},{maxBytes:10}),Buffer.from('old-object'));
  assert.deepEqual(await bridge.readByReceipt({chatId:two.chatId,fileId:'new_file'},{maxBytes:10}),Buffer.from('new-object'));
  await assert.rejects(bridge.readByReceipt({chatId:'-1009',fileId:'old_file'}),MediaUnavailable);
  const topic=await bridge.createPrimaryTopic('Velour · Fixture',1);
  assert.equal(topic.chatId,two.chatId);
  const receipt=await bridge.sendToPrimary(Buffer.from('new-object'),{threadId:101});
  assert.equal(receipt.chatId,two.chatId);
  assert.equal(receipt.fileId,'new_file');
  assert.deepEqual(calls,['legacy:verify','primary:verify','legacy:read','primary:read','primary:create','primary:send']);
});

test('wrong provider receipts fail closed; never retry on another bot',async()=>{
  const {one,two,calls}=fixtures();
  const bridge=createDualStorageBridge({legacy:one,primary:two});
  await bridge.verifyBoth();
  await assert.rejects(bridge.readByReceipt({chatId:one.chatId,fileId:'new_file'}),MediaUnavailable);
  await assert.rejects(bridge.readByReceipt({chatId:two.chatId,fileId:'old_file'}),MediaUnavailable);
  two.sendDocument=async()=>{calls.push('primary:mismatch');return {chatId:one.chatId};};
  await assert.rejects(bridge.sendToPrimary(Buffer.from('x'),{threadId:101}),MediaUnavailable);
  assert.ok(!calls.includes('legacy:send'));
  two.createTopic=async()=>{calls.push('primary:badtopic');return {chatId:one.chatId,threadId:101};};
  await assert.rejects(bridge.createPrimaryTopic('Velour · Synthetic',1),MediaUnavailable);
});

test('different verified identities and safe negotiated max size are mandatory',async()=>{
  const {one,two,calls}=fixtures();
  assert.throws(()=>createDualStorageBridge({legacy:one,primary:{...two,botId:one.botId}}),TypeError);
  assert.throws(()=>createDualStorageBridge({legacy:one,primary:{...two,chatId:one.chatId}}),TypeError);
  assert.throws(()=>createDualStorageBridge({legacy:one,primary:{...two,maxBytes:0}}),TypeError);
  assert.throws(()=>createDualStorageBridge({legacy:one,primary:{...two,maxBytes:101*1024*1024}}),TypeError);
  two.verifyIdentity=async()=>{calls.push('primary:failure');throw new MediaUnavailable('No identity');};
  const bridge=createDualStorageBridge({legacy:one,primary:two});
  await assert.rejects(bridge.verifyBoth(),MediaUnavailable);
  await assert.rejects(bridge.readByReceipt({chatId:one.chatId,fileId:'old_file'}),MediaUnavailable);
  assert.deepEqual(calls,['legacy:verify','primary:failure']);
});

test('relay client hostnames are fixed to two trusted private service names',async()=>{
  const requests=[];
  const fake=async (url,options)=>{
    requests.push(new URL(url).origin);
    assert.equal(options.redirect,'error');
    const botId=url.includes('primary')?'7654321':'1234567';
    const chatId=url.includes('primary')?'-1002':'-1001';
    const bytes=Buffer.from(JSON.stringify({botId,chatId,maxBytes:100*1024*1024}));
    return new Response(bytes,{status:200,headers:{'content-length':String(bytes.length)}});
  };
  const legacy=createRelayTransport({key,botId:'1234567',chatId:'-1001',fetchImpl:fake});
  const primary=createRelayTransport({key,botId:'7654321',chatId:'-1002',endpoint:'primary',fetchImpl:fake});
  await legacy.verifyIdentity();
  await primary.verifyIdentity();
  assert.deepEqual(requests,['http://velour-storage-relay:8082','http://velour-storage-relay-primary:8082']);
  for(const endpoint of ['http://example.org','unknown','__proto__','primary:8082']){
    assert.throws(()=>createRelayTransport({key,botId:'7654321',chatId:'-1002',endpoint,fetchImpl:fake}),TypeError);
  }
  assert.equal(requests.length,2);
});
