import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';

test('private derived image reuse always rechecks current ACL before returning 304',async t=>{
  let originalReads=0;
  const f=await makeFixture({beforeStoreReturn(key,args){if(key==='media'&&args[2]==='original')originalReads++;}});
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Synthetic cache');
  const album=f.store.createAlbum(phone,'Synthetic album',false);
  const photo=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id;
  const {cookie}=await f.login(READER);
  const author=await f.login(AUTHOR);
  const base='/api/albums/'+album+'/photos/'+photo;
  const validators=new Map();
  for(const kind of ['thumbnail','portrait','screen']){
    const path=base+'/'+kind;
    const first=await f.request(path,{cookie});
    assert.equal(first.status,200);
    assert.equal(first.headers.get('cache-control'),'private, no-cache, must-revalidate');
    assert.match(first.headers.get('vary'),/Cookie/i);
    const etag=first.headers.get('etag');
    assert.match(etag,/^"[0-9a-f]{64}"$/);
    validators.set(path,etag);
    const bytes=Buffer.from(await first.arrayBuffer());
    assert.ok(bytes.length>0);
    const readsBefore=originalReads;
    const same=await f.request(path,{cookie,headers:{'If-None-Match':etag}});
    assert.equal(same.status,304);
    assert.equal(same.headers.get('etag'),etag);
    assert.equal((await same.arrayBuffer()).byteLength,0);
    const wrong=await f.request(path,{cookie,headers:{'If-None-Match':'"wrong"'}});
    assert.equal(wrong.status,200);
    assert.deepEqual(Buffer.from(await wrong.arrayBuffer()),bytes);
    assert.equal(originalReads,readsBefore,'warm derived image does not read original storage');
    const denied=await f.request(path,{headers:{'If-None-Match':etag}});
    assert.equal(denied.status,401);
    assert.match(denied.headers.get('cache-control'),/no-store/);
    await denied.arrayBuffer();
  }
  const original=await f.request(base+'/original',{cookie,headers:{'If-None-Match':'*'}});
  assert.equal(original.status,200);
  assert.match(original.headers.get('cache-control'),/no-store/);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),f.image);
  assert.equal(f.store.updateAlbum(album,{restricted:true}),'ok');
  for(const [path,etag] of validators){
    const denied=await f.request(path,{cookie,headers:{'If-None-Match':etag}});
    assert.equal(denied.status,404);
    assert.match(denied.headers.get('cache-control'),/no-store/);
    await denied.arrayBuffer();
    const allowed=await f.request(path,{cookie:author.cookie,headers:{'If-None-Match':etag}});
    assert.equal(allowed.status,304);
  }
  assert.equal(f.store.updateAlbum(album,{restricted:false,confirmOpen:true}),'ok');
  f.revokeReader();
  for(const [path,etag] of validators){
    const denied=await f.request(path,{cookie,headers:{'If-None-Match':etag}});
    assert.equal(denied.status,401);
    assert.match(denied.headers.get('cache-control'),/no-store/);
    await denied.arrayBuffer();
  }
  assert.equal(f.store.deletePhoto(album,photo),true);
  for(const [path,etag] of validators){
    const deleted=await f.request(path,{cookie:author.cookie,headers:{'If-None-Match':etag}});
    assert.equal(deleted.status,404);
    assert.match(deleted.headers.get('cache-control'),/no-store/);
    await deleted.arrayBuffer();
  }
});
