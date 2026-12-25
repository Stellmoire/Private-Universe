import {constants} from 'node:fs';
import {open,realpath} from 'node:fs/promises';
import {isAbsolute,join,relative,sep} from 'node:path';
import {MediaUnavailable,DEFAULT_MEDIA_LIMIT} from './media-storage.mjs';

const LOCAL_API='http://telegram-bot-api:8081';
const CLOUD_API='https://api.telegram.org';
export const CLOUD_MEDIA_LIMIT=20*1024*1024;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const identifier=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,1024}$/.test(s);
const within=(root,path)=>{const rel=relative(root,path);return Boolean(rel)&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep);};

async function jsonBounded(response){
  if(!response.body)throw new Error('Empty API reply');
  const reader=response.body.getReader(), chunks=[];
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>1048576)throw new Error('Oversized API reply');
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

export class TelegramStorageError extends MediaUnavailable {
  constructor(retryAfter=null){super('Telegram storage request failed');this.retryAfter=retryAfter;}
}

// Only for an isolated, private, official --local server and its read-only
// media mount, using the explicitly configured storage identity. Never expose API URLs/errors.
export function createLocalTelegramTransport(options){
  return createTelegramTransport({...options,cloud:false});
}
// Explicit cloud bridge while the existing bot remains on cloud. Never fall
// back automatically from local transport, or run cloud logout here.
export function createCloudTelegramTransport(options){
  return createTelegramTransport({...options,cloud:true,maxBytes:options.maxBytes??CLOUD_MEDIA_LIMIT});
}
function createTelegramTransport({token,chatId,mediaRoot,fetchImpl=fetch,maxBytes=DEFAULT_MEDIA_LIMIT,timeoutMs=120000,forum=false,cloud}){
  const API=cloud?CLOUD_API:LOCAL_API;
  if(typeof token!=='string'||!/^([1-9][0-9]{0,15}):[A-Za-z0-9_-]{20,128}$/.test(token)||
    typeof chatId!=='string'||!/^-[1-9][0-9]{0,15}$/.test(chatId)||
    (!cloud&&(typeof mediaRoot!=='string'||!isAbsolute(mediaRoot)))||!positive(maxBytes)||(cloud&&maxBytes>CLOUD_MEDIA_LIMIT)||!positive(timeoutMs)||typeof forum!=='boolean')
    throw new TypeError('Invalid private storage configuration');
  const botId=token.split(':')[0];
  const checkSize=n=>positive(n)&&n<=maxBytes;
  async function call(method,body){
    try{
      // The hosted API rejects empty multipart bodies (notably getMe).
      // Use JSON for parameter-only cloud requests; preserve multipart uploads
      // and the already established Local Bot API transport.
      const json=cloud&&method!=='sendDocument';
      const response=await fetchImpl(API+'/bot'+token+'/'+method,{
        method:'POST',body:json?JSON.stringify(Object.fromEntries(body)):body,
        ...(json?{headers:{'content-type':'application/json'}}:{}),
        redirect:'error',signal:AbortSignal.timeout(timeoutMs)
      });
      const value=await jsonBounded(response);
      if(!response.ok||value?.ok!==true){
        const retry=value?.parameters?.retry_after;
        throw new TelegramStorageError(positive(retry)?Math.min(retry,86400):null);
      }
      return value.result;
    }catch(error){
      if(error instanceof TelegramStorageError)throw error;
      throw new TelegramStorageError();
    }
  }
  function form(fields){const f=new FormData();for(const [k,v] of Object.entries(fields))f.set(k,v);return f;}
  async function readLocal(path,size){
    let file;
    try{
      if(typeof path!=='string'||!isAbsolute(path)||!checkSize(size))throw new Error();
      const root=await realpath(mediaRoot), expected=join(root,token);
      if(await realpath(expected)!==expected)throw new Error();
      // Require the official server's absolute path within this bot's media
      // directory. The dedicated mount must be read-only for this process.
      if(!within(expected,path))throw new Error();
      const resolved=await realpath(path);
      if(!within(expected,resolved)||resolved!==path)throw new Error();
      file=await open(resolved,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      const stat=await file.stat();
      if(!stat.isFile()||stat.size!==size)throw new Error();
      const bytes=Buffer.alloc(size);
      let offset=0;
      while(offset<size){
        const {bytesRead}=await file.read(bytes,offset,size-offset,offset);
        if(!bytesRead)throw new Error();
        offset+=bytesRead;
      }
      const extra=Buffer.alloc(1);
      if((await file.read(extra,0,1,size)).bytesRead!==0)throw new Error();
      return bytes;
    }catch{throw new MediaUnavailable('Local media unavailable or invalid');}
    finally{if(file)await file.close().catch(()=>{});}
  }
  async function readCloud(path,size){
    try{
      // Telegram supplies a relative file path, not a URL. Reject traversal,
      // escaped characters, query strings, and any alternate destination.
      if(typeof path!=='string'||path.length>1024||!checkSize(size)||
        !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/.test(path))throw new Error();
      const response=await fetchImpl(CLOUD_API+'/file/bot'+token+'/'+path,{
        method:'GET',redirect:'error',signal:AbortSignal.timeout(timeoutMs)
      });
      if(!response.ok||!response.body){await response.body?.cancel().catch(()=>{});throw new Error();}
      const reader=response.body.getReader(),bytes=Buffer.alloc(size);
      let offset=0;
      try{
        const len=response.headers.get('content-length');
        if(len!==null&&Number(len)!==size)throw new Error();
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          if(value.byteLength>size-offset)throw new Error();
          bytes.set(value,offset);offset+=value.byteLength;
        }
        if(offset!==size)throw new Error();
        return bytes;
      }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    }catch{throw new MediaUnavailable('Cloud media unavailable or invalid');}
  }
  return {
    botId,chatId,maxBytes,
    async verifyIdentity(){
      const me=await call('getMe',form({}));
      if(String(me?.id)!==botId||me?.is_bot!==true)throw new MediaUnavailable('Storage bot identity mismatch');
      const chat=await call('getChat',form({chat_id:chatId}));
      if(String(chat?.id)!==chatId||(forum?(chat?.type!=='supergroup'||chat?.is_forum!==true):chat?.type!=='channel'))throw new MediaUnavailable('Storage chat mismatch');
      // Bot API cannot establish that a channel has never been public or that
      // only intended members have access; that remains an operator gate.
      if(chat.username||chat.active_usernames?.length)throw new MediaUnavailable('Storage chat is public');
      if(forum){
        const member=await call('getChatMember',form({chat_id:chatId,user_id:botId}));
        if(member?.status!=='administrator'||member?.can_manage_topics!==true||String(member?.user?.id)!==botId)
          throw new MediaUnavailable('Storage topic permission missing');
      }
    },
    async createTopic(name){
      if(!forum||typeof name!=='string'||!name.trim()||[...name].length>128)throw new MediaUnavailable('Invalid storage topic');
      const topic=await call('createForumTopic',form({chat_id:chatId,name}));
      if(!positive(topic?.message_thread_id)||topic.message_thread_id===1)throw new MediaUnavailable('Invalid storage topic receipt');
      return {chatId,threadId:topic.message_thread_id};
    },
    async sendDocument(bytes,d){
      if(!Buffer.isBuffer(bytes)||!checkSize(bytes.length)||d?.size!==bytes.length||
        !/^[a-f0-9]{64}$/.test(d?.sha??'')||! /^(?:(?:image|video|audio)\/[a-z0-9.+-]{1,64}|application\/octet-stream)$/.test(d?.mime??''))
        throw new MediaUnavailable('Invalid document');
      if(forum&&(!positive(d.threadId)||d.threadId===1)||!forum&&d.threadId!==undefined)throw new MediaUnavailable('Invalid document destination');
      const body=form({chat_id:chatId,protect_content:'true',disable_notification:'true'});
      if(forum)body.set('message_thread_id',String(d.threadId));
      body.set('document',new Blob([bytes],{type:d.mime}),d.sha+'.bin');
      const result=await call('sendDocument',body),doc=result?.document;
      if(String(result?.chat?.id)!==chatId||(forum&&result?.message_thread_id!==d.threadId)||!positive(result?.message_id)||!identifier(doc?.file_id)||
        !identifier(doc?.file_unique_id)||doc?.file_size!==d.size)
        throw new MediaUnavailable('Invalid Telegram receipt');
      return {chatId,messageId:result.message_id,fileId:doc.file_id,fileUniqueId:doc.file_unique_id,size:d.size,...(forum?{threadId:d.threadId}:{})};
    },
    async fetchOriginal(receipt,{maxBytes:bound}){
      if(receipt?.chatId!==chatId||!identifier(receipt.fileId)||!identifier(receipt.fileUniqueId)||
        !checkSize(receipt.size)||!positive(bound)||receipt.size>bound)
        throw new MediaUnavailable('Invalid original reference');
      const info=await call('getFile',form({file_id:receipt.fileId}));
      if(info?.file_unique_id!==receipt.fileUniqueId||info?.file_size!==receipt.size)
        throw new MediaUnavailable('Telegram original identity mismatch');
      return cloud?readCloud(info.file_path,receipt.size):readLocal(info.file_path,receipt.size);
    }
  };
}

