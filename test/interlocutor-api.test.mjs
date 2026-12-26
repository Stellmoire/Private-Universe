import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../server/app.mjs';
import {parseInterlocutorRoute,dispatchInterlocutor,interlocutorErrorStatus,interlocutorModeValid} from '../server/interlocutor-api.mjs';
import {InterlocutorError} from '../server/interlocutor-core.mjs';

const prefix='/api/personal/interlocutors',scope='a'.repeat(64),actor={role:'personal-owner',workspaceKey:scope};
const profile={workspaceKey:scope,personaId:'fixture-persona',revision:1,definition:{mode:'self',displayName:'Synthetic alias'}};
const relationship={workspaceKey:scope,personaId:profile.personaId,phoneId:1,version:2,revision:1,definition:{relationship:'Acquaintances'}};
const grant={workspaceKey:scope,sessionId:'fixture-session',personaId:profile.personaId,phoneId:1,version:2,revision:1,
  enabled:true,profileRevision:1,relationshipRevision:1,profileFields:['displayName'],relationshipFields:['relationship']};
const grantInput={enabled:true,personaId:profile.personaId,expectedRevision:0,expectedProfileRevision:1,expectedRelationshipRevision:1,profileFields:['displayName'],relationshipFields:['relationship']};
const grantPath=prefix+'/sessions/fixture-session/grant';
const relationshipPath=prefix+'/fixture-persona/relationships/1/2';
const call=(path,extra={})=>dispatchInterlocutor({route:parseInterlocutorRoute(path),method:'GET',mode:'owner',
  workspace:{key:scope,store:{interlocutors:{}}},guard:async()=>{},readJson:async()=>({}),...extra});
