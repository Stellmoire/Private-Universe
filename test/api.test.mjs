import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER,OUTSIDER} from './fixtures.mjs';
import {openStore,inspectImage} from '../server/store.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('protected gallery, cross-album access, deduplication and role boundaries',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const request=f.request;
  const author=await f.login(AUTHOR),reader=await f.login(READER),outsider=await f.login(OUTSIDER);
  assert.equal(author.res.status,200);assert.equal(reader.res.status,200);assert.equal(outsider.res.status,403);
  const cookie=author.cookie,rc=reader.cookie;
  assert.match(author.res.headers.get('set-cookie'),/Secure; HttpOnly; SameSite=Strict/);
  const post=(path,value,c=cookie)=>request(path,{cookie:c,method:'POST',value});
  await t.test('default denial, invalid signatures and request origins',async()=>{
    assert.equal((await request('/api/phones')).status,401);
    assert.equal((await request('/api/session',{method:'POST',value:{initData:'user=111111'}})).status,403);
    assert.equal((await request('/api/phones',{cookie,method:'POST',value:{name:'Fixture'},originOverride:'https://invalid.example'})).status,403);
    assert.equal((await post('/api/phones',{name:'Reader cannot write'},rc)).status,403);
    assert.equal((await post('/api/phones',{name:''})).status,400);
  });
  const a=await post('/api/phones',{name:'Fictional A'});assert.equal(a.status,201);const phone=(await a.json()).id;
  const b=await post('/api/phones',{name:'Fictional B'});const phoneB=(await b.json()).id;
  const album=(await (await post('/api/phones/'+phone+'/albums',{name:'Shared',restricted:false})).json()).id;
  const hidden=(await (await post('/api/phones/'+phone+'/albums',{name:'Private',restricted:true})).json()).id;
  const other=(await (await post('/api/phones/'+phoneB+'/albums',{name:'Other',restricted:false})).json()).id;
  const base=id=>'/api/albums/'+id+'/photos';
  const upload=(id,bytes,c=cookie)=>request(base(id),{cookie:c,method:'POST',bytes});
  await t.test('only author uploads valid bounded image data',async()=>{
    assert.equal((await upload(album,f.image,rc)).status,403);
    assert.equal((await post('/api/phones/'+phone+'/albums',{name:'Reader write',restricted:false},rc)).status,403);
    assert.equal((await upload(album,Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).status,422);
    assert.equal((await upload(album,Buffer.from('89504e470d0a1a0a','hex'))).status,422);
    assert.equal((await post(base(album),{not:'image'})).status,415);
  });
  const first=await upload(album,f.image);assert.equal(first.status,201);const id=(await first.json()).id;
  const again=await upload(album,f.image);assert.equal(again.status,409);const duplicate=await again.json();assert.equal(duplicate.id,id);assert.equal(duplicate.sameAlbum,true);
  const restricted=await request(base(hidden),{cookie,method:'POST',bytes:f.image,headers:{'X-Confirm-Duplicate-Sha':duplicate.sha}});assert.equal(restricted.status,201);const hid=(await restricted.json()).id;
  const second=await upload(other,f.image2);assert.equal(second.status,201);const oid=(await second.json()).id;
  await t.test('reader cannot enumerate or open restricted album data even using known IDs',async()=>{
    const r=await request('/api/phones/'+phone+'/albums',{cookie:rc});assert.equal(r.status,200);assert.deepEqual((await r.json()).items.map(x=>x.id),[album]);
    for(const p of [base(hidden),base(hidden)+'/'+hid+'/original',base(hidden)+'/'+hid+'/thumbnail',base(album)+'/'+hid+'/original',base(album)+'/'+oid+'/original'])assert.equal((await request(p,{cookie:rc})).status,404);
    assert.equal((await request(base(hidden)+'/'+hid+'/original',{cookie})).status,200);
    assert.equal((await request(base(album)+'/'+id+'/original')).status,401);
    assert.equal((await request('/archive.sqlite',{cookie})).status,404);
  });
  await t.test('original bytes and thumbnail, no private caching or duplicated album entry',async()=>{
    const r=await request(base(album)+'/'+id+'/original',{cookie:rc});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.match(r.headers.get('cache-control'),/no-store/);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),f.image);
    const thumb=await request(base(album)+'/'+id+'/thumbnail',{cookie:rc});assert.equal(thumb.headers.get('content-type'),'image/webp');assert.ok((await thumb.arrayBuffer()).byteLength>0);
    const list=await request(base(album),{cookie:rc});assert.deepEqual((await list.json()).items.map(x=>x.id),[id]);
  });
  await t.test('revocation and expiration are enforced server-side',async()=>{
    f.revokeReader();assert.equal((await request(base(album),{cookie:rc})).status,401);
    const logout=await post('/api/logout',{});assert.equal(logout.status,200);assert.equal((await request('/api/me',{cookie})).status,401);
    const fresh=await f.login(AUTHOR);f.advance(12*60*60+1);assert.equal((await request('/api/me',{cookie:fresh.cookie})).status,401);
  });
});
test('persisted original survives reopen; one blob can have two independent album links',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'pu-storage-'));
  let store;
  try{
    store=openStore(dir);const p=store.createPhone('Synthetic');const a=store.createAlbum(p,'A',false),b=store.createAlbum(p,'B',true);
    const bytes=Buffer.from('89504e470d0a1a0a','hex');
    await assert.rejects(inspectImage(bytes));
    const sharp=(await import('sharp')).default;
    const original=await sharp({create:{width:10,height:10,channels:3,background:'black'}}).png().toBuffer();const info=await inspectImage(original);
    const x=store.savePhoto(a,original,info),y=store.savePhoto(b,original,info,{confirmedSha:info.sha});assert.notEqual(x.id,y.id);
    store.close();store=openStore(dir);assert.deepEqual(Buffer.from(store.media(a,x.id,'original').bytes),original);assert.equal(store.album(b,'reader'),null);assert.ok(store.album(b,'author'));
  }finally{store?.close();rmSync(dir,{recursive:true,force:true});}
});
