// One bounded owner-authored book per workspace; not an identity table.
export const loreStorageName='ai_lore_book';
export const loreStorageTable={
  columns:[['id','integer'],['revision','integer'],['state','text']],
  ddl:`CREATE TABLE ai_lore_book (
    id BIGINT PRIMARY KEY CHECK(id=1),
    revision BIGINT NOT NULL CHECK(revision BETWEEN 1 AND 1000000),
    state TEXT NOT NULL CHECK(octet_length(state) BETWEEN 1 AND 524288
      AND jsonb_typeof(state::jsonb)='object'
      AND (state::jsonb->>'revision') IS NOT DISTINCT FROM revision::text),
    migration_rowid BIGINT UNIQUE
  )`
};
