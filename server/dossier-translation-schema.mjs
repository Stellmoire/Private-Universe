// Offline additive schema. One English snapshot for each exact canonical version.
export const dossierTranslationName='dossier_translations';
export const dossierTranslationTable={
  columns:[['phone_id','integer'],['effective_date','text'],['fields','text'],['source_hashes','text']],
  ddl:`CREATE TABLE dossier_translations (
    phone_id BIGINT NOT NULL,
    effective_date TEXT NOT NULL,
    fields TEXT NOT NULL CHECK(octet_length(fields)<=131072 AND jsonb_typeof(fields::jsonb)='object'),
    source_hashes TEXT NOT NULL CHECK(octet_length(source_hashes)<=16384 AND jsonb_typeof(source_hashes::jsonb)='object'),
    PRIMARY KEY(phone_id,effective_date),
    migration_rowid BIGINT UNIQUE
  )`
};
export const dossierTranslationFK='ALTER TABLE dossier_translations ADD CONSTRAINT dossier_translation_source_fk FOREIGN KEY(phone_id,effective_date) REFERENCES character_dossiers(phone_id,effective_date) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED';
