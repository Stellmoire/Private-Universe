import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {validateRestoreFixture,verifyRestoredBundle} from './postgres-restore-acceptance.mjs';

test('restore target guard rejects source alias and nonlocal endpoint',t=>{
  const root=mkdtempSync(join(tmpdir(),'vu-pg.'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const socket=join(root,'socket');mkdirSync(socket,{mode:0o700});
  assert.throws(()=>validateRestoreFixture('localhost',socket),/canonical private local socket/);
  assert.throws(()=>validateRestoreFixture(socket,socket),/independent/);
});
test('restore parity detects modified metadata and objects',async t=>{
  const root=mkdtempSync(join(tmpdir(),'vu-restore-parity-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const roots=['source','target'].map(name=>join(root,name));
  for(const path of roots){
    mkdirSync(join(path,'canonical','tables'),{recursive:true,mode:0o700});
    mkdirSync(join(path,'canonical','media'),{mode:0o700});
    writeFileSync(join(path,'manifest.json'),JSON.stringify({format:2,canonical:{},workspaces:[]}));
    writeFileSync(join(path,'canonical','manifest.json'),JSON.stringify({tables:[{name:'phones'}]}));
    writeFileSync(join(path,'canonical','tables','phones.jsonl'),'synthetic metadata');
    writeFileSync(join(path,'canonical','media','fixture.original'),'synthetic original');
  }
  await verifyRestoredBundle(...roots);
  writeFileSync(join(roots[1],'canonical','tables','phones.jsonl'),'changed metadata');
  await assert.rejects(verifyRestoredBundle(...roots));
  writeFileSync(join(roots[1],'canonical','tables','phones.jsonl'),'synthetic metadata');
  writeFileSync(join(roots[1],'canonical','media','fixture.original'),'changed original');
  await assert.rejects(verifyRestoredBundle(...roots));
});
