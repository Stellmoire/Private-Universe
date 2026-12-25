import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createLocalTelegramTransport,bindStorageIdentity,TelegramStorageError} from '../server/telegram-storage.mjs';
import {createMediaJournal,createVerifiedMediaStorage,MediaUnavailable} from '../server/media-storage.mjs';

const botId='1234567',chatId='-1001',token=botId+':'+ 'x'.repeat(35);
const mime='image/png';
function fixture(t,bytes=Buffer.from('synthetic original')){
  const root=mkdtempSync(join(tmpdir(),'pu-tg-storage-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const botDir=join(root,token);mkdirSync(botDir);
  const local=join(botDir,'document.bin');writeFileSync(local,bytes);
  const receipt={chatId,messageId:1,fileId:'fixture_file',fileUniqueId:'fixture_unique',size:bytes.length};
  let path=local, calls=[], replyOverride=null, publicChannel=false, otherBot=false;
  const fetchImpl=async(url,options)=>{
    const method=url.split('/').at(-1);calls.push(method);
    assert.equal(url,'http://telegram-bot-api:8081/bot'+token+'/'+method);
    assert.equal(options.redirect,'error');
    if(replyOverride)return replyOverride();
    let result;
    if(method==='getMe')result={id:Number(botId)+(otherBot?1:0),is_bot:true};
    else if(method==='getChat')result={id:Number(chatId),type:'channel',...(publicChannel?{username:'public_fixture'}:{})};
    else if(method==='sendDocument'){
      assert.equal(options.body.get('chat_id'),chatId);
      assert.equal(options.body.get('protect_content'),'true');
      const file=options.body.get('document');assert.deepEqual(Buffer.from(await file.arrayBuffer()),bytes);
      assert.equal(file.name,createHash('sha256').update(bytes).digest('hex')+'.bin');
      result={chat:{id:Number(chatId)},message_id:1,document:{file_id:receipt.fileId,file_unique_id:receipt.fileUniqueId,file_size:bytes.length}};
    }else if(method==='getFile'){
      assert.equal(options.body.get('file_id'),receipt.fileId);
      result={file_id:receipt.fileId,file_unique_id:receipt.fileUniqueId,file_size:bytes.length,file_path:path};
    }else throw Error('unexpected method');
    return Response.json({ok:true,result});
  };
  return {root,botDir,local,receipt,calls,transport:createLocalTelegramTransport({token,chatId,mediaRoot:root,fetchImpl}),
    path:v=>{path=v;},override:v=>{replyOverride=v;},public:v=>{publicChannel=v;},otherBot:v=>{otherBot=v;}};
}
test('local transport verifies identity and original over cloud download ceiling',async t=>{
  const bytes=Buffer.alloc(21*1024*1024,23),f=fixture(t,bytes),db=new DatabaseSync(':memory:');t.after(()=>db.close());
  await f.transport.verifyIdentity();
  bindStorageIdentity(db,f.transport);
  const storage=createVerifiedMediaStorage({journal:createMediaJournal(db),transport:f.transport});
  const saved=await storage.saveOriginal(bytes,mime);
  assert.equal(saved.state,'confirmed');assert.deepEqual(await storage.readOriginal(saved.sha),bytes);
  assert.equal((await storage.saveOriginal(bytes,mime)).state,'confirmed');
  assert.deepEqual(f.calls,['getMe','getChat','sendDocument','getFile','getFile']);
});
test('reject public channel, wrong identity, foreign receipt and unsafe path',async t=>{
  const f=fixture(t);
  f.public(true);await assert.rejects(f.transport.verifyIdentity(),MediaUnavailable);
  f.public(false);f.otherBot(true);await assert.rejects(f.transport.verifyIdentity(),MediaUnavailable);
  const read=()=>f.transport.fetchOriginal(f.receipt,{maxBytes:f.receipt.size});
  await assert.rejects(f.transport.fetchOriginal({...f.receipt,chatId:'-1002'},{maxBytes:f.receipt.size}),MediaUnavailable);
  await assert.rejects(f.transport.fetchOriginal(f.receipt,{maxBytes:f.receipt.size-1}),MediaUnavailable);
  const foreign=join(f.root,'outside.bin');writeFileSync(foreign,Buffer.alloc(f.receipt.size));
  f.path(foreign);await assert.rejects(read(),MediaUnavailable);
  const link=join(f.botDir,'link.bin');symlinkSync(foreign,link);
  f.path(link);await assert.rejects(read(),MediaUnavailable);
  f.path(f.local);writeFileSync(f.local,Buffer.alloc(f.receipt.size+1));
  await assert.rejects(read(),MediaUnavailable);
});
test('bounded redacted API errors and retry-after',async t=>{
  const f=fixture(t);
  f.override(()=>Response.json({ok:false,description:'fixture sensitive '+token,parameters:{retry_after:7}},{status:429}));
  await assert.rejects(f.transport.verifyIdentity(),e=>e instanceof TelegramStorageError&&e.retryAfter===7&&!e.message.includes(token));
  f.override(()=>{throw Error('fixture sensitive '+token);});
  await assert.rejects(f.transport.verifyIdentity(),e=>e instanceof TelegramStorageError&&!e.message.includes(token));
  f.override(()=>new Response('x'.repeat(1048577)));
  await assert.rejects(f.transport.verifyIdentity(),TelegramStorageError);
});
test('journal is bound to the exact storage identity',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    bindStorageIdentity(db,{botId,chatId});bindStorageIdentity(db,{botId,chatId});
    assert.throws(()=>bindStorageIdentity(db,{botId,chatId:'-1002'}),MediaUnavailable);
    assert.throws(()=>bindStorageIdentity(db,{botId:'7654321',chatId}),MediaUnavailable);
  }finally{db.close();}
});

test('official local Bot API adapter round-trips a 24 MiB video document without cloud fallback',async t=>{
  const bytes=Buffer.alloc(24*1024*1024,0x53),f=fixture(t,bytes);
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  await f.transport.verifyIdentity();
  bindStorageIdentity(db,f.transport);
  const storage=createVerifiedMediaStorage({journal:createMediaJournal(db),transport:f.transport});
  const saved=await storage.saveOriginal(bytes,'video/mp4');
  assert.equal(saved.state,'confirmed');
  const recovered=await storage.readOriginal(saved.sha);
  assert.equal(recovered.length,bytes.length);
  assert.equal(createHash('sha256').update(recovered).digest('hex'),saved.sha);
  assert.deepEqual(f.calls,['getMe','getChat','sendDocument','getFile','getFile']);
});
