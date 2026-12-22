import {DatabaseSync} from 'node:sqlite';
import {realpathSync,statSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {createLocalTelegramTransport,createCloudTelegramTransport} from './telegram-storage.mjs';
import {createStorageRelay} from './storage-relay.mjs';

async function main(){
  process.umask(0o077);
  const root=process.env.RELAY_DATA_DIR;
  if(!root||!isAbsolute(root)||realpathSync(root)!==root)throw new Error('Invalid relay data directory');
  const st=statSync(root);
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)!==0)throw new Error('Unsafe relay data directory');
  const mode=process.env.STORAGE_RELAY_TRANSPORT||'local';
  if(!['local','cloud'].includes(mode))throw new Error('Invalid relay transport');
  const options={token:process.env.STORAGE_BOT_TOKEN,chatId:process.env.STORAGE_CHAT_ID,forum:true};
  const transport=mode==='cloud'?createCloudTelegramTransport(options):
    createLocalTelegramTransport({...options,mediaRoot:process.env.STORAGE_MEDIA_ROOT});
  if(transport.botId!==process.env.TELEGRAM_BOT_ID)throw new Error('Relay bot identity mismatch');
  await transport.verifyIdentity();
  const db=new DatabaseSync(root+'/relay.sqlite');
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000');
  const server=createStorageRelay({db,transport,key:process.env.STORAGE_RELAY_KEY,maxBytes:transport.maxBytes});
  server.listen(8082,'0.0.0.0',()=>console.log('Scoped storage relay listening'));
  process.once('SIGTERM',()=>server.close(()=>db.close()));
}
main().catch(()=>{console.error('Storage relay startup failed; check private configuration');process.exitCode=1;});
