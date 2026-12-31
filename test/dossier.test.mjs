import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('dossier: independent author editing, publication and date boundaries',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const one=f.store.createPhone('Fixture One'),two=f.store.createPhone('Fixture Two');
  const url='/api/phones/'+one+'/dossier';
  const get=(path=url,cookie=a)=>f.request(path,{cookie});
  const save=(value,path=url,cookie=a)=>f.request(path,{method:'POST',cookie,value});
  const result=async(path=url,cookie=a)=>(await get(path,cookie)).json();
  assert.equal((await f.request(url)).status,401);
  assert.equal((await result()).dossier,null);
  assert.equal((await save({fields:{age:'23'},published:false},url,r)).status,403);
  assert.equal((await save({fields:{age:'23',unknown:'no'},published:false})).status,400);
  assert.equal((await save({fields:{age:23},published:false})).status,400);
  assert.equal((await save({fields:{age:'a'.repeat(41)},published:false})).status,400);
  assert.equal((await save({fields:{age:'23'},published:'yes'})).status,400);
  assert.equal((await save({fields:{age:'23'},published:false},url+'?storyDate=2026-02-30')).status,400);
  assert.equal((await save({fields:{age:' 23 ',biography:'Fixture biography'},published:false})).status,200);
  assert.equal((await result()).dossier.fields.age,'23');
  assert.equal((await result(url,r)).dossier,null);
  assert.equal((await save({fields:{age:'23'},published:true})).status,200);
  assert.deepEqual((await result(url,r)).dossier.fields,{age:'23'});
  assert.equal((await result('/api/phones/'+two+'/dossier')).dossier,null);
  assert.equal((await result(url+'?storyDate=2026-01-01',r)).dossier,null);
  assert.equal((await save({fields:{age:'20'},published:true},url+'?storyDate=2026-02-01')).status,200);
  assert.equal((await save({fields:{age:'21',relationships:'Fixture restricted'},published:false},url+'?storyDate=2026-03-01')).status,200);
  assert.equal((await result(url+'?storyDate=2026-01-31',r)).dossier,null);
  assert.equal((await result(url+'?storyDate=2026-02-28',r)).dossier.fields.age,'20');
  assert.equal((await result(url+'?storyDate=2026-03-01',r)).dossier,null);
  assert.equal((await result(url+'?storyDate=2026-04-01')).dossier.fields.age,'21');
  assert.equal((await result(url,r)).dossier.fields.age,'23');
  assert.equal((await get('/api/phones/999999/dossier')).status,404);
  assert.equal((await save({fields:{age:'23'},published:true},'/api/phones/999999/dossier')).status,404);
  f.revokeReader();assert.equal((await get(url,r)).status,401);
});

test('dossier citations: validated, version-local, and publication-scoped',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const one=f.store.createPhone('Fixture Sources'),url='/api/phones/'+one+'/dossier';
  const save=(fields,published=true,path=url,cookie=a)=>f.request(path,{method:'POST',cookie,value:{fields,published}});
  const get=async(path=url,cookie=r)=>(await f.request(path,{cookie})).json();
  const sources='1 | Example source | https://example.com/record | 2026 · primary record';
  const fields={age:'23[^1]',biography:'Fixture biography.[^1]',sources};
  assert.equal((await save(fields,false)).status,200);
  assert.equal((await get()).dossier,null);
  assert.deepEqual((await get(url,a)).dossier.fields,fields);
  for(const bad of [
    {...fields,sources:'1 | Source | javascript:alert(1) | note'},
    {...fields,sources:'1 | Source | https://user:pass@example.com | note'},
    {...fields,sources:sources+'\n'+sources},
    {...fields,age:'23[^2]'},
    {...fields,age:'23[^01]'},
    {...fields,age:'23[^1'},
    {age:'23[^1]'},
    {...fields,sources:'1 | Source | http://example.com | note'},
  ])assert.equal((await save(bad)).status,400);
  assert.equal((await save(fields,true,url,r)).status,403);
  assert.equal((await save(fields)).status,200);
  assert.deepEqual((await get()).dossier.fields,fields);
  const dated=url+'?storyDate=2026-03-01';
  assert.equal((await save({age:'22'},true,dated)).status,200);
  assert.deepEqual((await get(dated)).dossier.fields,{age:'22'});
  assert.deepEqual((await get()).dossier.fields,fields);
});

