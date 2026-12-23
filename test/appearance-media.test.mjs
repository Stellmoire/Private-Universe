import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';

test('screen and portrait media preserve original bytes and enforce access on cache hits',async t=>{
  const f=await makeFixture();
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Synthetic appearance');
  const publicAlbum=f.store.createAlbum(phone,'Shared fixture',false);
  const privateAlbum=f.store.createAlbum(phone,'Private fixture',true);
  const source=await sharp({create:{width:941,height:1672,channels:3,background:'#8391a7'}}).png().toBuffer();
  const info=await inspectImage(source);
  const shared=f.store.savePhoto(publicAlbum,source,info).id;
  const secret=f.store.savePhoto(privateAlbum,source,info,{confirmedSha:info.sha}).id;
  assert.ok(shared&&secret);
  const author=await f.login(AUTHOR),reader=await f.login(READER);
  const path=(a,p,k)=>'/api/albums/'+a+'/photos/'+p+'/'+k;
  const get=(a,p,k,cookie)=>f.request(path(a,p,k),{cookie});
  for(const [kind,w,h] of [['screen',941,1672],['portrait',432,768]]){
    const res=await get(publicAlbum,shared,kind,author.cookie);
    assert.equal(res.status,200);
    assert.equal(res.headers.get('content-type'),'image/webp');
    assert.equal(res.headers.get('cache-control'),'private, no-cache, must-revalidate');
    assert.match(res.headers.get('vary'),/Cookie/i);
    assert.match(res.headers.get('etag'),/^"[0-9a-f]{64}"$/);
    const bytes=Buffer.from(await res.arrayBuffer()),meta=await sharp(bytes).metadata();
    assert.equal(meta.width,w);assert.equal(meta.height,h);
    const warm=await get(publicAlbum,shared,kind,reader.cookie);
    assert.equal(warm.status,200);assert.deepEqual(Buffer.from(await warm.arrayBuffer()),bytes);
    assert.equal((await get(privateAlbum,secret,kind,author.cookie)).status,200);
    assert.equal((await get(privateAlbum,secret,kind,reader.cookie)).status,404);
    assert.equal((await get(publicAlbum,shared,kind)).status,401);
  }
  const original=await get(publicAlbum,shared,'original',author.cookie);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),source);
  const thumb=await get(publicAlbum,shared,'thumbnail',author.cookie);
  const thumbnail=await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();
  assert.equal(thumbnail.height,360);
  f.revokeReader();
  assert.equal((await get(publicAlbum,shared,'screen',reader.cookie)).status,401);
});
