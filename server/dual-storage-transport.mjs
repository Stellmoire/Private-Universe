// #246: Narrow, NOT YET WIRED bridge for two distinct storage bot identities.
// Old confirmed receipts remain readable from the legacy relay. All FUTURE
// writes must use the dedicated primary bot. This must not be passed to the
// existing singleton PostgreSQL storage worker until its schema is migrated.
import {DEFAULT_MEDIA_LIMIT,MediaUnavailable,receiptOf} from './media-storage.mjs';

const validBotId=s=>typeof s==='string'&&/^[1-9][0-9]{0,15}$/.test(s);
const validChatId=s=>typeof s==='string'&&/^-[1-9][0-9]{0,15}$/.test(s);
const validBound=n=>Number.isSafeInteger(n)&&n>0&&n<=DEFAULT_MEDIA_LIMIT;
const unavailable=()=>new MediaUnavailable('Scoped Telegram relay unavailable');

function inspect(t){
  if(!validBotId(t?.botId)||!validChatId(t?.chatId)||
    !validBound(t.maxBytes)||!['verifyIdentity','fetchOriginal'].every(k=>typeof t[k]==='function'))
    throw new TypeError('Invalid private storage relay');
}

export function createDualStorageBridge({legacy,primary}){
  inspect(legacy);inspect(primary);
  if(legacy.botId===primary.botId||legacy.chatId===primary.chatId||
    typeof primary.createTopic!=='function'||typeof primary.sendDocument!=='function')
    throw new TypeError('Storage relays require distinct bot and forum identities');
  const identities=[
    {botId:legacy.botId,chatId:legacy.chatId},
    {botId:primary.botId,chatId:primary.chatId}
  ];
  let ready=false;
  const requireReady=()=>{if(!ready)throw unavailable();};
  return Object.freeze({
    async verifyBoth(){
      ready=false;
      await legacy.verifyIdentity();
      await primary.verifyIdentity();
      // Values can change during identity negotiation; reject invalid bounds.
      if(legacy.botId!==identities[0].botId||legacy.chatId!==identities[0].chatId||
        primary.botId!==identities[1].botId||primary.chatId!==identities[1].chatId||
        !validBound(legacy.maxBytes)||!validBound(primary.maxBytes))throw unavailable();
      ready=true;
    },
    get writeMaxBytes(){requireReady();return primary.maxBytes;},
    get legacyMaxBytes(){requireReady();return legacy.maxBytes;},
    async readByReceipt(receipt,bounds){
      requireReady();
      const scope=receipt?.chatId;
      if(scope===legacy.chatId)return legacy.fetchOriginal(receipt,bounds);
      if(scope===primary.chatId)return primary.fetchOriginal(receipt,bounds);
      throw unavailable(); // never re-route unknown chats or retry on other bot
    },
    async sendToPrimary(bytes,descriptor){
      requireReady();
      const receipt=await primary.sendDocument(bytes,descriptor);
      // An unknown/mismatched send must be reconciled, NEVER retried to
      // legacy or to primary with a different reservation.
      const verified=receiptOf(receipt,bytes.length);
      if(verified.chatId!==identities[1].chatId||
        verified.threadId!==descriptor?.threadId)throw unavailable();
      return verified;
    },
    async createPrimaryTopic(title,deviceId){
      requireReady();
      const topic=await primary.createTopic(title,deviceId);
      if(topic?.chatId!==identities[1].chatId||
        !Number.isSafeInteger(topic.threadId)||topic.threadId<=1)throw unavailable();
      return topic;
    }
  });
}