test('dossier psychology: optional version-local explanation, provenance and citations',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const one=f.store.createPhone('Fixture Psychology'),url='/api/phones/'+one+'/dossier';
  const save=(fields,published=true,path=url,cookie=a)=>f.request(path,{method:'POST',cookie,value:{fields,published}});
  const get=async(path=url,cookie=r)=>(await f.request(path,{cookie})).json();
  const fields={mbti:'INTJ',mbtiExplanation:'Fixture reasoning.[^1]',mbtiProvenance:'interpretation',sources:'1 | Fixture | https://example.com/record | Primary record'};
  assert.equal((await save(fields,false)).status,200);
  assert.equal((await get()).dossier,null);
  assert.deepEqual((await get(url,a)).dossier.fields,fields);
  for(const bad of [{...fields,mbti:''},{...fields,mbtiProvenance:'unknown'},{...fields,mbtiExplanation:''},{...fields,mbtiExplanation:'x'.repeat(501)},{...fields,mbtiExplanation:'Fixture[^2]'}]){
    const response=await save(bad);assert.equal(response.status,400);assert.match((await response.json()).error,/^dossier_/);
    assert.deepEqual((await get(url,a)).dossier.fields,fields);
  }
  assert.equal((await save(fields,true,url,r)).status,403);
  assert.equal((await save(fields)).status,200);
  assert.deepEqual((await get()).dossier.fields,fields);
  const dated=url+'?storyDate=2026-03-01';
  assert.equal((await save({mbti:'ENFP'},true,dated)).status,200);
  assert.deepEqual((await get(dated)).dossier.fields,{mbti:'ENFP'});
  assert.deepEqual((await get()).dossier.fields,fields);
  assert.equal((await save({mbti:'INTJ',mbtiExplanation:'',mbtiProvenance:''})).status,200);
  assert.deepEqual((await get()).dossier.fields,{mbti:'INTJ'});
});

test('dossier relationships: stable optional bindings are version and workspace scoped',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const source=f.store.createPhone('Fixture source'),target=f.store.createPhone('Fixture target');
  const url='/api/phones/'+source+'/dossier';
  const heading='Fixture full name — Fixture status.';
  const relationships=heading+'\nFixture prose.';
  const links=JSON.stringify([[heading,target]]);
  const save=(fields,published=true,path=url,cookie=a)=>f.request(path,{method:'POST',cookie,value:{fields,published}});
  const get=async(path=url,cookie=r)=>(await f.request(path,{cookie})).json();
  const fields={relationships,relationshipLinks:links};
  assert.equal((await save(fields,false)).status,200);
  assert.equal((await get()).dossier,null);
  assert.deepEqual((await get(url,a)).dossier.fields,fields);
  for(const invalid of ['broken',JSON.stringify([[heading,source]]),JSON.stringify([[heading,999999]]),JSON.stringify([['Wrong heading — Status.',target]]),JSON.stringify([[heading,target],[heading,null]]),JSON.stringify([[heading,String(target)]])]){
    assert.equal((await save({...fields,relationshipLinks:invalid})).status,400);
  }
  assert.equal((await save({...fields,relationships:heading+'\n\n'+heading})).status,400);
  assert.equal((await save(fields,true,url,r)).status,403);
  assert.equal((await save(fields)).status,200);
  assert.deepEqual((await get()).dossier.fields,fields);
  const dated=url+'?storyDate=2026-03-01';
  assert.equal((await save({relationships,relationshipLinks:JSON.stringify([[heading,null]])},true,dated)).status,200);
  assert.equal(JSON.parse((await get(dated)).dossier.fields.relationshipLinks)[0][1],null);
  assert.deepEqual((await get()).dossier.fields,fields);
  // A stale unavailable binding must never expose an ID or fall back to another name.
  f.store.saveDossier(source,null,{relationships,relationshipLinks:JSON.stringify([[heading,999999]])},true);
  assert.deepEqual(JSON.parse((await get()).dossier.fields.relationshipLinks),[[heading,null]]);
  const personal='/api/personal/phones';
  const own=await f.request(personal,{method:'POST',cookie:r,value:{name:'Fixture own',kind:'character'}});
  assert.equal(own.status,201);
  const {id:ownId}=await own.json();
  assert.equal((await save({relationships,relationshipLinks:JSON.stringify([[heading,999999]])},true,personal+'/'+ownId+'/dossier',r)).status,400);
});

