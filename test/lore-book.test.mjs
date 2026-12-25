import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyLoreBook,changeLoreBook,approvedLoreEntries,validateLoreBook} from '../server/lore-book.mjs';
const scope='a'.repeat(64),actor={role:'personal-owner',workspaceKey:scope};
const entry={id:'museum',workspaceKey:scope,status:'draft',kind:'canon',title:'Museum',text:'Original detail',keywords:['museum'],knownBy:[1],from:0,until:null,always:false};
const run=(current,action,extra={})=>changeLoreBook({actor,scope,current,expectedRevision:current.revision,action,entryId:entry.id,...extra});
const save=(current,text=entry.text)=>run(current,'save',{draft:{entry:{...entry,text},disclosure:'closed'}});
test('lore drafts do not modify approved versions; revoke removes active selection',()=>{
  const initial=emptyLoreBook(scope),draft=save(initial),approved=run(draft,'approve');
  assert.equal(approved.revision,2);
  assert.equal(approvedLoreEntries(approved,scope)[0].entry.text,'Original detail');
  const edited=save(approved,'Changed detail');
  assert.equal(approvedLoreEntries(edited,scope)[0].entry.text,'Original detail');
  const newer=run(edited,'approve');
  assert.equal(approvedLoreEntries(newer,scope)[0].entry.text,'Changed detail');
  assert.equal(newer.records[0].versions[0].entry.text,'Original detail');
  const revoked=run(newer,'revoke');
  assert.deepEqual(approvedLoreEntries(revoked,scope),[]);
  assert.equal(revoked.records[0].versions.length,2);
  assert.ok(Object.isFrozen(newer.records[0].versions[0].entry));
});
test('strict scope, revision, owner approval and disclosure validation',()=>{
  const book=save(emptyLoreBook(scope));
  for(const other of [{role:'author',workspaceKey:null},{role:'reader',workspaceKey:scope},{role:'personal-owner',workspaceKey:'b'.repeat(64)}]){
    assert.throws(()=>run(book,'approve',{actor:other}),e=>e.code==='forbidden');
  }
  assert.throws(()=>run(book,'approve',{expectedRevision:0}),e=>e.code==='conflict');
  assert.throws(()=>run(book,'save',{draft:{entry:{...entry,status:'approved'},disclosure:'admitted'}}),e=>e.code==='invalid_lore');
  assert.throws(()=>run(book,'save',{draft:{entry,disclosure:'public'}}),e=>e.code==='invalid_lore');
  const a=run(book,'approve');
  assert.throws(()=>validateLoreBook({...a,records:[{...a.records[0],approvedRevision:1}]},scope),e=>e.code==='invalid_lore_book');
});
