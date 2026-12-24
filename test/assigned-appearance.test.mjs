import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {makeFixture,AUTHOR,OUTSIDER} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';

test('public reader sees current assigned derivatives but never private gallery originals',async t=>{
  const f=await makeFixture({publicReaders:true});t.after(()=>f.close());
  const device=f.store.createPhone('Fixture device'),other=f.store.createPhone('Fixture other');
  const album=f.store.createAlbum(device,'Fixture private',true);
  const a=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id;
  const b=f.store.savePhoto(album,f.image2,await inspectImage(f.image2)).id;
  const slots=['avatar','wallpaper','lockscreen'];
  for(const slot of slots)assert.equal(f.store.setAppearance(device,slot,a),true);
  assert.equal(f.store.setAppearance(device,'avatar',b,'2026-01-01'),true);
  const {cookie}=await f.login(OUTSIDER),owner=(await f.login(AUTHOR)).cookie;
  const get=(path,headers={},c=cookie)=>f.request(path,{cookie:c,headers});
  const base='/api/phones/'+device,route=(slot,id=a,phone=device)=>'/api/phones/'+phone+'/appearance-media/'+slot+'/'+id;
  const data=await (await get(base+'/appearance')).json();
  for(const slot of slots)assert.deepEqual(data[slot],{id:a,appearancePhone:device,appearanceKind:slot});
  assert.equal((await (await get(base+'/appearance?appearanceDate=2026-01-01')).json()).avatar,null);
  assert.equal((await (await get(base+'/albums')).json()).items.length,0);
  assert.equal((await (await get(base+'/gallery')).json()).count,0);
  const validators=new Map();
  for(const slot of slots){
    const res=await get(route(slot));assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'image/webp');
    const meta=await sharp(Buffer.from(await res.arrayBuffer())).metadata();assert.ok(meta.width<= (slot==='avatar'?768:1440));assert.ok(meta.height<=(slot==='avatar'?768:2560));
    const etag=res.headers.get('etag');assert.ok(etag);validators.set(slot,etag);
    assert.equal((await get(route(slot),{'If-None-Match':etag})).status,304);
    assert.equal((await f.request(route(slot))).status,401);
    assert.equal((await get(route(slot,b))).status,404);
    assert.equal((await get(route(slot,a,other))).status,404);
    assert.equal((await get(route(slot)+'?appearanceDate=2026-01-01')).status,404);
    assert.equal((await get('/api/personal'+route(slot).slice(4))).status,404);
  }
  for(const kind of ['original','thumbnail','screen','portrait'])assert.equal((await get('/api/albums/'+album+'/photos/'+a+'/'+kind)).status,404);
  assert.equal((await get('/api/albums/'+album+'/photos/'+a+'/original',{},owner)).status,200);
  assert.equal(f.store.setAppearance(device,'avatar',b),true);
  assert.equal((await get(route('avatar'),{'If-None-Match':validators.get('avatar')})).status,404);
  assert.equal((await get(route('avatar',b))).status,200);
  assert.equal(f.store.setAppearance(device,'wallpaper',null),true);
  assert.equal((await get(route('wallpaper'),{'If-None-Match':validators.get('wallpaper')})).status,404);
  assert.equal(f.store.deletePhoto(album,a),true);
  assert.equal((await get(route('lockscreen'),{'If-None-Match':validators.get('lockscreen')})).status,404);
});

test('replacement during an asynchronous original read denies the old assigned bytes', {timeout:10000},async t=>{
  let entered,release,hold=false;
  const ready=new Promise(r=>{entered=r;}),resume=new Promise(r=>{release=r;});
  const f=await makeFixture({asyncStore:true,beforeStoreReturn:async(key,args)=>{
    if(hold&&key==='media'&&args[2]==='original'){hold=false;entered();await resume;}
  }});
  t.after(async()=>{release();f.server.closeAllConnections();await f.close();});
  const device=f.store.createPhone('Fixture device'),album=f.store.createAlbum(device,'Private fixture',true);
  const a=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id,b=f.store.savePhoto(album,f.image2,await inspectImage(f.image2)).id;
  f.store.setAppearance(device,'avatar',a);
  const {cookie}=await f.login(222222);
  hold=true;
  const response=f.request('/api/phones/'+device+'/appearance-media/avatar/'+a,{cookie});
  await ready;f.store.setAppearance(device,'avatar',b);release();
  assert.equal((await response).status,404);
});
