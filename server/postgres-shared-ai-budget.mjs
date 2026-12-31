// #278: aggregate durable accounting for a single supervised provider key.
// Server-only. Never expose registry identities or budget construction to clients.
// All reservations/settlements must use the repository's shared write lock.
import {budgetSummary} from './postgres-ai-budget.mjs';
import {AI_BUDGET_MAX_ROWS,AI_BUDGET_MAX_MICROS} from './ai-budget-schema.mjs';
import {ModelGatewayError} from './model-gateway.mjs';
const fail=()=>{throw new ModelGatewayError('accounting_unavailable');};
const key=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const amount=v=>Number.isSafeInteger(v)&&v>=0&&v<=AI_BUDGET_MAX_MICROS;
const columns='request_id,profile_id,currency,ceiling_micros,status,actual_micros,input_tokens,output_tokens,evidence_sha';
const schemaFor=k=>'vu_p_'+k.slice(0,52);

// Qualified identifiers are derived only from validated registry entries.
// Include every personal ledger, even if a user was disabled or revoked.
// The caller supplies one consistent read snapshot or the serialized write
// transaction. Never combine independently committed workspace summaries.
export async function readSharedAIAccounting(q,{unusedDebitSha=null}={}){
  if(unusedDebitSha!==null&&!key(unusedDebitSha))fail();
  const spaces=await q.all('SELECT schema_name,workspace_key FROM vu_registry.workspaces ORDER BY schema_name LIMIT 34');
  if(!Array.isArray(spaces)||spaces.length<1||spaces.length>33)fail();
  const names=new Set(),keys=new Set();
  let canonical=0;
  const sum={currency:'USD',spentMicros:0,heldMicros:0,usedMicros:0,outstanding:0,requests:0};
  for(const s of spaces){
    if(!s||typeof s.schema_name!=='string'||names.has(s.schema_name))fail();
    names.add(s.schema_name);
    if(s.workspace_key===null){if(s.schema_name!=='vu_canonical')fail();canonical++;continue;}
    if(!key(s.workspace_key)||keys.has(s.workspace_key)||s.schema_name!==schemaFor(s.workspace_key))fail();
    keys.add(s.workspace_key);
    const rows=await q.all('SELECT '+columns+' FROM "'+s.schema_name+'".ai_budget_requests ORDER BY request_id LIMIT '+(AI_BUDGET_MAX_ROWS+1));
    const b=budgetSummary(rows,'USD');
    if(unusedDebitSha!==null&&rows.some(r=>r.evidence_sha===unusedDebitSha))fail();
    for(const k of ['spentMicros','heldMicros','usedMicros','outstanding','requests']){
      sum[k]+=b[k];
      if(!Number.isSafeInteger(sum[k]))fail();
    }
  }
  if(canonical!==1||keys.size>32||sum.usedMicros!==sum.spentMicros+sum.heldMicros)fail();
  return Object.freeze(sum);
}

export function createPostgresSharedAIBudget({read,createWorkspaceBudget,limitMicros}={}){
  if(typeof read!=='function'||typeof createWorkspaceBudget!=='function'||!amount(limitMicros))fail();
  // Local caps are additionally checked by the existing scoped ledger. This
  // is a trusted internal constructor, not a way for clients to set limits.
  return Object.freeze({
    async status(){
      return read(async q=>Object.freeze({...await readSharedAIAccounting(q),limitMicros}));
    },
    forWorkspace({workspaceKey,limitMicros:localLimit}={}){
      if(!key(workspaceKey)||!amount(localLimit)||localLimit>limitMicros)fail();
      return createWorkspaceBudget({
        workspaceKey,currency:'USD',limitMicros:localLimit,
        async admitReservation(q,args){
          if(args.scopeId!==workspaceKey||!amount(args.ceilingMicros))fail();
          if(args.signal?.aborted)fail();
          const s=await readSharedAIAccounting(q);
          if(args.signal?.aborted)fail();
          return s.outstanding===0&&s.usedMicros<=limitMicros&&args.ceilingMicros<=limitMicros-s.usedMicros;
        }
      });
    }
  });
}