// Bind a private journal to one bot/channel. Never silently reinterpret
// file_id values after changing storage accounts.
export function bindStorageIdentity(db,{botId,chatId}){
  if(typeof botId!=='string'||! /^[1-9][0-9]{0,15}$/.test(botId)||
    typeof chatId!=='string'||!/^-[1-9][0-9]{0,15}$/.test(chatId))
    throw new TypeError('Invalid storage identity');
  db.exec('CREATE TABLE IF NOT EXISTS media_storage_identity(id INTEGER PRIMARY KEY CHECK(id=1),bot_id TEXT NOT NULL,chat_id TEXT NOT NULL)');
  db.exec('BEGIN IMMEDIATE');
  try{
    const existing=db.prepare('SELECT bot_id,chat_id FROM media_storage_identity WHERE id=1').get();
    if(existing){
      if(existing.bot_id!==botId||existing.chat_id!==chatId)throw new MediaUnavailable('Storage identity mismatch');
    }else{
      const journal=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='media_receipts'").get();
      if(journal&&db.prepare('SELECT 1 FROM media_receipts LIMIT 1').get())throw new MediaUnavailable('Existing receipts require identity reconciliation');
      db.prepare('INSERT INTO media_storage_identity VALUES(1,?,?)').run(botId,chatId);
    }
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
}
