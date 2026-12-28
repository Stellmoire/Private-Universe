// Source-owned offline migration metadata. Not a workspace/domain table.
export const migrationLedgerDdl = `CREATE TABLE vu_registry.migration_history (
  id TEXT PRIMARY KEY CHECK(id ~ '^[0-9]{4}-[a-z0-9-]+$'),
  checksum TEXT NOT NULL CHECK(checksum ~ '^[a-f0-9]{64}$'),
  schema_contract_sha256 TEXT NOT NULL CHECK(schema_contract_sha256 ~ '^[a-f0-9]{64}$'),
  origin TEXT NOT NULL CHECK(origin IN ('reconciled','applied')),
  evidence_sha256 TEXT NOT NULL CHECK(evidence_sha256 ~ '^[a-f0-9]{64}$'),
  recorded_at TEXT NOT NULL
)`;
