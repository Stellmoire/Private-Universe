import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {inspectImage,openStore} from '../server/store.mjs';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('dated appearance is device-local, non-future and role-filtered',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const author=(await f.login(AUTHOR)).cookie,reader=(await f.login(READER)).cookie;
  const first=f.store.createPhone('Fixture A'),second=f.store.createPhone('Fixture B');
  const shared=f.store.createAlbum(first,'Shared',false),restricted=f.store.createAlbum(first,'Restricted',true);
  const old=f.store.savePhoto(shared,f.image,await inspectImage(f.image)).id;
  const newer=f.store.savePhoto(restricted,f.image2,await inspectImage(f.image2)).id;
  const path='/api/phones/'+first+'/appearance';
  const set=(photoId,appearanceDate,cookie=author,kind='lockscreen',device=first)=>f.request('/api/phones/'+device+'/appearance',{method:'POST',cookie,value:{kind,photoId,appearanceDate}});
  const get=async(date,cookie=author)=>{const r=await f.request(path+(date?'?appearanceDate='+date:''),{cookie});assert.equal(r.status,200);return r.json();};
  assert.equal((await set(newer,null)).status,200);
  assert.equal((await get(null)).lockscreen.id,newer);
  assert.equal((await get('2024-01-01')).lockscreen,null);
  assert.equal((await set(old,'2024-01-02')).status,200);
  assert.equal((await set(newer,'2024-02-01')).status,200);
  assert.equal((await get('2024-01-02')).lockscreen.id,old);
  assert.equal((await get('2024-01-31')).lockscreen.id,old);
  assert.equal((await get('2024-02-01')).lockscreen.id,newer);
  assert.equal((await get('2024-02-01',reader)).lockscreen,null);
  assert.equal((await get('2024-01-31',reader)).lockscreen.id,old);
  assert.equal((await set(old,'2024-01-02',author,'wallpaper')).status,200);
  assert.equal((await set(newer,'2024-02-01',author,'avatar')).status,200);
  assert.equal((await get('2024-02-01')).wallpaper.id,old);
  assert.equal((await get('2024-02-01')).avatar.id,newer);
  assert.equal((await get('2024-01-31')).avatar,null);
  assert.equal((await get('2024-02-01',reader)).avatar,null);
  assert.equal((await set(old,'2024-02-01',reader)).status,403);
  assert.equal((await set(old,'2024-02-01',author,'wallpaper',second)).status,404);
  assert.equal((await set(old,'2024-02-30')).status,400);
  assert.equal((await f.request('/api/phones?appearanceDate=2024-02-30',{cookie:author})).status,400);
  const list=await (await f.request('/api/phones?appearanceDate=2024-01-31',{cookie:author})).json();
  assert.equal(list.items.find(x=>x.id===first).lockscreen.id,old);
  assert.equal(list.items.find(x=>x.id===second).lockscreen,null);
  assert.equal((await set(null,'2024-03-01')).status,200);
  assert.equal((await get('2024-03-02')).lockscreen,null);
  assert.equal((await get(null)).lockscreen.id,newer);
  assert.equal(f.store.deletePhoto(restricted,newer),true);
  assert.equal((await get('2024-02-10')).lockscreen,null);
  assert.equal((await get('2024-01-31')).lockscreen.id,old);
});

test('additive migration retains undated appearance without backdating it',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'pu-appearance-migration-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const f=await makeFixture();t.after(()=>f.close());
  let store=openStore(dir);
  const device=store.createPhone('Fixture');
  const album=store.createAlbum(device,'Shared',false);
  const photo=store.savePhoto(album,f.image,await inspectImage(f.image)).id;
  assert.equal(store.setAppearance(device,'wallpaper',photo),true);
  store.close();
  const legacy=new DatabaseSync(join(dir,'archive.sqlite'));
  legacy.exec('DROP TABLE phone_appearance_versions');
  legacy.close();
  store=openStore(dir);
  try{
    assert.equal(store.phoneAppearance(device,'author').wallpaper.id,photo);
    assert.equal(store.phoneAppearance(device,'author','2024-01-01').wallpaper,null);
    assert.equal(store.setAppearance(device,'wallpaper',photo,'2024-01-01'),true);
    assert.equal(store.phoneAppearance(device,'author','2024-01-01').wallpaper.id,photo);
  }finally{store.close();}
});

