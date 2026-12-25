// #171: text JSON preserves byte-exact native backup/restore semantics.
const definitionCheck="octet_length(definition) BETWEEN 1 AND 65536 AND jsonb_typeof(definition::jsonb)='object'";
export const characterStorageTables={
  character_drafts:{
    columns:[['phone_id','integer'],['revision','integer'],['approved_version','integer'],['definition','text']],
    ddl:`CREATE TABLE character_drafts (
      phone_id BIGINT PRIMARY KEY,
      revision BIGINT NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
      approved_version BIGINT CHECK(approved_version BETWEEN 1 AND 64 AND approved_version<revision),
      definition TEXT NOT NULL CHECK(${definitionCheck}),
      migration_rowid BIGINT UNIQUE
    )`
  },
  character_versions:{
    columns:[['phone_id','integer'],['version','integer'],['source_revision','integer'],['definition','text']],
    ddl:`CREATE TABLE character_versions (
      phone_id BIGINT NOT NULL,
      version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 64),
      source_revision BIGINT NOT NULL CHECK(source_revision BETWEEN version AND 9007199254740991),
      definition TEXT NOT NULL CHECK(${definitionCheck}),
      PRIMARY KEY(phone_id,version),
      UNIQUE(phone_id,source_revision),
      migration_rowid BIGINT UNIQUE
    )`
  }
};
export const characterStorageFKs=[
  'ALTER TABLE character_drafts ADD CONSTRAINT character_drafts_phone_fk FOREIGN KEY(phone_id) REFERENCES phones(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED',
  'ALTER TABLE character_versions ADD CONSTRAINT character_versions_phone_fk FOREIGN KEY(phone_id) REFERENCES phones(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED',
  'ALTER TABLE character_drafts ADD CONSTRAINT character_drafts_version_fk FOREIGN KEY(phone_id,approved_version) REFERENCES character_versions(phone_id,version) DEFERRABLE INITIALLY DEFERRED'
];
export const characterStorageNames=Object.keys(characterStorageTables);
