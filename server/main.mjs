import { realpathSync,mkdirSync } from 'node:fs';
import { resolve,relative,isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validId,rolePolicy } from './auth.mjs';
import {phoneGrantPolicy} from './phone-access.mjs';
import { openStore,GiB } from './store.mjs';
import { createApp } from './app.mjs';
import { createPublicAdmission } from './public-admission.mjs';
import { createRelayTransport } from './storage-relay.mjs';
import { selectRuntimeBackend,openPostgresRuntime } from './postgres-runtime.mjs';

async function main(){
  process.umask(0o077);
  const backend=selectRuntimeBackend(process.env);
  const botId=process.env.TELEGRAM_BOT_ID,author=process.env.AUTHOR_ID;
  if(!validId(botId))throw new Error('Configure TELEGRAM_BOT_ID');
  const origin=process.env.APP_ORIGIN;
  if(!origin || !origin.startsWith('https://') || new URL(origin).origin!==origin)throw new Error('Configure an HTTPS APP_ORIGIN');
  const publicReaders=process.env.PUBLIC_READERS??'0';
  if(!['0','1'].includes(publicReaders))throw new Error('Invalid PUBLIC_READERS');
  const roleFor=rolePolicy(author,(process.env.READER_IDS||'').split(',').map(s=>s.trim()).filter(Boolean),{publicReaders:publicReaders==='1'});
  const editablePhonesFor=phoneGrantPolicy(process.env.VELOUR_COAUTHOR_GRANTS??'{}');
  const location=process.env.DATA_DIR;
  if(!location||!isAbsolute(location))throw new Error('Configure absolute DATA_DIR outside the checkout');
  mkdirSync(location,{recursive:true,mode:0o700});
  const data=realpathSync(location),root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  const rel=relative(root,data);
  if(!rel||(!rel.startsWith('../')&&!isAbsolute(rel)))throw new Error('DATA_DIR must be outside the checkout');
  const bind=process.env.BIND_HOST||'127.0.0.1';
  if(!['127.0.0.1','0.0.0.0'].includes(bind))throw new Error('Invalid bind host');
  const port=Number(process.env.PORT||8780);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid port');
  const quota=Number(process.env.MEDIA_QUOTA_GIB||10),reserve=Number(process.env.MIN_FREE_GIB||10);
  if(!Number.isInteger(quota)||quota<1||quota>1024||!Number.isInteger(reserve)||reserve<1||reserve>1024)throw new Error('Invalid storage limits');
  const limits={quotaBytes:quota*GiB,reserveBytes:reserve*GiB};
  const store=backend==='sqlite'?openStore(resolve(data),limits):await openPostgresRuntime({dataDir:data,...limits});
  let worker=null,timer=null,active=null,stopping=false;
  try {
    const mode=process.env.MEDIA_STORAGE_MODE||'local';
    if(!['local','telegram-forum-mirror'].includes(mode))throw new Error('Invalid storage mode');
    const originalRetention=process.env.MEDIA_ORIGINAL_RETENTION||'keep-local';
    if(!['keep-local','telegram-primary'].includes(originalRetention))throw new Error('Invalid media retention mode');
    if(originalRetention==='telegram-primary'&&(backend!=='postgresql'||mode!=='telegram-forum-mirror'))
      throw new Error('Telegram-primary originals require production PostgreSQL and verified Telegram mirror');
    if(mode==='local'&&await store.hasRemoteOnlyOriginals())throw new Error('Restore remote originals before disabling storage relay');
    if(mode==='telegram-forum-mirror'){
      const transport=createRelayTransport({
        key:process.env.STORAGE_RELAY_KEY,botId,chatId:process.env.STORAGE_CHAT_ID
      });
      if(transport.botId!==botId)throw new Error('Storage bot identity mismatch');
      await transport.verifyIdentity();
      worker=await store.storageWorker(transport,{remoteOnly:originalRetention==='telegram-primary'});
      if(originalRetention==='telegram-primary')await worker.reconcileCommittedOriginals();
    }
  }catch(error){await store.close();throw error;}
  const server=createApp({store,botId,roleFor,editablePhonesFor,origin,remoteOriginals:worker,healthCheck:store.healthCheck,publicAdmission:publicReaders==='1'?createPublicAdmission():null});
  const tick=()=>{
    if(stopping||!worker)return;
    active=worker.step().then(result=>{
      if(['deferred','blocked'].includes(result.state))console.warn('Storage operation deferred');
    }).catch(()=>console.error('Storage worker failure')).finally(()=>{
      active=null;
      if(!stopping)timer=setTimeout(tick,5000);
    });
  };
  server.listen(port,bind,()=>{console.log('Velour listening');if(worker)tick();});
  process.once('SIGTERM',()=>{
    stopping=true;clearTimeout(timer);
    server.close(async()=>{if(active)await active;await store.close();});
  });
}
main().catch(()=>{console.error('Startup failed: check runtime configuration and private data directory.');process.exitCode=1;});
