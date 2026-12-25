// #186: private-only sessions. NULL state is a deletion tombstone, not a chat.
export const dialogueStorageName='ai_dialogue_sessions';
export const dialogueStorageTable={
  columns:[['session_id','text'],['revision','integer'],['state','text']],
  ddl:`CREATE TABLE ai_dialogue_sessions (
    session_id TEXT PRIMARY KEY CHECK(session_id ~ '^[A-Za-z0-9_-]{1,80}$'),
    revision BIGINT NOT NULL CHECK(revision BETWEEN 0 AND 201),
    state TEXT CHECK(state IS NULL OR (
      octet_length(state) BETWEEN 1 AND 524288 AND jsonb_typeof(state::jsonb)='object'
      AND (state::jsonb->>'sessionId') IS NOT DISTINCT FROM session_id
      AND (state::jsonb->>'revision') IS NOT DISTINCT FROM revision::text)),
    migration_rowid BIGINT UNIQUE
  )`
};
