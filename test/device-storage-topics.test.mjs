import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createTopicJournal,createDeviceTopics} from '../server/device-storage-topics.mjs';
import {createMediaJournal,createVerifiedMediaStorage,MediaUnavailable} from '../server/media-storage.mjs';
import {createLocalTelegramTransport} from '../server/telegram-storage.mjs';

const chatId='-1001';
test('one topic per stable device, even after rename; global originals reused across topics',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const topics=[],uploads=[],remote=new Map();
  const transport={chatId,
    async createTopic(title){topics.push(title);return {chatId,threadId:100+topics.length};},
    async sendDocument(bytes,d){uploads.push(d.threadId);const fileId='fixture_'+uploads.length;remote.set(fileId,Buffer.from(bytes));return {chatId,threadId:d.threadId,messageId:uploads.length,fileId,fileUniqueId:fileId,size:bytes.length};},
    async fetchOriginal(r){return Buffer.from(remote.get(r.fileId));}
  };
  const make=()=>createDeviceTopics({journal:createTopicJournal(db,chatId),transport});
  let devices=make();
  const first=await devices.ensureTopic(1,'Device A'),second=await devices.ensureTopic(2,'Device B');
  devices=make();
  assert.deepEqual(await devices.ensureTopic(1,'Renamed'),first);
  assert.deepEqual(topics,['Velour · Device A','Velour · Device B']);
  const journal=createMediaJournal(db);
  const bytes=Buffer.from('synthetic shared original');
  const a=createVerifiedMediaStorage({journal,transport:devices.forDevice(1)});
  const b=createVerifiedMediaStorage({journal,transport:devices.forDevice(2)});
  const receipt=await a.saveOriginal(bytes,'image/png');
  assert.equal(receipt.threadId,first.threadId);
  assert.deepEqual(await b.saveOriginal(bytes,'image/png'),receipt);
  assert.deepEqual(await b.readOriginal(receipt.sha),bytes);
  const other=await b.saveOriginal(Buffer.from('synthetic different original'),'audio/ogg');
  assert.equal(other.threadId,second.threadId);
  assert.deepEqual(uploads,[first.threadId,second.threadId]);
  assert.throws(()=>devices.forDevice(3),MediaUnavailable);
  assert.throws(()=>createTopicJournal(db,'-1002'),MediaUnavailable);
});

test('topic creation race and uncertain response never create a second topic',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let sends=0;
  const journal=createTopicJournal(db,chatId);
  const transport={chatId,async createTopic(){sends++;throw Error('response lost');}};
  const a=createDeviceTopics({journal,transport});
  const outcomes=await Promise.allSettled([a.ensureTopic(1,'Device A'),a.ensureTopic(1,'Device A')]);
  assert.equal(outcomes.filter(x=>x.status==='rejected').length,2);
  assert.equal(journal.get(1).state,'uncertain');
  await assert.rejects(a.ensureTopic(1,'Device A'),MediaUnavailable);
  assert.equal(sends,1);
});

test('forum adapter requires private forum permissions and exact message thread',async()=>{
  const botId='1234567',token=botId+':'+ 'x'.repeat(35);
  let rights=true,wrongThread=false;
  const seen=[];
  const fetchImpl=async(url,opts)=>{
    const method=url.split('/').at(-1);seen.push(method);
    let result;
    if(method==='getMe')result={id:Number(botId),is_bot:true};
    else if(method==='getChat')result={id:Number(chatId),type:'supergroup',is_forum:true};
    else if(method==='getChatMember')result={status:'administrator',user:{id:Number(botId)},can_manage_topics:rights};
    else if(method==='createForumTopic'){
      assert.equal(opts.body.get('chat_id'),chatId);
      assert.equal(opts.body.get('name'),'Velour · Device A');
      result={message_thread_id:101};
    }else if(method==='sendDocument'){
      assert.equal(opts.body.get('message_thread_id'),'101');
      result={chat:{id:Number(chatId)},message_id:102,message_thread_id:wrongThread?103:101,document:{file_id:'fixture_file',file_unique_id:'fixture_unique',file_size:3}};
    }else throw Error('unexpected method');
    return Response.json({ok:true,result});
  };
  const transport=createLocalTelegramTransport({token,chatId,mediaRoot:'/tmp',fetchImpl,forum:true});
  await transport.verifyIdentity();rights=false;
  await assert.rejects(transport.verifyIdentity(),MediaUnavailable);rights=true;
  const topic=await transport.createTopic('Velour · Device A');
  const bytes=Buffer.from('abc'),d={sha:createHash('sha256').update(bytes).digest('hex'),size:3,mime:'audio/ogg'};
  await assert.rejects(transport.sendDocument(bytes,d),MediaUnavailable);
  assert.equal((await transport.sendDocument(bytes,{...d,threadId:topic.threadId})).threadId,101);
  wrongThread=true;
  await assert.rejects(transport.sendDocument(bytes,{...d,threadId:101}),MediaUnavailable);
  assert.equal(seen.filter(x=>x==='sendDocument').length,2);
});
