// #159: opaque, workspace-bound authenticated encryption of My Space originals.
// No runtime activation, database writes or Telegram uploads in this module.
import {createHash,createHmac,createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto';
import {constants,openSync,readFileSync,fstatSync,closeSync,realpathSync,lstatSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {MediaUnavailable,DEFAULT_MEDIA_LIMIT} from './media-storage.mjs';

const MAGIC=Buffer.from('VELOUR-PERSONAL-AEAD1\n','ascii');
const SCOPE=/^[a-f0-9]{64}$/;
const KEY_ID=/^[a-z0-9][a-z0-9._-]{0,31}$/;
const SHA=/^[a-f0-9]{64}$/;
const MIME=/^(image\/[a-z0-9.+-]{1,64}|video\/mp4)$/;
const NONCE=12,TAG=16;
const digest=b=>createHash('sha256').update(b).digest('hex');
const isPositive=n=>Number.isSafeInteger(n)&&n>0;
const unavailable=()=>new MediaUnavailable('Private original unavailable');
const aeadInfo=(workspace,keyId)=>Buffer.from('Velour/personal-media/AES-256-GCM/v1/'+workspace+'/'+keyId,'utf8');
const aad=(workspace,keyId,plainSha,plainSize,mime)=>Buffer.from(
  'Velour-personal-media:1:'+workspace+':'+keyId+':'+plainSha+':'+plainSize+':'+mime,'utf8'
);
const MAX_KEY_ID_BYTES=32;

// The key file is installed by the operator OUTSIDE Git, PostgreSQL and
// Telegram. It must be an exclusive 0600, owner-only 32-byte regular file.
// Never infer keys from Telegram user IDs, SQL workspace keys or bot tokens.
export function readPersonalMediaMasterKey(path){
  if(typeof path!=='string'||!isAbsolute(path)||realpathSync(path)!==path)throw new TypeError('Private key file required');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd),link=lstatSync(path);
    if(!stat.isFile()||!link.isFile()||stat.uid!==process.getuid()||
      (stat.mode&0o077)!==0||stat.size!==32)throw new TypeError('Invalid private key file');
    const key=readFileSync(fd);
    if(key.length!==32)throw new TypeError('Invalid private key length');
    return key;
  }finally{closeSync(fd);}
}

// A secret-derived topic identity is stable across restart but does not embed
// a username, numeric Telegram ID, plaintext digest or personal workspace key.
// Reserve a high, safe-integer range disjoint from ordinary canonical phone IDs.
export function personalStorageTopic(masterKey,workspace){
  if(!Buffer.isBuffer(masterKey)||masterKey.length!==32||!SCOPE.test(workspace??''))throw new TypeError('Invalid personal storage identity');
  const h=createHmac('sha256',masterKey).update('Velour/private-topic/v1:'+workspace).digest();
  const id=2**52+h.readUIntBE(0,6); // 52-bit reserved range + 48-bit digest
  return Object.freeze({deviceId:id,title:'Velour · Private '+h.subarray(6,12).toString('hex')});
}

export function createPersonalMediaCipher({masterKey,workspace,activeKeyId='primary-v1',keyIds=[activeKeyId],maxOriginalBytes=DEFAULT_MEDIA_LIMIT}){
  if(!Buffer.isBuffer(masterKey)||masterKey.length!==32||!SCOPE.test(workspace??'')||
    !KEY_ID.test(activeKeyId)||!Array.isArray(keyIds)||!keyIds.length||
    keyIds.some(k=>!KEY_ID.test(k))||new Set(keyIds).size!==keyIds.length||
    !keyIds.includes(activeKeyId)||!isPositive(maxOriginalBytes)||maxOriginalBytes>DEFAULT_MEDIA_LIMIT)
    throw new TypeError('Invalid personal encryption configuration');
  const keyFor=id=>{
    if(!keyIds.includes(id))throw unavailable();
    return Buffer.from(hkdfSync('sha256',masterKey,Buffer.from('Velour-personal-v1','ascii'),aeadInfo(workspace,id),32));
  };
  function parse(envelope){
    if(!Buffer.isBuffer(envelope)||envelope.length<MAGIC.length+1+1+NONCE+TAG+1||
      envelope.length>maxOriginalBytes+MAGIC.length+1+MAX_KEY_ID_BYTES+NONCE+TAG||
      !envelope.subarray(0,MAGIC.length).equals(MAGIC))throw unavailable();
    const length=envelope[MAGIC.length];
    if(length<1||length>MAX_KEY_ID_BYTES||envelope.length<MAGIC.length+1+length+NONCE+TAG+1)throw unavailable();
    const idBytes=envelope.subarray(MAGIC.length+1,MAGIC.length+1+length);
    const id=idBytes.toString('ascii');
    if(!KEY_ID.test(id)||!idBytes.equals(Buffer.from(id,'ascii')))throw unavailable();
    const from=MAGIC.length+1+length,nonce=envelope.subarray(from,from+NONCE);
    const cipher=envelope.subarray(from+NONCE,-TAG),tag=envelope.subarray(-TAG);
    return {id,nonce,cipher,tag};
  }
  function seal(original,mime){
    if(!Buffer.isBuffer(original)||!isPositive(original.length)||original.length>maxOriginalBytes||
      !MIME.test(mime??''))throw new TypeError('Invalid personal original');
    const sha=digest(original),id=activeKeyId,key=keyFor(id),nonce=randomBytes(NONCE);
    const c=createCipheriv('aes-256-gcm',key,nonce);
    c.setAAD(aad(workspace,id,sha,original.length,mime));
    const encrypted=Buffer.concat([c.update(original),c.final()]);
    const keyBytes=Buffer.from(id,'ascii');
    const envelope=Buffer.concat([MAGIC,Buffer.from([keyBytes.length]),keyBytes,nonce,encrypted,c.getAuthTag()]);
    return Object.freeze({
      ciphertext:envelope,cipherSha:digest(envelope),cipherSize:envelope.length,
      originalSha:sha,originalSize:original.length,mime,format:1,keyId:id
    });
  }
  function open(envelope,record){
    if(!record||record.format!==1||!SHA.test(record.cipherSha??'')||
      !SHA.test(record.originalSha??'')||!isPositive(record.cipherSize)||!isPositive(record.originalSize)||
      record.originalSize>maxOriginalBytes||!MIME.test(record.mime??'')||
      !KEY_ID.test(record.keyId??'')||!Buffer.isBuffer(envelope)||
      envelope.length!==record.cipherSize||digest(envelope)!==record.cipherSha)
      throw unavailable();
    const {id,nonce,cipher,tag}=parse(envelope);
    if(id!==record.keyId||cipher.length!==record.originalSize)throw unavailable();
    try{
      const d=createDecipheriv('aes-256-gcm',keyFor(id),nonce);
      d.setAAD(aad(workspace,id,record.originalSha,record.originalSize,record.mime));
      d.setAuthTag(tag);
      const plain=Buffer.concat([d.update(cipher),d.final()]);
      if(plain.length!==record.originalSize||digest(plain)!==record.originalSha)throw unavailable();
      return plain;
    }catch{throw unavailable();}
  }
  return Object.freeze({seal,open,workspace,activeKeyId});
}
