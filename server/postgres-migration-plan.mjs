// Internal bridge to the reviewed migration executor. No caller-supplied
// catalog, SQL, write CLI, HTTP or startup route. The host must authorize writes.
import {isDeepStrictEqual} from 'node:util';
import {runVersionedMigration} from './postgres-migration-executor.mjs';
import {migrationCatalog,verifyMigrationCatalog} from './postgres-migration-catalog.mjs';

const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const requirePlan=condition=>{if(!condition)throw Error('Invalid offline migration observation');};
const fields=['id','checksum','kind','scope','before','after'];
function entries(values){
  requirePlan(Array.isArray(values)&&values.length<=migrationCatalog.length);
  const known=values.map(value=>{
    const item=migrationCatalog.find(m=>m.id===value?.id);
    requirePlan(item&&Object.keys(value).length===fields.length&&
      fields.every(key=>Object.hasOwn(value,key)&&value[key]===item[key]));
    return Object.fromEntries(fields.map(key=>[key,item[key]]));
  });
  requirePlan(known.every((item,i)=>i===0||
    migrationCatalog.findIndex(m=>m.id===item.id)===migrationCatalog.findIndex(m=>m.id===known[i-1].id)+1));
  return known;
}

export function formatOfflineMigrationPlan(observation){
  verifyMigrationCatalog();
  requirePlan(observation?.operation==='check'&&observation.applied===0&&
    observation.reconciled===0&&observation.deployAuthorized===false&&
    hex(observation.expectedStateSha256)&&hex(observation.attestation?.schemaContractSha256)&&
    hex(observation.attestation?.evidenceSha256));
  const plan=observation.plan;
  requirePlan(plan?.writeAuthorized===false&&plan.deployAuthorized===false&&
    ['no-op','pending','reconciliation-required','hold'].includes(plan.decision));
  const pending=entries(plan.pending),reconciliation=entries(plan.reconciliation);
  requirePlan(plan.decision==='pending'?pending.length>0&&reconciliation.length===0&&pending.every(m=>m.kind==='additive'):
    plan.decision==='reconciliation-required'?pending.length===0&&reconciliation.length>0&&reconciliation[0].kind==='baseline':
    pending.length===0&&reconciliation.length===0);
  return {format:1,operation:'check',decision:plan.decision,
    expectedStateSha256:observation.expectedStateSha256,
    schemaContractSha256:observation.attestation.schemaContractSha256,
    evidenceSha256:observation.attestation.evidenceSha256,
    pending,reconciliation,writeAuthorized:false,deployAuthorized:false};
}

// The trusted local operator must stop writers before this check. The
// underlying executor acquires exclusive transaction locks and rejects other
// DB sessions. A check is NOT approval to execute the described migration.
export async function readOfflineMigrationPlan(pool){
  return formatOfflineMigrationPlan(await runVersionedMigration({
    pool,mode:'check',confirm:'velour-offline-maintenance'
  }));
}

// Internal receipt bridge for a future protected host adapter. A checked
// plan, including its exact digest, is not permission to write. The caller
// must hold the host release lock, prove quiescence, approve the exact plan
// and verify a fresh independent recovery before invoking this operation.
// Any error after advance starts is potentially post-commit: the host must
// HOLD rather than automatically retry or resume an incompatible runtime.
export async function advanceOfflineMigration({pool,confirm,expectedPlan,expectedCounts}={}){
  requirePlan(confirm==='velour-offline-maintenance'&&Array.isArray(expectedCounts)&&
    expectedCounts.length===2&&expectedCounts.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=64));
  verifyMigrationCatalog();
  const before=await readOfflineMigrationPlan(pool);
  requirePlan(isDeepStrictEqual(expectedPlan,before)&&
    ['no-op','pending','reconciliation-required'].includes(before.decision));
  const index=migrationCatalog.findIndex(m=>m.after===before.schemaContractSha256);
  requirePlan(index>=0);
  const applied=migrationCatalog.length-index-1;
  const reconciled=before.decision==='reconciliation-required'?index+1:0;
  // Validate approved operation counts against the actual catalog BEFORE
  // invoking the write transaction, including an unversioned prefix.
  requirePlan(expectedCounts[0]===applied&&expectedCounts[1]===reconciled);
  requirePlan(before.pending.length===(before.decision==='pending'?applied:0)&&
    before.reconciliation.length===reconciled);
  const result=await runVersionedMigration({pool,confirm,mode:'advance',
    expectedStateSha256:before.expectedStateSha256});
  requirePlan(result.operation==='advance'&&result.applied===applied&&
    result.reconciled===reconciled&&result.deployAuthorized===false&&
    result.plan?.decision==='no-op'&&Array.isArray(result.ledger)&&
    result.ledger.length===migrationCatalog.length);
  const after=await readOfflineMigrationPlan(pool);
  requirePlan(after.decision==='no-op'&&
    after.expectedStateSha256===result.expectedStateSha256&&
    after.schemaContractSha256===migrationCatalog.at(-1).after&&
    after.schemaContractSha256===result.attestation.schemaContractSha256&&
    after.evidenceSha256===result.attestation.evidenceSha256);
  requirePlan((applied+reconciled===0)===isDeepStrictEqual(before,after));
  return {format:1,operation:'advance',before,after,applied,reconciled,
    writeAuthorized:false,deployAuthorized:false};
}
