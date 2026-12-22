import {createHash} from 'node:crypto';
import {createTopicJournal,createDeviceTopics} from './device-storage-topics.mjs';
import {createMediaJournal,createVerifiedMediaStorage,MediaUnavailable} from './media-storage.mjs';
import {bindStorageIdentity} from './telegram-storage.mjs';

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
      device_id INTEGER NOT NULL REFERENCES phones(id)
    );
    CREATE TRIGGER IF NOT EXISTS storage_device_enqueue AFTER INSERT ON phones BEGIN
      INSERT OR IGNORE INTO storage_device_outbox(device_id) VALUES(new.id);
    END;
    CREATE TRIGGER IF NOT EXISTS storage_media_enqueue AFTER INSERT ON photos BEGIN
      INSERT OR IGNORE INTO storage_media_outbox(sha,device_id)
        SELECT new.sha,phone_id FROM albums WHERE id=new.album_id;
    END;
    INSERT OR IGNORE INTO storage_device_outbox SELECT id FROM phones;
    INSERT OR IGNORE INTO storage_media_outbox
      SELECT p.sha, a.phone_id FROM photos p JOIN albums a ON a.id=p.album_id
      WHERE p.id=(SELECT min(p2.id) FROM photos p2 WHERE p2.sha=p.sha);
  `);
}

// One worker process owns this database and configured Telegram identity.
// No network in the request transaction, no automatic resend of ambiguous
// operations. Retry confirmed-receipt readback, not uncertain document sends.
export function createStorageOutboxWorker({db,transport}){
  bindStorageIdentity(db,transport);
  const topics=createTopicJournal(db,transport.chatId);
  const devices=createDeviceTopics({journal:topics,transport});
  const journal=createMediaJournal(db);
  let busy=false;
  const retryAfter=new Map();
  const defer=(sha)=>{retryAfter.set(sha,Date.now()+60000);};
  const deviceRows=db.prepare(`SELECT h.id,h.name FROM storage_device_outbox o
    JOIN phones h ON h.id=o.device_id LEFT JOIN media_device_topics t ON t.device_id=h.id
    WHERE t.device_id IS NULL ORDER BY h.id LIMIT 1`);
  const mediaRows=db.prepare(`SELECT o.sha,o.device_id,b.mime FROM storage_media_outbox o
    JOIN blobs b ON b.sha=o.sha JOIN media_device_topics t ON t.device_id=o.device_id AND t.state='confirmed'
    LEFT JOIN media_receipts r ON r.sha=o.sha
    WHERE r.sha IS NULL OR r.state='received'
    ORDER BY o.rowid LIMIT 100`);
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
      const media=mediaRows.all().find(row=>(retryAfter.get(row.sha)||0)<=Date.now());
      if(!media)return {state:'idle'};
      selected=media.sha;
      const row=original.get(media.sha);
      if(!row||!validSha(media.sha)){defer(media.sha);return {state:'blocked'};}
      const bytes=Buffer.from(row.original);
      if(createHash('sha256').update(bytes).digest('hex')!==media.sha){defer(media.sha);return {state:'blocked'};}
      const storage=createVerifiedMediaStorage({journal,transport:devices.forDevice(media.device_id)});
      await storage.saveOriginal(bytes,media.mime);
      retryAfter.delete(media.sha);
      return {state:'media-confirmed'};
    }catch(error){
      if(error instanceof MediaUnavailable){if(selected)defer(selected);return {state:'deferred'};}
      throw error;
    }finally{busy=false;}
  }
  return {step};
}
