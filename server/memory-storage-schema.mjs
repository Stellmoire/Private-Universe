// #191: private session-bound memory, no canonical tables.
export const memoryStorageName='ai_dialogue_memory';
export const memoryStorageTable={
  columns:[['session_id','text'],['consent','integer'],['revision','integer'],['state','text']],
  ddl:`CREATE TABLE ai_dialogue_memory (
    session_id TEXT PRIMARY KEY,
    consent BIGINT NOT NULL CHECK(consent IN(0,1)),
    revision BIGINT NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740990),
    state TEXT NOT NULL CHECK(octet_length(state) BETWEEN 1 AND 65536
      AND jsonb_typeof(state::jsonb)='object'
      AND (state::jsonb->>'sessionId') IS NOT DISTINCT FROM session_id
      AND (state::jsonb->>'revision') IS NOT DISTINCT FROM revision::text
      AND jsonb_typeof(state::jsonb->'records') IS NOT DISTINCT FROM 'array'
      AND (consent=1 OR jsonb_array_length(state::jsonb->'records')=0)),
    migration_rowid BIGINT UNIQUE
  )`
};
export const memoryStorageFK='ALTER TABLE ai_dialogue_memory ADD CONSTRAINT ai_dialogue_memory_session_fk FOREIGN KEY(session_id) REFERENCES ai_dialogue_sessions(session_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED';
