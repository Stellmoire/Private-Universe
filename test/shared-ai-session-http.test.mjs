import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../server/app.mjs';
import {DialogueError} from '../server/dialogue-engine.mjs';
const prefix='/api/personal/ai/shared';
const selection={kind:'canonical',phoneId:7,version:1,definitionSha256:'a'.repeat(64),profileId:'fixture',policyRevision:1};
async function fixture(t,enabled=true,withTurns=false){
 const auth=new Map(),chats=new Map(),bindings=[];let next=0,origin,reader=true,afterRead=null,afterTurn=null,recovery=false;const turnCalls=[];
 const roleFor=id=>id==='111111'?'author':id==='222222'&&reader?'reader':null;
 const store={characters:{},personalFor(){throw Error('Shared endpoint must not provision');},
  async createSession(hash,id,expires){auth.set(hash,{id,expires});},
  async session(hash,now){const s=auth.get(hash);return s&&s.expires>now?s.id:null;},
  async revoke(hash){auth.delete(hash);},
  aiPrincipalForSession({userId,sessionDigest,now,roleAllowed}){
    return {userId,guard:async id=>id===userId&&await store.session(sessionDigest,now())===userId&&roleAllowed(id)};
  },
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
 const offer={issuedAt:1800000000,expiresAt:1800000120,signature:'b'.repeat(64)};
 const consent={version:'shared-ai-dialogue-context-v1',audience:{profileId:'fixture',provider:'fixture-provider',
  operation:'chat-completions',model:'fixture-model'},evidenceSha256:'c'.repeat(64)};
 const sharedAIRuntime=withTurns?{forPrincipal({userId,guard}){
   const check=async turn=>{
    if(!await guard(userId))throw new DialogueError('forbidden');
    if(chats.get(turn.sessionId)?.owner!==userId)throw new DialogueError('not_found');
   };
   return {async quote(turn,{signal}){
     await check(turn);assert.equal(signal.aborted,false);assert.equal(Object.hasOwn(turn,'providerConsent'),false);
     turnCalls.push(['quote',userId,turn]);return {currency:'VL',priceVL:0,mode:'free',offer,consent,internal:'DO_NOT_EXPOSE'};
   },async submitQuoted(input,{signal}){
     await check(input.turn);assert.equal(signal.aborted,false);assert.equal(input.turn.providerConsent,true);
     assert.deepEqual(input.offer,offer);assert.deepEqual(input.consent,consent);
     turnCalls.push(['send',userId,input.turn]);if(afterTurn)afterTurn();
     return {sessionId:input.turn.sessionId,requestId:input.turn.requestId,
       ...(recovery?{status:'recovery_required'}:{status:'reconciled',dialogue:'completed',revision:input.turn.expectedRevision+2}),
       internal:'DO_NOT_EXPOSE',assistant:'uncommitted'};
   }};
 }}:null;
 const server=createApp({store,botId:'12345678',roleFor,origin:()=>origin,studioMode:'personal',sharedAIRuntime,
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
 return {request,login,bindings,chats,turnCalls,offer,consent,revokeReader:()=>{reader=false;},revokeOnRead:()=>{afterRead=()=>{reader=false;};},revokeOnTurn:()=>{afterTurn=()=>{reader=false;};},recover:()=>{recovery=true;}};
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

test('opt-in shared turn HTTP: exact payload, scoped identity, explicit consent, no raw output',async t=>{
 const f=await fixture(t,true,true),a=await f.login('111111'),b=await f.login('222222');
 assert.deepEqual(a.body,{role:'author',sharedAISessions:true,sharedAITurns:true});
 assert.deepEqual(b.body,{role:'reader',sharedAISessions:true,sharedAITurns:true});
 const create=async cookie=>(await (await f.request(prefix+'/sessions',{cookie,method:'POST',value:selection})).json()).session.sessionId;
 const x=await create(a.cookie),y=await create(b.cookie);
 const path=prefix+'/sessions/'+y,foreign=prefix+'/sessions/'+x;
 const input={expectedRevision:0,requestId:'fixture-turn',text:'Neutral fixture',policyRevision:1,definitionSha256:selection.definitionSha256};
 const post=(route,value,cookie=b.cookie,source)=>f.request(route,{cookie,method:'POST',value,...(source?{source}:{})});
 assert.equal((await post(path+'/quote',input,null)).status,401);
 assert.equal((await post(path+'/quote',input,b.cookie,'https://invalid.example')).status,403);
 assert.equal((await post(foreign+'/quote',input)).status,404);
 for(const d of [{...input,userId:'111111'},{...input,priceVL:0},{...input,providerConsent:true},{...input,text:'x'.repeat(8193)}])
   assert.equal((await post(path+'/quote',d)).status,400);
 assert.equal((await f.request(path+'/quote',{cookie:b.cookie})).status,405);
 const q=await post(path+'/quote',input);assert.equal(q.status,200);
 assert.equal(q.headers.get('cache-control'),'no-store, private');
 const quote=await q.json();
 assert.deepEqual(quote,{currency:'VL',priceVL:0,mode:'free',offer:f.offer,consent:f.consent});
 const send={...input,providerConsent:true,offer:quote.offer,consent:quote.consent};
 for(const d of [{...send,providerConsent:false},{...send,sessionId:x},{...send,offer:{...send.offer,workspaceKey:'a'.repeat(64)}},
   {...send,consent:{...send.consent,extra:true}}])assert.equal((await post(path+'/send',d)).status,400);
 assert.equal((await post(foreign+'/send',send)).status,404);
 const ok=await post(path+'/send',send);
 assert.equal(ok.status,200);
 assert.deepEqual(await ok.json(),{sessionId:y,requestId:input.requestId,status:'reconciled',dialogue:'completed',revision:2});
 f.recover();
 const pending=await post(path+'/send',send);assert.equal(pending.status,202);
 assert.deepEqual(await pending.json(),{sessionId:y,requestId:input.requestId,status:'recovery_required'});
 f.revokeOnTurn();assert.equal((await post(path+'/send',send)).status,401);
 assert.equal((await post(path+'/send',send)).status,401);
 assert.equal(f.turnCalls.length,4);assert.ok(f.turnCalls.every(c=>c[1]==='222222'&&c[2].sessionId===y));
});
test('shared turn routes require explicit runtime injection',async t=>{
 const f=await fixture(t),a=await f.login('111111');
 const id=(await (await f.request(prefix+'/sessions',{cookie:a.cookie,method:'POST',value:selection})).json()).session.sessionId;
 assert.equal(Object.hasOwn(a.body,'sharedAITurns'),false);
 for(const route of ['quote','send'])assert.equal((await f.request(prefix+'/sessions/'+id+'/'+route,{cookie:a.cookie,method:'POST',value:{}})).status,404);
 assert.deepEqual(f.turnCalls,[]);
});
