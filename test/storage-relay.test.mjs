import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createStorageRelay,createRelayTransport} from '../server/storage-relay.mjs';
import {createTopicJournal} from '../server/device-storage-topics.mjs';

const key='a'.repeat(64),botId='1234567',chatId='-1001';
const digest=b=>createHash('sha256').update(b).digest('hex');
async function setup(t){
  const db=new DatabaseSync(':memory:');
  let topics=0,sends=0,reads=0,failSend=false,identityFailures=0,identityCalls=0;
  const originals=new Map();
  const upstream={botId,chatId,async verifyIdentity(){identityCalls++;if(identityFailures>0){identityFailures--;throw Error('private fixture');}},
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
  return {db,transport,request,counts:()=>({topics,sends,reads}),fail:()=>{failSend=true;},failIdentity:n=>{identityFailures=n;},identityCalls:()=>identityCalls};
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

// Identity is checked before listening; retain bounded non-secret failure codes.
test('relay identity exposes only fixed HTTP failure categories',async()=>{
  for(const [status,code] of [[401,'UNAUTHORIZED'],[503,'BUSY'],[409,'RELAY_REJECTED'],[500,'HTTP_FAILURE']]){
    const transport=createRelayTransport({key,botId,chatId,fetchImpl:async()=>new Response('private fixture',{status})});
    await assert.rejects(transport.verifyIdentity(),{message:'Storage relay identity: '+code});
  }
});
test('relay identity classifies transport failures without raw exception details',async()=>{
  for(const [failure,code] of [
    [new TypeError('private fixture',{cause:{code:'ENOTFOUND'}}),'DNS'],
    [new TypeError('private fixture',{cause:{code:'ECONNREFUSED'}}),'CONNECTION'],
    [new DOMException('private fixture','TimeoutError'),'TIMEOUT'],
    [new Error('private fixture'),'TRANSPORT']]){
    const transport=createRelayTransport({key,botId,chatId,fetchImpl:async()=>{throw failure;}});
    await assert.rejects(transport.verifyIdentity(),error=>error.message==='Storage relay identity: '+code&&!error.cause);
  }
});
test('relay identity rejects invalid framing, JSON and mismatched identity without leaking content',async()=>{
  const response=(body,headers)=>new Response(body,{status:200,headers});
  for(const [make,code] of [
    [()=>response('private fixture',{}),'INVALID_RESPONSE'],
    [()=>response('private fixture',{'content-length':'15'}),'INVALID_JSON'],
    [()=>response('null',{'content-length':'4'}),'MISMATCH']]){
    const transport=createRelayTransport({key,botId,chatId,fetchImpl:async()=>make()});
    await assert.rejects(transport.verifyIdentity(),{message:'Storage relay identity: '+code});
  }
});
test('non-identity relay requests keep the generic failure and do not retry',async()=>{
  let calls=0;
  const transport=createRelayTransport({key,botId,chatId,fetchImpl:async()=>{calls++;return new Response('private fixture',{status:503});}});
  await assert.rejects(transport.createTopic('Velour · Fixture',1),{message:'Storage relay unavailable'});
  assert.equal(calls,1);
});

test('startup revalidates one legacy 409 using the actual relay route, without writes',async t=>{
  const f=await setup(t);
  f.failIdentity(1);
  await f.transport.verifyIdentity({startup:true});
  assert.equal(f.identityCalls(),2);
  assert.equal(f.transport.maxBytes,1024);
  assert.deepEqual(f.counts(),{topics:0,sends:0,reads:0});
  f.failIdentity(2);
  await assert.rejects(f.transport.verifyIdentity({startup:true}),{message:'Storage relay identity: RELAY_REJECTED'});
  assert.equal(f.identityCalls(),4);
  assert.deepEqual(f.counts(),{topics:0,sends:0,reads:0});
});
test('startup retry preserves explicit rejection and exact identity validation',async()=>{
  const ok=JSON.stringify({botId,chatId,maxBytes:512});
  const mismatch=JSON.stringify({botId,chatId:'-9999',maxBytes:512});
  const response=body=>new Response(body,{status:200,headers:{'content-length':String(Buffer.byteLength(body))}});
  for(const [make,code] of [
    [()=>new Response('private fixture',{status:401}),'UNAUTHORIZED'],
    [()=>new Response('private fixture',{status:500}),'HTTP_FAILURE'],
    [()=>response(mismatch),'MISMATCH'],
    [()=>response('private fixture'),'INVALID_JSON'],
    [()=>new Response(ok),'INVALID_RESPONSE']]){
    let calls=0;
    const c=createRelayTransport({key,botId,chatId,fetchImpl:async()=>{calls++;return make();}});
    await assert.rejects(c.verifyIdentity({startup:true}),{message:'Storage relay identity: '+code});
    assert.equal(calls,1);
  }
  let calls=0;
  const c=createRelayTransport({key,botId,chatId,fetchImpl:async()=>++calls===1?new Response('private fixture',{status:409}):response(mismatch)});
  await assert.rejects(c.verifyIdentity({startup:true}),{message:'Storage relay identity: MISMATCH'});
  assert.equal(calls,2);
});
test('startup revalidates busy and bounded transport failures but never writes twice',async()=>{
  const body=JSON.stringify({botId,chatId,maxBytes:512});
  const success=()=>new Response(body,{status:200,headers:{'content-length':String(Buffer.byteLength(body))}});
  for(const first of [
    ()=>new Response('private fixture',{status:503}),
    ()=>{throw new TypeError('private fixture',{cause:{code:'ECONNRESET'}});},
    ()=>{throw new DOMException('private fixture','TimeoutError');}]){
    let calls=0;
    const c=createRelayTransport({key,botId,chatId,fetchImpl:async(url)=>{assert.equal(new URL(url).pathname,'/v1/identity');return ++calls===1?first():success();}});
    await c.verifyIdentity({startup:true});
    assert.equal(calls,2);assert.equal(c.maxBytes,512);
  }
});

test('startup retries a real aborted identity fetch within the configured per-request bound',async t=>{
  let calls=0;
  const body=JSON.stringify({botId,chatId,maxBytes:512});
  const server=createServer((req,res)=>{
    assert.equal(req.url,'/v1/identity');
    calls++;
    req.resume();
    if(calls===1)return;
    res.writeHead(200,{'content-length':String(Buffer.byteLength(body))});
    res.end(body);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
  const c=createRelayTransport({key,botId,chatId,timeoutMs:500,
    fetchImpl:(url,options)=>fetch('http://127.0.0.1:'+server.address().port+new URL(url).pathname,options)});
  await c.verifyIdentity({startup:true});
  assert.equal(calls,2);assert.equal(c.maxBytes,512);
});
