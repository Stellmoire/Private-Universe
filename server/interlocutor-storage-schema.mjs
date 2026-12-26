// #235: private-only DDL.
const id="~ '^[A-Za-z0-9_-]{1,80}$'";
const revision='BETWEEN 1 AND 9007199254740990';
const json=(name,max)=>"octet_length("+name+") BETWEEN 1 AND "+max+" AND jsonb_typeof("+name+"::jsonb)='object'";
export const interlocutorStorageTables={
  ai_interlocutor_profiles:{
    columns:[['persona_id','text'],['revision','integer'],['state','text']],
    ddl:`CREATE TABLE ai_interlocutor_profiles (
      persona_id TEXT PRIMARY KEY CHECK(persona_id ${id}),
      revision BIGINT NOT NULL CHECK(revision ${revision}),
      state TEXT CHECK(state IS NULL OR (${json('state',8192)}
        AND (state::jsonb->>'personaId') IS NOT DISTINCT FROM persona_id
        AND (state::jsonb->>'revision') IS NOT DISTINCT FROM revision::text)),
      migration_rowid BIGINT UNIQUE
    )`
  },
  ai_interlocutor_relationships:{
    columns:[['persona_id','text'],['phone_id','integer'],['version','integer'],['revision','integer'],['state','text']],
    ddl:`CREATE TABLE ai_interlocutor_relationships (
      persona_id TEXT NOT NULL CHECK(persona_id ${id}),
      phone_id BIGINT NOT NULL CHECK(phone_id>0),
      version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 64),
      revision BIGINT NOT NULL CHECK(revision ${revision}),
      state TEXT NOT NULL CHECK(${json('state',6144)}
        AND (state::jsonb->>'personaId') IS NOT DISTINCT FROM persona_id
        AND (state::jsonb->>'phoneId') IS NOT DISTINCT FROM phone_id::text
        AND (state::jsonb->>'version') IS NOT DISTINCT FROM version::text
        AND (state::jsonb->>'revision') IS NOT DISTINCT FROM revision::text),
      PRIMARY KEY(persona_id,phone_id,version),
      migration_rowid BIGINT UNIQUE
    )`
  },
  ai_interlocutor_grants:{
    columns:[['session_id','text'],['persona_id','text'],['revision','integer'],['state','text']],
    ddl:`CREATE TABLE ai_interlocutor_grants (
      session_id TEXT PRIMARY KEY CHECK(session_id ${id}),
      persona_id TEXT NOT NULL CHECK(persona_id ${id}),
      revision BIGINT NOT NULL CHECK(revision ${revision}),
      state TEXT NOT NULL CHECK(${json('state',4096)}
        AND (state::jsonb->>'sessionId') IS NOT DISTINCT FROM session_id
        AND (state::jsonb->>'personaId') IS NOT DISTINCT FROM persona_id
        AND (state::jsonb->>'revision') IS NOT DISTINCT FROM revision::text),
      migration_rowid BIGINT UNIQUE
    )`
  }
};
export const interlocutorStorageNames=Object.keys(interlocutorStorageTables);
export const interlocutorStorageFKs=[
  'ALTER TABLE ai_interlocutor_relationships ADD CONSTRAINT interlocutor_relationship_persona_fk FOREIGN KEY(persona_id) REFERENCES ai_interlocutor_profiles(persona_id) DEFERRABLE INITIALLY DEFERRED',
  'ALTER TABLE ai_interlocutor_relationships ADD CONSTRAINT interlocutor_relationship_version_fk FOREIGN KEY(phone_id,version) REFERENCES character_versions(phone_id,version) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED',
  'ALTER TABLE ai_interlocutor_grants ADD CONSTRAINT interlocutor_grant_persona_fk FOREIGN KEY(persona_id) REFERENCES ai_interlocutor_profiles(persona_id) DEFERRABLE INITIALLY DEFERRED',
  'ALTER TABLE ai_interlocutor_grants ADD CONSTRAINT interlocutor_grant_session_fk FOREIGN KEY(session_id) REFERENCES ai_dialogue_sessions(session_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED'
];
export const interlocutorStorageIndexes=[
  'CREATE INDEX interlocutor_grants_persona ON ai_interlocutor_grants(persona_id)',
  'CREATE INDEX interlocutor_relationship_version ON ai_interlocutor_relationships(phone_id,version)'
];

/** A whole legacy group may be absent. Partial groups are never compatible. */
export function interlocutorLayout(names,personal){
  const count=interlocutorStorageNames.filter(n=>names.includes(n)).length;
  if((!personal&&count!==0)||(count!==0&&count!==interlocutorStorageNames.length))
    throw Error('Partial or canonical interlocutor storage layout');
  return count===interlocutorStorageNames.length?'current':'absent';
}
export function legacyInterlocutorExpected(expected,actual,personal){
  return interlocutorLayout(actual,personal)==='absent'?expected.filter(n=>!interlocutorStorageNames.includes(n)):expected;
}
