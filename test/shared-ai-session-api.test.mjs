import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSharedAISessionRoute,dispatchSharedAISessions,sharedAISessionErrorStatus} from '../server/shared-ai-session-api.mjs';
import {DialogueError} from '../server/dialogue-engine.mjs';
const path='/api/personal/ai/shared';
const selection={kind:'canonical',phoneId:7,version:1,definitionSha256:'a'.repeat(64),profileId:'fixture',policyRevision:1};
function fixture(){
 const calls=[];
 const sessions={catalog:async()=>{calls.push('catalog');return [selection];},list:async()=>{calls.push('list');return [];},create:async d=>{calls.push(['create',d]);return {sessionId:'fixture'};},read:async id=>{calls.push(['read',id]);return {sessionId:id};},remove:async d=>{calls.push(['remove',d]);return {deleted:true};}};
 let allowed=true;
 const dispatch=(route,method='GET',body)=>dispatchSharedAISessions({route:parseSharedAISessionRoute(path+route),method,sessions,guard:async()=>{if(!allowed)throw new DialogueError('forbidden');},readJson:async n=>{assert.equal(n,4096);return body;}});
 return {calls,dispatch,deny:()=>{allowed=false;}};
}
test('exact shared lifecycle and opt-in turn routes; no legacy overlap',()=>{
 assert.deepEqual(parseSharedAISessionRoute(path+'/catalog'),{resource:'catalog',sessionId:null});
 assert.deepEqual(parseSharedAISessionRoute(path+'/sessions/abc/delete'),{resource:'delete',sessionId:'abc'});
 assert.deepEqual(parseSharedAISessionRoute(path+'/sessions/abc/quote'),{resource:'quote',sessionId:'abc'});
 assert.deepEqual(parseSharedAISessionRoute(path+'/sessions/abc/send'),{resource:'send',sessionId:'abc'});
 for(const p of [path,path+'/catalog/',path+'/sessions/a/memory',path+'/sessions/a%2Fb',path+'/sessions/../delete','/api/personal/ai/sessions'])assert.equal(parseSharedAISessionRoute(p),null);
});
test('lifecycle dispatch uses bounded payload and server bound service only',async()=>{
 const f=fixture();
 assert.equal((await f.dispatch('/catalog')).status,200);
 assert.equal((await f.dispatch('/sessions')).status,200);
 assert.deepEqual(await f.dispatch('/sessions','POST',selection),{status:201,body:{session:{sessionId:'fixture'}}});
 assert.deepEqual(await f.dispatch('/sessions/fixture'),{status:200,body:{session:{sessionId:'fixture'}}});
 assert.deepEqual(await f.dispatch('/sessions/fixture/delete','POST',{expectedRevision:0}),{status:200,body:{deleted:true}});
 assert.deepEqual(f.calls,['catalog','list',['create',selection],['read','fixture'],['remove',{sessionId:'fixture',expectedRevision:0}]]);
});
test('invalid methods, fields and lost authorization fail closed before mutation',async()=>{
 const f=fixture();
 for(const d of [{...selection,workspaceKey:'b'.repeat(64)},{...selection,priceVL:0},{...selection,version:65},{...selection,phoneId:'7'},null])await assert.rejects(f.dispatch('/sessions','POST',d),e=>e.code==='invalid_request');
 await assert.rejects(f.dispatch('/sessions/fixture/delete','POST',{expectedRevision:-1}),e=>e.code==='invalid_request');
 await assert.rejects(f.dispatch('/sessions/fixture/delete'),e=>e.code==='method');
 await assert.rejects(f.dispatch('/sessions/fixture/send','POST',{}),e=>e.code==='disabled');
 f.deny();await assert.rejects(f.dispatch('/catalog'),e=>e.code==='forbidden');
 assert.deepEqual(f.calls,[]);
 assert.equal(sharedAISessionErrorStatus(new DialogueError('not_found')),404);
 assert.equal(sharedAISessionErrorStatus(Error('ai_target_forbidden')),404);
 assert.equal(sharedAISessionErrorStatus(new DialogueError('conflict')),409);
 assert.equal(sharedAISessionErrorStatus(Error('private detail')),null);
});
