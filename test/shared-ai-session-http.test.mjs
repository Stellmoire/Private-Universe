import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../server/app.mjs';
import {DialogueError} from '../server/dialogue-engine.mjs';
const prefix='/api/personal/ai/shared';
const selection={kind:'canonical',phoneId:7,version:1,definitionSha256:'a'.repeat(64),profileId:'fixture',policyRevision:1};
async function fixture(t,enabled=true){
 const auth=new Map(),chats=new Map(),bindings=[];let next=0,origin,reader=true,afterRead=null;
 const roleFor=id=>id==='111111'?'author':id==='222222'&&reader?'reader':null;
 const store={characters:{},personalFor(){throw Error('Shared endpoint must not provision');},
  async createSession(hash,id,expires){auth.set(hash,{id,expires});},
  async session(hash,now){const s=auth.get(hash);return s&&s.expires>now?s.id:null;},
  async revoke(hash){auth.delete(hash);},
  aiSessionsForSession({userId,sessionDigest,now,roleAllowed}){
   bindings.push({userId,sessionDigest});
   const check=async()=>{if(await store.session(sessionDigest,now())!==userId||!roleAllowed(userId))throw new DialogueError('forbidden');};
   const get=id=>{const s=chats.get(id);if(!s||s.owner!==userId)throw new DialogueError('not_found');return s;};
   const publicChat=s=>({sessionId:s.id,kind:'canonical',phoneId:7,version:1,profileId:'fixture',revision:0,turns:[],pending:null});
   return {
    async catalog(){await check();return [selection];},
    async list(){await check();return [...chats.values()].filter(s=>s.owner===userId).map(publicChat);},
    async create(d){await check();assert.deepEqual(d,selection);const s={id:'fixture-'+ ++next,owner:userId};chats.set(s.id,s);return publicChat(s);},
    async read(id){await check();const s=publicChat(get(id));if(afterRead)afterRead();return s;},
    async remove({sessionId,expectedRevision}){await check();get(sessionId);if(expectedRevision!==0)throw new DialogueError('conflict');chats.delete(sessionId);return {deleted:true};}
   };
  }};
 const server=createApp({store,botId:'12345678',roleFor,origin:()=>origin,studioMode:'personal',
  sharedAISessions:enabled,verifyData:raw=>raw,now:()=>1800000000});
 server.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 function request(path,{method='GET',cookie,value,source=origin}={}){
  const headers={};if(cookie)headers.Cookie=cookie;
  if(method!=='GET')headers.Origin=source;
  if(value!==undefined)headers['Content-Type']='application/json';
  return fetch(origin+path,{method,headers,body:value===undefined?undefined:JSON.stringify(value)});
 }
 async function login(id){const res=await request('/api/session',{method:'POST',value:{initData:id}});
  assert.equal(res.status,200);return {cookie:res.headers.get('set-cookie').split(';')[0],body:await res.json()};}
 return {request,login,bindings,chats,revokeReader:()=>{reader=false;},revokeOnRead:()=>{afterRead=()=>{reader=false;};}};
}
test('real HTTP routing: scoped sessions, no role promotion, no generation and no implicit workspace creation',async t=>{
 const f=await fixture(t),a=await f.login('111111'),b=await f.login('222222');
 assert.deepEqual(a.body,{role:'author',sharedAISessions:true});
 assert.deepEqual(b.body,{role:'reader',sharedAISessions:true});
 assert.equal((await f.request(prefix+'/catalog')).status,401);
 assert.equal((await f.request(prefix+'/catalog',{cookie:b.cookie})).status,200);
 const newChat=async cookie=>{const r=await f.request(prefix+'/sessions',{cookie,method:'POST',value:selection});assert.equal(r.status,201);return (await r.json()).session.sessionId;};
 const x=await newChat(a.cookie),y=await newChat(b.cookie);
 assert.notEqual(x,y);
 const list=await f.request(prefix+'/sessions',{cookie:b.cookie});assert.deepEqual((await list.json()).items.map(v=>v.sessionId),[y]);
 for(const path of [prefix+'/sessions/'+x,prefix+'/sessions/'+x+'/delete']){
  const r=await f.request(path,{cookie:b.cookie,...(path.endsWith('/delete')?{method:'POST',value:{expectedRevision:0}}:{})});assert.equal(r.status,404);
 }
 assert.equal((await f.request(prefix+'/sessions/'+y+'/send',{cookie:b.cookie,method:'POST',value:{text:'fixture'}})).status,404);
 assert.equal((await f.request('/api/personal/ai/sessions',{cookie:b.cookie})).status,404);
 assert.equal((await f.request(prefix+'/sessions',{cookie:b.cookie,method:'POST',source:'https://invalid.example',value:selection})).status,403);
 assert.equal((await f.request(prefix+'/sessions',{cookie:b.cookie,method:'POST',value:{...selection,userId:'111111'}})).status,400);
 assert.equal((await f.request(prefix+'/catalog?scope=other',{cookie:b.cookie})).status,400);
 assert.equal((await f.request(prefix+'/sessions/'+y+'/delete',{cookie:b.cookie,method:'POST',value:{expectedRevision:0}})).status,200);
 assert.equal(f.chats.has(x),true);assert.equal(f.chats.has(y),false);
 assert.ok(f.bindings.every(b=>/^[a-f0-9]{64}$/.test(b.sessionDigest)&&['111111','222222'].includes(b.userId)));
});
test('revoked reader cannot receive an in-flight response; disabled mode exposes no lifecycle',async t=>{
 const f=await fixture(t),b=await f.login('222222');
 const r=await f.request(prefix+'/sessions',{cookie:b.cookie,method:'POST',value:selection});
 const id=(await r.json()).session.sessionId;
 f.revokeOnRead();
 assert.equal((await f.request(prefix+'/sessions/'+id,{cookie:b.cookie})).status,401);
 const g=await fixture(t,false),a=await g.login('111111');
 assert.equal(Object.hasOwn(a.body,'sharedAISessions'),false);
 assert.equal((await g.request(prefix+'/catalog',{cookie:a.cookie})).status,404);
 assert.deepEqual(g.bindings,[]);
});
test('shared mode cannot coexist with legacy paid pilot',()=>{
 const store={characters:{},personalFor(){},aiSessionsForSession(){}};
 const privateAI={profileId:'fixture',gateway:{generate(){}},admit(){},inputPolicy(){},outputPolicy(){}};
 assert.throws(()=>createApp({store,studioMode:'personal',privateAI,sharedAISessions:true}),/Invalid shared AI lifecycle configuration/);
});
