import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';
import {MediaUnavailable} from '../server/media-storage.mjs';

async function setup(t){
  const confirmed=new Map();let calls=0,loader=null;
  const remoteOriginals={
    hasConfirmedOriginal(ref){return confirmed.has(ref.sha);},
    async readCachedOriginal(sha){calls++;return loader?loader(sha):Buffer.from(confirmed.get(sha));}
  };
  const f=await makeFixture({remoteOriginals});
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Synthetic device'),open=f.store.createAlbum(phone,'Shared',false),
    closed=f.store.createAlbum(phone,'Private',true);
  const bytes=f.image,info=await inspectImage(bytes);
  const photo=f.store.savePhoto(open,bytes,info).id;
  const secret=f.store.savePhoto(closed,bytes,info,{confirmedSha:info.sha}).id;
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const path=(album,id,kind='original')=>'/api/albums/'+album+'/photos/'+id+'/'+kind;
  return {f,phone,open,closed,photo,secret,a,r,bytes,sha:info.sha,confirmed,path,
    get calls(){return calls;},loader:fn=>{loader=fn;},
    get:(url,cookie=r,headers={})=>f.request(url,{cookie,headers})};
}
test('confirmed originals, appearance and trash use remote; thumbnails and unconfirmed originals remain local',async t=>{
  const x=await setup(t),url=x.path(x.open,x.photo);
  assert.deepEqual(Buffer.from(await (await x.get(url)).arrayBuffer()),x.bytes);
  assert.equal(x.calls,0);x.confirmed.set(x.sha,x.bytes);
  assert.deepEqual(Buffer.from(await (await x.get(url)).arrayBuffer()),x.bytes);
  assert.equal((await x.get(x.path(x.open,x.photo,'thumbnail'))).status,200);assert.equal(x.calls,1);
  assert.equal((await x.get(x.path(x.open,x.photo,'screen'))).status,200);
  assert.equal((await x.get(x.path(x.open,x.photo,'portrait'))).status,200);assert.equal(x.calls,3);
  assert.equal((await x.get(x.path(x.closed,x.secret))).status,404);assert.equal(x.calls,3);
  assert.equal((await x.f.request(url)).status,401);assert.equal(x.calls,3);
  x.f.store.batchPhotos(x.phone,[x.photo],'trash');
  const trash='/api/phones/'+x.phone+'/trash/'+x.photo+'/original';
  assert.equal((await x.get(url)).status,404);
  assert.equal((await x.get(trash)).status,404);assert.equal(x.calls,3);
  assert.deepEqual(Buffer.from(await (await x.get(trash,x.a)).arrayBuffer()),x.bytes);assert.equal(x.calls,4);
});
test('remote errors and corrupt data fall back to retained local bytes',async t=>{
  const x=await setup(t),url=x.path(x.open,x.photo);
  x.confirmed.set(x.sha,x.bytes);
  x.loader(()=>{throw new MediaUnavailable('synthetic outage');});
  assert.deepEqual(Buffer.from(await (await x.get(url)).arrayBuffer()),x.bytes);
  x.loader(()=>Buffer.alloc(x.bytes.length));
  assert.deepEqual(Buffer.from(await (await x.get(url)).arrayBuffer()),x.bytes);
  assert.equal(x.calls,2);
});
test('revocation and album restriction while awaiting remote bytes deny response including fallback',async t=>{
  const x=await setup(t),url=x.path(x.open,x.photo);
  x.confirmed.set(x.sha,x.bytes);
  let entered,release;const waiting=new Promise(r=>{entered=r;});
  x.loader(()=>new Promise(r=>{release=r;entered();}));
  const request=x.get(url);await waiting;
  x.f.store.updateAlbum(x.open,{restricted:true});
  release(x.bytes);assert.equal((await request).status,404);
  x.f.store.updateAlbum(x.open,{restricted:false,confirmOpen:true});
  let entered2,reject;const waiting2=new Promise(r=>{entered2=r;});
  x.loader(()=>new Promise((r,j)=>{reject=j;entered2();}));
  const request2=x.get(url);await waiting2;x.f.revokeReader();
  reject(new MediaUnavailable('synthetic outage'));assert.equal((await request2).status,401);
});
test('personal workspace cannot use the canonical remote reader even for identical bytes',async t=>{
  const x=await setup(t);
  x.confirmed.set(x.sha,x.bytes);
  const ws=x.f.store.personalFor(String(READER)).store;
  const phone=ws.createPhone('Personal fixture'),album=ws.createAlbum(phone,'Personal',false);
  const photo=ws.savePhoto(album,x.bytes,await inspectImage(x.bytes)).id;
  const url='/api/personal'+x.path(album,photo).slice(4);
  const res=await x.get(url);
  assert.equal(res.status,200);assert.deepEqual(Buffer.from(await res.arrayBuffer()),x.bytes);assert.equal(x.calls,0);
});
test('confirmed video range uses remote bytes; invalid ranges and unauthorized users never read it',async t=>{
  const x=await setup(t),bytes=Buffer.from('synthetic video bytes for range test');
  const sha=createHash('sha256').update(bytes).digest('hex');
  const photo=x.f.store.savePhoto(x.open,bytes,{sha,mime:'video/mp4',width:16,height:16,thumb:Buffer.from('poster'),durationMs:1000}).id;
  x.confirmed.set(sha,bytes);const url=x.path(x.open,photo);
  const res=await x.get(url,x.r,{Range:'bytes=2-6'});
  assert.equal(res.status,206);assert.equal(res.headers.get('content-range'),'bytes 2-6/'+bytes.length);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes.subarray(2,7));
  assert.equal((await x.get(url,x.r,{Range:'bytes=9999-'})).status,416);
  assert.equal((await x.f.request(url)).status,401);assert.equal(x.calls,1);
});
