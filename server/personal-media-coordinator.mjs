// #159: opt-in, server-only personal upload coordinator. New photos are staged
// from the existing /api/personal album upload; the trusted worker delivers
// in the existing Telegram forum. Default application wiring is disabled until
// the offline schema, backup and master-key recovery gates have been accepted.
import {createHash} from 'node:crypto';
import {createPersonalEncryptedRelay} from './personal-encrypted-relay.mjs';
import {MediaUnavailable} from './media-storage.mjs';
import {createPersonalOriginalReadCache} from './personal-original-read-cache.mjs';

const SHA=/^[a-f0-9]{64}$/;
const sha=b=>createHash('sha256').update(b).digest('hex');
export function createPersonalMediaCoordinator({archiveStore,transport,masterKey,releaseOriginals=false}){
  if(typeof archiveStore?.registeredPersonalWorkspaces!=='function'||
    !Buffer.isBuffer(masterKey)||masterKey.length!==32||typeof releaseOriginals!=='boolean'||
    typeof transport?.fetchOriginal!=='function')throw new TypeError('Invalid personal storage coordinator');
  const bound=new Map(),viewCache=createPersonalOriginalReadCache();
  let active=false;
  function forWorkspace(key,store){
    if(!SHA.test(key??'')||typeof store?.encryptedMediaLedger!=='function')
      throw new TypeError('Invalid personal workspace');
    let cached=bound.get(key);
    if(!cached){
      const encrypted=createPersonalEncryptedRelay({masterKey,workspace:key,transport});
      const ledger=store.encryptedMediaLedger(encrypted);
      if(ledger.workspace!==key)throw new TypeError('Personal storage scope mismatch');
      cached=Object.freeze({
        ...ledger,
        // The global RAM budget is shared across all personal workspaces.
        // Confirmations, backups and migrations keep using independent,
        // fresh relay reads; only authenticated viewing uses this cache.
        restoreConfirmed:sha=>viewCache.read(key,sha,
          ledger.confirmedIdentity,ledger.restoreConfirmed)
      });
      bound.set(key,cached);
    }
    return cached;
  }
  async function enqueue({workspaceKey,store,bytes,mime,originalSha}){
    if(!SHA.test(workspaceKey??'')||!Buffer.isBuffer(bytes)||sha(bytes)!==originalSha)
      throw new TypeError('Invalid upload identity');
    const ledger=forWorkspace(workspaceKey,store);
    const existing=await ledger.status(originalSha);
    if(existing)return {state:existing.state};
    try{
      await ledger.prepare(bytes,mime);
      return {state:'pending'};
    }catch(error){
      // A local original has already been saved. Leave it intact, and let
      // the scan/recovery job try again after a transient staging failure.
      if(error instanceof MediaUnavailable)return {state:'local-pending'};
      throw error;
    }
  }
  async function tick(){
    if(active)return {state:'busy'};
    active=true;
    try{
      const spaces=await archiveStore.registeredPersonalWorkspaces();
      for(const {key,store} of spaces){
        const ledger=forWorkspace(key,store);
        const action=await ledger.nextAction();
        if(action?.state==='received'){
          await ledger.confirmReceived(action.sha);
          return {state:'confirmed'};
        }
        if(action?.state==='pending'){
          await ledger.deliver(action.sha);
          return {state:'confirmed'};
        }
        // Recovers uploads committed before a crash/temporary crypto staging
        // failure. These bytes were already verified inside the personal
        // filesystem and PostgreSQL workspace, never from a browser key.
        const candidate=await store.unstagedLocalOriginal();
        if(candidate){
          await ledger.prepare(candidate.bytes,candidate.mime);
          return {state:'pending'};
        }
        // Release only after a separately verified independent restore. Both
        // residual cleanup and fresh evictions happen after server startup.
        if(releaseOriginals){
          const cleaned=await ledger.reconcileCommittedOriginals({
            operatorRecoveryAccepted:true,maxRemovals:2
          });
          if(cleaned)return {state:'residual-cleaned',count:cleaned};
          if(await ledger.evictOneConfirmed({operatorRecoveryAccepted:true}))
            return {state:'original-remote-only'};
        }
      }
      return {state:'idle'};
    }finally{active=false;}
  }
  return Object.freeze({forWorkspace,enqueue,tick,close:()=>viewCache.clear()});
}
