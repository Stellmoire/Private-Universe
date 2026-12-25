// #159: a staged, encrypted My Space adapter over the existing authenticated
// Telegram relay. The caller must persist a prepared ciphertext + pending
// reservation BEFORE any network send. Never blindly resend after uncertainty.
import {createHash} from 'node:crypto';
import {createPersonalMediaCipher,personalStorageTopic} from './personal-media-crypto.mjs';
import {MediaUnavailable} from './media-storage.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const validReceipt=r=>r&&typeof r.chatId==='string'&&
  Number.isSafeInteger(r.threadId)&&r.threadId>1&&
  Number.isSafeInteger(r.messageId)&&r.messageId>0&&
  typeof r.fileId==='string'&&r.fileId.length>0&&
  typeof r.fileUniqueId==='string'&&r.fileUniqueId.length>0&&
  Number.isSafeInteger(r.size)&&r.size>0;
const unavailable=()=>new MediaUnavailable('Private relay original unavailable');

export function createPersonalEncryptedRelay({masterKey,workspace,transport,activeKeyId,keyIds,maxOriginalBytes}){
  if(typeof transport?.createTopic!=='function'||typeof transport?.sendDocument!=='function'||
    typeof transport?.fetchOriginal!=='function'||typeof transport.chatId!=='string'||
    !/^-[1-9][0-9]{0,15}$/.test(transport.chatId))
    throw new TypeError('Invalid private storage transport');
  const cipher=createPersonalMediaCipher({masterKey,workspace,activeKeyId,keyIds,maxOriginalBytes});
  const topic=personalStorageTopic(masterKey,workspace);
  const attempted=new WeakSet();

  // The result is opaque and must be saved in the caller's private, durable
  // outbox before uploadOnce. Staging is intentionally not an HTTP endpoint.
  const prepareOriginal=(bytes,mime)=>{
    const prepared=cipher.seal(bytes,mime);
    // Reject media beyond the relay's actual accepted payload size *before*
    // durable stage or a state transition to uncertain.
    if(Number.isSafeInteger(transport.maxBytes)&&prepared.cipherSize>transport.maxBytes)throw unavailable();
    return prepared;
  };
  async function uploadOnce(prepared,{onReceipt=null}={}){
    if(onReceipt!==null&&typeof onReceipt!=='function')throw new TypeError('Invalid receipt journal');
    if(!prepared||!Buffer.isBuffer(prepared.ciphertext))throw unavailable();
    // A one-shot process guard prevents accidental retries. Durable cross-restart
    // reconciliation is still required by the production outbox integration.
    if(attempted.has(prepared))throw new MediaUnavailable('Upload requires reconciliation');
    attempted.add(prepared);
    const check=cipher.open(prepared.ciphertext,prepared);
    if(sha(check)!==prepared.originalSha)throw unavailable();
    const assigned=await transport.createTopic(topic.title,topic.deviceId);
    if(assigned?.chatId!==transport.chatId||!Number.isSafeInteger(assigned.threadId)||assigned.threadId<=1)throw unavailable();
    if(Number.isSafeInteger(transport.maxBytes)&&prepared.cipherSize>transport.maxBytes)throw unavailable();
    // Only the *ciphertext* is sent. Its SHA-256, filename and MIME reveal
    // nothing of the original digest/type. The signed relay authenticates
    // this dedicated forum topic before accepting the bytes.
    const receipt=await transport.sendDocument(prepared.ciphertext,{
      sha:prepared.cipherSha,size:prepared.cipherSize,
      mime:'application/octet-stream',threadId:assigned.threadId
    });
    if(!validReceipt(receipt)||receipt.chatId!==transport.chatId||
      receipt.threadId!==assigned.threadId||receipt.size!==prepared.cipherSize)throw unavailable();
    const record=Object.freeze({
      workspace,cipherSha:prepared.cipherSha,cipherSize:prepared.cipherSize,
      originalSha:prepared.originalSha,originalSize:prepared.originalSize,
      mime:prepared.mime,format:prepared.format,keyId:prepared.keyId,
      topicDeviceId:topic.deviceId,receipt:Object.freeze({...receipt})
    });
    // A trusted durable outbox can commit the receipt BEFORE network readback.
    // If readback fails, a received entry can resume without sending again.
    if(onReceipt)await onReceipt(record);
    // Perform an independent full readback before the outbox may be marked
    // confirmed. This is separate from the Telegram send response.
    const recovered=await readOriginal(record);
    if(!recovered.equals(check))throw unavailable();
    return record;
  }
  async function readOriginal(record){
    if(!record||record.workspace!==workspace||record.topicDeviceId!==topic.deviceId||
      !validReceipt(record.receipt)||record.receipt.chatId!==transport.chatId||
      record.receipt.size!==record.cipherSize)throw unavailable();
    const ciphertext=await transport.fetchOriginal(record.receipt,{maxBytes:record.cipherSize});
    return cipher.open(ciphertext,record);
  }
  return Object.freeze({prepareOriginal,uploadOnce,readOriginal,workspace,topic});
}
