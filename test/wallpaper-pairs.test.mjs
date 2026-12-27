import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER,READER2} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';
import {wallpaperPairPolicy} from '../server/wallpaper-pairs.mjs';

test('wallpaper pair configuration is opt-in and strictly validated',()=>{
  assert.equal(wallpaperPairPolicy()(1),null);
  assert.deepEqual(wallpaperPairPolicy('{"1":{"before":null,"after":"2024-02-01","style":"heart"}}')(1),{before:null,after:'2024-02-01',style:'heart'});
  for(const raw of ['[]','null','{"1":{"before":null,"after":null,"style":"heart"}}','{"01":{"before":null,"after":"2024-02-01","style":"heart"}}','{"1":{"before":"2024-03-01","after":"2024-02-01","style":"heart"}}','{"1":{"before":null,"after":"2024-02-30","style":"heart"}}','{"1":{"before":null,"after":"2024-02-01","style":"unknown"}}','{"1":{"before":null,"after":"2024-02-01","style":"heart","extra":true}}'])assert.throws(()=>wallpaperPairPolicy(raw),/Invalid VELOUR_WALLPAPER_PAIRS/);
});

test('optional wallpaper pairs preserve canonical date, avatar, role and phone boundaries',async t=>{
  const policy=wallpaperPairPolicy('{"1":{"before":null,"after":"2024-02-01","style":"heart"},"2":{"before":null,"after":"2024-02-01","style":"broken"}}');
  const f=await makeFixture({wallpaperPairFor:policy});t.after(()=>f.close());
  const author=(await f.login(AUTHOR)).cookie,reader=(await f.login(READER)).cookie;
  const first=f.store.createPhone('Fixture A'),second=f.store.createPhone('Fixture B'),third=f.store.createPhone('Fixture C');
  assert.equal(first,1);assert.equal(second,2);
  const shared=f.store.createAlbum(first,'Shared',false),restricted=f.store.createAlbum(first,'Restricted',true);
  const old=f.store.savePhoto(shared,f.image,await inspectImage(f.image)).id;
  const newer=f.store.savePhoto(shared,f.image2,await inspectImage(f.image2)).id;
  const info=await inspectImage(f.image2);const secret=f.store.savePhoto(restricted,f.image2,info,{confirmedSha:info.sha}).id;assert.ok(secret);
  for(const kind of ['lockscreen','wallpaper']){assert.equal(f.store.setAppearance(first,kind,old),true);assert.equal(f.store.setAppearance(first,kind,newer,'2024-02-01'),true);}
  f.store.setAppearance(first,'avatar',old);f.store.setAppearance(first,'avatar',newer,'2024-02-01');f.store.setTheme(first,'velvet');f.store.setTheme(first,'champagne','2024-02-01');
  const path='/api/phones/'+first+'/appearance';
  const get=async(id=first,cookie=reader,date=null)=>{const r=await f.request('/api/phones/'+id+'/appearance'+(date?'?appearanceDate='+date:''),{cookie});assert.equal(r.status,200);return r.json();};
  const base=await get();assert.equal(base.theme,'velvet');assert.equal(base.avatar.id,old);assert.equal(base.wallpaper.id,old);assert.equal(base.lockscreen.id,old);
  assert.deepEqual(base.wallpaperPair,{style:'heart',before:{wallpaper:{id:old,album_id:shared},lockscreen:{id:old,album_id:shared}},after:{wallpaper:{id:newer,album_id:shared},lockscreen:{id:newer,album_id:shared}}});
  const dated=await get(first,reader,'2024-02-01');assert.equal(dated.theme,'champagne');assert.equal(dated.avatar.id,newer);assert.equal(dated.wallpaper.id,newer);assert.deepEqual(dated.wallpaperPair,base.wallpaperPair);
  assert.equal((await get(second)).wallpaperPair,undefined);assert.equal((await get(third)).wallpaperPair,undefined);
  assert.equal((await f.request(path)).status,401);
  assert.equal((await f.request(path,{cookie:reader,method:'POST',value:{kind:'wallpaper',photoId:newer}})).status,403);
  const changed=await f.request(path,{cookie:author,method:'POST',value:{kind:'lockscreen',photoId:secret,appearanceDate:'2024-02-01'}});assert.equal(changed.status,200);assert.equal((await changed.json()).wallpaperPair.after.lockscreen.id,secret);
  assert.equal((await get()).wallpaperPair,undefined);assert.equal((await get(first,author)).wallpaperPair.after.lockscreen.id,secret);
  assert.equal((await f.request('/api/albums/'+restricted+'/photos/'+secret+'/screen',{cookie:reader})).status,404);
  f.store.deletePhoto(restricted,secret);assert.equal((await get(first,author)).wallpaperPair,undefined);
  const list=await (await f.request('/api/phones',{cookie:reader})).json();assert.ok(list.items.every(p=>!p.wallpaperPair));
});

