// Canonical storage only. Every reservation commits before an external call.
// No network within database transactions; pending and uncertain never resend.
import {createVerifiedMediaStorage,MediaUnavailable,receiptOf} from './media-storage.mjs';
import {createDeviceTopics} from './device-storage-topics.mjs';
import {createOriginalReadCache} from './original-read-cache.mjs';
import {openPrivateMediaFiles} from './private-media-files.mjs';

const shaPattern=/^[a-f0-9]{64}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const receiptSql='SELECT sha,size,mime,state,chat_id AS "chatId",message_id AS "messageId",file_id AS "fileId",file_unique_id AS "fileUniqueId",thread_id AS "threadId" FROM media_receipts WHERE sha=$1';
const topicSql='SELECT device_id AS "deviceId",chat_id AS "chatId",title,state,thread_id AS "threadId" FROM media_device_topics WHERE device_id=$1';
const requireReceipt=(ok,message)=>{if(!ok)throw new MediaUnavailable(message);};

export async function createPostgresStorageWorker({read,write,mediaRoot,transport,now=()=>Date.now(),remoteOnly=false}){
  if(typeof remoteOnly!=='boolean')throw new TypeError('Invalid original retention mode');
  const {botId,chatId}=transport??{};
  if(typeof botId!=='string'||!/^[1-9][0-9]{0,15}$/.test(botId)||typeof chatId!=='string'||!/^-[1-9][0-9]{0,15}$/.test(chatId)||
    typeof transport.createTopic!=='function'||typeof transport.sendDocument!=='function'||typeof transport.fetchOriginal!=='function')
    throw new TypeError('Invalid storage identity or transport');
  await write(async q=>{
    const existing=await q.one('SELECT bot_id,chat_id FROM media_storage_identity WHERE id=1');
    if(existing)requireReceipt(existing.bot_id===botId&&existing.chat_id===chatId,'Storage identity mismatch');
    else{
      requireReceipt(!await q.one('SELECT 1 FROM media_receipts LIMIT 1')&&!await q.one('SELECT 1 FROM media_device_topics LIMIT 1'),'Existing storage journal requires reconciliation');
      await q.run('INSERT INTO media_storage_identity(id,bot_id,chat_id) VALUES(1,$1,$2)',botId,chatId);
    }
    requireReceipt(!await q.one('SELECT 1 FROM media_device_topics WHERE chat_id<>$1 LIMIT 1',chatId)&&
      !await q.one('SELECT 1 FROM media_receipts WHERE chat_id IS NOT NULL AND chat_id<>$1 LIMIT 1',chatId),'Storage forum changed; reconcile existing bindings');
  });
  const journal={
    get:sha=>read(async q=>await q.one(receiptSql,sha)??null),
    reserve(sha,size,mime){
      if(typeof sha!=='string'||!shaPattern.test(sha)||!positive(size)||typeof mime!=='string'||!/^(image|video|audio)\/[a-z0-9.+-]{1,64}$/.test(mime))throw new TypeError('Invalid media descriptor');
      return write(async q=>{
        // A purged or missing source cannot start a new upload.
        if(!await q.one("SELECT 1 FROM blobs b JOIN storage_media_outbox o ON o.sha=b.sha WHERE b.sha=$1 AND b.original_location='local' AND b.original_size=$2 AND b.mime=$3",sha,size,mime))return false;
        return await q.run("INSERT INTO media_receipts(sha,size,mime,state) VALUES($1,$2,$3,'pending') ON CONFLICT(sha) DO NOTHING",sha,size,mime)===1;
      });
    },
    markUncertain:sha=>write(async q=>await q.run("UPDATE media_receipts SET state='uncertain' WHERE sha=$1 AND state='pending'",sha)===1),
    record(sha,value){
      return write(async q=>{
        const row=await q.one(receiptSql,sha);
        requireReceipt(row?.state==='pending','Storage receipt state conflict');
        const r=receiptOf(value,row.size);
        requireReceipt(r.chatId===chatId,'Storage receipt identity mismatch');
        requireReceipt(await q.run("UPDATE media_receipts SET state='received',chat_id=$1,message_id=$2,file_id=$3,file_unique_id=$4,thread_id=$5 WHERE sha=$6 AND state='pending'",r.chatId,r.messageId,r.fileId,r.fileUniqueId,r.threadId??null,sha)===1,'Storage receipt state conflict');
      });
    },
    confirm:sha=>write(async q=>{
      if(await q.run("UPDATE media_receipts SET state='confirmed' WHERE sha=$1 AND state='received'",sha)!==1)
        requireReceipt((await q.one(receiptSql,sha))?.state==='confirmed','Storage confirmation conflict');
    })
  };
  const topics={
    get:id=>read(async q=>await q.one(topicSql,id)??null),
    reserve(id,title){
      if(!positive(id)||typeof title!=='string'||!title.trim()||[...title].length>128)throw new TypeError('Invalid topic descriptor');
      return write(async q=>await q.run("INSERT INTO media_device_topics(device_id,chat_id,title,state) SELECT h.id,$2,$3,'pending' FROM phones h JOIN storage_device_outbox o ON o.device_id=h.id WHERE h.id=$1 ON CONFLICT(device_id) DO NOTHING",id,chatId,title)===1);
    },
    markUncertain:id=>write(async q=>await q.run("UPDATE media_device_topics SET state='uncertain' WHERE device_id=$1 AND state='pending'",id)===1),
    record(id,r){
      requireReceipt(r?.chatId===chatId&&positive(r.threadId)&&r.threadId!==1,'Invalid topic receipt');
      return write(async q=>{
        requireReceipt(await q.run("UPDATE media_device_topics SET state='confirmed',thread_id=$1 WHERE device_id=$2 AND chat_id=$3 AND state='pending'",r.threadId,id,chatId)===1,'Topic binding conflict');
        return q.one(topicSql,id);
      });
    }
  };
  const devices=createDeviceTopics({journal:topics,transport});
  const verified=createVerifiedMediaStorage({journal,transport});
  let busy=false,waitingRead=null;
  function release(){
    if(waitingRead){waitingRead();return;}
    busy=false;
  }
  const cache=createOriginalReadCache({journal,asyncJournal:true,fetchOriginal:async sha=>{
    if(busy){
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>{waitingRead=null;reject(new MediaUnavailable('Storage busy'));},5000);
        waitingRead=()=>{clearTimeout(timeout);waitingRead=null;resolve();};
      });
    }else busy=true;
    try{return await verified.readOriginal(sha);}
    finally{release();}
  }});
  const defer=row=>write(q=>q.run('UPDATE storage_media_outbox SET attempts=LEAST(attempts+1,20),next_attempt_at=$1 WHERE sha=$2',now()+Math.min(3600000,60000*2**Math.min(6,row.attempts)),row.sha));
  const localFiles=()=>openPrivateMediaFiles({root:mediaRoot});
  async function evictOneConfirmed(){
    // Only canonical records with an exact confirmed receipt can lose local bytes.
    // The remote readback is fresh; the earlier upload verification alone is not
    // proof that Telegram still has the document at eviction time.
    const d=await read(q=>q.one(`SELECT b.sha,b.original_size,b.mime,
      r.file_id AS "fileId",r.file_unique_id AS "fileUniqueId",
      r.message_id AS "messageId"
      FROM blobs b JOIN media_receipts r ON r.sha=b.sha
      WHERE b.original_location='local' AND r.state='confirmed'
        AND r.chat_id=$1 AND r.size=b.original_size AND r.mime=b.mime
      ORDER BY b.sha LIMIT 1`,chatId));
    if(!d)return false;
    await verified.readOriginal(d.sha);
    const verifiedReceipt=await journal.get(d.sha);
    requireReceipt(verifiedReceipt?.state==='confirmed'&&
      verifiedReceipt.fileId===d.fileId&&verifiedReceipt.messageId===d.messageId&&
      verifiedReceipt.fileUniqueId===d.fileUniqueId,
      'Canonical remote receipt changed after readback');
    const changed=await write(async q=>{
      const updated=await q.run(`UPDATE blobs AS b SET original_location='remote'
        FROM media_receipts AS r
        WHERE b.sha=$1 AND b.sha=r.sha AND b.original_location='local'
          AND r.state='confirmed' AND r.chat_id=$2
          AND r.size=b.original_size AND r.mime=b.mime
          AND r.file_id=$3 AND r.message_id=$4 AND r.file_unique_id=$5`,
        d.sha,chatId,d.fileId,d.messageId,d.fileUniqueId);
      if(updated===1){
        requireReceipt(await q.run('UPDATE storage_usage SET bytes=bytes-$1 WHERE id=1 AND bytes>=$1',d.original_size)===1,'Media accounting mismatch');
      }
      return updated===1;
    });
    if(!changed)return false;
    // A crash between commit and unlink leaves recoverable local residue,
    // never an untracked remote-only original without a confirmed receipt.
    localFiles().removeVerifiedOriginal(d);
    return true;
  }
  async function reconcileCommittedOriginals({maxRemovals=2}={}){
    if(!remoteOnly)return 0;
    if(!Number.isSafeInteger(maxRemovals)||maxRemovals<1||maxRemovals>10)
      throw new MediaUnavailable('Invalid residual cleanup batch');
    // Startup recovery of files left by a crash after a successful metadata
    // commit. Never touch files without their still-confirmed receipt.
    const rows=await read(q=>q.all(`SELECT b.sha,b.original_size,r.file_id AS "fileId",
      r.file_unique_id AS "fileUniqueId",r.message_id AS "messageId"
      FROM blobs b JOIN media_receipts r ON r.sha=b.sha
      WHERE b.original_location='remote' AND r.state='confirmed'
        AND r.chat_id=$1 AND r.size=b.original_size AND r.mime=b.mime
      ORDER BY b.sha`,chatId));
    let removed=0;
    for(const d of rows){
      // A stale Telegram receipt must never cause deletion of the last local
      // residual copy after a restart. Missing local files need no readback.
      try{localFiles().read(d,'original');}
      catch(error){if(error.code==='ENOENT')continue;throw error;}
      try{
        await verified.readOriginal(d.sha);
        const receipt=await journal.get(d.sha);
        if(receipt?.state!=='confirmed'||receipt.fileId!==d.fileId||
          receipt.messageId!==d.messageId||receipt.fileUniqueId!==d.fileUniqueId)continue;
      }catch{continue;}
      if(localFiles().removeVerifiedOriginal(d))removed++;
      if(removed>=maxRemovals)break;
    }
    return removed;
  }
  async function step(){
    if(busy)return {state:'busy'};
    busy=true;
    let selected=null;
    try{
      const phone=await read(q=>q.one('SELECT h.id,h.name FROM storage_device_outbox o JOIN phones h ON h.id=o.device_id LEFT JOIN media_device_topics t ON t.device_id=h.id WHERE t.device_id IS NULL ORDER BY h.id LIMIT 1'));
      if(phone){await devices.ensureTopic(phone.id,phone.name);return {state:'topic-confirmed'};}
      selected=await read(q=>q.one(`SELECT o.sha,o.device_id,b.mime,b.original_size,b.original_location,b.thumb_sha,b.thumb_size,o.attempts,t.thread_id
        FROM storage_media_outbox o JOIN blobs b ON b.sha=o.sha JOIN media_device_topics t ON t.device_id=o.device_id AND t.state='confirmed'
        LEFT JOIN media_receipts r ON r.sha=o.sha
        WHERE (r.sha IS NULL OR r.state='received') AND o.next_attempt_at<=$1
        ORDER BY o.next_attempt_at,o.sha LIMIT 1`,now()));
      if(!selected){
        if(remoteOnly){
          const cleaned=await reconcileCommittedOriginals({maxRemovals:2});
          if(cleaned)return {state:'residual-cleaned',count:cleaned};
          if(await evictOneConfirmed())return {state:'original-remote-only'};
        }
        return {state:'idle'};
      }
      const row=selected;
      if(row.original_location!=='local'){await defer(row);return {state:'blocked'};}
      if(Number.isSafeInteger(transport.maxBytes)&&row.original_size>transport.maxBytes){await defer(row);return {state:'deferred'};}
      let bytes;
      try{bytes=openPrivateMediaFiles({root:mediaRoot}).read(row,'original');}
      catch{await defer(row);return {state:'blocked'};}
      const storage=createVerifiedMediaStorage({journal,transport:{
        async sendDocument(bytes,descriptor){
          const r=await transport.sendDocument(bytes,{...descriptor,threadId:row.thread_id});
          requireReceipt(r?.chatId===chatId&&r.threadId===row.thread_id,'Storage receipt topic mismatch');
          return r;
        },
        fetchOriginal:(r,limits)=>transport.fetchOriginal(r,limits)
      }});
      await storage.saveOriginal(bytes,row.mime);
      await write(q=>q.run('UPDATE storage_media_outbox SET attempts=0,next_attempt_at=0 WHERE sha=$1',row.sha));
      return {state:'media-confirmed'};
    }catch(error){
      if(error instanceof MediaUnavailable){if(selected)await defer(selected);return {state:'deferred'};}
      throw error;
    }finally{release();}
  }
  return Object.freeze({step,reconcileCommittedOriginals,readCachedOriginal:cache.read,
    async hasConfirmedOriginal(ref){
      const row=await journal.get(ref.sha);
      return row?.state==='confirmed'&&row.size===ref.size&&row.mime===ref.mime&&row.chatId===chatId;
    }});
}