test('bilingual dossier: paired CAS, field staleness, preserved source links and publication',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const id=f.store.createPhone('Neutral bilingual fixture'),target=f.store.createPhone('Neutral relationship fixture');
  const path='/api/phones/'+id+'/dossier';
  const read=async(locale='ru',cookie=a,date='')=>(await f.request(path+'?locale='+locale+date,{cookie})).json();
  const save=(value,cookie=a,date='')=>f.request(path+'?locale=ru'+date,{method:'POST',cookie,value});
  const fields={age:'23',biography:'Нейтральное описание.[^1]',mbti:'INTJ',mbtiExplanation:'Пример.[^1]',mbtiProvenance:'interpretation',sources:'1 | Источник | https://example.com/record | Документ',relationships:'Персонаж — Друг.\nПример.',relationshipLinks:JSON.stringify([['Персонаж — Друг.',target]])};
  const translation={...fields,biography:'Neutral description.[^1]',mbtiExplanation:'Example.[^1]',sources:'1 | Source | https://example.com/record | Document',relationships:'Character — Friend.\nExample.',relationshipLinks:JSON.stringify([['Character — Friend.',target]])};
  const pair={fields,published:false,translation,expectedSource:null};
  assert.equal((await read()).sourceRevision,null);
  assert.equal((await save(pair,r)).status,403);
  for(const bad of [{...translation,age:''},{...translation,mbtiProvenance:'author'},{...translation,biography:'Missing citation'},{...translation,sources:'1 | Source | https://example.com/other | Document'},{...translation,relationshipLinks:JSON.stringify([['Character — Friend.',null]])}])
    assert.equal((await save({...pair,translation:bad})).status,400);
  assert.equal((await read()).dossier,null);
  assert.equal((await save(pair)).status,200);
  let current=await read();
  assert.equal(current.translationStatus,'current');
  assert.deepEqual(current.dossier.fields,fields);
  assert.deepEqual((await read('en')).dossier.fields,translation);
  assert.equal((await read('en',r)).translationStatus,'unavailable');
  const translationOnly={...pair,expectedSource:current.sourceRevision,translationOnly:true};
  assert.equal((await save(translationOnly,r)).status,403);
  assert.equal((await save({...translationOnly,published:true})).status,409);
  assert.equal((await save({...translationOnly,fields:{...fields,age:'24'},translation:{...translation,age:'24'}})).status,409);
  assert.equal((await save({...translationOnly,translationOnly:false})).status,400);
  assert.equal((await save(translationOnly,a,'&storyDate=2026-03-01')).status,409);
  assert.equal((await save({...translationOnly,translation:{...translation,biography:'Updated English description.[^1]'}})).status,200);
  assert.deepEqual((await read()).dossier.fields,fields);
  assert.equal((await read()).sourceRevision,current.sourceRevision);
  assert.equal((await read()).dossier.published,false);
  assert.equal((await read('en')).dossier.fields.biography,'Updated English description.[^1]');

  assert.equal((await save({...pair,expectedSource:current.sourceRevision,published:true})).status,200);
  const published=await read('en',r);
  assert.deepEqual(published.dossier.fields,translation);
  assert.equal(Object.hasOwn(published,'sourceRevision'),false);
  assert.equal(Object.hasOwn(published,'staleFields'),false);
  current=await read();
  const changed={...fields,age:'24'};
  assert.equal((await save({fields:changed,published:true})).status,200);
  assert.equal((await save({...pair,expectedSource:current.sourceRevision,published:true})).status,409);
  const stale=await read('en');
  assert.equal(stale.dossier,null);assert.equal(stale.translationStatus,'stale');assert.deepEqual(stale.staleFields,['age']);
  assert.equal((await read('en',r)).dossier,null);
  assert.deepEqual((await read()).dossier.fields,changed);
  const revision=(await read()).sourceRevision;
  assert.equal((await save({fields:changed,published:true,translation:{...translation,age:'24'},expectedSource:revision})).status,200);
  assert.equal((await read('en',r)).dossier.fields.age,'24');
  const date='&storyDate=2026-03-01';
  assert.equal((await save({...pair,published:true},a,date)).status,200);
  assert.equal((await read('en',r,'&storyDate=2026-03-02')).dossier.fields.age,'23');
  assert.equal((await read('en',r)).dossier.fields.age,'24');
  assert.equal((await read('en',r,'&storyDate=2026-02-28')).dossier,null);
  const own=await f.request('/api/personal/phones',{method:'POST',cookie:r,value:{name:'Private neutral fixture',kind:'character'}});
  assert.equal(own.status,201);
  const personal='/api/personal/phones/'+(await own.json()).id+'/dossier?locale=en';
  const privateRead=await (await f.request(personal,{cookie:r})).json();
  assert.equal(privateRead.dossier,null);
  assert.equal((await f.request(path+'?locale=invalid',{cookie:a})).status,400);
});

