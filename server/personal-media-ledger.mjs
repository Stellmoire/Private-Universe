// #159: optional durable encrypted My Space upload journal. This is intentionally
// NOT provisioned on application startup: operator-only migration and complete
// remote backup/restore acceptance are release prerequisites.
import {createHash} from 'node:crypto';
import {MediaUnavailable,DEFAULT_MEDIA_LIMIT} from './media-storage.mjs';

const SHA=/^[0-9a-f]{64}$/;
const KEY=/^[a-z0-9][a-z0-9._-]{0,31}$/;
const MIME=/^(?:image\/[a-z0-9.+-]{1,64}|video\/mp4)$/;
const valid=n=>Number.isSafeInteger(n)&&n>0;
const hash=b=>createHash('sha256').update(b).digest('hex');
const fail=()=>new MediaUnavailable('Personal media upload requires reconciliation');

// Additive, reviewed migration for EACH registered personal workspace only.
// Deliberately separate from the currently deployed personal schema and
// unavailable to runtime until an offline migration/backup protocol is shipped.
export const personalMediaLedgerDdl=`CREATE TABLE personal_media_outbox (
  original_sha TEXT PRIMARY KEY REFERENCES blobs(sha) ON DELETE CASCADE
    CHECK (original_sha ~ '^[0-9a-f]{64}$'),
  cipher_sha TEXT NOT NULL UNIQUE CHECK (cipher_sha ~ '^[0-9a-f]{64}$'),
  cipher_size BIGINT NOT NULL CHECK (cipher_size BETWEEN 1 AND 20971520),
  original_size BIGINT NOT NULL CHECK (original_size BETWEEN 1 AND 16777216),
  original_mime TEXT NOT NULL CHECK (original_mime ~ '^(image/[a-z0-9.+-]{1,64}|video/mp4)$'),
  key_id TEXT NOT NULL CHECK (key_id ~ '^[a-z0-9][a-z0-9._-]{0,31}$'),
  format BIGINT NOT NULL CHECK (format=1),
  ciphertext BYTEA,
  state TEXT NOT NULL CHECK (state IN ('pending','uncertain','received','confirmed')),
  chat_id TEXT,
  thread_id BIGINT,
  message_id BIGINT,
  file_id TEXT,
  file_unique_id TEXT,
  CHECK ((state IN ('pending','uncertain') AND ciphertext IS NOT NULL AND chat_id IS NULL
          AND thread_id IS NULL AND message_id IS NULL AND file_id IS NULL AND file_unique_id IS NULL)
    OR (state='received' AND ciphertext IS NOT NULL AND chat_id IS NOT NULL
          AND thread_id>1 AND message_id>0 AND file_id IS NOT NULL AND file_unique_id IS NOT NULL)
    OR (state='confirmed' AND ciphertext IS NULL AND chat_id IS NOT NULL
          AND thread_id>1 AND message_id>0 AND file_id IS NOT NULL AND file_unique_id IS NOT NULL))
);`;
export const personalMediaLedgerIndex='CREATE INDEX personal_media_outbox_state ON personal_media_outbox(state,original_sha)';
const cols=`original_sha AS "originalSha",cipher_sha AS "cipherSha",
  cipher_size AS "cipherSize",original_size AS "originalSize",original_mime AS mime,
  key_id AS "keyId",format,ciphertext,state,chat_id AS "chatId",thread_id AS "threadId",
  message_id AS "messageId",file_id AS "fileId",file_unique_id AS "fileUniqueId"`;