const workspace=storage=>({key:scope,store:{interlocutors:storage}});
test('profile routes are exact, scoped and bounded',()=>{
  assert.deepEqual(parseInterlocutorRoute(prefix),{resource:'profiles'});
  assert.deepEqual(parseInterlocutorRoute(prefix+'/fixture-persona'),{resource:'profile',personaId:profile.personaId});
  assert.deepEqual(parseInterlocutorRoute(relationshipPath),{resource:'relationship',personaId:profile.personaId,phoneId:1,version:2});
  assert.deepEqual(parseInterlocutorRoute(grantPath),{resource:'grant',sessionId:'fixture-session'});
  for(const path of ['/api/interlocutors',prefix+'/',prefix+'/sessions',prefix+'/fixture-persona/relationships/01/2',
    prefix+'/fixture-persona/relationships/1/65',prefix+'/fixture-persona/relationships/9007199254740992/1',
    prefix+'/fixture-persona%2Fother',grantPath+'/extra'])assert.equal(parseInterlocutorRoute(path),null);
  assert.equal(interlocutorModeValid('off'),true);assert.equal(interlocutorModeValid('public'),false);
});
test('owner projection, server-generated IDs, exact body and guarded mutation',async()=>{
  let calls=0;
  const store={listProfiles:async a=>{assert.deepEqual(a,actor);return [profile];},
    saveProfile:async(a,d)=>{calls++;assert.deepEqual(a,actor);assert.deepEqual(d,{personaId:'fixture-persona',expectedRevision:0,definition:profile.definition});return profile;}};
  const result=await call(prefix,{workspace:workspace(store)});
  assert.equal(result.body.items[0].personaId,profile.personaId);
  assert.equal(Object.hasOwn(result.body.items[0],'workspaceKey'),false);
  const post={method:'POST',workspace:workspace(store),makeId:()=>profile.personaId,readJson:async()=>({definition:profile.definition})};
  assert.equal((await call(prefix,post)).status,201);
  await assert.rejects(call(prefix,{...post,readJson:async()=>({definition:profile.definition,workspaceKey:scope})}),e=>e.code==='invalid_request');
  let checks=0;
  await assert.rejects(call(prefix,{...post,guard:async()=>{if(++checks===2)throw Error('revoked');}}),/revoked/);
  await assert.rejects(call(prefix,{...post,mode:'off'}),e=>e.code==='disabled');
  assert.equal(calls,1);
});
test('grant review requires exact displayed revisions; revoked and stale metadata remain readable',async()=>{
  let calls=0;
  const store={loadGrant:async(a,id)=>{assert.deepEqual(a,actor);assert.equal(id,grant.sessionId);return {grant,status:'stale'};},
    setGrant:async(a,input)=>{assert.deepEqual(a,actor);calls++;if(input.enabled){assert.deepEqual(input,{...grantInput,sessionId:grant.sessionId});return grant;}
      assert.deepEqual(input,{enabled:false,expectedRevision:1,sessionId:grant.sessionId});
      return {...grant,enabled:false,revision:2,profileRevision:0,relationshipRevision:0,profileFields:[],relationshipFields:[]};}};
  const opts={workspace:workspace(store)};
  const read=await call(grantPath,opts);
  assert.equal(read.body.grant.status,'stale');assert.equal(Object.hasOwn(read.body.grant,'workspaceKey'),false);
  const post=(input)=>call(grantPath,{...opts,method:'POST',readJson:async()=>input});
  assert.equal((await post(grantInput)).body.grant.status,'current');
  const {expectedProfileRevision,...missing}=grantInput;
  for(const input of [missing,{...grantInput,expectedRelationshipRevision:0},{...grantInput,phoneId:2},
    {...grantInput,expectedProfileRevision:0},{enabled:false,expectedRevision:1,personaId:'other'}])
    await assert.rejects(post(input),e=>e.code==='invalid_request');
  assert.equal((await post({enabled:false,expectedRevision:1})).body.grant.status,'revoked');
  assert.equal(calls,2);
  assert.equal(interlocutorErrorStatus(new InterlocutorError('stale_grant')),409);
  assert.equal(interlocutorErrorStatus(new Error('private data')),null);
});
async function fixture(t,mode='owner'){
  const sessions=new Map(),profiles=new Map(),calls=[];
  let ownerRole='author';
  const store={characters:{},
    session:async hash=>sessions.get(hash)??null,
    createSession:async(hash,id)=>{sessions.set(hash,id);},
    revoke:async hash=>{sessions.delete(hash);},
    personalFor:async user=>{
      calls.push(user);
      return workspace({
        listProfiles:async a=>{assert.deepEqual(a,actor);return [...profiles.values()];},
        loadProfile:async(a,id)=>{assert.deepEqual(a,actor);if(!profiles.has(id))throw new InterlocutorError('not_found');return profiles.get(id);},
        saveProfile:async(a,d)=>{assert.deepEqual(a,actor);const old=profiles.get(d.personaId);if((old?.revision??0)!==d.expectedRevision)throw new InterlocutorError('conflict');
          const p={workspaceKey:scope,personaId:d.personaId,revision:d.expectedRevision+1,definition:d.definition};profiles.set(d.personaId,p);return p;},
        deleteProfile:async(a,d)=>{assert.deepEqual(a,actor);profiles.delete(d.personaId);},
        loadRelationship:async(a,d)=>{assert.deepEqual(a,actor);assert.equal(d.phoneId,1);return relationship;}
      });
    }};
  const server=createApp({store,botId:'12345678',roleFor:id=>id==='111111'?ownerRole:id==='222222'?'reader':null,
    editablePhonesFor:()=>[1],origin:()=>origin,studioMode:'personal',interlocutorMode:mode,
    verifyData:raw=>['111111','222222'].includes(raw)?raw:null});
  let origin;
  server.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port;
  t.after(()=>{server.closeAllConnections();server.close();});
  const request=(path,{cookie,body,foreign=false}={})=>fetch(origin+path,{
    headers:{...(cookie?{Cookie:cookie}:{}),...(body?{Origin:foreign?'https://example.invalid':origin,'Content-Type':'application/json'}:{})},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})
  });
  const login=async id=>{const response=await request('/api/session',{body:{initData:id}});
    assert.equal(response.status,200);return {cookie:response.headers.get('set-cookie').split(';')[0],body:await response.json()};};
  return {request,login,calls,profiles,revokeOwner:()=>{ownerRole=null;}};
}
test('real HTTP: owner-only, no-store, same-origin mutations and independent provider-off editor',async t=>{
  const f=await fixture(t),owner=await f.login('111111'),reader=await f.login('222222');
  assert.equal(owner.body.interlocutors,true);assert.equal(owner.body.privateAI,undefined);
  assert.equal(reader.body.interlocutors,undefined);
  assert.equal((await f.request(prefix)).status,401);
  assert.equal((await f.request(prefix,{cookie:reader.cookie})).status,404);
  assert.equal((await f.request(prefix,{cookie:reader.cookie,body:{definition:profile.definition}})).status,404);
  assert.equal(f.calls.length,0);
  assert.equal((await f.request(prefix+'?other=1',{cookie:owner.cookie})).status,400);
  assert.equal((await f.request(prefix,{cookie:owner.cookie,body:{definition:profile.definition},foreign:true})).status,403);
  const created=await f.request(prefix,{cookie:owner.cookie,body:{definition:profile.definition}});
  assert.equal(created.status,201);assert.match(created.headers.get('cache-control'),/no-store/);
  const p=(await created.json()).profile;assert.ok(p.personaId);assert.equal(p.workspaceKey,undefined);
  const path=prefix+'/'+p.personaId;
  assert.equal((await f.request(path,{cookie:reader.cookie})).status,404);
  assert.equal((await f.request(path,{cookie:owner.cookie,body:{expectedRevision:2,definition:profile.definition}})).status,409);
  assert.equal((await f.request(path,{cookie:owner.cookie,body:{expectedRevision:1,definition:{...profile.definition,displayName:'Updated'}}})).status,200);
  assert.equal((await (await f.request(path,{cookie:owner.cookie})).json()).profile.definition.displayName,'Updated');
  assert.equal((await f.request(path+'/delete',{cookie:owner.cookie,body:{expectedRevision:2}})).status,200);
  assert.equal((await f.request(path,{cookie:owner.cookie})).status,404);
  f.revokeOwner();assert.equal((await f.request(prefix,{cookie:owner.cookie})).status,401);
});
test('default-off HTTP route does not resolve workspace',async t=>{
  const f=await fixture(t,'off'),owner=await f.login('111111');
  assert.equal(owner.body.interlocutors,undefined);
  assert.equal((await f.request(prefix,{cookie:owner.cookie})).status,404);
  assert.equal(f.calls.length,0);
});
