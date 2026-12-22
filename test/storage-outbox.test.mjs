import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {installStorageOutbox,createStorageOutboxWorker} from '../server/storage-outbox.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function setup(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE phones(id INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE albums(id INTEGER PRIMARY KEY,phone_id INTEGER REFERENCES phones(id));
    CREATE TABLE blobs(sha TEXT PRIMARY KEY,original BLOB,mime TEXT);
    CREATE TABLE photos(id INTEGER PRIMARY KEY,album_id INTEGER REFERENCES albums(id),sha TEXT REFERENCES blobs(sha));`);
  const remote=new Map(),topics=[],uploads=[];
  let failTopic=false,failSend=false,failRead=false,clock=1000000;
  const transport={botId:'1234567',chatId:'-1001',
    async createTopic(title){topics.push(title);if(failTopic)throw Error('uncertain');return {chatId:this.chatId,threadId:100+topics.length};},
    async sendDocument(bytes,d){uploads.push(d.threadId);const fileId='fixture_'+uploads.length;remote.set(fileId,Buffer.from(bytes));if(failSend)throw Error('uncertain');return {chatId:this.chatId,threadId:d.threadId,messageId:uploads.length,fileId,fileUniqueId:fileId,size:bytes.length};},
    async fetchOriginal(r){if(failRead)throw Error('read failed');return Buffer.from(remote.get(r.fileId));}
  };
  const addPhone=(id)=>{db.prepare('INSERT INTO phones VALUES(?,?)').run(id,'Device '+id);db.prepare('INSERT INTO albums VALUES(?,?)').run(id,id);};
  const addPhoto=(id,album,bytes)=>{
    const digest=sha(bytes);
    db.prepare("INSERT OR IGNORE INTO blobs VALUES(?,?,'image/png')").run(digest,bytes);
    db.prepare('INSERT INTO photos VALUES(?,?,?)').run(id,album,digest);
    return digest;
  };
  return {db,topics,uploads,addPhone,addPhoto,transport,worker:()=>createStorageOutboxWorker({db,transport,now:()=>clock}),advance:ms=>{clock+=ms;},failTopic:v=>{failTopic=v;},failSend:v=>{failSend=v;},failRead:v=>{failRead=v;}};
}
test('existing and new phones/photos enqueue; shared media sent only once, originals retained',async t=>{
  const f=setup(t),bytes=Buffer.from('synthetic image');
  f.addPhone(1);const digest=f.addPhoto(1,1,bytes);
  installStorageOutbox(f.db);
  f.addPhone(2);f.addPhoto(2,2,bytes);
  const w=f.worker();
  assert.equal((await w.step()).state,'topic-confirmed');
  assert.equal((await w.step()).state,'topic-confirmed');
  assert.equal((await w.step()).state,'media-confirmed');
  assert.equal((await w.step()).state,'idle');
  assert.deepEqual(f.topics,['Velour · Device 1','Velour · Device 2']);
  assert.deepEqual(f.uploads,[101]);
  assert.equal(f.db.prepare('SELECT state FROM media_receipts WHERE sha=?').get(digest).state,'confirmed');
  assert.deepEqual(Buffer.from(f.db.prepare('SELECT original FROM blobs WHERE sha=?').get(digest).original),bytes);
  installStorageOutbox(f.db);
  assert.equal((await f.worker().step()).state,'idle');
});
test('transaction rollback removes both enqueue and source changes',t=>{
  const f=setup(t);installStorageOutbox(f.db);
  f.db.exec('BEGIN');f.addPhone(1);f.addPhoto(1,1,Buffer.from('synthetic image'));f.db.exec('ROLLBACK');
  assert.equal(f.db.prepare('SELECT count(*) n FROM storage_device_outbox').get().n,0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM storage_media_outbox').get().n,0);
});
test('uncertain topic or upload stays blocked, other devices continue after restart',async t=>{
  const f=setup(t);installStorageOutbox(f.db);f.addPhone(1);f.addPhone(2);
  f.addPhoto(1,2,Buffer.from('synthetic image'));
  let w=f.worker();f.failTopic(true);
  assert.equal((await w.step()).state,'deferred');
  f.failTopic(false);w=f.worker();
  assert.equal((await w.step()).state,'topic-confirmed');
  f.failSend(true);assert.equal((await w.step()).state,'deferred');
  f.failSend(false);w=f.worker();
  assert.equal((await w.step()).state,'idle');
  assert.equal(f.topics.length,2);assert.equal(f.uploads.length,1);
});
test('verified receipt readback resumes after restart without reupload',async t=>{
  const f=setup(t);installStorageOutbox(f.db);f.addPhone(1);f.addPhoto(1,1,Buffer.from('synthetic image'));
  let w=f.worker();await w.step();f.failRead(true);
  assert.equal((await w.step()).state,'deferred');
  f.failRead(false);w=f.worker();
  assert.equal((await w.step()).state,'idle');
  f.advance(60000);
  assert.equal((await w.step()).state,'media-confirmed');
  assert.equal(f.uploads.length,1);
});

test('legacy outbox migration and persisted delay do not block later media',async t=>{
  const f=setup(t);
  f.db.exec(`CREATE TABLE storage_media_outbox(sha TEXT PRIMARY KEY REFERENCES blobs(sha) ON DELETE CASCADE,device_id INTEGER NOT NULL REFERENCES phones(id));`);
  installStorageOutbox(f.db);
  f.addPhone(1);
  const a=f.addPhoto(1,1,Buffer.from('synthetic first'));
  const b=f.addPhoto(2,1,Buffer.from('synthetic second'));
  const w=f.worker();await w.step();
  f.failRead(true);assert.equal((await w.step()).state,'deferred');
  f.failRead(false);
  assert.equal((await w.step()).state,'media-confirmed');
  assert.equal(f.db.prepare('SELECT state FROM media_receipts WHERE sha=?').get(b).state,'confirmed');
  const delayed=f.db.prepare('SELECT attempts,next_attempt_at FROM storage_media_outbox WHERE sha=?').get(a);
  assert.equal(delayed.attempts,1);
  assert.equal(delayed.next_attempt_at,1060000);
  assert.equal((await f.worker().step()).state,'idle');
  f.advance(60000);
  assert.equal((await f.worker().step()).state,'media-confirmed');
  assert.equal(f.uploads.length,2);
});

test('oversized cloud file defers before reservation; later local limit resumes safely',async t=>{
  const f=setup(t);installStorageOutbox(f.db);f.addPhone(1);
  const a=f.addPhoto(1,1,Buffer.from('synthetic oversized original'));
  const b=f.addPhoto(2,1,Buffer.from('small'));
  f.transport.maxBytes=10;
  let w=f.worker();await w.step();
  assert.equal((await w.step()).state,'deferred');
  assert.equal(f.db.prepare('SELECT state FROM media_receipts WHERE sha=?').get(a),undefined);
  assert.equal((await w.step()).state,'media-confirmed');
  assert.equal(f.db.prepare('SELECT state FROM media_receipts WHERE sha=?').get(b).state,'confirmed');
  f.transport.maxBytes=100;f.advance(60000);w=f.worker();
  assert.equal((await w.step()).state,'media-confirmed');
  assert.equal(f.uploads.length,2);
});

test('interactive confirmed-original reads reuse verified cache but upload verification stays fresh',async t=>{
  const f=setup(t);installStorageOutbox(f.db);f.addPhone(1);
  const bytes=Buffer.from('synthetic cache fixture'),digest=f.addPhoto(1,1,bytes);
  const w=f.worker();
  await assert.rejects(w.readCachedOriginal(digest));
  let reads=0;const fetch=f.transport.fetchOriginal.bind(f.transport);
  f.transport.fetchOriginal=async r=>{reads++;return fetch(r);};
  await w.step();await w.step();assert.equal(reads,1);
  assert.deepEqual(await w.readCachedOriginal(digest),bytes);assert.equal(reads,2);
  assert.deepEqual(await w.readCachedOriginal(digest),bytes);assert.equal(reads,2);
  assert.deepEqual(await f.worker().readCachedOriginal(digest),bytes);assert.equal(reads,3);
  assert.equal(f.uploads.length,1);
  assert.deepEqual(Buffer.from(f.db.prepare('SELECT original FROM blobs WHERE sha=?').get(digest).original),bytes);
});

test('interactive remote-only read waits behind an active upload',async t=>{
  const f=setup(t);installStorageOutbox(f.db);f.addPhone(1);
  const a=f.addPhoto(1,1,Buffer.from('synthetic confirmed'));
  const w=f.worker();await w.step();await w.step();
  f.addPhoto(2,1,Buffer.from('synthetic upload'));
  const send=f.transport.sendDocument.bind(f.transport);
  let unblock,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  f.transport.sendDocument=async(...args)=>{await new Promise(resolve=>{unblock=resolve;entered();});return send(...args);};
  const upload=w.step();await started;
  const reading=w.readCachedOriginal(a);await Promise.resolve();
  assert.equal((await w.step()).state,'busy');
  unblock();
  assert.equal((await upload).state,'media-confirmed');
  assert.deepEqual(await reading,Buffer.from('synthetic confirmed'));
});
