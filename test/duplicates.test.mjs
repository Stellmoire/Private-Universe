import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('global duplicate gate requires matching confirmation across phones, never repeats same album, and preserves originals',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const p=f.store.createPhone('Fixture A'),q=f.store.createPhone('Fixture B');
  const x=f.store.createAlbum(p,'Private',true),y=f.store.createAlbum(q,'Shared',false);
  const upload=(id,hash,cookie=a,bytes=f.image)=>f.request('/api/albums/'+id+'/photos',{cookie,method:'POST',bytes,headers:hash?{'X-Confirm-Duplicate-Sha':hash}:{}});
  const first=await upload(x);assert.equal(first.status,201);const id=(await first.json()).id;
  const used=f.store.usage().usedBytes;
  assert.equal((await upload(y,null,r)).status,403);
  const conflict=await upload(y);assert.equal(conflict.status,409);const d=await conflict.json();
  assert.equal(d.sameAlbum,false);assert.equal(d.count,1);assert.equal(d.locations[0].phone_name,'Fixture A');assert.equal(d.locations[0].album_name,'Private');
  assert.equal(f.store.gallerySummary(q,'author').count,0);
  assert.equal((await upload(y,'0'.repeat(64))).status,409);
  assert.equal((await upload(y,d.sha)).status,201);
  const same=await upload(y,d.sha);assert.equal(same.status,409);assert.equal((await same.json()).sameAlbum,true);
  assert.equal(f.store.gallerySummary(q,'author').count,1);
  assert.equal(f.store.usage().usedBytes,used);
  assert.equal(f.store.media(x,id,'original').bytes.length,f.image.length);
  assert.equal((await upload(y,null,a,f.image2)).status,201);
});
test('simultaneous uploads to different phones cannot bypass the duplicate gate',async t=>{
  const f=await makeFixture();t.after(()=>f.close());const a=(await f.login(AUTHOR)).cookie;
  const x=f.store.createAlbum(f.store.createPhone('A'),'A',false),y=f.store.createAlbum(f.store.createPhone('B'),'B',false);
  const results=await Promise.all([x,y].map(id=>f.request('/api/albums/'+id+'/photos',{cookie:a,method:'POST',bytes:f.image})));
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
});
