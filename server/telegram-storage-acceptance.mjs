import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createMediaJournal, createVerifiedMediaStorage } from './media-storage.mjs';
import { bindStorageIdentity, createLocalTelegramTransport } from './telegram-storage.mjs';
import { createTopicJournal, createDeviceTopics } from './device-storage-topics.mjs';

// A deterministic, valid, uncompressed 24-bit BMP; no actual user content.
// Exceeds the hosted getFile ceiling, but is bounded well below the local cap.
export function makeAcceptanceFixture() {
  const width = 3072, height = 2560, stride = width * 3;
  const pixels = stride * height, size = 54 + pixels;
  const bytes = Buffer.alloc(size);
  bytes.write('BM', 0);
  bytes.writeUInt32LE(size, 2);
  bytes.writeUInt32LE(54, 10);
  bytes.writeUInt32LE(40, 14);
  bytes.writeInt32LE(width, 18);
  bytes.writeInt32LE(height, 22);
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(24, 28);
  bytes.writeUInt32LE(pixels, 34);
  for (let i = 54; i < size; i += 3) {
    bytes[i] = 0x31; bytes[i + 1] = 0x77; bytes[i + 2] = 0xa2;
  }
  return bytes;
}

export async function runAcceptance({ db, transport, forum = false }) {
  await transport.verifyIdentity();
  bindStorageIdentity(db, transport);
  let destination=transport;
  let threadId=null;
  if(forum){
    const devices=createDeviceTopics({journal:createTopicJournal(db,transport.chatId),transport});
    const topic=await devices.ensureTopic(1,'Synthetic acceptance');
    threadId=topic.threadId;
    destination=devices.forDevice(1);
  }
  const storage = createVerifiedMediaStorage({ journal: createMediaJournal(db), transport:destination });
  const fixture = makeAcceptanceFixture();
  const sha = createHash('sha256').update(fixture).digest('hex');
  const saved = await storage.saveOriginal(fixture, 'image/bmp');
  const downloaded = await storage.readOriginal(sha);
  if (saved.state !== 'confirmed' || !fixture.equals(downloaded) || (forum && saved.threadId!==threadId)) {
    throw new Error('Synthetic acceptance verification failed');
  }
  return { size: fixture.length, sha256: sha };
}

async function main() {
  if (process.env.PU_ACCEPTANCE_CONFIRM !== 'synthetic-only') {
    throw new Error('Explicit synthetic acceptance required');
  }
  process.umask(0o077);
  const target=process.env.PU_ACCEPTANCE_TARGET||'channel';
  if(!['channel','forum'].includes(target))throw new Error('Invalid acceptance target');
  const forum=target==='forum';
  const transport = createLocalTelegramTransport({
    token: process.env.PU_STORAGE_BOT_TOKEN,
    chatId: process.env.PU_STORAGE_CHAT_ID,
    mediaRoot: '/var/lib/pu-telegram-files',forum,
  });
  const db = new DatabaseSync(forum?'/var/lib/pu-acceptance/forum-journal.sqlite':'/var/lib/pu-acceptance/journal.sqlite');
  try {
    const result = await runAcceptance({ db, transport, forum });
    console.log('SYNTHETIC LOCAL BOT API PASS', result);
  } finally { db.close(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(() => {
    // Never print provider replies, token-containing paths or credential values.
    console.error('SYNTHETIC LOCAL BOT API FAIL; inspect private journal and reconcile uncertain sends.');
    process.exitCode = 1;
  });
}
