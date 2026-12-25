import { createHash } from 'node:crypto';

// Internal storage boundary. No credentials, real network or runtime activation here.
// An adapter must enforce maxBytes while reading, before allocating unbounded memory.
export const DEFAULT_MEDIA_LIMIT = 100 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const validSha = sha => typeof sha === 'string' && /^[a-f0-9]{64}$/.test(sha);
const positive = n => Number.isSafeInteger(n) && n > 0;
const identifier = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,1024}$/.test(s);
const validChat = s => typeof s === 'string' && /^-?[1-9][0-9]{0,15}$/.test(s);
const validMime = s => typeof s === 'string' && /^(?:(?:image|video|audio)\/[a-z0-9.+-]{1,64}|application\/octet-stream)$/.test(s);
export class MediaUnavailable extends Error {}

export function receiptOf(value, size) {
  if (!value || !validChat(value.chatId) || !positive(value.messageId) ||
      !identifier(value.fileId) || !identifier(value.fileUniqueId) || value.size !== size ||
      (value.threadId!=null&&(!positive(value.threadId)||value.threadId===1)))
    throw new MediaUnavailable('Invalid storage receipt');
  return {chatId:value.chatId, messageId:value.messageId, fileId:value.fileId,
    fileUniqueId:value.fileUniqueId, size, ...(value.threadId!=null?{threadId:value.threadId}:{})};
}

// This additive journal is not yet attached to the gallery. No deletion of local
// originals is performed here. One dedicated storage identity per database.
export function createMediaJournal(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS media_receipts(
    sha TEXT PRIMARY KEY CHECK(length(sha)=64),
    size INTEGER NOT NULL CHECK(size>0),
    mime TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','uncertain','received','confirmed')),
    chat_id TEXT,
    message_id INTEGER,
    file_id TEXT,
    file_unique_id TEXT,
    thread_id INTEGER CHECK(thread_id IS NULL OR thread_id>1),
    CHECK((state IN ('pending','uncertain') AND chat_id IS NULL AND message_id IS NULL
      AND file_id IS NULL AND file_unique_id IS NULL) OR
      (state IN ('received','confirmed') AND chat_id IS NOT NULL AND message_id IS NOT NULL
      AND file_id IS NOT NULL AND file_unique_id IS NOT NULL))
  )`);
  db.exec('BEGIN IMMEDIATE');
  try{
    if(!db.prepare('PRAGMA table_info(media_receipts)').all().some(c=>c.name==='thread_id'))
      db.exec('ALTER TABLE media_receipts ADD COLUMN thread_id INTEGER CHECK(thread_id IS NULL OR thread_id>1)');
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  const select=db.prepare('SELECT sha,size,mime,state,chat_id AS chatId,message_id AS messageId,file_id AS fileId,file_unique_id AS fileUniqueId,thread_id AS threadId FROM media_receipts WHERE sha=?');
  const reserve=db.prepare("INSERT INTO media_receipts(sha,size,mime,state) VALUES(?,?,?,'pending') ON CONFLICT(sha) DO NOTHING");
  const uncertain=db.prepare("UPDATE media_receipts SET state='uncertain' WHERE sha=? AND state='pending'");
  const received=db.prepare("UPDATE media_receipts SET state='received',chat_id=?,message_id=?,file_id=?,file_unique_id=?,thread_id=? WHERE sha=? AND state='pending'");
  const confirm=db.prepare("UPDATE media_receipts SET state='confirmed' WHERE sha=? AND state='received'");
  return {
    get:sha=>select.get(sha)??null,
    reserve(sha,size,mime){
      if(!validSha(sha)||!positive(size)||!validMime(mime))throw new TypeError('Invalid media descriptor');
      return reserve.run(sha,size,mime).changes===1;
    },
    markUncertain:sha=>uncertain.run(sha).changes===1,
    record(sha,value){
      const row=select.get(sha);
      if(!row||row.state!=='pending')throw new MediaUnavailable('Storage receipt state conflict');
      const r=receiptOf(value,row.size);
      if(received.run(r.chatId,r.messageId,r.fileId,r.fileUniqueId,r.threadId??null,sha).changes!==1)
        throw new MediaUnavailable('Storage receipt state conflict');
    },
    confirm(sha){
      if(confirm.run(sha).changes!==1&&select.get(sha)?.state!=='confirmed')
        throw new MediaUnavailable('Storage confirmation conflict');
    }
  };
}

export function createVerifiedMediaStorage({journal,transport,maxBytes=DEFAULT_MEDIA_LIMIT}) {
  if(!positive(maxBytes)||typeof transport?.sendDocument!=='function'||typeof transport?.fetchOriginal!=='function')
    throw new TypeError('Invalid media storage configuration');
  function descriptor(bytes,mime){
    if(!Buffer.isBuffer(bytes)||!positive(bytes.length)||bytes.length>maxBytes||!validMime(mime))
      throw new MediaUnavailable('Invalid media size or type');
    return {sha:hash(bytes),size:bytes.length,mime};
  }
  async function readVerified(row){
    if(!row||!['received','confirmed'].includes(row.state)||row.size>maxBytes)
      throw new MediaUnavailable('Original is not available');
    let bytes;
    try{bytes=await transport.fetchOriginal(receiptOf(row,row.size),{maxBytes:row.size});}
    catch{throw new MediaUnavailable('Original retrieval failed');}
    if(!Buffer.isBuffer(bytes)||bytes.length!==row.size||hash(bytes)!==row.sha)
      throw new MediaUnavailable('Original integrity check failed');
    return bytes;
  }
  async function verify(sha){
    const row=await journal.get(sha);
    await readVerified(row);
    await journal.confirm(sha);
    return await journal.get(sha);
  }
  return {
    async saveOriginal(bytes,mime){
      const d=descriptor(bytes,mime);
      // Own a stable copy: caller mutation during an asynchronous upload cannot
      // change the already reserved content.
      const original=Buffer.from(bytes);
      if(!await journal.reserve(d.sha,d.size,d.mime)){
        const prior=await journal.get(d.sha);
        if(!prior||prior.size!==d.size||prior.mime!==d.mime)
          throw new MediaUnavailable('Storage descriptor conflict');
        if(prior.state==='confirmed')return prior;
        if(prior.state==='received')return verify(d.sha);
        // Pending/uncertain requests cannot be blindly retried: Telegram may
        // have accepted a document before its response was lost.
        throw new MediaUnavailable('Upload requires reconciliation');
      }
      try{
        const r=await transport.sendDocument(original,{...d});
        await journal.record(d.sha,r);
      }catch{
        await journal.markUncertain(d.sha);
        throw new MediaUnavailable('Upload requires reconciliation');
      }
      return verify(d.sha);
    },
    async readOriginal(sha){
      if(!validSha(sha))throw new MediaUnavailable('Invalid original reference');
      const row=await journal.get(sha);
      if(row?.state!=='confirmed')throw new MediaUnavailable('Original is not confirmed');
      return readVerified(row);
    }
  };
}
