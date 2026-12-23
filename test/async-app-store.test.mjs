import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';

async function setup(t){
  let pending=null;
  const f=await makeFixture({asyncStore:true,beforeStoreReturn:async(key,args,result)=>{
    if(pending&&pending.key===key){
      const hold=pending;pending=null;hold.entered();await hold.resume;
    }
  }});
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Async fixture'),album=f.store.createAlbum(phone,'Shared fixture',false);
  const bytes=f.image,info=await inspectImage(bytes);
  const photo=f.store.savePhoto(album,bytes,info).id;
  const reader=(await f.login(READER)).cookie;
  const author=(await f.login(AUTHOR)).cookie;
  const path='/api/albums/'+album+'/photos/'+photo;
  function pause(key){
    let entered,release;
    const ready=new Promise(r=>{entered=r;});
    const resume=new Promise(r=>{release=r;});
    pending={key,entered,resume};
    t.after(release);
    return {ready,release};
  }
  return {f,phone,album,photo,reader,author,path,pause};
}
test('async HTTP repository: a local thumbnail becomes private while reading', {timeout:10000},async t=>{
  const x=await setup(t),gate=x.pause('media');
  const response=x.f.request(x.path+'/thumbnail',{cookie:x.reader});
  await gate.ready;
  x.f.store.updateAlbum(x.album,{restricted:true});
  gate.release();
  assert.equal((await response).status,404);
  assert.equal((await x.f.request(x.path+'/thumbnail',{cookie:x.author})).status,200);
});
test('async HTTP repository: revocation while reading a local original denies bytes', {timeout:10000},async t=>{
  const x=await setup(t),gate=x.pause('media');
  const response=x.f.request(x.path+'/original',{cookie:x.reader});
  await gate.ready;x.f.revokeReader();gate.release();
  assert.equal((await response).status,401);
});
test('async HTTP repository: restricted video during range read denies bytes', {timeout:10000},async t=>{
  const x=await setup(t),bytes=Buffer.from('synthetic range data');
  const info={sha:createHash('sha256').update(bytes).digest('hex'),mime:'video/mp4',
    width:16,height:16,durationMs:1000,thumb:Buffer.from('poster')};
  const id=x.f.store.savePhoto(x.album,bytes,info).id;
  const gate=x.pause('videoSlice');
  const response=x.f.request('/api/albums/'+x.album+'/photos/'+id+'/original',{cookie:x.reader,headers:{Range:'bytes=0-4'}});
  await gate.ready;x.f.store.updateAlbum(x.album,{restricted:true});gate.release();
  assert.equal((await response).status,404);
});
test('async HTTP repository: revocation before metadata response and restriction before gallery list response', {timeout:10000},async t=>{
  const x=await setup(t),gate=x.pause('photos');
  const response=x.f.request('/api/albums/'+x.album+'/photos',{cookie:x.reader});
  await gate.ready;x.f.store.updateAlbum(x.album,{restricted:true});gate.release();
  assert.equal((await response).status,404);
  const second=x.pause('phones');
  const response2=x.f.request('/api/phones',{cookie:x.reader});
  await second.ready;x.f.revokeReader();second.release();
  assert.equal((await response2).status,401);
});
