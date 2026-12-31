import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash,timingSafeEqual} from 'node:crypto';
import {createDeviceTopics,createTopicJournal} from './device-storage-topics.mjs';
import {createMediaJournal,createVerifiedMediaStorage,DEFAULT_MEDIA_LIMIT,MediaUnavailable} from './media-storage.mjs';
import {bindStorageIdentity} from './telegram-storage.mjs';

// Fixed trusted Compose identities, not an arbitrary supplied URL. The
// second relay is a separate bot + forum + journal, NOT a Cloud fallback.
const RELAY_ORIGINS=Object.freeze({
  legacy:'http://velour-storage-relay:8082',
  primary:'http://velour-storage-relay-primary:8082'
});
const shaOf=b=>createHash('sha256').update(b).digest('hex');
const validSha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const validKey=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validMime=s=>typeof s==='string'&&/^(?:(?:image|video|audio)\/[a-z0-9.+-]{1,64}|application\/octet-stream)$/.test(s);
const receiptFields=['chatId','threadId','messageId','fileId','fileUniqueId','size'];
const receiptEqual=(a,b)=>a&&b&&receiptFields.every(k=>a[k]===b[k]);

async function readBounded(stream,limit){
  const chunks=[];let size=0;
  for await(const chunk of stream){
    const b=Buffer.from(chunk);size+=b.length;
    if(size>limit)throw new MediaUnavailable('Request exceeds bound');
    chunks.push(b);
  }
  return Buffer.concat(chunks,size);
}
async function readResponse(response,limit){
  if(!response.ok||!response.body){await response.body?.cancel().catch(()=>{});throw new MediaUnavailable('Relay request failed');}
  const n=Number(response.headers.get('content-length'));
  if(!positive(n)||n>limit){await response.body.cancel().catch(()=>{});throw new MediaUnavailable('Relay response exceeds bound');}
  const bytes=await readBounded(response.body,limit);
  if(bytes.length!==n)throw new MediaUnavailable('Relay response size mismatch');
  return bytes;
}

// Identity is a startup dependency. Preserve a small fixed diagnostic vocabulary
// without emitting URLs, credentials, response bodies, or original exceptions.
class RelayIdentityFailure extends MediaUnavailable {
  constructor(code){super('Storage relay identity: '+code);this.code=code;}
}
const identityFailure=code=>new RelayIdentityFailure(code);
// Legacy relay 409 hides upstream failure categories. Revalidate once, never
// accept a rejected identity. An explicit denial or invalid reply is final.
const STARTUP_IDENTITY_RETRY=new Set(['RELAY_REJECTED','BUSY','TIMEOUT','DNS','CONNECTION']);
const STARTUP_IDENTITY_TIMEOUT_MS=12000;
function identityNetworkCode(error){
  const code=error?.cause?.code;
  if(error?.name==='TimeoutError'||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code))return 'TIMEOUT';
  if(['ENOTFOUND','EAI_AGAIN'].includes(code))return 'DNS';
  if(['ECONNREFUSED','ECONNRESET','EHOSTUNREACH','ENETUNREACH','UND_ERR_SOCKET'].includes(code))return 'CONNECTION';
  return 'TRANSPORT';
}
const identityHttpCode=status=>status===401?'UNAUTHORIZED':status===503?'BUSY':status===409?'RELAY_REJECTED':'HTTP_FAILURE';

