import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,symlinkSync,unlinkSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {makeFixture,AUTHOR} from './fixtures.mjs';
import {inspectImage} from '../server/store.mjs';
import {createBackup,verifyArchive} from '../server/backup.mjs';
import {exportIndependentOriginals} from '../server/original-archive-export.mjs';

async function setup(t){
  const f=await makeFixture();
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Synthetic'),a=f.store.createAlbum(phone,'Shared',false);
  const info=await inspectImage(f.image);
  f.store.savePhoto(a,f.image,info);
  const b=f.store.createAlbum(phone,'Other',false);
  f.store.savePhoto(b,f.image,info,{confirmedSha:info.sha});
  await f.login(AUTHOR);
  const backupDir=mkdtempSync(join(tmpdir(),'pu-export-backup-'));
  const archiveDir=mkdtempSync(join(tmpdir(),'pu-export-originals-'));
  t.after(()=>{rmSync(backupDir,{recursive:true,force:true});rmSync(archiveDir,{recursive:true,force:true});});
  const snapshot=await createBackup(f.dir,backupDir);
  const options={snapshotFile:snapshot.file,archiveDir};
  return {f,info,options,dest:join(archiveDir,info.sha),snapshot};
}
test('independent export from full snapshot verifies bytes, deduplicates and never changes source',async t=>{
  const x=await setup(t),before=readFileSync(x.snapshot.file);
  assert.deepEqual(exportIndependentOriginals(x.options),{originals:1,bytes:x.f.image.length,created:1,reused:0});
  assert.deepEqual(readFileSync(x.dest),x.f.image);assert.equal(statSync(x.dest).mode&0o077,0);
  assert.deepEqual(exportIndependentOriginals(x.options),{originals:1,bytes:x.f.image.length,created:0,reused:1});
  assert.deepEqual(readFileSync(x.snapshot.file),before);assert.equal(verifyArchive(x.snapshot.file).photos,2);
});
test('existing corrupt object and symlink are never replaced',async t=>{
  const x=await setup(t),bad=Buffer.alloc(x.f.image.length);
  writeFileSync(x.dest,bad,{mode:0o600});
  assert.throws(()=>exportIndependentOriginals(x.options));assert.deepEqual(readFileSync(x.dest),bad);
  unlinkSync(x.dest);symlinkSync(x.snapshot.file,x.dest);
  assert.throws(()=>exportIndependentOriginals(x.options));assert.deepEqual(readFileSync(x.dest),readFileSync(x.snapshot.file));
});
test('live database, unsafe archive and incomplete offline snapshot are refused',async t=>{
  const x=await setup(t);
  assert.throws(()=>exportIndependentOriginals({...x.options,snapshotFile:join(x.f.dir,'archive.sqlite')}));
  assert.throws(()=>exportIndependentOriginals({...x.options,archiveDir:join(x.f.dir,'archive.sqlite')}));
  const db=new DatabaseSync(x.snapshot.file);
  try{db.prepare("UPDATE blobs SET original=X'',original_location='remote' WHERE sha=?").run(x.info.sha);}finally{db.close();}
  assert.throws(()=>exportIndependentOriginals(x.options),/Remote originals/);
});
