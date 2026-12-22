import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createCloudTelegramTransport,CLOUD_MEDIA_LIMIT} from '../server/telegram-storage.mjs';
import {createMediaJournal,createVerifiedMediaStorage,MediaUnavailable} from '../server/media-storage.mjs';
const botId='1234567',chatId='-1001',token=botId+':'+ 'x'.repeat(35);
const bytes=Buffer.from('synthetic cloud original'),sha=createHash('sha256').update(bytes).digest('hex');
function fixture(){
  let path='documents/file_1.bin',data=bytes,replyStatus=200,calls=[];
  const receipt={chatId,threadId:101,messageId:201,fileId:'fixture_file',fileUniqueId:'fixture_unique',size:bytes.length};
  const fetchImpl=async(url,o)=>{
    assert.equal(o.redirect,'error');
    if(o.method==='GET'){
      assert.equal(url,'https://api.telegram.org/file/bot'+token+'/documents/file_1.bin');
      calls.push('file');return new Response(data,{status:replyStatus});
    }
    const method=url.split('/').at(-1);calls.push(method);
    assert.equal(url,'https://api.telegram.org/bot'+token+'/'+method);
    const results={getMe:{id:Number(botId),is_bot:true},getChat:{id:Number(chatId),type:'supergroup',is_forum:true},getChatMember:{status:'administrator',can_manage_topics:true,user:{id:Number(botId)}},getFile:{file_id:receipt.fileId,file_unique_id:receipt.fileUniqueId,file_size:bytes.length,file_path:path}};
    if(method!=='sendDocument'){
      // Reproduce the hosted API rejection of empty multipart getMe.
      if(o.body instanceof FormData)return Response.json({ok:false,error_code:400},{status:400});
      assert.equal(o.headers?.['content-type'],'application/json');
      assert.deepEqual(JSON.parse(o.body),({
        getMe:{},getChat:{chat_id:chatId},
        getChatMember:{chat_id:chatId,user_id:botId},
        getFile:{file_id:receipt.fileId}
      })[method]);
    }
    if(method==='sendDocument'){
      assert.ok(o.body instanceof FormData);
      assert.equal(o.headers?.['content-type'],undefined);
      assert.equal(o.body.get('chat_id'),chatId);
      assert.equal(o.body.get('message_thread_id'),'101');
      assert.equal(o.body.get('protect_content'),'true');
      assert.deepEqual(Buffer.from(await o.body.get('document').arrayBuffer()),bytes);
      results.sendDocument={chat:{id:Number(chatId)},message_id:201,message_thread_id:101,document:{file_id:receipt.fileId,file_unique_id:receipt.fileUniqueId,file_size:bytes.length}};
    }
    return Response.json({ok:true,result:results[method]});
  };
  return {transport:createCloudTelegramTransport({token,chatId,forum:true,fetchImpl}),receipt,calls,path:p=>{path=p;},data:b=>{data=b;},status:s=>{replyStatus=s;}};
}
test('explicit cloud bridge verifies forum and exact originals without duplicate uploads',async t=>{
  const f=fixture(),db=new DatabaseSync(':memory:');t.after(()=>db.close());
  await f.transport.verifyIdentity();
  const storage=createVerifiedMediaStorage({journal:createMediaJournal(db),transport:{sendDocument:(b,d)=>f.transport.sendDocument(b,{...d,threadId:101}),fetchOriginal:(r,b)=>f.transport.fetchOriginal(r,b)}});
  const row=await storage.saveOriginal(bytes,'image/png');
  assert.equal(row.state,'confirmed');
  assert.deepEqual(await storage.readOriginal(sha),bytes);
  assert.equal((await storage.saveOriginal(bytes,'image/png')).state,'confirmed');
  assert.deepEqual(f.calls,['getMe','getChat','getChatMember','sendDocument','getFile','file','getFile','file']);
});
test('cloud file reference rejects traversal, external URLs, escaped paths and query strings',async()=>{
  const f=fixture();
  for(const path of ['../file.bin','documents/../file.bin','https://fixture.invalid/a','/documents/a','documents/%2e%2e/a','documents/a?b','documents/a#b','documents//a']){
    f.path(path);
    await assert.rejects(f.transport.fetchOriginal(f.receipt,{maxBytes:bytes.length}),MediaUnavailable);
  }
  assert.ok(f.calls.every(c=>c==='getFile'));
});
test('cloud readback rejects size mismatch and HTTP failure, caps before send',async()=>{
  const f=fixture(),read=()=>f.transport.fetchOriginal(f.receipt,{maxBytes:bytes.length});
  f.data(Buffer.alloc(bytes.length+1));await assert.rejects(read(),MediaUnavailable);
  f.data(Buffer.alloc(bytes.length-1));await assert.rejects(read(),MediaUnavailable);
  f.status(302);await assert.rejects(read(),MediaUnavailable);
  assert.throws(()=>createCloudTelegramTransport({token,chatId,maxBytes:CLOUD_MEDIA_LIMIT+1}));
  const big=Buffer.alloc(CLOUD_MEDIA_LIMIT+1);
  await assert.rejects(f.transport.sendDocument(big,{sha:'0'.repeat(64),size:big.length,mime:'image/png',threadId:101}),MediaUnavailable);
  assert.equal(f.calls.includes('sendDocument'),false);
});
