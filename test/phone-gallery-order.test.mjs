import test from 'node:test';
import assert from 'node:assert/strict';
import {phoneGalleryOrder} from '../server/phone-gallery-order.mjs';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('private canonical ordering validates config and preserves authorized membership and fallback order',()=>{
  const items=[{id:1},{id:2},{id:3},{id:4}];
  assert.deepEqual(phoneGalleryOrder('[3,999,1]')(items).map(p=>p.id),[3,1,2,4]);
  assert.deepEqual(phoneGalleryOrder()(items),items);
  assert.deepEqual(items.map(p=>p.id),[1,2,3,4]);
  for(const raw of ['null','{}','[0]','[-1]','[1,1]','["1"]','[1.2]','[9007199254740992]','['])
    assert.throws(()=>phoneGalleryOrder(raw),/Invalid VELOUR_CANONICAL_PHONE_ORDER/);
});

test('canonical gallery order is shared by author and reader but never applied to personal phones',async t=>{
  const f=await makeFixture({canonicalPhoneOrder:phoneGalleryOrder('[3,1,999]')});
  t.after(()=>f.close());
  const ids=[f.store.createPhone('Fixture A'),f.store.createPhone('Fixture B'),f.store.createPhone('Fixture C'),f.store.createPhone('Fixture D')];
  assert.deepEqual(ids,[1,2,3,4]);
  for(const user of [AUTHOR,READER]){
    const {cookie}=await f.login(user);
    const list=async path=>(await (await f.request(path,{cookie})).json()).items.map(p=>p.id);
    assert.deepEqual(await list('/api/phones'),[3,1,2,4]);
    for(let i=0;i<3;i++){
      const res=await f.request('/api/personal/phones',{cookie,method:'POST',value:{name:'Fixture '+i,kind:i===0?'self':'character'}});
      assert.equal(res.status,201);
    }
    assert.deepEqual(await list('/api/personal/phones'),[1,2,3]);
  }
});