function receiptOf(row){
  return {chatId:row.chatId,threadId:row.threadId,messageId:row.messageId,
    fileId:row.fileId,fileUniqueId:row.fileUniqueId,size:row.cipherSize};
}
function recorded(row){
  return {workspace:null,cipherSha:row.cipherSha,cipherSize:row.cipherSize,
    originalSha:row.originalSha,originalSize:row.originalSize,
    mime:row.mime,format:row.format,keyId:row.keyId,receipt:receiptOf(row)};
}
// Callers only get the ledger via a server-side authenticated personal
// workspace. The callbacks are already scoped to a verified Postgres schema.
// No client-controlled workspace ID, raw SQL schema or user ID is accepted.
export function createPersonalMediaLedger({read,write,relay,workspace}){
  if(typeof read!=='function'||typeof write!=='function'||!SHA.test(workspace??'')||
    relay?.workspace!==workspace||typeof relay.prepareOriginal!=='function'||
    typeof relay.uploadOnce!=='function'||typeof relay.readOriginal!=='function')
    throw new TypeError('Invalid private media ledger boundary');
  const get=sha=>read(q=>q.one('SELECT '+cols+' FROM personal_media_outbox WHERE original_sha=$1',sha));
  function describe(row){
    if(!row)return null;
    const record={...recorded(row),workspace,topicDeviceId:relay.topic.deviceId};
    return record;
  }
  async function prepare(original,mime){
    if(!Buffer.isBuffer(original)||original.length>DEFAULT_MEDIA_LIMIT||!MIME.test(mime??''))throw fail();
    const prepared=relay.prepareOriginal(original,mime);
    if(!SHA.test(prepared.originalSha)||!SHA.test(prepared.cipherSha)||!KEY.test(prepared.keyId)||
      !valid(prepared.originalSize)||!valid(prepared.cipherSize)||prepared.cipherSize>DEFAULT_MEDIA_LIMIT||
      prepared.cipherSize!==prepared.ciphertext?.length||hash(prepared.ciphertext)!==prepared.cipherSha)
      throw fail();
    // Never queue an arbitrary image absent from *this* workspace. Dedup
    // remains local to the authenticated workspace schema.
    const inserted=await write(q=>q.run(`INSERT INTO personal_media_outbox
      (original_sha,cipher_sha,cipher_size,original_size,original_mime,key_id,format,ciphertext,state)
      SELECT b.sha,$2,$3,$4,$5,$6,$7,$8,'pending'
      FROM blobs b WHERE b.sha=$1 AND b.original_location='local'
      AND b.original_size=$4 AND b.mime=$5
      ON CONFLICT DO NOTHING`,prepared.originalSha,prepared.cipherSha,prepared.cipherSize,
      prepared.originalSize,prepared.mime,prepared.keyId,prepared.format,prepared.ciphertext));
    if(inserted!==1)throw fail();
    return prepared.originalSha;
  }
  async function deliver(originalSha){
    if(!SHA.test(originalSha))throw fail();
    // This transition COMMITs BEFORE any external side effect. A crash or
    // exception after it leaves an intentionally blocked 'uncertain' record.
    const row=await write(q=>q.one(`UPDATE personal_media_outbox
      SET state='uncertain' WHERE original_sha=$1 AND state='pending'
      RETURNING `+cols,originalSha));
    if(!row||!Buffer.isBuffer(row.ciphertext)||row.ciphertext.length!==row.cipherSize||
      hash(row.ciphertext)!==row.cipherSha)throw fail();
    const prepared={ciphertext:row.ciphertext,cipherSha:row.cipherSha,cipherSize:row.cipherSize,
      originalSha:row.originalSha,originalSize:row.originalSize,
      mime:row.mime,keyId:row.keyId,format:row.format};
    // uploadOnce performs a verified readback, but if the send succeeds and
    // DB receipt update fails, the state stays 'uncertain'—never send again.
    await relay.uploadOnce(prepared,{onReceipt:async receipt=>{
      if(receipt?.workspace!==workspace||receipt.originalSha!==originalSha||
        receipt.cipherSha!==row.cipherSha||receipt.receipt?.chatId===undefined)
        throw fail();
      const r=receipt.receipt;
      const updated=await write(q=>q.run(`UPDATE personal_media_outbox
        SET state='received',chat_id=$2,thread_id=$3,message_id=$4,file_id=$5,file_unique_id=$6
        WHERE original_sha=$1 AND state='uncertain' AND cipher_sha=$7 AND ciphertext IS NOT NULL`,
        originalSha,r.chatId,r.threadId,r.messageId,r.fileId,r.fileUniqueId,row.cipherSha));
      if(updated!==1)throw fail();
    }});
    await confirmReceived(originalSha);
    return describe(await get(originalSha));
  }
  async function confirmReceived(originalSha){
    if(!SHA.test(originalSha))throw fail();
    const row=await get(originalSha);
    if(!row||row.state!=='received')throw fail();
    // Must authenticate an independent remote readback. A confirmed receipt
    // proves Telegram has encrypted bytes, not that anyone may read originals.
    const bytes=await relay.readOriginal(describe(row));
    if(!Buffer.isBuffer(bytes)||bytes.length!==row.originalSize||hash(bytes)!==originalSha)
      throw fail();
    const changed=await write(q=>q.run(`UPDATE personal_media_outbox
      SET state='confirmed',ciphertext=NULL
      WHERE original_sha=$1 AND state='received' AND cipher_sha=$2`,
      originalSha,row.cipherSha));
    if(changed!==1)throw fail();
    return true;
  }
  async function confirmedIdentity(originalSha){
    if(!SHA.test(originalSha))throw fail();
    const row=await get(originalSha);
    if(!row||row.state!=='confirmed')throw fail();
    // Namespaced by the authenticated workspace; includes the verified
    // ciphertext receipt and encryption version, not just original SHA.
    return JSON.stringify([workspace,row.originalSha,row.originalSize,row.mime,
      row.cipherSha,row.cipherSize,row.keyId,row.format,row.chatId,
      row.threadId,row.messageId,row.fileId,row.fileUniqueId]);
  }
  async function restoreConfirmed(originalSha){
    if(!SHA.test(originalSha))throw fail();
    const row=await get(originalSha);
    if(!row||row.state!=='confirmed')throw fail();
    return relay.readOriginal(describe(row));
  }
  async function status(originalSha){
    if(!SHA.test(originalSha))throw fail();
    const row=await get(originalSha);
    return row?{state:row.state,originalSha:row.originalSha,cipherSha:row.cipherSha,
      hasStaging:Boolean(row.ciphertext)}:null;
  }
  async function nextAction(){
    const row=await read(q=>q.one("SELECT original_sha AS sha,state FROM personal_media_outbox WHERE state IN ('received','pending') ORDER BY CASE state WHEN 'received' THEN 0 ELSE 1 END,original_sha LIMIT 1"));
    return row?{sha:row.sha,state:row.state}:null;
  }
  return Object.freeze({workspace,prepare,deliver,confirmReceived,confirmedIdentity,restoreConfirmed,status,nextAction});
}
