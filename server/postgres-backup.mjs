// Offline native backup entrypoint. Never modifies the database or live files.
import pg from 'pg';
import {basename} from 'node:path';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {backupPostgres} from './postgres-maintenance.mjs';
import {createRelayTransport} from './storage-relay.mjs';
import {readPersonalMediaMasterKey} from './personal-media-crypto.mjs';
import {createPersonalEncryptedRelay} from './personal-encrypted-relay.mjs';
process.umask(0o077);
let client;
try{
  if(process.env.VELOUR_BACKUP_CONFIRM!=='velour-offline-maintenance')throw Error('Explicit offline confirmation required');
  // The trusted relay is used only for verified readback of confirmed,
  // encrypted personal originals. Never send new Telegram messages in backup.
  let fetchRemoteOriginal=null;
  if(process.env.VELOUR_BACKUP_REMOTE_CONFIRM){
    if(process.env.VELOUR_BACKUP_REMOTE_CONFIRM!=='verified-private-relay-readback'||
       process.env.MEDIA_STORAGE_MODE!=='telegram-forum-mirror')
      throw Error('Explicit approved canonical Telegram backup mode required');
    const transport=createRelayTransport({
      key:process.env.STORAGE_RELAY_KEY,
      botId:process.env.TELEGRAM_BOT_ID,
      chatId:process.env.STORAGE_CHAT_ID
    });
    await transport.verifyIdentity();
    fetchRemoteOriginal=receipt=>transport.fetchOriginal(receipt,{maxBytes:receipt.size});
  }
  let fetchPersonalOriginal=null;
  if(process.env.VELOUR_BACKUP_PERSONAL_REMOTE_CONFIRM){
    if(process.env.VELOUR_BACKUP_PERSONAL_REMOTE_CONFIRM!=='verified-encrypted-telegram-readback'||
      process.env.MEDIA_STORAGE_MODE!=='telegram-forum-mirror')
      throw Error('Explicit approved encrypted Telegram backup mode required');
    const masterKey=readPersonalMediaMasterKey(process.env.PERSONAL_MEDIA_KEY_FILE);
    const keyIds=(process.env.PERSONAL_MEDIA_KEY_IDS??'primary-v1').split(',');
    const transport=createRelayTransport({
      key:process.env.STORAGE_RELAY_KEY,
      botId:process.env.TELEGRAM_BOT_ID,
      chatId:process.env.STORAGE_CHAT_ID
    });
    await transport.verifyIdentity();
    const adapters=new Map();
    fetchPersonalOriginal=(workspace,receipt)=>{
      let adapter=adapters.get(workspace);
      if(!adapter){
        adapter=createPersonalEncryptedRelay({masterKey,workspace,transport,
          keyIds,activeKeyId:keyIds.at(-1)});
        adapters.set(workspace,adapter);
      }
      const record={
        workspace,topicDeviceId:adapter.topic.deviceId,
        cipherSha:receipt.cipher_sha,cipherSize:Number(receipt.cipher_size),
        originalSha:receipt.original_sha,originalSize:Number(receipt.original_size),
        mime:receipt.original_mime,keyId:receipt.key_id,format:Number(receipt.format),
        receipt:{
          chatId:receipt.chat_id,threadId:Number(receipt.thread_id),
          messageId:Number(receipt.message_id),fileId:receipt.file_id,
          fileUniqueId:receipt.file_unique_id,size:Number(receipt.cipher_size)
        }
      };
      return adapter.readOriginal(record);
    };
  }
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  const {output,...counts}=await backupPostgres({client,mediaRoot:process.env.VELOUR_MEDIA_ROOT,
    backupRoot:process.env.BACKUP_DIR,confirm:process.env.VELOUR_BACKUP_CONFIRM,
    fetchRemoteOriginal,fetchPersonalOriginal});
  console.log('Offline Velour PostgreSQL backup verified',{bundle:basename(output),...counts});
}catch{
  console.error('Offline PostgreSQL backup failed; verify dedicated connection, private paths and stopped writers.');
  process.exitCode=1;
}finally{if(client)await client.end();}
