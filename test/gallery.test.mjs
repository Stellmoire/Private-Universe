import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {openStore,inspectImage,StorageFull,validDate} from '../server/store.mjs';
import {createBackup,verifyArchive} from '../server/backup.mjs';

test('strict authored dates, date filter, edit and reader denial',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const post=(path,value,cookie=a)=>f.request(path,{cookie,method:'POST',value});
  const p=(await (await post('/api/phones',{name:'Fixture'})).json()).id;
  const album=(await (await post('/api/phones/'+p+'/albums',{name:'Dates',restricted:false})).json()).id;
  const base='/api/albums/'+album+'/photos';
  const upload=(suffix,bytes=f.image)=>f.request(base+suffix,{cookie:a,method:'POST',bytes});
  assert.equal((await upload('?storyDate=2025-02-29')).status,400);
  assert.equal((await upload('?sourceDate=undefined')).status,400);
  const first=(await (await upload('?storyDate=2024-02-29&sourceDate=2025-01-03')).json()).id;
  const second=(await (await upload('',f.image2)).json()).id;
  assert.equal((await upload('?storyDate=2026-01-01')).status,409);
  const list=async suffix=>(await (await f.request(base+suffix,{cookie:r})).json()).items;
  const filtered=await list('?storyDate=2024-02-29');
  assert.equal(filtered.length,1);assert.equal(filtered[0].id,first);assert.equal(filtered[0].source_date,'2025-01-03');
  assert.equal((await list('?storyDate=unknown'))[0].id,second);
  assert.equal((await post(base+'/'+first+'/dates',{storyDate:null,sourceDate:null},r)).status,403);
  assert.equal((await post(base+'/'+first+'/dates',{storyDate:'2024-02-30',sourceDate:null})).status,400);
  assert.equal((await post(base+'/'+first+'/dates',{storyDate:null,sourceDate:null})).status,200);
  assert.equal((await list('?storyDate=unknown')).length,2);
  assert.equal((await f.request('/api/storage',{cookie:r})).status,404);
  assert.ok((await (await f.request('/api/storage',{cookie:a})).json()).usedBytes>0);
  assert.equal(validDate('0000-01-01'),false);
});
test('quota guard counts unique originals and does not lose existing data',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const root=mkdtempSync(join(tmpdir(),'pu-quota-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const info=await inspectImage(f.image),other=await inspectImage(f.image2);
  const quota=f.image.length+info.thumb.length;
  let free=1n<<40n;
  const store=openStore(root,{quotaBytes:quota,reserveBytes:1000,freeBytes:()=>free});
  t.after(()=>store.close());
  const p=store.createPhone('Fixture'),a=store.createAlbum(p,'A',false),b=store.createAlbum(p,'B',false);
  const first=store.savePhoto(a,f.image,info);
  assert.equal(store.usage().usedBytes,quota);
  assert.equal(store.savePhoto(a,f.image,info).duplicate,true);
  store.savePhoto(b,f.image,info,{confirmedSha:info.sha});
  assert.equal(store.usage().usedBytes,quota);
  assert.throws(()=>store.savePhoto(a,f.image2,other),StorageFull);
  free=0n;
  assert.equal(store.savePhoto(a,f.image,info).id,first.id);
  assert.deepEqual(Buffer.from(store.media(a,first.id,'original').bytes),f.image);
});
test('private online backup validates originals and restores independent data without sessions',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const root=mkdtempSync(join(tmpdir(),'pu-backup-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const p=f.store.createPhone('Fixture'),a=f.store.createAlbum(p,'A',false);
  const info=await inspectImage(f.image),first=f.store.savePhoto(a,f.image,info,{storyDate:'2024-02-29'});
  await f.login(AUTHOR);
  const result=await createBackup(f.dir,root);
  assert.equal(result.blobs,1);assert.equal(result.photos,1);
  assert.equal(statSync(result.file).mode&0o777,0o600);
  assert.deepEqual(verifyArchive(result.file),{blobs:1,bytes:result.bytes,photos:1});
  const restored=openStore(dirname(result.file));
  try{
    assert.deepEqual(Buffer.from(restored.media(a,first.id,'original').bytes),f.image);
    assert.equal(restored.photos(a,Number.MAX_SAFE_INTEGER)[0].story_date,'2024-02-29');
  }finally{restored.close();}
  const raw=new DatabaseSync(result.file,{readOnly:true});
  try{assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);}finally{raw.close();}
});
