import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync,statSync,chmodSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {makeFixture,READER} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';
import {createBackup} from '../server/backup.mjs';
import {exportMigrationBundle} from '../server/migration-bundle.mjs';

async function setup(t){
  const f=await makeFixture();
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Fixture'),a=f.store.createAlbum(phone,'Shared',false);
  const info=await inspectImage(f.image);
  f.store.savePhoto(a,f.image,info);
  const b=f.store.createAlbum(phone,'Restricted',true);
  f.store.savePhoto(b,f.image,info,{confirmedSha:info.sha});
  const space=f.store.personalFor(String(READER));
  const privatePhone=space.store.createPhone('Personal fixture','self');
  const privateAlbum=space.store.createAlbum(privatePhone,'Personal media',true);
  space.store.savePhoto(privateAlbum,f.image,info);
  const backupDir=mkdtempSync(join(tmpdir(),'pu-migration-backup-'));
  const bundleDir=mkdtempSync(join(tmpdir(),'pu-migration-bundle-'));
  t.after(()=>{rmSync(backupDir,{recursive:true,force:true});rmSync(bundleDir,{recursive:true,force:true});});
  const snapshot=await createBackup(f.dir,backupDir);
  return {f,info,space,snapshot,bundleDir,options:{snapshotDir:dirname(snapshot.file),bundleDir}};
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
test('migration bundle preserves workspace isolation, source, table counts and verified media',async t=>{
  const x=await setup(t);
  const sourceBefore=readFileSync(x.snapshot.file);
  const result=exportMigrationBundle(x.options);
  assert.equal(result.workspaces,1);
  assert.equal(result.mediaCount,2);
  assert.deepEqual(readFileSync(x.snapshot.file),sourceBefore);
  assert.equal(statSync(result.output).mode&0o077,0);
  for(const [path,photos] of [['canonical',2],['personal/'+x.space.key,1]]){
    const dir=join(result.output,path);
    const manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
    assert.equal(manifest.tables.find(x=>x.name==='photos').rows,photos);
    assert.equal(manifest.tables.find(x=>x.name==='sessions').rows,0);
    assert.equal(manifest.tables.some(x=>x.name==='storage_device_outbox'),path==='canonical');
    for(const table of manifest.tables){
      const bytes=readFileSync(join(dir,'tables',table.name+'.jsonl'));
      assert.equal(digest(bytes),table.sha256);
      assert.equal(bytes.length,table.bytes);
    }
    const blobTable=manifest.tables.find(x=>x.name==='blobs');
    assert.ok(!blobTable.columns.includes('original')&&!blobTable.columns.includes('thumb'));
    const row=JSON.parse(readFileSync(join(dir,'tables','blobs.jsonl'),'utf8').trim());
    assert.match(row.rowid.integer,/^\d+$/);
    for(const media of Object.values(row.media)){
      const bytes=readFileSync(join(dir,'media',media.file));
      assert.equal(digest(bytes),media.sha256);
      assert.equal(bytes.length,media.bytes);
    }
    assert.deepEqual(readFileSync(join(dir,'media',x.info.sha+'.original')),x.f.image);
  }
});
test('migration bundle rejects live input, remote-only originals and nonprivate output',async t=>{
  const x=await setup(t);
  assert.throws(()=>exportMigrationBundle({...x.options,snapshotDir:x.f.dir}));
  chmodSync(x.bundleDir,0o755);
  assert.throws(()=>exportMigrationBundle(x.options),/private path/);
  chmodSync(x.bundleDir,0o700);
  const db=new DatabaseSync(x.snapshot.file);
  try{db.prepare("UPDATE blobs SET original=X'',original_location='remote' WHERE sha=?").run(x.info.sha);}finally{db.close();}
  assert.throws(()=>exportMigrationBundle(x.options),/Incomplete|offline/);
  assert.deepEqual(readdirSync(x.bundleDir),[]);
});

test('migration bundle fails closed on unknown tables',async t=>{
  const x=await setup(t);
  const db=new DatabaseSync(x.snapshot.file);
  try{db.exec('CREATE TABLE unknown_fixture(id INTEGER PRIMARY KEY)');}finally{db.close();}
  assert.throws(()=>exportMigrationBundle(x.options),/Unsupported table/);
  assert.deepEqual(readdirSync(x.bundleDir),[]);
});
