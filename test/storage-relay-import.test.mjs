import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {importInitialTopics} from '../server/storage-relay-import.mjs';
import {bindStorageIdentity} from '../server/telegram-storage.mjs';
import {createTopicJournal} from '../server/device-storage-topics.mjs';
import {createMediaJournal} from '../server/media-storage.mjs';

const botId='1234567',chatId='-1001';
function setup(t){
  const source=new DatabaseSync(':memory:'),target=new DatabaseSync(':memory:');
  t.after(()=>{source.close();target.close();});
  source.exec('CREATE TABLE phones(id INTEGER PRIMARY KEY);INSERT INTO phones VALUES(1),(2)');
  bindStorageIdentity(source,{botId,chatId});
  const journal=createTopicJournal(source,chatId);
  journal.reserve(1,'Velour · Fixture One');journal.record(1,{chatId,threadId:101});
  journal.reserve(2,'Velour · Fixture Two');journal.record(2,{chatId,threadId:102});
  return {source,target,run:()=>importInitialTopics({source,target,botId,chatId})};
}
test('initial topic import preserves stable IDs and repeats idempotently without copying archive data',t=>{
  const f=setup(t);
  assert.deepEqual(f.run(),{confirmed:2,inserted:2});
  assert.deepEqual(f.run(),{confirmed:2,inserted:0});
  assert.deepEqual(f.target.prepare('SELECT device_id,thread_id FROM media_device_topics ORDER BY device_id').all().map(r=>[r.device_id,r.thread_id]),[[1,101],[2,102]]);
  assert.equal(f.target.prepare("SELECT count(*) n FROM sqlite_master WHERE name='phones'").get().n,0);
  assert.equal(f.target.prepare('SELECT count(*) n FROM media_receipts').get().n,0);
});
test('refuse wrong identity and unresolved source topics before importing',t=>{
  const f=setup(t);
  assert.throws(()=>importInitialTopics({source:f.source,target:f.target,botId:'7654321',chatId}));
  f.source.exec("UPDATE media_device_topics SET state='uncertain',thread_id=NULL WHERE device_id=2");
  assert.throws(f.run);
  assert.equal(f.target.prepare("SELECT count(*) n FROM sqlite_master WHERE name='media_device_topics'").get().n,0);
});
test('refuse orphan source topics',t=>{
  const f=setup(t);f.source.exec('DELETE FROM phones WHERE id=2');
  assert.throws(f.run);
});
test('refuse nonempty receipts in either journal',t=>{
  const f=setup(t);
  const receipts=createMediaJournal(f.source);
  receipts.reserve('b'.repeat(64),10,'image/png');
  assert.throws(f.run);
  f.source.exec('DELETE FROM media_receipts');
  const targetReceipts=createMediaJournal(f.target);
  targetReceipts.reserve('c'.repeat(64),10,'image/png');
  assert.throws(f.run);
});
test('target conflict remains unchanged; no overwrite or partial new import',t=>{
  const f=setup(t);bindStorageIdentity(f.target,{botId,chatId});
  const targetJournal=createTopicJournal(f.target,chatId);
  targetJournal.reserve(2,'Velour · Fixture Two');targetJournal.record(2,{chatId,threadId:999});
  assert.throws(f.run);
  assert.equal(targetJournal.get(1),null);
  assert.equal(targetJournal.get(2).threadId,999);
});
test('unexpected target topic cannot be silently retained',t=>{
  const f=setup(t);bindStorageIdentity(f.target,{botId,chatId});
  const j=createTopicJournal(f.target,chatId);
  j.reserve(3,'Velour · Other');j.record(3,{chatId,threadId:103});
  assert.throws(f.run);
  assert.equal(j.get(1),null);
});