// Only the private archive server holds this scoped relay credential. No
// Telegram token, raw API endpoint, or shared bot media path is accepted here.
export function createRelayTransport({key,botId,chatId,endpoint='legacy',fetchImpl=fetch,maxBytes=DEFAULT_MEDIA_LIMIT,timeoutMs=180000}){
  if(!Object.hasOwn(RELAY_ORIGINS,endpoint)||!validKey(key)||! /^[1-9][0-9]{0,15}$/.test(botId??'')||!/^-[1-9][0-9]{0,15}$/.test(chatId??'')||!positive(maxBytes)||!positive(timeoutMs))
    throw new TypeError('Invalid relay configuration');
  async function request(path,body,headers={},limit=16384,requestTimeout=timeoutMs){
    const identity=path==='/v1/identity';
    let response;
    try{
      response=await fetchImpl(RELAY_ORIGINS[endpoint]+path,{method:'POST',headers:{authorization:'Bearer '+key,...headers},body,redirect:'error',signal:AbortSignal.timeout(requestTimeout)});
    }catch(error){throw identity?identityFailure(identityNetworkCode(error)):new MediaUnavailable('Storage relay unavailable');}
    if(identity&&!response.ok){
      await response.body?.cancel().catch(()=>{});
      throw identityFailure(identityHttpCode(response.status));
    }
    try{return await readResponse(response,limit);}
    catch{throw identity?identityFailure('INVALID_RESPONSE'):new MediaUnavailable('Storage relay unavailable');}
  }
  const json=async(path,payload)=>JSON.parse((await request(path,JSON.stringify(payload),{'content-type':'application/json'})).toString('utf8'));
  let effectiveMaxBytes=maxBytes;
  async function checkIdentity(requestTimeout){
    let r;
    try{r=JSON.parse((await request('/v1/identity','{}',{'content-type':'application/json'},16384,requestTimeout)).toString('utf8'));}
    catch(error){if(error instanceof MediaUnavailable)throw error;throw identityFailure('INVALID_JSON');}
    if(!r||r.botId!==botId||r.chatId!==chatId||!positive(r.maxBytes))throw identityFailure('MISMATCH');
    effectiveMaxBytes=Math.min(maxBytes,r.maxBytes);
  }
  return {botId,chatId,get maxBytes(){return effectiveMaxBytes;},
    async verifyIdentity({startup=false}={}){
      if(typeof startup!=='boolean')throw new TypeError('Invalid relay identity policy');
      if(!startup)return checkIdentity(timeoutMs);
      const bound=Math.min(timeoutMs,STARTUP_IDENTITY_TIMEOUT_MS);
      try{await checkIdentity(bound);}
      catch(error){
        if(!(error instanceof RelayIdentityFailure)||!STARTUP_IDENTITY_RETRY.has(error.code))throw error;
        await delay(1000);
        await checkIdentity(bound);
      }
    },
    async createTopic(title,deviceId){
      if(!positive(deviceId)||typeof title!=='string')throw new MediaUnavailable('Invalid relay topic');
      return json('/v1/topic',{title,deviceId});
    },
    async sendDocument(bytes,d){
      if(!Buffer.isBuffer(bytes)||!positive(bytes.length)||bytes.length>effectiveMaxBytes||bytes.length!==d.size||!validSha(d.sha)||shaOf(bytes)!==d.sha||!validMime(d.mime)||!positive(d.threadId)||d.threadId===1)
        throw new MediaUnavailable('Invalid relay media');
      return JSON.parse((await request('/v1/original',bytes,{'content-type':'application/octet-stream','x-media-sha':d.sha,'x-media-mime':d.mime,'x-media-thread':String(d.threadId)})).toString('utf8'));
    },
    async fetchOriginal(receipt,{maxBytes:bound}){
      if(receipt?.chatId!==chatId||!positive(receipt.size)||!positive(bound)||receipt.size>Math.min(bound,effectiveMaxBytes))throw new MediaUnavailable('Invalid relay reference');
      return request('/v1/read',JSON.stringify(receipt),{'content-type':'application/json'},receipt.size);
    }
  };
}

