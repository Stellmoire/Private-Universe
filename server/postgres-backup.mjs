// Offline native backup entrypoint. Never modifies the database or live files.
import pg from 'pg';
import {basename} from 'node:path';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {backupPostgres} from './postgres-maintenance.mjs';
import {createRelayTransport} from './storage-relay.mjs';
process.umask(0o077);
let client;
try{
  if(process.env.VELOUR_BACKUP_CONFIRM!=='velour-offline-maintenance')throw Error('Explicit offline confirmation required');
  // The trusted relay is used only for verified readback of already-confirmed
  // receipts. Never send or mutate Telegram messages from an offline backup.
  let fetchRemoteOriginal=null;
  if(process.env.VELOUR_BACKUP_REMOTE_CONFIRM){
    if(process.env.VELOUR_BACKUP_REMOTE_CONFIRM!=='verified-private-relay-readback'||
       process.env.MEDIA_STORAGE_MODE!=='telegram-forum-mirror')
      throw Error('Explicit approved Telegram backup mode required');
    const transport=createRelayTransport({
      key:process.env.STORAGE_RELAY_KEY,
      botId:process.env.TELEGRAM_BOT_ID,
      chatId:process.env.STORAGE_CHAT_ID
    });
    await transport.verifyIdentity();
    fetchRemoteOriginal=receipt=>transport.fetchOriginal(receipt,{maxBytes:receipt.size});
  }
  client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
  await client.connect();
  const {output,...counts}=await backupPostgres({client,mediaRoot:process.env.VELOUR_MEDIA_ROOT,
    backupRoot:process.env.BACKUP_DIR,confirm:process.env.VELOUR_BACKUP_CONFIRM,fetchRemoteOriginal});
  console.log('Offline Velour PostgreSQL backup verified',{bundle:basename(output),...counts});
}catch{
  console.error('Offline PostgreSQL backup failed; verify dedicated connection, private paths and stopped writers.');
  process.exitCode=1;
}finally{if(client)await client.end();}
