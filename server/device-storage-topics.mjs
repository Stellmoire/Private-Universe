import { MediaUnavailable } from './media-storage.mjs';

const positive=n=>Number.isSafeInteger(n)&&n>0;
const validChat=s=>typeof s==='string'&&/^-[1-9][0-9]{0,15}$/.test(s);

// One durable binding per device in the selected private forum. No automatic
// deletion, no lookup by display name, no blind retry after an uncertain send.
export function createTopicJournal(db,chatId){
  if(!validChat(chatId))throw new TypeError('Invalid storage forum');
  db.exec(`CREATE TABLE IF NOT EXISTS media_device_topics(
    device_id INTEGER PRIMARY KEY CHECK(device_id>0),
    chat_id TEXT NOT NULL,
    title TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','uncertain','confirmed')),
    thread_id INTEGER,
    UNIQUE(chat_id,thread_id),
    CHECK((state='confirmed' AND thread_id>1) OR
      (state IN ('pending','uncertain') AND thread_id IS NULL))
  )`);
  if(db.prepare('SELECT 1 FROM media_device_topics WHERE chat_id<>? LIMIT 1').get(chatId))
    throw new MediaUnavailable('Storage forum changed; reconcile existing bindings');
  const get=db.prepare('SELECT device_id AS deviceId,chat_id AS chatId,title,state,thread_id AS threadId FROM media_device_topics WHERE device_id=?');
  const reserve=db.prepare("INSERT INTO media_device_topics(device_id,chat_id,title,state) VALUES(?,?,?,'pending') ON CONFLICT(device_id) DO NOTHING");
  const mark=db.prepare("UPDATE media_device_topics SET state='uncertain' WHERE device_id=? AND state='pending'");
  const confirm=db.prepare("UPDATE media_device_topics SET state='confirmed',thread_id=? WHERE device_id=? AND chat_id=? AND state='pending'");
  return {
    get:id=>get.get(id)??null,
    reserve(id,title){
      if(!positive(id)||typeof title!=='string'||!title.trim()||[...title].length>128)throw new TypeError('Invalid topic descriptor');
      return reserve.run(id,chatId,title).changes===1;
    },
    markUncertain:id=>mark.run(id).changes===1,
    record(id,receipt){
      if(receipt?.chatId!==chatId||!positive(receipt.threadId)||receipt.threadId===1)
        throw new MediaUnavailable('Invalid topic receipt');
      if(confirm.run(receipt.threadId,id,chatId).changes!==1)throw new MediaUnavailable('Topic binding conflict');
      return get.get(id);
    }
  };
}

export function createDeviceTopics({journal,transport}){
  if(typeof transport?.createTopic!=='function'||!validChat(transport.chatId))throw new TypeError('Forum transport required');
  return {
    async ensureTopic(deviceId,displayName){
      if(!positive(deviceId)||typeof displayName!=='string'||!displayName.trim())throw new TypeError('Invalid device');
      const name=[...displayName.trim()].slice(0,100).join('');
      const title='Velour · '+name;
      if(!await journal.reserve(deviceId,title)){
        const prior=await journal.get(deviceId);
        if(prior?.state==='confirmed'&&prior.chatId===transport.chatId)return prior;
        throw new MediaUnavailable('Topic requires reconciliation');
      }
      try{
        const receipt=await transport.createTopic(title,deviceId);
        return await journal.record(deviceId,receipt);
      }catch{
        await journal.markUncertain(deviceId);
        throw new MediaUnavailable('Topic requires reconciliation');
      }
    },
    // The calling server must authorize device access before selecting a topic.
    // The global media journal remains shared; a reused original is not resent.
    forDevice(deviceId){
      const topic=journal.get(deviceId);
      if(topic?.state!=='confirmed'||topic.chatId!==transport.chatId)
        throw new MediaUnavailable('Device topic is not confirmed');
      return {
        sendDocument:(bytes,descriptor)=>transport.sendDocument(bytes,{...descriptor,threadId:topic.threadId}),
        fetchOriginal:(receipt,limits)=>transport.fetchOriginal(receipt,limits)
      };
    }
  };
}
