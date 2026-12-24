import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER,READER2} from './fixtures.mjs';
import {phoneGrantPolicy,scopedRoute} from '../server/phone-access.mjs';

test('runtime grants reject invalid identities and duplicate or malformed phone IDs',()=>{
  const grant=phoneGrantPolicy('{"222222":[1,2]}');
  assert.deepEqual(grant('222222'),[1,2]);assert.deepEqual(grant('444444'),[]);
  for(const raw of ['null','[]','{"x":[1]}','{"222222":[0]}','{"222222":[1,1]}','{"222222":["1"]}'])assert.throws(()=>phoneGrantPolicy(raw));
  for(const route of ['/api/phones','/api/storage','/api/phones/1/still','/api/phones/1/conversations','/api/phones/1/chronicle','/api/phones/1/activity','/api/personal/phones/1/albums'])assert.equal(scopedRoute(route),null);
});

test('scoped editor may manage one phone; global role, other phones and private media remain isolated',async t=>{
  let grants=[];
  const f=await makeFixture({editablePhonesFor:id=>id===String(READER)?grants:[]});t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie,reader=(await f.login(READER2)).cookie;
  const get=(path,c=r)=>f.request(path,{cookie:c});
  const post=(path,value,c=r)=>f.request(path,{cookie:c,method:'POST',value});
  const upload=(album,bytes,c=r)=>f.request('/api/albums/'+album+'/photos',{cookie:c,method:'POST',bytes});
  const p1=f.store.createPhone('Fixture A'),p2=f.store.createPhone('Fixture B');
  grants=[p1];
  const a1=f.store.createAlbum(p1,'A restricted',true),a2=f.store.createAlbum(p2,'B restricted',true),a3=f.store.createAlbum(p1,'A other',true);
  assert.deepEqual(await (await get('/api/me')).json(),{role:'reader',editablePhones:[p1]});
  assert.deepEqual(await (await get('/api/me',reader)).json(),{role:'reader'});
  const secret=(await (await upload(a2,f.image,a)).json()).id;
  const first=await upload(a1,f.image);assert.equal(first.status,201);const photo=(await first.json()).id;
  const dup=await upload(a1,f.image);assert.equal(dup.status,409);
  const duplicate=await dup.json();assert.equal(duplicate.count,1);assert.deepEqual(duplicate.locations.map(x=>x.phone_id),[p1]);
  assert.equal((await get('/api/albums/'+a1+'/photos/'+photo+'/original')).status,200);
  assert.equal((await get('/api/albums/'+a2+'/photos/'+secret+'/original')).status,404);
  assert.equal((await get('/api/albums/'+a1+'/photos/'+secret+'/original')).status,404);
  assert.equal((await get('/api/albums/'+a1+'/photos/'+photo+'/original',reader)).status,404);
  assert.equal((await post('/api/phones/'+p1+'/appearance',{kind:'wallpaper',photoId:photo})).status,200);
  assert.equal((await post('/api/phones/'+p1+'/appearance',{kind:'wallpaper',photoId:secret})).status,404);
  assert.equal((await post('/api/phones/'+p2+'/appearance',{kind:'wallpaper',photoId:secret})).status,403);
  assert.equal((await post('/api/phones/'+p1+'/dossier',{fields:{fullName:'Fixture A'},published:false})).status,200);
  assert.equal((await post('/api/phones/'+p2+'/dossier',{fields:{fullName:'Fixture B'},published:true})).status,403);
  const record={title:'Synthetic mail',body:'Neutral fixture',counterpart:'Example',status:'open',storyAt:'2030-01-02T09:30',restricted:true};
  const text='/api/phones/'+p1+'/text-apps/mail',otherText='/api/phones/'+p2+'/text-apps/mail';
  const recordId=(await (await post(text,record)).json()).id;assert.ok(recordId);
  assert.equal((await get(text+'/'+recordId)).status,200);
  assert.equal((await get(text+'/'+recordId,reader)).status,404);
  assert.equal((await post(otherText,record)).status,403);
  assert.equal((await get(otherText+'/'+recordId)).status,404);

  assert.equal((await post('/api/albums/'+a1+'/transfer',{targetId:a2,mode:'copy',photoId:photo})).status,404);
  assert.equal((await post('/api/albums/'+a1+'/transfer',{targetId:a3,mode:'copy',photoId:photo})).status,200);
  assert.equal((await post('/api/phones',{name:'Not allowed'})).status,403);
  assert.equal((await get('/api/storage')).status,404);
  assert.equal((await post('/api/phones/'+p1+'/conversations',{})).status,403);
  assert.equal((await post('/api/phones/'+p1+'/still/profile',{})).status,403);
  assert.equal((await upload(a2,f.image2)).status,403);
  const a4=(await (await post('/api/phones/'+p1+'/albums',{name:'Empty',restricted:true})).json()).id;
  assert.equal((await f.request('/api/albums/'+a4,{cookie:r,method:'DELETE'})).status,200);
  grants=[];
  assert.equal((await get('/api/albums/'+a1+'/photos/'+photo+'/original')).status,404);
  assert.equal((await post('/api/phones/'+p1+'/appearance',{kind:'wallpaper',photoId:null})).status,403);
  assert.equal((await get('/api/albums/'+a1+'/photos/'+photo+'/original',a)).status,200);
});
