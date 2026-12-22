import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {createStorageRelay,createRelayTransport} from '../server/storage-relay.mjs';
import {createTopicJournal} from '../server/device-storage-topics.mjs';

const key='a'.repeat(64),botId='1234567',chatId='-1001';
const digest=b=>createHash('sha256').update(b).digest('hex');
async function setup(t){
  const db=new DatabaseSync(':memory:');
  let topics=0,sends=0,reads=0,failSend=false;
  const originals=new Map();
  const upstream={botId,chatId,async verifyIdentity(){},
    async createTopic(){topics++;return {chatId,threadId:100+topics};},
    async sendDocument(bytes,d){sends++;if(failSend)throw Error('uncertain');const fileId='fixture_'+sends;originals.set(fileId,Buffer.from(bytes));return {chatId,threadId:d.threadId,messageId:200+sends,fileId,fileUniqueId:'unique_'+sends,size:bytes.length};},
    async fetchOriginal(r){reads++;return Buffer.from(originals.get(r.fileId));}};
  const server=createStorageRelay({db,transport:upstream,key,maxBytes:1024});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));db.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const fetchImpl=(url,options)=>fetch(base+new URL(url).pathname,options);
  const transport=createRelayTransport({key,botId,chatId,fetchImpl,maxBytes:1024});
  const request=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json',...headers},body:JSON.stringify(body)});
  return {db,transport,request,counts:()=>({topics,sends,reads}),fail:()=>{failSend=true;}};
}
test('scoped relay reuses stable topics and exact original across devices; only known receipts may be read',async t=>{
  const f=await setup(t);const c=f.transport;
  await c.verifyIdentity();
  const a=await c.createTopic('Velour · Fixture A',1);
  assert.deepEqual(await c.createTopic('Velour · Renamed',1),a);
  const b=await c.createTopic('Velour · Fixture B',2);
  const bytes=Buffer.from('synthetic original'),d={sha:digest(bytes),size:bytes.length,mime:'image/png',threadId:a.threadId};
  const receipt=await c.sendDocument(bytes,d);
  assert.deepEqual(await c.sendDocument(bytes,{...d,threadId:b.threadId}),receipt);
  assert.deepEqual(await c.fetchOriginal(receipt,{maxBytes:bytes.length}),bytes);
  await assert.rejects(c.fetchOriginal({...receipt,fileId:'unknown'},{maxBytes:bytes.length}));
  await assert.rejects(c.fetchOriginal({...receipt,threadId:b.threadId},{maxBytes:bytes.length}));
  await assert.rejects(c.sendDocument(bytes,{...d,threadId:999}));
  assert.deepEqual(f.counts(),{topics:2,sends:1,reads:2});
});
test('relay requires credential, exact routes, registered topic and bounded request',async t=>{
  const f=await setup(t);
  assert.equal((await f.request('/v1/identity',{}, {authorization:'Bearer invalid'})).status,401);
  assert.equal((await f.request('/bot123/getMe',{})).status,404);
  assert.equal((await f.request('/v1/topic',{deviceId:1,title:'Other project'})).status,409);
  assert.equal((await f.request('/v1/topic',{deviceId:1,title:'Velour · '})).status,409);
  await assert.rejects(f.transport.sendDocument(Buffer.alloc(1025),{sha:'0'.repeat(64),size:1025,mime:'image/png',threadId:101}));
  assert.deepEqual(f.counts(),{topics:0,sends:0,reads:0});
});
test('trusted offline topic import and uncertain sends do not duplicate originals',async t=>{
  const f=await setup(t);
  const j=createTopicJournal(f.db,chatId);
  j.reserve(1,'Velour · Existing');j.record(1,{chatId,threadId:501});
  assert.deepEqual(await f.transport.createTopic('Velour · Existing',1),{chatId,threadId:501});
  const bytes=Buffer.from('synthetic uncertain'),d={sha:digest(bytes),size:bytes.length,mime:'image/png',threadId:501};
  f.fail();
  await assert.rejects(f.transport.sendDocument(bytes,d));
  await assert.rejects(f.transport.sendDocument(bytes,d));
  assert.equal(f.counts().sends,1);
  assert.equal(f.db.prepare('SELECT state FROM media_receipts WHERE sha=?').get(d.sha).state,'uncertain');
});
