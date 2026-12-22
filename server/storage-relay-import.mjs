import {DatabaseSync} from 'node:sqlite';
import {realpathSync,lstatSync,chmodSync} from 'node:fs';
import {join,isAbsolute,resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {bindStorageIdentity} from './telegram-storage.mjs';
import {createTopicJournal} from './device-storage-topics.mjs';
import {createMediaJournal} from './media-storage.mjs';

const has=(db,name)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const count=(db,name)=>db.prepare('SELECT count(*) n FROM '+name).get().n;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const same=(a,b)=>a&&b&&['deviceId','chatId','title','state','threadId'].every(k=>a[k]===b[k]);
const fail=()=>{throw new Error('Topic import requires offline operator reconciliation');};
function integrity(db){
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())fail();
}

// First activation only: trust a private, already verified archive snapshot,
// not an HTTP request. Never reinterpret an existing Telegram receipt.
export function importInitialTopics({source,target,botId,chatId}){
  if(source===target||! /^[1-9][0-9]{0,15}$/.test(botId??'')||!/^-[1-9][0-9]{0,15}$/.test(chatId??''))fail();
  integrity(source);integrity(target);
  if(!has(source,'media_storage_identity')||!has(source,'media_device_topics')||!has(source,'phones'))fail();
  const identity=source.prepare('SELECT bot_id AS botId,chat_id AS chatId FROM media_storage_identity WHERE id=1').get();
  if(identity?.botId!==botId||identity?.chatId!==chatId||count(source,'media_storage_identity')!==1)fail();
  if(has(source,'media_receipts')&&count(source,'media_receipts')!==0)fail();
  if(has(target,'media_receipts')&&count(target,'media_receipts')!==0)fail();
  const rows=source.prepare('SELECT device_id AS deviceId,chat_id AS chatId,title,state,thread_id AS threadId FROM media_device_topics ORDER BY device_id').all();
  const seen=new Set(),phone=source.prepare('SELECT 1 FROM phones WHERE id=?');
  for(const row of rows){
    if(row.chatId!==chatId||row.state!=='confirmed'||!positive(row.deviceId)||!phone.get(row.deviceId)||
       !positive(row.threadId)||row.threadId===1||seen.has(row.threadId)||typeof row.title!=='string'||
       !row.title.startsWith('Velour · ')||!row.title.slice('Velour · '.length).trim()||[...row.title].length>128)fail();
    seen.add(row.threadId);
  }
  if(has(target,'media_device_topics')&&count(target,'media_device_topics')!==0&&(!has(target,'media_storage_identity')||count(target,'media_storage_identity')!==1))fail();
  bindStorageIdentity(target,{botId,chatId});
  const journal=createTopicJournal(target,chatId);
  createMediaJournal(target);
  const expected=new Map(rows.map(r=>[r.deviceId,r]));
  let inserted=0;
  target.exec('BEGIN IMMEDIATE');
  try{
    if(count(target,'media_receipts')!==0)fail();
    for(const row of target.prepare('SELECT device_id AS deviceId,chat_id AS chatId,title,state,thread_id AS threadId FROM media_device_topics').iterate())
      if(!same(row,expected.get(row.deviceId)))fail();
    for(const row of rows){
      const prior=journal.get(row.deviceId);
      if(prior){if(!same(prior,row))fail();continue;}
      if(!journal.reserve(row.deviceId,row.title))fail();
      if(!same(journal.record(row.deviceId,row),row))fail();
      inserted++;
    }
    if(count(target,'media_device_topics')!==rows.length)fail();
    target.exec('COMMIT');
  }catch(e){target.exec('ROLLBACK');throw e;}
  return {confirmed:rows.length,inserted};
}

function main(){
  process.umask(0o077);
  if(process.env.RELAY_IMPORT_CONFIRM!=='verified-offline-snapshot')fail();
  const sourcePath=process.env.RELAY_IMPORT_SNAPSHOT,root=process.env.RELAY_DATA_DIR;
  if(!sourcePath||!root||!isAbsolute(sourcePath)||!isAbsolute(root)||realpathSync(sourcePath)!==sourcePath||realpathSync(root)!==root)fail();
  const src=lstatSync(sourcePath),dir=lstatSync(root);
  if(!src.isFile()||(src.mode&0o077)!==0||!dir.isDirectory()||dir.uid!==process.getuid()||(dir.mode&0o077)!==0)fail();
  const targetPath=join(root,'relay.sqlite');
  if(sourcePath===targetPath||dirname(sourcePath)===root)fail();
  let existing;
  try{existing=lstatSync(targetPath);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(existing&&(!existing.isFile()||(existing.mode&0o077)!==0||existing.uid!==process.getuid()||(src.dev===existing.dev&&src.ino===existing.ino)))fail();
  const source=new DatabaseSync(sourcePath,{readOnly:true});
  let target;
  try{
    target=new DatabaseSync(targetPath);
    chmodSync(targetPath,0o600);
    target.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000');
    source.exec('BEGIN');
    const result=importInitialTopics({source,target,botId:process.env.TELEGRAM_BOT_ID,chatId:process.env.STORAGE_CHAT_ID});
    source.exec('COMMIT');
    console.log('Verified offline topic import PASS',result);
  }finally{if(target)target.close();source.close();}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{main();}catch{console.error('Offline topic import refused; reconcile private journals. No Telegram requests made.');process.exitCode=1;}
}
