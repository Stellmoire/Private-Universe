import { realpathSync,mkdirSync } from 'node:fs';
import { resolve,relative,isAbsolute } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { validId,rolePolicy } from './auth.mjs';
import {browserLoginFromEnv} from './browser-login.mjs';
import {phoneGrantPolicy} from './phone-access.mjs';
import {phoneGalleryOrder} from './phone-gallery-order.mjs';
import {wallpaperPairPolicy} from './wallpaper-pairs.mjs';
import { openStore,GiB } from './store.mjs';
import { createApp } from './app.mjs';
import { createPublicAdmission } from './public-admission.mjs';
import { createRelayTransport } from './storage-relay.mjs';
import {readPersonalMediaMasterKey} from './personal-media-crypto.mjs';
import {createPersonalMediaCoordinator} from './personal-media-coordinator.mjs';
import { selectRuntimeBackend,openPostgresRuntime } from './postgres-runtime.mjs';
import {openPrivateAIForServer,openOptionalPrivateAIForServer} from './private-ai-startup.mjs';

// The stock entrypoint passes no AI dependencies. A separately reviewed private
// entrypoint may call this function with trusted policy/tokenizer code.
export async function startVelour({aiDependencies=null,prepareAIDependencies=null}={}){
  if(prepareAIDependencies!==null&&(aiDependencies!==null||typeof prepareAIDependencies!=='function'))throw Error('Invalid AI entrypoint assembly');
  process.umask(0o077);
  const backend=selectRuntimeBackend(process.env);
  const studioMode=process.env.VELOUR_STUDIO_MODE??'off';
  if(!['off','canonical','personal'].includes(studioMode)||(studioMode!=='off'&&backend!=='postgresql'))throw Error('Invalid Studio configuration');
  const sharedSessionMode=process.env.VELOUR_SHARED_AI_SESSIONS??'0';
  if(!['0','1'].includes(sharedSessionMode)||(sharedSessionMode==='1'&&(backend!=='postgresql'||studioMode!=='personal'||(process.env.VELOUR_AI_MODE??'off')!=='off'||aiDependencies!==null)))throw Error('Invalid shared AI lifecycle mode');
  const interlocutorMode=process.env.VELOUR_INTERLOCUTOR_MODE??'off';
  if(!['off','owner'].includes(interlocutorMode)||(interlocutorMode==='owner'&&(backend!=='postgresql'||studioMode!=='personal')))throw Error('Invalid interlocutor configuration');
  const botId=process.env.TELEGRAM_BOT_ID,author=process.env.AUTHOR_ID;
  if(!validId(botId))throw new Error('Configure TELEGRAM_BOT_ID');
  const origin=process.env.APP_ORIGIN;
  if(!origin || !origin.startsWith('https://') || new URL(origin).origin!==origin)throw new Error('Configure an HTTPS APP_ORIGIN');
  const browserLogin=browserLoginFromEnv(process.env,{botId,origin});
  const publicReaders=process.env.PUBLIC_READERS??'0';
  if(!['0','1'].includes(publicReaders))throw new Error('Invalid PUBLIC_READERS');
  const roleFor=rolePolicy(author,(process.env.READER_IDS||'').split(',').map(s=>s.trim()).filter(Boolean),{publicReaders:publicReaders==='1'});
  const editablePhonesFor=phoneGrantPolicy(process.env.VELOUR_COAUTHOR_GRANTS??'{}');
  const canonicalPhoneOrder=phoneGalleryOrder(process.env.VELOUR_CANONICAL_PHONE_ORDER??'[]');
  const wallpaperPairFor=wallpaperPairPolicy(process.env.VELOUR_WALLPAPER_PAIRS??'{}');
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
  let worker=null,timer=null,active=null,personalCoordinator=null,personalTimer=null,personalActive=null,originalRetention='keep-local',personalRetention='keep-local',storageTransportLimit=null,stopping=false,privateAI=null;
  try {
    const aiOptions={backend,studioMode,store,author,sourceRoot:root,dataDir:data,dependencies:aiDependencies};
    privateAI=prepareAIDependencies===null?await openPrivateAIForServer(aiOptions):
      await openOptionalPrivateAIForServer(aiOptions,prepareAIDependencies);
    const mode=process.env.MEDIA_STORAGE_MODE||'local';
    if(!['local','telegram-forum-mirror'].includes(mode))throw new Error('Invalid storage mode');
    originalRetention=process.env.MEDIA_ORIGINAL_RETENTION||'keep-local';
    if(!['keep-local','telegram-primary'].includes(originalRetention))throw new Error('Invalid media retention mode');
    if(originalRetention==='telegram-primary'&&(backend!=='postgresql'||mode!=='telegram-forum-mirror'||
      process.env.CANONICAL_MEDIA_OFFHOST_RESTORE_CONFIRM!=='operator-verified-independent-restore'))
      throw new Error('Canonical Telegram-primary originals require verified independent restore and private relay');
    const personalAutoSync=process.env.PERSONAL_MEDIA_AUTOSYNC??'0';
    if(!['0','1'].includes(personalAutoSync))throw new Error('Invalid personal storage mode');
    if(personalAutoSync==='1'&&(backend!=='postgresql'||mode!=='telegram-forum-mirror'||
      process.env.PERSONAL_MEDIA_RELEASE_CONFIRM!=='approved-private-recovery'))
      throw new Error('Personal autosync requires reviewed PostgreSQL, private Telegram relay and backup recovery acceptance');
    personalRetention=process.env.PERSONAL_MEDIA_ORIGINAL_RETENTION??'keep-local';
    if(!['keep-local','telegram-primary'].includes(personalRetention)||
      (personalRetention==='telegram-primary'&&
        (personalAutoSync!=='1'||process.env.PERSONAL_MEDIA_OFFHOST_RESTORE_CONFIRM!=='operator-verified-independent-restore')))
      throw new Error('Remote-only personal originals require independent off-host encrypted restore and keys');
    if(mode==='local'&&await store.hasRemoteOnlyOriginals())throw new Error('Restore remote originals before disabling storage relay');
    if(mode==='telegram-forum-mirror'){
      const transport=createRelayTransport({
        key:process.env.STORAGE_RELAY_KEY,botId,chatId:process.env.STORAGE_CHAT_ID
      });
      if(transport.botId!==botId)throw new Error('Storage bot identity mismatch');
      await transport.verifyIdentity({startup:true});
      storageTransportLimit=transport.maxBytes;
      worker=await store.storageWorker(transport,{remoteOnly:originalRetention==='telegram-primary'});
      if(personalAutoSync==='1'){
        const masterKey=readPersonalMediaMasterKey(process.env.PERSONAL_MEDIA_KEY_FILE);
        personalCoordinator=createPersonalMediaCoordinator({archiveStore:store,transport,masterKey,
          releaseOriginals:personalRetention==='telegram-primary'});
        // Fail closed on incomplete offline schema migration before listening
        // or sending any real files. This is not permission to delete originals.
        const spaces=await store.registeredPersonalWorkspaces();
        for(const entry of spaces)
          await personalCoordinator.forWorkspace(entry.key,entry.store).status('0'.repeat(64));
        // The relay-dependent recovery runs in the bounded worker after
        // listening, never on the healthcheck/startup critical path.
      }
    }
  }catch(error){await store.close();throw error;}
  const server=createApp({store,botId,roleFor,editablePhonesFor,canonicalPhoneOrder,wallpaperPairFor,origin,browserLogin,studioMode,privateAI,sharedAISessions:sharedSessionMode==='1',interlocutorMode,remoteOriginals:worker,
    canonicalUploadMaxBytes:originalRetention==='telegram-primary'?storageTransportLimit:null,
    personalUploadMaxBytes:personalRetention==='telegram-primary'?storageTransportLimit:null,
    personalUploadQueue:personalCoordinator,
    personalRemoteOriginals:personalCoordinator
      ?(key,personalStore)=>personalCoordinator.forWorkspace(key,personalStore):null,
    healthCheck:store.healthCheck,publicAdmission:publicReaders==='1'?createPublicAdmission():null});
  const tick=()=>{
    if(stopping||!worker)return;
    active=worker.step().then(result=>{
      if(['deferred','blocked'].includes(result.state))console.warn('Storage operation deferred');
    }).catch(()=>console.error('Storage worker failure')).finally(()=>{
      active=null;
      if(!stopping)timer=setTimeout(tick,5000);
    });
  };
  const tickPersonal=()=>{
    if(stopping||!personalCoordinator)return;
    personalActive=personalCoordinator.tick().catch(()=>console.warn('Private encrypted media sync deferred')).finally(()=>{
      personalActive=null;
      if(!stopping)personalTimer=setTimeout(tickPersonal,5000);
    });
  };
  server.listen(port,bind,()=>{
    console.log('Velour listening');
    if(worker){
      if(originalRetention==='telegram-primary'){
        active=worker.reconcileCommittedOriginals().catch(()=>
          console.warn('Canonical residual cleanup deferred')).finally(()=>{
            active=null;
            if(!stopping)tick();
          });
      }else tick();
    }
    if(personalCoordinator)tickPersonal();
  });
  process.once('SIGTERM',()=>{
    stopping=true;clearTimeout(timer);clearTimeout(personalTimer);
    server.close(async()=>{
      await Promise.allSettled([active,personalActive].filter(Boolean));
      personalCoordinator?.close();
      await store.close();
    });
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  startVelour().catch(()=>{console.error('Startup failed: check runtime configuration and private data directory.');process.exitCode=1;});
