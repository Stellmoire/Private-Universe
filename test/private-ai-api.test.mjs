import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePrivateAIRoute,privateAIRuntimeValid,dispatchPrivateAI} from '../server/private-ai-api.mjs';
test('exact personal pilot route, no canonical or arbitrary route',()=>{
  assert.deepEqual(parsePrivateAIRoute('/api/personal/ai/sessions'),{sessionId:null,resource:null});
  assert.deepEqual(parsePrivateAIRoute('/api/personal/ai/sessions/fixture/memory/forget'),{sessionId:'fixture',resource:'memory/forget'});
  for(const path of ['/api/ai/sessions','/api/personal/ai/sessions/fixture/extra','/api/personal/ai/sessions/fixture/send/','/api/personal/ai/sessions/../send','/api/personal/ai/sessions/fixture%2Fother'])assert.equal(parsePrivateAIRoute(path),null);
  assert.equal(privateAIRuntimeValid(null),true);
  assert.equal(privateAIRuntimeValid({profileId:'fixture'}),false);
  assert.equal(privateAIRuntimeValid({profileId:'fixture',gateway:{generate(){}},admit(){},inputPolicy(){},outputPolicy(){}}),true);
});
test('disabled runtime has no storage access',async()=>{
  await assert.rejects(dispatchPrivateAI({route:parsePrivateAIRoute('/api/personal/ai/sessions'),runtime:null,workspace:null}),e=>e.code==='disabled');
});
