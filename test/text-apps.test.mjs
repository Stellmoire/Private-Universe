import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {installTextApps,createTextApps,normalizeTextRecord,textApps} from '../server/text-apps.mjs';
function setup(){
  const db=new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE phones(id INTEGER PRIMARY KEY); INSERT INTO phones VALUES(1),(2);');
  installTextApps(db);return {db,store:createTextApps(db)};
}
const record={title:'Synthetic record',body:'Neutral fixture',counterpart:'Example',status:'open',storyAt:'2030-01-02T09:30',restricted:true};
test('all text apps store records with separate phone and app scope',()=>{
  const {db,store}=setup();try{
    for(const app of textApps)assert.ok(store.save(1,app,null,record));
    assert.equal(store.list(1,'mail','author',null).items.length,1);
    assert.equal(store.list(2,'mail','author',null).items.length,0);
    assert.equal(store.list(1,'mail','reader',null).items.length,0);
    assert.equal(store.list(1,'mail','author','2030-01-01').items.length,0);
    assert.equal(store.list(1,'mail','author','2030-01-02').items.length,1);
    const id=store.list(1,'mail','author',null).items[0].id;
    assert.equal(store.save(2,'mail',id,record),null);
    assert.equal(store.remove(1,'notes',id),false);
    assert.equal(store.save(1,'mail',id,{...record,restricted:false}),id);
    assert.equal(store.list(1,'mail','reader',null).items.length,1);
    assert.equal(store.remove(1,'mail',id),true);
    const newer=store.save(1,'mail',null,record);assert.ok(newer>id);assert.equal(store.remove(1,'mail',newer),true);
    assert.equal(store.list(1,'mail','author',null).items.length,0);
  }finally{db.close();}
});
test('date and record validation rejects malformed inputs',()=>{
  const validDate=d=>d==='2030-01-02';
  assert.ok(normalizeTextRecord(record,validDate));
  for(const d of [{...record,title:' '},{...record,storyAt:'2030-01-02T24:00'},{...record,storyAt:'2030-02-31T12:00'},{...record,restricted:1},{...record,status:'unexpected'},{...record,phone_id:2},{...record,body:'invalid\0text'},{...record,title:'\uD800'}])assert.equal(normalizeTextRecord(d,validDate),null);
});
test('pagination is bounded and deterministic',()=>{
  const {db,store}=setup();try{
    for(let i=0;i<42;i++)store.save(1,'tasks',null,{...record,title:'Synthetic '+i});
    const first=store.list(1,'tasks','author',null),second=store.list(1,'tasks','author',null,first.next);
    assert.equal(first.items.length,40);assert.equal(second.items.length,2);assert.equal(second.next,null);
    assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,42);
  }finally{db.close();}
});

test('workspace record limits are enforced without allowing scope bypass',()=>{
  const {db,store}=setup();try{
    db.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000) INSERT INTO text_records(phone_id,app,title,body,counterpart,status,story_at,restricted) SELECT 1,'notes','fixture','','','open','2030-01-02T09:30',1 FROM n");
    assert.equal(store.save(2,'mail',null,record),'limit');
    const id=store.list(1,'notes','author',null).items[0].id;
    assert.equal(store.save(1,'notes',id,record),id);
    assert.equal(store.remove(1,'notes',id),true);
    assert.ok(Number.isInteger(store.save(2,'mail',null,record)));
  }finally{db.close();}
});
