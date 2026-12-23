import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,writeFileSync,symlinkSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {openStore,inspectImage} from '../server/store.mjs';
import {verifyArchive,createBackup} from '../server/backup.mjs';
import {MediaUnavailable} from '../server/media-storage.mjs';

test('legacy database gets exact original sizes without changing bytes or quota',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'pu-layout-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'archive.sqlite'),db=new DatabaseSync(file);
  const bytes=Buffer.from('synthetic legacy original'),thumb=Buffer.from('thumbnail');
  db.exec('CREATE TABLE blobs(sha TEXT PRIMARY KEY,mime TEXT NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,original BLOB NOT NULL,thumb BLOB NOT NULL)');
  const {createHash}=await import('node:crypto'),sha=createHash('sha256').update(bytes).digest('hex');
  db.prepare("INSERT INTO blobs VALUES(?,'image/png',1,1,?,?)").run(sha,bytes,thumb);db.close();
  let store=openStore(dir);assert.equal(store.usage().usedBytes,bytes.length+thumb.length);
  assert.equal(store.usage().archiveOriginalBytes,bytes.length);assert.equal(store.hasRemoteOnlyOriginals(),false);store.close();
  store=openStore(dir);assert.equal(store.usage().archiveOriginalBytes,bytes.length);store.close();
  assert.equal(verifyArchive(file).blobs,1);
});
test('remote-only fixture keeps thumbnails and archive size, frees logical local budget, serves original or 503',async t=>{
  let bytes,sha,available=true,confirmed=true;
  const remoteOriginals={hasConfirmedOriginal:ref=>confirmed&&ref.sha===sha&&ref.size===bytes.length,
    async readCachedOriginal(){if(!available)throw new MediaUnavailable('synthetic unavailable');return bytes;}};
  const f=await makeFixture({remoteOriginals});t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Synthetic'),album=f.store.createAlbum(phone,'Shared',false);
  bytes=f.image;const info=await inspectImage(bytes);sha=info.sha;
  const photo=f.store.savePhoto(album,bytes,info).id,old=f.store.usage();
  const file=join(f.dir,'archive.sqlite'),db=new DatabaseSync(file);
  try{
    assert.throws(()=>db.prepare("UPDATE blobs SET original=X'' WHERE sha=?").run(sha));
    assert.throws(()=>db.prepare("UPDATE blobs SET original_size=0 WHERE sha=?").run(sha));
    // Fixture-only state transition: no live eviction API or operator is provided.
    db.prepare("UPDATE blobs SET original=X'',original_location='remote' WHERE sha=?").run(sha);
    assert.equal(f.store.hasRemoteOnlyOriginals(),true);
    assert.equal(f.store.usage().usedBytes,old.usedBytes-bytes.length);
    assert.equal(f.store.usage().archiveOriginalBytes,bytes.length);
    assert.equal(f.store.usage().remoteOnlyBytes,bytes.length);
    const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
    const url='/api/albums/'+album+'/photos/'+photo;
    const get=kind=>f.request(url+'/'+kind,{cookie:r});
    assert.equal((await get('thumbnail')).status,200);
    assert.deepEqual(Buffer.from(await (await get('original')).arrayBuffer()),bytes);
    const warmScreen=await get('screen');
    assert.equal(warmScreen.status,200);
    const screenBytes=Buffer.from(await warmScreen.arrayBuffer());
    const screenTag=warmScreen.headers.get('etag');
    available=false;
    assert.equal((await get('original')).status,503);
    // Verified, authorized derivatives remain useful during a storage outage.
    // An uncached derivative still fails closed, as does the actual original.
    const cachedScreen=await get('screen');
    assert.equal(cachedScreen.status,200);
    assert.deepEqual(Buffer.from(await cachedScreen.arrayBuffer()),screenBytes);
    assert.equal((await f.request(url+'/screen',{cookie:r,headers:{'If-None-Match':screenTag}})).status,304);
    assert.equal((await get('portrait')).status,503);
    assert.equal(f.store.updateAlbum(album,{restricted:true}),'ok');
    assert.equal((await f.request(url+'/screen',{cookie:r,headers:{'If-None-Match':screenTag}})).status,404);
    assert.equal(f.store.updateAlbum(album,{restricted:false,confirmOpen:true}),'ok');
    confirmed=false;assert.equal((await get('original')).status,503);
    assert.equal((await f.request(url+'/original')).status,401);
    assert.throws(()=>verifyArchive(file),/Remote originals/);
    const backupDir=mkdtempSync(join(tmpdir(),'pu-layout-backup-'));t.after(()=>rmSync(backupDir,{recursive:true,force:true}));
    await assert.rejects(createBackup(f.dir,backupDir),/Remote originals/);
    const independent=mkdtempSync(join(tmpdir(),'pu-independent-'));t.after(()=>rmSync(independent,{recursive:true,force:true}));
    const original=join(independent,sha);
    const options={originalArchiveDir:independent};
    await assert.rejects(createBackup(f.dir,backupDir,options));
    writeFileSync(original,Buffer.alloc(bytes.length),{mode:0o600});
    await assert.rejects(createBackup(f.dir,backupDir,options),/hash mismatch/);
    unlinkSync(original);symlinkSync(file,original);
    await assert.rejects(createBackup(f.dir,backupDir,options));
    unlinkSync(original);writeFileSync(original,bytes,{mode:0o600});
    const snapshot=await createBackup(f.dir,backupDir,options);
    assert.deepEqual(verifyArchive(snapshot.file),{blobs:1,bytes:old.usedBytes,photos:1});
    const restored=new DatabaseSync(snapshot.file,{readOnly:true});
    try{
      assert.deepEqual(Buffer.from(restored.prepare('SELECT original FROM blobs WHERE sha=?').get(sha).original),bytes);
      assert.equal(restored.prepare('SELECT original_location FROM blobs WHERE sha=?').get(sha).original_location,'local');
      assert.equal(restored.prepare('SELECT count(*) n FROM sessions').get().n,0);
    }finally{restored.close();}
    assert.equal(f.store.hasRemoteOnlyOriginals(),true);
    assert.equal(f.store.usage().usedBytes,old.usedBytes-bytes.length);

    // Rehydrate the fixture; original size and accounting are reversible.
    db.prepare("UPDATE blobs SET original=?,original_location='local' WHERE sha=?").run(bytes,sha);
    assert.deepEqual(f.store.usage(),old);assert.equal(verifyArchive(file).blobs,1);
    assert.deepEqual(Buffer.from(await (await f.request(url+'/original',{cookie:a})).arrayBuffer()),bytes);
  }finally{db.close();}
});
test('remote video maintains byte ranges and does not send an empty local sentinel',async t=>{
  const {createHash}=await import('node:crypto'),bytes=Buffer.from('synthetic video range original');
  const sha=createHash('sha256').update(bytes).digest('hex');
  let available=true;
  const f=await makeFixture({remoteOriginals:{hasConfirmedOriginal:()=>true,async readCachedOriginal(){if(!available)throw new MediaUnavailable('unavailable');return bytes;}}});
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Fixture'),album=f.store.createAlbum(phone,'Shared',false);
  const id=f.store.savePhoto(album,bytes,{sha,mime:'video/mp4',width:16,height:16,thumb:Buffer.from('poster'),durationMs:1000}).id;
  const db=new DatabaseSync(join(f.dir,'archive.sqlite'));
  try{db.prepare("UPDATE blobs SET original=X'',original_location='remote' WHERE sha=?").run(sha);}finally{db.close();}
  const r=(await f.login(READER)).cookie,url='/api/albums/'+album+'/photos/'+id+'/original';
  const part=await f.request(url,{cookie:r,headers:{Range:'bytes=2-6'}});
  assert.equal(part.status,206);assert.equal(part.headers.get('content-range'),'bytes 2-6/'+bytes.length);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()),bytes.subarray(2,7));
  available=false;assert.equal((await f.request(url,{cookie:r,headers:{Range:'bytes=2-6'}})).status,503);
});
