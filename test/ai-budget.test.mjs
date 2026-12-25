import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetSummary} from '../server/postgres-ai-budget.mjs';
const row={request_id:'fixture',profile_id:'model',currency:'USD',ceiling_micros:100,status:'pending',actual_micros:null,input_tokens:null,output_tokens:null,evidence_sha:null};
test('ledger counts uncertain or pending ceiling, and actual reconciled overrun',()=>{
  const reconciled={...row,request_id:'older',status:'reconciled',actual_micros:120,evidence_sha:'a'.repeat(64)};
  assert.deepEqual(budgetSummary([row,reconciled]),{currency:'USD',spentMicros:120,heldMicros:100,usedMicros:220,outstanding:1,requests:2});
  assert.equal(budgetSummary([{...row,status:'released'}]).usedMicros,0);
});
test('invalid accounting state is rejected rather than silently releasing a hold',()=>{
  for(const rows of [[row,{...row,request_id:'other'}],[row,row],[{...row,status:'completed',actual_micros:101,input_tokens:1,output_tokens:1}],
    [{...row,currency:'EUR'}, {...row,request_id:'other',status:'released'}],[{...row,status:'uncertain',actual_micros:0}],
    [{...row,status:'reconciled',actual_micros:0}]])assert.throws(()=>budgetSummary(rows),e=>e.code==='accounting_unavailable');
});