test('theme versions use same phone ID and do not leak across dates or phones',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const author=(await f.login(AUTHOR)).cookie,reader=(await f.login(READER)).cookie;
  const first=f.store.createPhone('Fixture A'),second=f.store.createPhone('Fixture B');
  const path='/api/phones/'+first+'/appearance';
  const set=(theme,appearanceDate,cookie=author)=>f.request(path,{method:'POST',cookie,value:{kind:'theme',theme,appearanceDate}});
  const get=async(date)=>{const r=await f.request(path+(date?'?appearanceDate='+date:''),{cookie:reader});assert.equal(r.status,200);return r.json();};
  assert.equal((await set('champagne',null)).status,200);
  assert.equal((await get(null)).theme,'champagne');
  assert.equal((await get('2024-01-01')).theme,'graphite');
  assert.equal((await set('champagne','2024-02-01')).status,200);
  assert.equal((await set('graphite','2024-03-01')).status,200);
  assert.equal((await get('2024-02-29')).theme,'champagne');
  assert.equal((await get('2024-03-01')).theme,'graphite');
  assert.equal((await get('2024-02-29')).id,first);
  assert.equal(f.store.phoneAppearance(second,'author','2024-02-29').theme,'graphite');
  assert.equal((await set('invalid','2024-02-01')).status,400);
  assert.equal((await set('champagne','2024-02-30')).status,400);
  assert.equal((await set('champagne','2024-02-01',reader)).status,403);
});

test('five themes, explicit timeless profile and historical overrides',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const author=(await f.login(AUTHOR)).cookie,reader=(await f.login(READER)).cookie;
  const id=f.store.createPhone('Fixture profile'),other=f.store.createPhone('Fixture other');
  const path='/api/phones/'+id+'/appearance';
  const set=(kind,theme,appearanceDate=null,cookie=author)=>f.request(path,{method:'POST',cookie,value:{kind,theme,appearanceDate}});
  const get=async date=>(await f.request(path+(date?'?appearanceDate='+date:''),{cookie:reader})).json();
  assert.equal((await set('baseTheme','velvet')).status,200);
  assert.equal((await get(null)).theme,'velvet');
  assert.equal((await get('2024-01-01')).theme,'velvet');
  assert.equal((await set('theme','gunmetal','2024-02-01')).status,200);
  assert.equal((await set('theme','champagne','2024-03-01')).status,200);
  assert.equal((await set('theme','graphite','2024-04-01')).status,200);
  assert.equal((await set('theme','walnut','2024-05-01')).status,200);
  for(const [date,theme] of [['2024-01-31','velvet'],['2024-02-01','gunmetal'],['2024-03-01','champagne'],['2024-04-01','graphite'],['2024-05-01','walnut']]){
    const p=await get(date);assert.equal(p.id,id);assert.equal(p.theme,theme);assert.equal(p.baseTheme,'velvet');assert.equal(p.lockscreen,null);
  }
  assert.equal(f.store.phoneAppearance(other,'reader','2024-02-01').theme,'graphite');
  assert.equal((await set('baseTheme','gunmetal',null,reader)).status,403);
  assert.equal((await set('theme','velvet',null,reader)).status,403);
  assert.equal((await set('baseTheme','walnut')).status,200);
  assert.equal((await get(null)).theme,'walnut');
  assert.equal((await get('2024-01-01')).theme,'walnut');
  assert.equal((await set('baseTheme','invalid')).status,400);
  assert.equal((await set('theme','invalid')).status,400);
});
test('legacy two-theme CHECK migration preserves historical rows',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'pu-theme-migration-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let store=openStore(dir);const id=store.createPhone('Fixture legacy');
  assert.equal(store.setTheme(id,'champagne','2024-01-01'),true);
  store.close();
  const old=new DatabaseSync(join(dir,'archive.sqlite'));
  old.exec("ALTER TABLE phone_theme_versions RENAME TO temp_theme; CREATE TABLE phone_theme_versions(phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,effective_date TEXT NOT NULL,theme TEXT NOT NULL CHECK(theme IN('graphite','champagne')),PRIMARY KEY(phone_id,effective_date)); INSERT INTO phone_theme_versions SELECT * FROM temp_theme; DROP TABLE temp_theme; ALTER TABLE phones DROP COLUMN base_theme;");
  old.close();
  store=openStore(dir);
  try{
    assert.equal(store.phoneAppearance(id,'author','2024-01-01').theme,'champagne');
    assert.equal(store.setTheme(id,'velvet','2024-02-01'),true);
    assert.equal(store.setTheme(id,'gunmetal','2024-03-01'),true);
    assert.equal(store.setTheme(id,'walnut','2024-04-01'),true);
  }finally{store.close();}
  store=openStore(dir);
  try{assert.equal(store.phoneAppearance(id,'author','2024-01-01').theme,'champagne');assert.equal(store.phoneAppearance(id,'author','2024-02-01').theme,'velvet');assert.equal(store.phoneAppearance(id,'author','2024-03-01').theme,'gunmetal');assert.equal(store.phoneAppearance(id,'author','2024-04-01').theme,'walnut');}finally{store.close();}
});
