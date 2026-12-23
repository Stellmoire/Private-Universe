import {createHash} from 'node:crypto';
import {createTopicJournal,createDeviceTopics} from './device-storage-topics.mjs';
import {createMediaJournal,createVerifiedMediaStorage,MediaUnavailable} from './media-storage.mjs';
import {bindStorageIdentity} from './telegram-storage.mjs';
import {createOriginalReadCache} from './original-read-cache.mjs';

const validSha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);

// Installed alongside the gallery schema. Local writes and durable enqueue
// happen in the same SQLite transaction. Existing originals stay untouched.
export function installStorageOutbox(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS storage_device_outbox(
      device_id INTEGER PRIMARY KEY REFERENCES phones(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS storage_media_outbox(
      sha TEXT PRIMARY KEY REFERENCES blobs(sha) ON DELETE CASCADE,
      device_id INTEGER NOT NULL REFERENCES phones(id),
      next_attempt_at INTEGER NOT NULL DEFAULT 0 CHECK(next_attempt_at>=0),
      attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0)
    );
    CREATE TRIGGER IF NOT EXISTS storage_device_enqueue AFTER INSERT ON phones BEGIN
      INSERT OR IGNORE INTO storage_device_outbox(device_id) VALUES(new.id);
    END;
    CREATE TRIGGER IF NOT EXISTS storage_media_enqueue AFTER INSERT ON photos BEGIN
      INSERT OR IGNORE INTO storage_media_outbox(sha,device_id)
        SELECT new.sha,phone_id FROM albums WHERE id=new.album_id;
    END;
    INSERT OR IGNORE INTO storage_device_outbox SELECT id FROM phones;
    INSERT OR IGNORE INTO storage_media_outbox(sha,device_id)
      SELECT p.sha, a.phone_id FROM photos p JOIN albums a ON a.id=p.album_id
      WHERE p.id=(SELECT min(p2.id) FROM photos p2 WHERE p2.sha=p.sha);
  `);
  const columns=new Set(db.prepare('PRAGMA table_info(storage_media_outbox)').all().map(row=>row.name));
  if(!columns.has('next_attempt_at'))db.exec('ALTER TABLE storage_media_outbox ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0 CHECK(next_attempt_at>=0)');
  if(!columns.has('attempts'))db.exec('ALTER TABLE storage_media_outbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0)');
  db.exec('CREATE INDEX IF NOT EXISTS storage_media_due ON storage_media_outbox(next_attempt_at)');
}

// One worker process owns this database and configured Telegram identity.
// No network in the request transaction, no automatic resend of ambiguous
// operations. Retry confirmed-receipt readback, not uncertain document sends.
export function createStorageOutboxWorker({db,transport,now=()=>Date.now()}){
  bindStorageIdentity(db,transport);
  const topics=createTopicJournal(db,transport.chatId);
  const devices=createDeviceTopics({journal:topics,transport});
  const journal=createMediaJournal(db);
  let busy=false,waitingRead=null;
  function release(){
    // Transfer the lane directly to a waiting reader; no gap where a new
    // outbox step can claim it before that reader resumes.
    if(waitingRead){waitingRead();return;}
    busy=false;
  }
  const verified=createVerifiedMediaStorage({journal,transport});
  const originalCache=createOriginalReadCache({journal,fetchOriginal:async sha=>{
    // The cache admits only one fetch at a time. Let an interactive read
    // wait briefly behind the current upload instead of failing instantly.
    if(busy){
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>{waitingRead=null;reject(new MediaUnavailable('Storage busy'));},5000);
        waitingRead=()=>{clearTimeout(timeout);waitingRead=null;resolve();};
      });
    }else busy=true;
    try{return await verified.readOriginal(sha);}
    finally{release();}
  }});
  const retry=db.prepare('UPDATE storage_media_outbox SET attempts=MIN(attempts+1,20),next_attempt_at=? WHERE sha=?');
  const reset=db.prepare('UPDATE storage_media_outbox SET attempts=0,next_attempt_at=0 WHERE sha=?');
  const defer=(row)=>{
    const delay=Math.min(3600000,60000*2**Math.min(6,row.attempts));
    retry.run(now()+delay,row.sha);
  };
  const deviceRows=db.prepare(`SELECT h.id,h.name FROM storage_device_outbox o
    JOIN phones h ON h.id=o.device_id LEFT JOIN media_device_topics t ON t.device_id=h.id
    WHERE t.device_id IS NULL ORDER BY h.id LIMIT 1`);
  const mediaRows=db.prepare(`SELECT o.sha,o.device_id,b.mime,o.attempts FROM storage_media_outbox o
    JOIN blobs b ON b.sha=o.sha JOIN media_device_topics t ON t.device_id=o.device_id AND t.state='confirmed'
    LEFT JOIN media_receipts r ON r.sha=o.sha
    WHERE (r.sha IS NULL OR r.state='received') AND o.next_attempt_at<=?
    ORDER BY o.next_attempt_at,o.rowid LIMIT 1`);
  const original=db.prepare('SELECT original FROM blobs WHERE sha=?');
  async function step(){
    if(busy)return {state:'busy'};
    busy=true;
    let selected=null;
    try{
      const phone=deviceRows.get();
      if(phone){
        await devices.ensureTopic(phone.id,phone.name);
        return {state:'topic-confirmed'};
      }
      const media=mediaRows.get(now());
      if(!media)return {state:'idle'};
      selected=media;
      const row=original.get(media.sha);
      if(!row||!row.original?.length||!validSha(media.sha)){defer(media);return {state:'blocked'};}
      if(Number.isSafeInteger(transport.maxBytes)&&row.original.length>transport.maxBytes){defer(media);return {state:'deferred'};}
      const bytes=Buffer.from(row.original);
      if(createHash('sha256').update(bytes).digest('hex')!==media.sha){defer(media);return {state:'blocked'};}
      const storage=createVerifiedMediaStorage({journal,transport:devices.forDevice(media.device_id)});
      await storage.saveOriginal(bytes,media.mime);
      reset.run(media.sha);
      return {state:'media-confirmed'};
    }catch(error){
      if(error instanceof MediaUnavailable){if(selected)defer(selected);return {state:'deferred'};}
      throw error;
    }finally{release();}
  }
  // Internal accessor only: application ACL checks must precede every read.
  // Upload readback still uses the uncached storage verifier above.
  return {step,readCachedOriginal:originalCache.read,
    hasConfirmedOriginal(ref){
      const row=journal.get(ref.sha);
      return row?.state==='confirmed'&&row.size===ref.size&&row.mime===ref.mime;
    }};
}
