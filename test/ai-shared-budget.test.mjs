import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresSharedAIBudget,readSharedAIAccounting} from '../server/postgres-shared-ai-budget.mjs';
const a='a'.repeat(64),b='b'.repeat(64);
const canonical={schema_name:'vu_canonical',workspace_key:null};
const space=k=>({schema_name:'vu_p_'+k.slice(0,52),workspace_key:k});
const row={request_id:'fixture',profile_id:'fixture',currency:'USD',ceiling_micros:50,status:'completed',actual_micros:30,input_tokens:1,output_tokens:1,evidence_sha:null};
function fixture(spaces=[canonical,space(a),space(b)],rowsA=[row],rowsB=[]){
  const calls=[];
  const q={async all(sql){
    calls.push(sql);
    if(sql.includes('vu_registry.workspaces'))return spaces;
    if(sql.includes('"'+space(a).schema_name+'"'))return rowsA;
    if(sql.includes('"'+space(b).schema_name+'"'))return rowsB;
    throw Error('Unexpected SQL');
  }};
  return {q,calls};
}
test('shared accounting retains spend in every registered scope, regardless of current grants',async()=>{
  const {q}=fixture(undefined,[row],[{...row,status:'reconciled',actual_micros:70,input_tokens:null,output_tokens:null,evidence_sha:'c'.repeat(64)}]);
  const s=await readSharedAIAccounting(q);
  assert.deepEqual(s,{currency:'USD',spentMicros:100,heldMicros:0,usedMicros:100,outstanding:0,requests:2});
});
test('unknown registry or invalid ledger fail closed',async()=>{
  const cases=[
    fixture([space(a)]),fixture([canonical,canonical]),fixture([canonical,space(a),space(a)]),
    fixture([canonical,{schema_name:'untrusted',workspace_key:a}]),
    fixture([canonical,{schema_name:space(a).schema_name,workspace_key:'bad'}]),
    fixture(undefined,[{...row,currency:'EUR'}]),fixture(undefined,[{...row,status:'pending'}])
  ];
  for(const {q} of cases)await assert.rejects(readSharedAIAccounting(q),e=>e.code==='accounting_unavailable');
});
test('shared admission combines global cap, scope and outstanding state',async()=>{
  let opts,reads=0;
  const pool=fixture();
  const shared=createPostgresSharedAIBudget({limitMicros:100,read:async fn=>{reads++;return fn(pool.q)},createWorkspaceBudget:o=>{opts=o;return {sentinel:true}}});
  assert.equal((await shared.status()).spentMicros,30);
  assert.equal(reads,1);
  assert.deepEqual(shared.forWorkspace({workspaceKey:a,limitMicros:80}),{sentinel:true});
  assert.equal(opts.workspaceKey,a);
  assert.equal(opts.limitMicros,80);
  assert.equal(await opts.admitReservation(pool.q,{scopeId:a,ceilingMicros:70}),true);
  assert.equal(await opts.admitReservation(pool.q,{scopeId:a,ceilingMicros:71}),false);
  const pending={...row,status:'uncertain',actual_micros:null,input_tokens:null,output_tokens:null};
  assert.equal(await opts.admitReservation(fixture(undefined,[row],[pending]).q,{scopeId:a,ceilingMicros:0}),false);
  await assert.rejects(opts.admitReservation(pool.q,{scopeId:b,ceilingMicros:1}),e=>e.code==='accounting_unavailable');
  await assert.rejects(opts.admitReservation(pool.q,{scopeId:a,ceilingMicros:1,signal:AbortSignal.abort()}),e=>e.code==='accounting_unavailable');
  assert.throws(()=>shared.forWorkspace({workspaceKey:a,limitMicros:101}),e=>e.code==='accounting_unavailable');
  assert.throws(()=>shared.forWorkspace({workspaceKey:'bad',limitMicros:1}),e=>e.code==='accounting_unavailable');
});
