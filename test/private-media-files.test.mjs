import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,chmodSync,symlinkSync,unlinkSync,statSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openPrivateMediaFiles} from '../server/private-media-files.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const sample={original:Buffer.from('synthetic original'),thumb:Buffer.from('synthetic thumbnail')};
sample.sha=hash(sample.original);
function setup(t){
  const root=mkdtempSync(join(tmpdir(),'vu-objects-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return {root,store:openPrivateMediaFiles({root})};
}
test('immutable private media: repeated writes, descriptors, verified range and scope isolation',t=>{
  const {root,store}=setup(t);
  const d=store.put(sample);
  assert.deepEqual(store.put(sample),d);
  assert.deepEqual(store.read(d,'original'),sample.original);
  assert.deepEqual(store.read({...d,thumb_size:String(d.thumb_size)},'thumbnail'),sample.thumb);
  assert.deepEqual(store.readRange(d,2,5),sample.original.subarray(2,7));
  for(const name of [sample.sha+'.original',sample.sha+'.thumb'])
    assert.equal(statSync(join(root,'canonical','media',name)).mode&0o777,0o600);
  const personal=openPrivateMediaFiles({root,workspaceKey:'a'.repeat(64)});
  assert.throws(()=>personal.read(d,'original'),{code:'ENOENT'});
  assert.deepEqual(personal.put(sample),d);
  assert.deepEqual(personal.read(d,'original'),sample.original);
  assert.notEqual(statSync(join(root,'canonical','media',sample.sha+'.original')).ino,
    statSync(join(root,'personal','a'.repeat(64),'media',sample.sha+'.original')).ino);
  assert.throws(()=>openPrivateMediaFiles({root,workspaceKey:'../escape'}),/hash/);
  assert.throws(()=>store.read({...d,sha:'../escape'},'original'),/hash/);
  assert.throws(()=>store.readRange(d,d.original_size,1),/range/);
  assert.throws(()=>store.readRange(d,0,d.original_size+1),/range/);
  assert.throws(()=>store.put({...sample,sha:'b'.repeat(64)}),/hash/);
  assert.throws(()=>store.put({...sample,thumb:Buffer.from('different thumb')}),/object/);
  assert.deepEqual(store.read(d,'thumbnail'),sample.thumb);
});
test('private media refuses corruption, symlinks and unsafe permissions without replacing bytes',t=>{
  const {root,store}=setup(t),d=store.put(sample);
  const path=join(root,'canonical','media',sample.sha+'.original');
  const corrupt=Buffer.alloc(sample.original.length);
  writeFileSync(path,corrupt);
  assert.throws(()=>store.read(d,'original'),/integrity/);
  assert.throws(()=>store.put(sample),/integrity/);
  assert.deepEqual(readFileSync(path),corrupt);
  unlinkSync(path);
  const other=join(root,'other');
  writeFileSync(other,sample.original,{mode:0o600});
  symlinkSync(other,path);
  assert.throws(()=>store.read(d,'original'));
  assert.throws(()=>store.put(sample));
  assert.deepEqual(readFileSync(other),sample.original);
  unlinkSync(path);
  store.put(sample);chmodSync(path,0o644);
  assert.throws(()=>store.read(d,'original'),/private object/);
  chmodSync(path,0o600);
  const scoped=join(root,'personal');mkdirSync(scoped,{mode:0o700});
  symlinkSync(join(root,'canonical'),join(scoped,'a'.repeat(64)));
  assert.throws(()=>openPrivateMediaFiles({root,workspaceKey:'a'.repeat(64)}));
});
test('private media validates root and configured size before any object publication',t=>{
  const {root,store}=setup(t);
  chmodSync(root,0o755);
  assert.throws(()=>openPrivateMediaFiles({root}),/private/i);
  chmodSync(root,0o700);
  const bounded=openPrivateMediaFiles({root,maxObjectBytes:4});
  assert.throws(()=>bounded.put(sample),/size/);
  assert.throws(()=>store.put({...sample,thumb:Buffer.alloc(0)}),/size/);
  assert.throws(()=>openPrivateMediaFiles({root,maxObjectBytes:0}),/bound/);
});
test('gated remote retention deletes only a verified exact original and preserves thumb and scope',t=>{
  const {root,store}=setup(t),d=store.put(sample);
  const personal=openPrivateMediaFiles({root,workspaceKey:'a'.repeat(64)});
  personal.put(sample);
  const path=join(root,'canonical','media',sample.sha+'.original');
  assert.equal(store.removeVerifiedOriginal(d),true);
  assert.equal(store.removeVerifiedOriginal(d),false,'crash retry is idempotent');
  assert.throws(()=>store.read(d,'original'),{code:'ENOENT'});
  assert.deepEqual(store.read(d,'thumbnail'),sample.thumb);
  assert.deepEqual(personal.read(d,'original'),sample.original,'other scopes must be untouched');
  store.put(sample);
  writeFileSync(path,Buffer.alloc(sample.original.length));
  assert.throws(()=>store.removeVerifiedOriginal(d),/integrity/);
  assert.deepEqual(readFileSync(path),Buffer.alloc(sample.original.length));
});