test('owner can persist explicit wallpaper pairs without dated versions; no ACL expansion or personal/coauthor writes',async t=>{
  const f=await makeFixture({editablePhonesFor:user=>user===String(READER)?[1]:[]});t.after(()=>f.close());
  const author=(await f.login(AUTHOR)).cookie,reader=(await f.login(READER)).cookie;
  const first=f.store.createPhone('Fixture A'),second=f.store.createPhone('Fixture B');
  const shared=f.store.createAlbum(first,'Shared',false),restricted=f.store.createAlbum(first,'Restricted',true),foreign=f.store.createAlbum(second,'Foreign',false);
  const a=f.store.savePhoto(shared,f.image,await inspectImage(f.image)).id,b=f.store.savePhoto(shared,f.image2,await inspectImage(f.image2)).id;
  const info=await inspectImage(f.image2),secret=f.store.savePhoto(restricted,f.image2,info,{confirmedSha:info.sha}).id,other=f.store.savePhoto(foreign,f.image2,info,{confirmedSha:info.sha}).id;
  for(const kind of ['lockscreen','wallpaper','avatar'])assert.equal(f.store.setAppearance(first,kind,a),true);
  const path='/api/phones/'+first+'/appearance',selection={style:'broken',before:{lockscreen:a,wallpaper:a},after:{lockscreen:b,wallpaper:b}};
  const save=(value,cookie=author,url=path)=>f.request(url,{cookie,method:'POST',value:{kind:'wallpaperPair',selection:value}});
  assert.equal((await save(selection,reader)).status,403);
  const personal=f.store.personalFor(String(AUTHOR));personal.store.createPhone('Personal fixture');
  assert.equal((await save(selection,author,'/api/personal/phones/1/appearance')).status,403);
  assert.equal((await save({...selection,style:'invalid'})).status,400);
  assert.equal((await save({...selection,after:{lockscreen:other,wallpaper:b}})).status,404);
  assert.equal((await save({...selection,after:{...selection.before}})).status,400);
  const saved=await save(selection);assert.equal(saved.status,200);
  const result=await saved.json();assert.deepEqual(result.wallpaperPairSettings,selection);
  assert.equal(result.wallpaperPair.style,'broken');assert.equal(result.wallpaperPair.after.lockscreen.id,b);
  assert.equal(result.wallpaper.id,a);assert.equal(result.lockscreen.id,a);assert.equal(result.avatar.id,a);
  assert.equal(f.store.phoneAppearance(first,'author','2024-01-01').wallpaper,null);
  assert.deepEqual(f.store.wallpaperPairSelection(first,'author').selection,selection);
  const read=await (await f.request(path,{cookie:reader})).json();
  assert.equal(read.wallpaperPairSettings,undefined);
  assert.equal(read.wallpaperPair.after.wallpaper.id,b);
  const restrictedSelection={...selection,after:{lockscreen:secret,wallpaper:b}};
  assert.equal((await save(restrictedSelection)).status,200);
  // A phone-scoped coauthor retains the pre-existing scoped media capability,
  // but cannot change canonical pair settings or receive the owner config.
  const scoped=await (await f.request(path,{cookie:reader})).json();
  const ordinary=(await f.login(READER2)).cookie;
  const ordinaryResult=await (await f.request(path,{cookie:ordinary})).json();
  assert.equal(ordinaryResult.wallpaperPair,undefined);
  assert.equal(ordinaryResult.wallpaperPairSettings,undefined);
  assert.equal((await f.request('/api/albums/'+restricted+'/photos/'+secret+'/screen',{cookie:ordinary})).status,404);
  assert.equal(scoped.wallpaperPairSettings,undefined);
  assert.equal((await save(null,reader)).status,403);
  assert.equal(f.store.wallpaperPairSelection(first,'reader').pair,null);
  assert.equal(f.store.wallpaperPairSelection(first,'author').pair.after.lockscreen.id,secret);
  f.store.deletePhoto(restricted,secret);
  assert.equal((await (await f.request(path,{cookie:author})).json()).wallpaperPair,undefined);
  const disabled=await save(null);assert.equal(disabled.status,200);
  assert.equal((await disabled.json()).wallpaperPairSettings,null);
  assert.equal(f.store.wallpaperPairSelection(first,'author').pair,null);
});
