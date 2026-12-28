// Diagnostic bridge to the reviewed migration executor. This module neither
// accepts a caller-supplied catalog nor executes a migration.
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
