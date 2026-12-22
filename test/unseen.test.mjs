import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER,READER2,OUTSIDER} from './fixtures.mjs';
import {inspectImage,openStore} from '../server/store.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('photo viewing is per viewer, phone and album; private media never counted for readers',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const author=(await f.login(AUTHOR)).cookie,r1=(await f.login(READER)).cookie,r2=(await f.login(READER2)).cookie;
  assert.equal((await f.login(OUTSIDER)).res.status,403);
  const a=f.store.createPhone('Fixture A'),b=f.store.createPhone('Fixture B');
  const shared=f.store.createAlbum(a,'Shared',false),hidden=f.store.createAlbum(a,'Hidden',true),other=f.store.createAlbum(b,'Other',false);
  const info=await inspectImage(f.image),info2=await inspectImage(f.image2);
  const p=f.store.savePhoto(shared,f.image,info).id;
  const h=f.store.savePhoto(hidden,f.image2,info2).id;
  const q=f.store.savePhoto(other,f.image,info,{confirmedSha:info.sha}).id;
  f.store.setFavorite(shared,p,true);
  const get=async(path,cookie)=>{const res=await f.request(path,{cookie});assert.equal(res.status,200);return res.json();};
  const ack=(album,photo,cookie,extra={})=>f.request('/api/albums/'+album+'/photos/'+photo+'/viewed',{cookie,method:'POST',value:{},...extra});
  const counts=async cookie=>(await get('/api/phones',cookie)).items.map(x=>x.unseenPhotos);
  assert.deepEqual(await counts(author),[2,1]);assert.deepEqual(await counts(r1),[1,1]);assert.deepEqual(await counts(r2),[1,1]);
  const summary=await get('/api/phones/'+a+'/gallery',r1);assert.equal(summary.unseen,1);assert.equal(summary.unseenFavorites,1);
  assert.deepEqual((await get('/api/phones/'+a+'/albums',r1)).items.map(x=>[x.id,x.unseen]),[[shared,1]]);
  assert.equal((await get('/api/albums/'+shared+'/photos',r1)).items[0].unseen,true);
  assert.equal((await get('/api/phones/'+a+'/gallery?mode=all',r1)).items[0].unseen,true);
  await get('/api/albums/'+shared+'/photos',r1);
  assert.equal((await f.request('/api/albums/'+shared+'/photos/'+p+'/thumbnail',{cookie:r1})).status,200);
  assert.deepEqual(await counts(r1),[1,1]);
  assert.equal((await ack(hidden,h,r1)).status,404);
  assert.equal((await ack(shared,q,r1)).status,404);
  assert.equal((await ack(shared,p,undefined)).status,401);
  assert.equal((await ack(shared,p,r1,{originOverride:'https://invalid.example'})).status,403);
  assert.equal((await ack(shared,p,r1)).status,200);
  assert.equal((await ack(shared,p,r1)).status,200);
  assert.deepEqual(await counts(r1),[0,1]);assert.deepEqual(await counts(r2),[1,1]);assert.deepEqual(await counts(author),[2,1]);
  assert.equal((await get('/api/albums/'+shared+'/photos',r1)).items[0].unseen,false);
  const newLogin=(await f.login(READER)).cookie;assert.deepEqual(await counts(newLogin),[0,1]);
  const newPhoto=f.store.savePhoto(shared,f.image2,info2,{confirmedSha:info2.sha}).id;
  assert.deepEqual(await counts(r1),[1,1]);assert.equal((await get('/api/albums/'+shared+'/photos',r1)).items[0].id,newPhoto);
  assert.equal(f.store.deletePhoto(shared,newPhoto),true);assert.deepEqual(await counts(r1),[0,1]);
  f.revokeReader();assert.equal((await ack(other,q,r1)).status,401);
});

test('view acknowledgement survives a database reopen and deletion cascades',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'pu-unseen-'));let store;
  try{
    store=openStore(dir);const a=store.createPhone('Fixture'),album=store.createAlbum(a,'Album',false);
    const sharp=(await import('sharp')).default,bytes=await sharp({create:{width:12,height:12,channels:3,background:'black'}}).png().toBuffer(),info=await inspectImage(bytes);
    const id=store.savePhoto(album,bytes,info).id;
    assert.equal(store.markPhotoViewed(String(READER),'reader',album,id),true);
    store.close();store=openStore(dir);
    assert.deepEqual(store.unseenPhotos(String(READER),'reader'),[]);
    assert.equal(store.unseenPhotos(String(READER2),'reader')[0].count,1);
    assert.equal(store.deletePhoto(album,id),true);
    assert.equal(store.viewedPhotoIds(String(READER),[id]).size,0);
  }finally{store?.close();rmSync(dir,{recursive:true,force:true});}
});
