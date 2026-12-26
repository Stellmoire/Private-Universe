import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStudioRoute,dispatchStudio,studioErrorStatus,studioModeValid,studioAccessAllowed} from '../server/character-studio-api.mjs';
import {CharacterCoreError} from '../server/character-core.mjs';
const actor={role:'author',workspaceKey:null},route=parseStudioRoute('/api/phones/1/studio/draft');
const call=(extra={})=>dispatchStudio({route,actor,method:'GET',guard:async()=>{},readJson:async()=>({}),storage:{},...extra});
test('Studio parses only exact positive phone and version routes',()=>{
  assert.deepEqual(route,{personal:false,phoneId:1,resource:'draft',version:null});
  assert.deepEqual(parseStudioRoute('/api/personal/phones/2/studio/versions/3'),{personal:true,phoneId:2,resource:'versions',version:3});
  for(const path of ['/api/phones/0/studio/draft','/api/phones/01/studio/draft','/api/phones/1/studio/draft/2','/api/phones/1/studio/versions/0','/api/phones/1/studio/draft/','/api/phones/1/studio/other'])assert.equal(parseStudioRoute(path),null);
  assert.equal(studioModeValid('off'),true);assert.equal(studioModeValid('public'),false);
});
test('Studio hides workspace identity and accepts only exact mutation bodies',async()=>{
  const row={workspaceKey:'private-fixture',phoneId:1,revision:1,approvedVersion:0,definition:{identity:{name:'Example'}}};
  const storage={readDraft:async(a,id)=>{assert.equal(a,actor);assert.equal(id,1);return row;},saveDraft:async()=>row};
  const res=await call({storage});
  assert.equal(res.body.canApprove,true);
  assert.equal(Object.hasOwn(res.body.draft,'workspaceKey'),false);
  assert.equal((await call({storage,method:'POST',readJson:async()=>({expectedRevision:0,definition:row.definition})})).status,200);
  await assert.rejects(call({storage,method:'POST',readJson:async()=>({expectedRevision:0,definition:row.definition,actor})}),e=>studioErrorStatus(e)===400);
});
test('Studio canonical coauthor cannot approve and guard runs before mutation',async()=>{
  const approve=parseStudioRoute('/api/phones/1/studio/approve');
  await assert.rejects(call({route:approve,actor:{role:'reader'},method:'POST'}),e=>studioErrorStatus(e)===404);
  let count=0,writes=0;
  await assert.rejects(call({method:'POST',guard:async()=>{if(++count===2)throw Error('revoked');},readJson:async()=>({expectedRevision:0,definition:{}}),storage:{saveDraft:async()=>{writes++;}}}),/revoked/);
  assert.equal(writes,0);
  assert.equal(studioErrorStatus(new CharacterCoreError('conflict')),409);
  assert.equal(studioErrorStatus(new Error('secret')),null);
});

test('closed owner pilot: personal Studio cannot be exposed to readers, guests, self phones or canonical routes',()=>{
  const allows=(mode,personal,authenticatedRole,phoneKind=null)=>
    studioAccessAllowed({mode,personal,authenticatedRole,phoneKind});
  assert.equal(allows('off',true,'author','character'),false);
  assert.equal(allows('canonical',true,'author','character'),false);
  assert.equal(allows('personal',false,'author','character'),false);
  assert.equal(allows('personal',true,'reader','character'),false);
  assert.equal(allows('personal',true,null,'character'),false);
  assert.equal(allows('personal',true,'author','self'),false);
  assert.equal(allows('personal',true,'author','character'),true);
  assert.equal(allows('personal',true,'author'),true); // route preflight, phone kind checked server-side
  assert.equal(allows('canonical',false,'author'),true);
  assert.equal(allows('canonical',false,'reader'),true); // canonical grant checked by its separate ACL
  assert.equal(studioAccessAllowed({mode:'personal',personal:'true',authenticatedRole:'author'}),false);
});
