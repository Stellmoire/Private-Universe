import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/store.mjs';
import {buildAgentMessages,createCharacterProvider} from '../server/character-agent.mjs';

test('private agent remembers only its conversation, persists and cannot write canonical messages',()=>{
  const dir=mkdtempSync(join(tmpdir(),'velour-agent-'));
  let store;
  try{
    store=openStore(dir);
    const canonicalId=store.createPhone('Synthetic character');
    const canonical={id:canonicalId,name:'Synthetic character'};
    const a=store.personalFor('10001').store,b=store.personalFor('10002').store;
    const self=a.createPhone('A','self'),other=b.createPhone('B','self');
    const c=a.ensureCanonChat(self,canonical).id,d=b.ensureCanonChat(other,canonical).id;
    const at='2026-01-01T10:00';
    const id=a.addMessage(self,c,self,'first memory',at);
    b.addMessage(other,d,other,'other private memory',at);
    a.saveAgentNotes(self,c,'A remembers a promise');
    const ctx=a.agentContext(self,c);
    assert.equal(ctx.notes,'A remembers a promise');
    assert.equal(ctx.rows[0].id,id);
    assert.equal(ctx.rows[0].body,'first memory');
    assert.equal(b.agentContext(other,d).notes,'');
    assert.equal(store.agentContext(canonicalId,c),null);
    assert.equal(a.agentContext(ctx.characterId,c),null);
    assert.ok(a.addAgentReply(self,c,ctx,'answer'));
    assert.equal(a.addAgentReply(self,c,ctx,'duplicate'),null);
    store.close();store=null;
    store=openStore(dir);
    const reopened=store.personalFor('10001').store.agentContext(self,c);
    assert.equal(reopened.notes,'A remembers a promise');
    assert.equal(reopened.rows[0].body,'answer');
  }finally{store?.close();rmSync(dir,{recursive:true,force:true});}
});
test('retrieves relevant older messages and preserves dossier authority',()=>{
  const rows=Array.from({length:25},(_,i)=>({id:25-i,sender_id:i%2?2:1,story_at:'2026-01-01T10:00',body:i===0?'Помнишь обещание?':i===22?'Обещание в библиотеке':'Нейтральное сообщение'}));
  const result=buildAgentMessages({name:'Test',fields:{personality:'Reserved'},rows,notes:'a promise',phone:1,at:rows[0].story_at});
  assert.equal(result[0].role,'system');
  assert.match(result[1].content,/Reserved/);
  const context=JSON.parse(result[2].content);
  assert.equal(context.recalled.length,1);
  assert.equal(context.recalled[0].text,'Обещание в библиотеке');
  assert.equal(context.recent.at(-1).text,rows[0].body);
});
test('provider disabled without config; adapter sends only selected context and validates output',async()=>{
  assert.equal(createCharacterProvider({}),null);
  const provider=createCharacterProvider({CHARACTER_AI_API_KEY:'synthetic',CHARACTER_AI_MODEL:'test',CHARACTER_AI_BASE_URL:'https://example.invalid/v1'},async(url,request)=>{
    assert.equal(url,'https://example.invalid/v1/chat/completions');
    assert.equal(request.redirect,'error');
    assert.equal(JSON.parse(request.body).model,'test');
    return {ok:true,json:async()=>({choices:[{message:{content:' response '}}]})};
  });
  assert.equal(await provider([{role:'user',content:'test'}]),'response');
  assert.throws(()=>createCharacterProvider({CHARACTER_AI_API_KEY:'x',CHARACTER_AI_MODEL:'x',CHARACTER_AI_BASE_URL:'http://example.invalid'}));
});
