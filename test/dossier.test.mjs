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
