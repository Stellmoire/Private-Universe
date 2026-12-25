import test from 'node:test';
import assert from 'node:assert/strict';
import {createDialogueEngine,DialogueError} from '../server/dialogue-engine.mjs';
const scope='a'.repeat(64),other='b'.repeat(64);
const target={characterWorkspaceKey:null,phoneId:1,version:1};
const base={workspaceKey:scope,sessionId:'fixture-session'};
const draft={workspaceKey:null,phoneId:1,version:1,definition:{identity:{name:'Example persona'},voice:{style:'Short and neutral'}}};
function fixture(options={}){
  let calls=0,loaded=[];
  const rows=new Map(),key=(a,b)=>a+':'+b;
  const repository={
    insert:async s=>{const k=key(s.workspaceKey,s.sessionId);if(rows.has(k))return false;rows.set(k,structuredClone(s));return true;},
    load:async(a,b)=>structuredClone(rows.get(key(a,b))),
    compareAndSwap:async(a,b,r,s)=>{const k=key(a,b),old=rows.get(k);if(!old||old.revision!==r)return false;rows.set(k,structuredClone(s));return true;},
    remove:async(a,b,r)=>{const k=key(a,b),old=rows.get(k);if(!old||old.revision!==r)return false;return rows.delete(k);}
  };
  const engine=createDialogueEngine({enabled:true,repository,authorize:async({workspaceKey})=>workspaceKey===scope,
    loadSnapshot:async x=>{loaded.push(x);return draft;},makeId:()=>base.sessionId,outputPolicy:async()=>true,
    gateway:{generate:async x=>{calls++;return {profileId:x.profileId,text:'Good evening.'};}},...options});
  return {engine,repository,rows,loaded,calls:()=>calls};
}
const create=e=>e.create({workspaceKey:scope,target,profileId:'neutral'});
const send=(e,extra={})=>e.send({...base,requestId:'request-1',expectedRevision:0,text:'Hello',...extra});
const rejects=(p,code)=>assert.rejects(p,e=>e instanceof DialogueError&&e.code===code);
test('version-pinned session, complete private turns and idempotent replay',async()=>{
  const {engine,calls,loaded}=fixture();
  const session=await create(engine);assert.equal(session.version,1);assert.equal(session.revision,0);
  assert.equal(Object.hasOwn(session,'workspaceKey'),false);
  const a=await send(engine);assert.equal(a.session.revision,2);assert.equal(a.turn.assistant,'Good evening.');
  assert.equal(a.replayed,false);
  const replay=await send(engine);assert.equal(replay.replayed,true);assert.equal(calls(),1);
  await rejects(send(engine,{text:'Different'}),'request_conflict');
  await rejects(send(engine,{requestId:'request-2'}),'conflict');
  await send(engine,{requestId:'request-2',expectedRevision:2,text:'Second message'});
  assert.equal(calls(),2);assert.equal(loaded.length,3);assert.ok(loaded.every(x=>x.version===1));
  assert.equal((await engine.read(base)).turns.length,2);
});
test('default-off, consent, target and workspace boundaries',async()=>{
  await rejects(create(fixture({enabled:false}).engine),'disabled');
  await rejects(create(fixture({authorize:async()=>false}).engine),'forbidden');
  const {engine,calls}=fixture();
  await rejects(engine.create({workspaceKey:scope,target:{...target,characterWorkspaceKey:other},profileId:'neutral'}),'invalid_session');
  await create(engine);
  await rejects(engine.read({...base,workspaceKey:other}),'forbidden');
  await rejects(send(engine,{workspaceKey:other}),'forbidden');
  assert.equal(calls(),0);
});
test('only one concurrent request reserves a turn before model dispatch',async()=>{
  let enter,release,called=0;
  const ready=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
  const {engine}=fixture({gateway:{generate:async x=>{called++;enter();await gate;return {profileId:x.profileId,text:'Reply'};}}});
  await create(engine);
  const first=send(engine);await ready;
  await rejects(send(engine),'pending');
  await rejects(send(engine,{requestId:'request-2'}),'pending');
  release();await first;assert.equal(called,1);
});
test('policy denial and provider failures are terminal, not inserted into context',async()=>{
  let permit=false,seen=[];
  const {engine}=fixture({outputPolicy:async()=>permit,gateway:{generate:async x=>{seen.push(JSON.parse(x.messages[1].content));return {profileId:x.profileId,text:'Reply'};}}});
  await create(engine);
  await rejects(send(engine),'generation_failed');
  await rejects(send(engine),'previous_attempt_failed');
  assert.equal((await engine.read(base)).turns.length,0);
  permit=true;
  await send(engine,{requestId:'request-2',expectedRevision:2,text:'Fresh turn'});
  assert.deepEqual(seen[1].history,[]);assert.equal(seen.length,2);
});
test('deletion wins over pending reply and cannot resurrect a session',async()=>{
  let enter,release;
  const ready=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
  const {engine}=fixture({gateway:{generate:async x=>{enter();await gate;return {profileId:x.profileId,text:'Reply'};}}});
  await create(engine);
  const running=send(engine);await ready;
  assert.deepEqual(await engine.remove({...base,expectedRevision:1}),{deleted:true});
  release();await rejects(running,'recovery_required');
  await rejects(engine.read(base),'not_found');
});
test('lost completion acknowledgement never automatically repeats a model call',async()=>{
  const f=fixture();let calls=0;
  const atomic=f.repository.compareAndSwap;
  f.repository.compareAndSwap=async(a,b,r,s)=>{if(r===1)throw Error('uncertain');return atomic(a,b,r,s);};
  const e=createDialogueEngine({enabled:true,repository:f.repository,authorize:async()=>true,loadSnapshot:async()=>draft,makeId:()=>base.sessionId,outputPolicy:async()=>true,gateway:{generate:async x=>{calls++;return {profileId:x.profileId,text:'Reply'};}}});
  await create(e);await rejects(send(e),'recovery_required');
  await rejects(send(e),'pending');assert.equal(calls,1);
});
