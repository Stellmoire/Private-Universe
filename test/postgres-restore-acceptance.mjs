// Helpers for operator-provisioned disposable fixture restore acceptance.
import assert from 'node:assert/strict';
import {lstatSync,realpathSync,readFileSync,readdirSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';

export function validateRestoreFixture(host,source){
  assert(typeof host==='string'&&host.startsWith('/')&&realpathSync(host)===host,'Restore requires canonical private local socket');
  assert(host!==source&&host!==realpathSync(source),'Restore fixture must be independent');
  assert(basename(host)==='socket'&&/^vu-pg\.[A-Za-z0-9]+$/.test(basename(dirname(host))),'Restore fixture path invalid');
  for(const p of [dirname(host),host]){
    const s=lstatSync(p);assert(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o077)===0,'Restore fixture is not private');
  }
  const target=lstatSync(join(host,'.s.PGSQL.5432')),origin=lstatSync(join(source,'.s.PGSQL.5432'));
  assert(target.isSocket()&&origin.isSocket(),'Fixture socket missing');
  assert(target.dev!==origin.dev||target.ino!==origin.ino,'Restore socket must be independent');
  return host;
}
export async function verifyRestoredBundle(source,target){
  const read=(root,name)=>readFileSync(join(root,name));
  const original=JSON.parse(read(source,'manifest.json')),restored=JSON.parse(read(target,'manifest.json'));
  assert.ok([2,3].includes(original.format));
  assert.deepEqual(restored,original,'Restore root manifest differs');
  if(original.format===3)assert.deepEqual(read(source,'migration-history.json'),read(target,'migration-history.json'),'Migration history bytes differ');
  for(const entry of [{key:null,...original.canonical},...original.workspaces]){
    const scope=entry.key===null?'canonical':join('personal',entry.key);
    const a=join(source,scope),b=join(target,scope);
    const manifest=JSON.parse(read(a,'manifest.json'));
    assert.deepEqual(read(a,'manifest.json'),read(b,'manifest.json'));
    for(const table of manifest.tables)
      assert.deepEqual(read(a,join('tables',table.name+'.jsonl')),read(b,join('tables',table.name+'.jsonl')));
    const objects=readdirSync(join(a,'media')).sort();
    assert.deepEqual(readdirSync(join(b,'media')).sort(),objects);
    for(const object of objects)
      assert.deepEqual(read(a,join('media',object)),read(b,join('media',object)));
  }
}
