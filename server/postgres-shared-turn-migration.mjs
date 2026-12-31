// #278/#326: proposed source-owned migration contract. NOT registered in the
// active migrationCatalog or executable by the installed migration operator.
// The canonical structural anchor has no rows, including on zero-personal
// databases; the evidence relation and FK belong exclusively to personal schemas.
import {createHash} from 'node:crypto';
import {canonicalSchema,personalSchema,identityTables} from './postgres-schema.mjs';
import {migrationCatalog,verifyMigrationCatalog} from './postgres-migration-catalog.mjs';
import {sharedTurnJournalName,sharedTurnJournalTable,sharedTurnJournalFK} from './shared-ai-turn-journal.mjs';

export const sharedTurnEpochName='ai_shared_turn_schema_epoch';
export const sharedTurnEpochTable=Object.freeze({
  columns:Object.freeze([Object.freeze(['epoch','integer'])]),
  ddl: `CREATE TABLE ai_shared_turn_schema_epoch (
    epoch BIGINT PRIMARY KEY CHECK(false),
    migration_rowid BIGINT UNIQUE
  )`
});
const historicalBefore='cc82c56284fdf77c464ccf44b45851d7f7bedd00ef347fce1b2fa041f1fe91fd';
// Immutable candidate SQL, checked against the future schema descriptors.
// First statement is canonical; remaining statements execute once in each
// registered personal schema, never on a caller-supplied schema identifier.
const statements=Object.freeze([
  `CREATE TABLE ai_shared_turn_schema_epoch (
    epoch BIGINT PRIMARY KEY CHECK(false),
    migration_rowid BIGINT UNIQUE
  )`,
  `CREATE TABLE ai_shared_turn_evidence (
    reservation_id TEXT PRIMARY KEY CHECK(reservation_id ~ '^[a-f0-9]{64}$'),
    record TEXT NOT NULL CHECK(octet_length(record) BETWEEN 1 AND 8192 AND jsonb_typeof(record::jsonb)='object'
      AND (record::jsonb->>'reservationId') IS NOT DISTINCT FROM reservation_id),
    record_sha TEXT NOT NULL CHECK(record_sha ~ '^[a-f0-9]{64}$'),
    migration_rowid BIGINT UNIQUE
  )`,
  'ALTER TABLE ai_shared_turn_evidence ADD CONSTRAINT ai_shared_turn_evidence_hold_fk FOREIGN KEY(reservation_id) REFERENCES ai_budget_requests(request_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED'
]);
const hash=value=>createHash('sha256').update(JSON.stringify(value,(_k,x)=>
  x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)).digest('hex');
const assert=(ok,message)=>{if(!ok)throw Error(message);};
export const sharedTurnMigrationCandidate=Object.freeze({
  id:'0004-shared-ai-turn-evidence',kind:'additive',scope:'canonical-and-personal',
  requires:'0003-canonical-ai-access-policy',statements,before:historicalBefore,
  after:'e0632532928f4a5366611e887df34154212f751b955bd0c540cf97ded0533748',checksum:'20d8770249aae1cd925666362ca082038c7dbecd203d9897d5da822d15d379ff'
});
export function projectedSharedTurnSchema(){
  const canonical=structuredClone(canonicalSchema),personal=structuredClone(personalSchema);
  assert(!Object.hasOwn(canonical.tables,sharedTurnEpochName)&&!Object.hasOwn(personal.tables,sharedTurnJournalName)&&
    !Object.hasOwn(canonical.tables,sharedTurnJournalName)&&!Object.hasOwn(personal.tables,sharedTurnEpochName),
    'Unexpected preexisting candidate table');
  canonical.tables[sharedTurnEpochName]=structuredClone(sharedTurnEpochTable);
  personal.tables[sharedTurnJournalName]=structuredClone(sharedTurnJournalTable);
  personal.fks.push(sharedTurnJournalFK);
  return {canonical,personal,identityTables:[...identityTables]};
}
export function verifySharedTurnMigrationCandidate(){
  verifyMigrationCatalog();
  const prior=migrationCatalog.at(-1),{checksum,...entry}=sharedTurnMigrationCandidate;
  assert(prior.id===entry.requires&&prior.after===entry.before,'Shared turn candidate base drift');
  assert(hash({canonical:canonicalSchema,personal:personalSchema,identityTables})===entry.before,'Historical source schema drift');
  assert(JSON.stringify(entry.statements)===JSON.stringify([sharedTurnEpochTable.ddl,sharedTurnJournalTable.ddl,sharedTurnJournalFK]),'Shared turn candidate SQL drift');
  assert(hash(projectedSharedTurnSchema())===entry.after,'Shared turn candidate schema drift');
  assert(hash(entry)===checksum,'Shared turn candidate checksum drift');
  return sharedTurnMigrationCandidate;
}
