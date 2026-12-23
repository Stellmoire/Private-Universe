import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,AUTHOR,READER,READER2} from './fixtures.mjs';

test('private non-canon Tact conversations use stable guest contacts and never mutate canon',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie,r2=(await f.login(READER2)).cookie;
  const hero=f.store.createPhone('Fixture Hero'),other=f.store.createPhone('Fixture Other');
  f.store.saveDossier(hero,null,{fullName:'Private canon fixture'},false);
  const c=f.store.createConversation([hero,other],'direct',null,true);
  f.store.addMessage(hero,c.id,hero,'Canonical private message','2026-01-01T10:00');
  const ph='/api/personal/phones',dir='/api/personal/canon-directory';
  const post=(path,value,cookie=r,extra={})=>f.request(path,{cookie,method:'POST',value,...extra});
  const get=async(path,cookie=r)=>{const res=await f.request(path,{cookie});assert.equal(res.status,200);return res.json();};
  assert.equal((await f.request(dir)).status,401);
  assert.deepEqual((await get(dir)).items,[{id:hero,name:'Fixture Hero'},{id:other,name:'Fixture Other'}]);
  const own=(await (await post(ph,{name:'Fixture Self',kind:'self'})).json()).id;
  const oc=(await (await post(ph,{name:'Fixture Original',kind:'character'})).json()).id;
  const route=ph+'/'+own+'/canon-chat';
  assert.equal((await post('/api/phones/'+hero+'/canon-chat',{canonicalId:other})).status,403);
  assert.equal((await post(route,{canonicalId:99999})).status,404);
  assert.equal((await post(route,{canonicalId:'1'})).status,400);
  assert.equal((await post(route,{canonicalId:hero},r2)).status,404);
  assert.equal((await post(route,{canonicalId:hero},r,{originOverride:'https://invalid.example'})).status,403);
  let response=await post(route,{canonicalId:hero});assert.equal(response.status,201);
  const chat=await response.json();assert.equal(chat.nonCanon,true);assert.equal(chat.restricted,true);
  const guest=chat.participants.find(p=>p.canonGuest);assert.equal(guest.name,'Fixture Hero');assert.equal(guest.avatar,null);assert.notEqual(guest.id,own);
  response=await post(route,{canonicalId:hero});assert.equal(response.status,200);assert.equal((await response.json()).id,chat.id);
  const second=await post(ph+'/'+oc+'/canon-chat',{canonicalId:hero});assert.equal(second.status,201);const another=await second.json();assert.notEqual(another.id,chat.id);assert.equal(another.participants.find(p=>p.canonGuest).id,guest.id);
  assert.equal((await get(ph)).items.length,2);
  for(const path of ['/appearance','/dossier','/albums','/conversations','/chronicle']){
    assert.equal((await f.request(ph+'/'+guest.id+path,{cookie:r})).status,404);
  }
  assert.equal((await post(ph+'/'+guest.id+'/name',{name:'Attempted guest edit'})).status,404);
  assert.equal((await post(ph+'/'+own+'/conversations',{kind:'direct',participants:[own,guest.id],restricted:false})).status,404);
  const msg=ph+'/'+own+'/conversations/'+chat.id+'/messages';
  assert.equal((await get(msg)).items.length,0);
  assert.equal((await post(msg,{senderId:own,body:'My fictional message',storyAt:'2026-02-01T10:00'})).status,201);
  assert.equal((await post(msg,{senderId:guest.id,body:'Manually authored reply',storyAt:'2026-02-01T10:01'})).status,201);
  assert.deepEqual((await get(msg)).items.map(m=>m.body),['My fictional message','Manually authored reply']);
  assert.equal((await get(ph+'/'+oc+'/conversations/'+another.id+'/messages')).items.length,0);
  assert.equal((await f.request(msg,{cookie:r2})).status,404);
  assert.equal((await f.request(msg,{cookie:a})).status,404);
  assert.deepEqual((await get('/api/phones/'+hero+'/conversations/'+c.id+'/messages',a)).items.map(m=>m.body),['Canonical private message']);
  assert.deepEqual((await get(ph+'/'+own+'/chronicle')).items.map(e=>e.count),[2]);
  assert.equal((await get('/api/phones')).items.length,2);
  f.revokeReader();assert.equal((await f.request(msg,{cookie:r})).status,401);
});
