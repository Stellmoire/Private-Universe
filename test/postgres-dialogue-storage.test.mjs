import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateDialogueState,decodeDialogueState} from '../server/postgres-dialogue-storage.mjs';
const scope='a'.repeat(64),session='fixture-session';
const initial={workspaceKey:scope,sessionId:session,characterWorkspaceKey:null,phoneId:1,version:1,profileId:'fixture',revision:0,turns:[],attempts:[],pending:null};
const check=s=>validateDialogueState(s,scope,session,s.revision);
const hash=createHash('sha256').update('Hello').digest('hex');
test('dialogue storage validates exact scope, shape, pending and completed attempts',()=>{
  assert.deepEqual(check(initial),initial);
  const a={requestId:'fixture',textHash:hash,status:'pending'};
  const pending={...initial,revision:1,attempts:[a],pending:{requestId:'fixture'}};
  assert.deepEqual(check(pending),pending);
  const done={...pending,revision:2,pending:null,attempts:[{...a,status:'completed'}],turns:[{requestId:'fixture',user:'Hello',assistant:'Hi'}]};
  assert.deepEqual(decodeDialogueState(JSON.stringify(done),scope,session,2),done);
  assert.equal(decodeDialogueState(null,scope,session,3),null);
  for(const bad of [{...initial,workspaceKey:'b'.repeat(64)},{...initial,revision:2},{...initial,extra:true},
    {...pending,pending:null},{...done,turns:[{...done.turns[0],user:'Changed'}]},
    {...done,characterWorkspaceKey:'b'.repeat(64)},{...done,attempts:[a,a]}]){
    assert.throws(()=>check(bad),e=>e.code==='invalid_state');
  }
});
