// Ledger data shared by offline execution, native capture and empty-target restore.
import {inspectVersionedSchemaInTransaction} from './postgres-migration-attestation.mjs';
import {migrationCatalog,planVersionedMigrations} from './postgres-migration-catalog.mjs';
import {migrationLedgerDdl} from './postgres-migration-ledger-schema.mjs';
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const keys=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&same(Object.keys(v).sort(),[...k].sort());
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);

export async function readMigrationHistory(client){
  return (await client.query(
    'SELECT id,checksum,schema_contract_sha256 AS "schemaContractSha256",origin,evidence_sha256 AS "evidenceSha256",recorded_at AS "recordedAt" FROM vu_registry.migration_history ORDER BY id LIMIT '+(migrationCatalog.length+1)
  )).rows;
}

export function validateMigrationHistory(history){
  assert(keys(history,['format','attestation','ledger'])&&history.format===1&&
    keys(history.attestation,['schemaContractSha256','evidenceSha256'])&&
    sha(history.attestation.schemaContractSha256)&&sha(history.attestation.evidenceSha256),
    'Invalid native migration history');
  const plan=planVersionedMigrations({ledger:history.ledger,attestation:history.attestation});
  assert(['pending','no-op'].includes(plan.decision),'Native migration history HOLD');
  return plan;
}

// The enclosing maintenance transaction already holds both exclusive locks.
// Historical unversioned copies must keep their original representation.
export async function captureMigrationHistory(client){
  const {rows:[r]}=await client.query("SELECT to_regclass('vu_registry.migration_history') IS NOT NULL AS present");
  if(!r.present)return null;
  const {attestation,ledgerPresent}=await inspectVersionedSchemaInTransaction(client);
  assert(ledgerPresent,'Migration journal structure mismatch');
  const history={format:1,attestation,ledger:await readMigrationHistory(client)};
  validateMigrationHistory(history);
  return history;
}

export async function restoreMigrationHistory(client,history){
  validateMigrationHistory(history);
  const before=await inspectVersionedSchemaInTransaction(client);
  assert(!before.ledgerPresent&&before.attestation.schemaContractSha256===history.attestation.schemaContractSha256,
    'Restored schema and migration history disagree');
  await client.query(migrationLedgerDdl);
  for(const row of history.ledger)await client.query(
    'INSERT INTO vu_registry.migration_history(id,checksum,schema_contract_sha256,origin,evidence_sha256,recorded_at) VALUES($1,$2,$3,$4,$5,$6)',
    [row.id,row.checksum,row.schemaContractSha256,row.origin,row.evidenceSha256,row.recordedAt]);
  const after=await captureMigrationHistory(client);
  // Compare exact original recorded history and structural fingerprint,
  // never regenerate provenance from an unverified destination.
  assert(same(after.attestation,history.attestation)&&same(after.ledger,history.ledger),
    'Native migration history readback mismatch');
}