// A separate trusted service owns its own durable journal, not the archive DB.
// Its scope is one private forum, only its registered topics and receipts.
// Existing topic bindings must be imported by a trusted operator OFFLINE.
export function createStorageRelay({db,transport,key,maxBytes=DEFAULT_MEDIA_LIMIT}){
  if(!validKey(key)||!positive(maxBytes))throw new TypeError('Invalid relay configuration');
  bindStorageIdentity(db,transport);
  const topics=createTopicJournal(db,transport.chatId);
  const devices=createDeviceTopics({journal:topics,transport});
  const journal=createMediaJournal(db);
  const storage=createVerifiedMediaStorage({journal,transport,maxBytes});
  const findTopic=db.prepare("SELECT device_id FROM media_device_topics WHERE thread_id=? AND state='confirmed'");
  const findReceipt=db.prepare("SELECT sha FROM media_receipts WHERE file_id=? AND message_id=? AND chat_id=? AND thread_id=? AND state='confirmed'");
  const auth=Buffer.from('Bearer '+key);
  let busy=false;
  const server=createServer(async(req,res)=>{
    const send=(status,value,raw=false)=>{
      const bytes=raw?value:Buffer.from(JSON.stringify(value));
      res.writeHead(status,{'content-type':raw?'application/octet-stream':'application/json','content-length':bytes.length,'cache-control':'no-store','connection':'close'});
      res.end(bytes);
    };
    const supplied=Buffer.from(typeof req.headers.authorization==='string'?req.headers.authorization:'');
    if(supplied.length!==auth.length||!timingSafeEqual(supplied,auth)){send(401,{error:'unauthorized'});return;}
    if(req.method!=='POST'||!['/v1/identity','/v1/topic','/v1/original','/v1/read'].includes(req.url)){send(404,{error:'not_found'});return;}
    if(busy){send(503,{error:'busy'});return;}
    busy=true;
    try{
      const n=Number(req.headers['content-length']);
      const limit=req.url==='/v1/original'?maxBytes:16384;
      if(!positive(n)||n>limit)throw new MediaUnavailable('Invalid request length');
      const bytes=await readBounded(req,limit);
      if(bytes.length!==n)throw new MediaUnavailable('Invalid request size');
      if(req.url==='/v1/original'){
        const sha=req.headers['x-media-sha'],mime=req.headers['x-media-mime'],thread=Number(req.headers['x-media-thread']);
        if(!validSha(sha)||shaOf(bytes)!==sha||!validMime(mime)||!positive(thread)||thread===1||!findTopic.get(thread))
          throw new MediaUnavailable('Invalid destination or media');
        // Existing shared originals may be reused across registered topics.
        // Never allow an unregistered topic or unknown file reference.
        const scoped=createVerifiedMediaStorage({journal,transport:{sendDocument:(b,d)=>transport.sendDocument(b,{...d,threadId:thread}),fetchOriginal:(r,b)=>transport.fetchOriginal(r,b)},maxBytes});
        const receipt=await scoped.saveOriginal(bytes,mime);
        if(!findTopic.get(receipt.threadId)||receipt.chatId!==transport.chatId||receipt.sha!==sha)throw new MediaUnavailable('Invalid original receipt');
        send(200,Object.fromEntries(receiptFields.map(k=>[k,receipt[k]])));return;
      }
      const payload=JSON.parse(bytes.toString('utf8'));
      if(req.url==='/v1/identity'){
        await transport.verifyIdentity();send(200,{botId:transport.botId,chatId:transport.chatId,maxBytes});return;
      }
      if(req.url==='/v1/topic'){
        const {deviceId,title}=payload;
        if(!positive(deviceId)||typeof title!=='string'||!title.startsWith('Velour · ')||[...title].length>109||!title.slice('Velour · '.length).trim())
          throw new MediaUnavailable('Invalid topic descriptor');
        const row=await devices.ensureTopic(deviceId,title.slice('Velour · '.length));
        send(200,{chatId:row.chatId,threadId:row.threadId});return;
      }
      if(payload?.chatId!==transport.chatId||!positive(payload.threadId)||!findTopic.get(payload.threadId)||!positive(payload.messageId)||typeof payload.fileId!=='string'||payload.fileId.length>1024||!positive(payload.size)||payload.size>maxBytes)
        throw new MediaUnavailable('Invalid original reference');
      const row=findReceipt.get(payload.fileId,payload.messageId,payload.chatId,payload.threadId);
      if(!row||!receiptEqual(journal.get(row.sha),payload))throw new MediaUnavailable('Unknown original receipt');
      send(200,await storage.readOriginal(row.sha),true);
    }catch{if(!res.headersSent)send(409,{error:'storage_unavailable'});else res.destroy();}
    finally{busy=false;}
  });
  server.requestTimeout=180000;
  server.headersTimeout=10000;
  server.maxHeadersCount=32;
  return server;
}
