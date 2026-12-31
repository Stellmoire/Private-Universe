import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';

test('chronicle derives grouped story activity with ACL and dated navigation',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const p=f.store.createPhone('Fixture One'),q=f.store.createPhone('Fixture Two'),z=f.store.createPhone('Fixture Other');
  const c=f.store.createConversation([p,q],'direct',null,false).id;
  const h=f.store.createConversation([p,q],'group','Restricted fixture',true).id;
  const x=f.store.createAlbum(p,'Shared fixture',false),y=f.store.createAlbum(p,'Restricted album',true);
  f.store.addMessage(p,c,p,'Fixture one','2026-01-01T10:00');
  f.store.addMessage(p,c,q,'Fixture two','2026-01-01T10:01');
  const future=f.store.addMessage(p,c,p,'Fixture future','2026-01-03T11:00');
  f.store.addMessage(p,h,p,'Fixture private','2026-01-01T11:00');
  const info=await inspectImage(f.image),other=await inspectImage(f.image2);
  const dated=f.store.savePhoto(x,f.image,info,{storyDate:'2026-01-01'}).id;
  const undated=f.store.savePhoto(x,f.image2,other).id;
  const secret=f.store.savePhoto(y,f.image,info,{storyDate:'2026-01-01',confirmedSha:info.sha}).id;
  const base='/api/phones/'+p+'/chronicle';
  const get=async(path=base,cookie=r)=>{const res=await f.request(path,{cookie});assert.equal(res.status,200);return res.json();};
  assert.equal((await f.request(base)).status,401);
  assert.equal((await f.request(base+'?storyDate=2026-02-30',{cookie:r})).status,400);
  assert.equal((await f.request(base+'?type=bad',{cookie:r})).status,400);
  const all=await get();
  assert.equal(all.items.length,4);assert.equal(all.items.at(-1).day,null);
  assert.ok(all.items.every(e=>!e.restricted));
  const history=await get(base+'?storyDate=2026-01-01');
  assert.equal(history.items.length,2);
  const chat=history.items.find(e=>e.type==='tact');
  assert.equal(chat.count,2);assert.equal(chat.sent,1);assert.equal(chat.title,'Fixture Two');
  const frames=(await get(base+'?type=frames')).items;
  assert.equal(frames.length,2);
  assert.deepEqual(frames.map(e=>[e.day,e.previewId]),[['2026-01-01',dated],[null,undated]]);
  assert.ok(all.items.filter(e=>e.type!=='frames').every(e=>!Object.hasOwn(e,'previewId')));
  const authorized=(await get(base+'?type=frames',a)).items;
  assert.equal(authorized.find(e=>e.target===y).previewId,secret);
  assert.ok(!frames.some(e=>e.previewId===secret));
  assert.deepEqual((await get(base+'?month=2026-01')).days,[
    {day:'2026-01-01',groups:2,messages:2,media:1,posts:0},
    {day:'2026-01-03',groups:1,messages:1,media:0,posts:0}
  ]);
  assert.deepEqual((await get(base+'?month=2026-01&storyDate=2026-01-01')).days,[
    {day:'2026-01-01',groups:2,messages:2,media:1,posts:0}
  ]);
  assert.deepEqual((await get(base+'?month=2026-01',a)).days[0],{day:'2026-01-01',groups:4,messages:3,media:2,posts:0});
  assert.deepEqual((await get(base+'?month=2026-02')).days,[]);
  assert.equal((await get(base+'?storyDate=2026-01-03&exact=1')).items.length,1);
  assert.equal((await get(base+'?storyDate=2026-01-02&exact=1')).items.length,0);
  for(const query of ['month=2026-13','month=2026-01&offset=2','exact=1','exact=0','month=2026-01&exact=1&storyDate=2026-01-01'])
    assert.equal((await f.request(base+'?'+query,{cookie:r})).status,400);

  assert.equal((await get(base,a)).items.filter(e=>e.restricted).length,2);
  assert.equal((await get('/api/phones/'+z+'/chronicle')).items.length,0);
  const msg='/api/phones/'+p+'/conversations/'+c+'/messages?storyDate=2026-01-01';
  assert.equal((await get(msg)).items.length,2);
  assert.equal((await f.request(msg+'&before='+future,{cookie:r})).status,404);
  assert.equal((await f.request('/api/phones/'+p+'/photo-batch',{cookie:a,method:'POST',value:{ids:[dated],operation:'trash'}})).status,200);
  assert.equal((await get(base+'?storyDate=2026-01-01')).items.length,1);
  assert.equal((await get('/api/phones/'+q+'/chronicle?storyDate=2026-01-01')).items[0].sent,1);
  for(let i=1;i<=45;i++)f.store.addMessage(p,c,p,'Fixture page','2025-'+String(1+Math.floor(i/28)).padStart(2,'0')+'-'+String(1+i%28).padStart(2,'0')+'T10:00');
  const page=await get(base+'?type=tact');assert.equal(page.items.length,40);assert.equal(page.next,40);
  const more=await get(base+'?type=tact&offset=40');assert.equal(more.items.length,7);assert.equal(more.next,null);
});