test('editorial dossier media: current image ACL, own phone, published version and translation structure',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const {inspectImage}=await import('../server/store.mjs');
  const id=f.store.createPhone('Editorial fixture'),other=f.store.createPhone('Other fixture');
  const open=f.store.createAlbum(id,'Public fixture',false),closed=f.store.createAlbum(id,'Private fixture',true),foreign=f.store.createAlbum(other,'Foreign fixture',false);
  const info=await inspectImage(f.image);
  const pub=f.store.savePhoto(open,f.image,info).id,priv=f.store.savePhoto(closed,f.image,info,{confirmedSha:info.sha}).id,external=f.store.savePhoto(foreign,f.image,info,{confirmedSha:info.sha}).id;
  assert.ok(pub&&priv&&external);
  const path='/api/phones/'+id+'/dossier';
  const save=(fields,published=true,cookie=a)=>f.request(path,{method:'POST',cookie,value:{fields,published}});
  const read=async(cookie=r,suffix='')=>(await f.request(path+suffix,{cookie})).json();
  const fields={biography:'## Fixture section\n\n2026-03-01 — Fixture event\nNeutral text.\n\n[[photo:'+pub+']]\nPublic caption\n\n[[photo:'+priv+']]\nPrivate caption',relationships:'## Fixture group\n\nFixture person — Fixture role\n[[portrait:'+pub+']]\nNeutral relationship.'};
  for(const bad of [{...fields,biography:'[[photo:'+external+']]'}, {...fields,relationships:'Fixture person — Fixture role\n[[portrait:'+external+']]'}, {...fields,biography:'Ordinary line\n[[photo:'+pub+']]'}, {...fields,relationships:'[[portrait:'+pub+']]'}, {...fields,biography:'[[photo:999999]]'}])assert.equal((await save(bad)).status,400);
  assert.equal((await save(fields,false)).status,200);
  assert.equal((await read()).dossier,null);
  assert.deepEqual((await read(a)).dossier.fields,fields);
  assert.equal((await save(fields,true,r)).status,403);
  assert.equal((await save(fields)).status,200);
  let reader=await read();
  assert.deepEqual(reader.dossierMedia,[{id:pub,album_id:open}]);
  assert.ok(!reader.dossier.fields.biography.includes('[[photo:'+priv+']]'));
  assert.ok(!reader.dossier.fields.biography.includes('Private caption'));
  assert.ok(reader.dossier.fields.biography.includes('Public caption'));
  assert.equal((await f.request('/api/albums/'+closed+'/photos/'+priv+'/thumbnail',{cookie:r})).status,404);
  const original=await read(a,'?locale=ru');
  const translation={...fields,biography:fields.biography.replace('Fixture section','Translated section').replace('Fixture event','Translated event'),relationships:fields.relationships.replace('Fixture group','Translated group')};
  const paired=translation=>f.request(path,{method:'POST',cookie:a,value:{fields,published:true,translation,expectedSource:original.sourceRevision,translationOnly:true}});
  assert.equal((await paired({...translation,biography:translation.biography.replace('2026-03-01','2026-03-02')})).status,400);
  assert.equal((await paired({...translation,relationships:translation.relationships.replace('[[portrait:'+pub+']]','[[portrait:'+priv+']]')})).status,400);
  assert.equal((await paired(translation)).status,200);
  assert.equal((await read(r,'?locale=en')).translationStatus,'current');
  assert.equal(f.store.updateAlbum(open,{restricted:true}),'ok');
  reader=await read();
  assert.deepEqual(reader.dossierMedia,[]);
  assert.ok(!reader.dossier.fields.biography.includes('[[photo:'));
  assert.ok(!reader.dossier.fields.relationships.includes('[[portrait:'));
  assert.deepEqual((await read(a)).dossier.fields,fields);
});
