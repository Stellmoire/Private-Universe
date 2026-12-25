// Called only by the explicitly disposable PostgreSQL integration suite.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPostgresDialogueStorage} from '../server/postgres-dialogue-storage.mjs';
import {interlocutorStorageTables,interlocutorStorageFKs,interlocutorStorageIndexes} from '../server/interlocutor-storage-schema.mjs';
import {createPostgresInterlocutorStorage} from '../server/postgres-interlocutor-storage.mjs';
import {projectInterlocutorContext} from '../server/interlocutor-core.mjs';
import {dialogueStorageTable} from '../server/dialogue-storage-schema.mjs';

export async function testInterlocutorStorage(client){
  // Temp tables shadow public/personal names only on this connection.
  // Never create a persistent schema or leave any fixture rows behind.
  await client.query('BEGIN');
  try{
    await client.query('SET LOCAL search_path TO pg_temp,pg_catalog');
    await client.query("CREATE TEMP TABLE phones(id BIGINT PRIMARY KEY,device_kind TEXT NOT NULL)");
    await client.query("CREATE TEMP TABLE personal_canon_contacts(phone_id BIGINT PRIMARY KEY)");
    await client.query("CREATE TEMP TABLE character_drafts(phone_id BIGINT PRIMARY KEY,approved_version BIGINT)");
    await client.query("CREATE TEMP TABLE character_versions(phone_id BIGINT NOT NULL,version BIGINT NOT NULL,PRIMARY KEY(phone_id,version))");
    await client.query(dialogueStorageTable.ddl.replace('CREATE TABLE','CREATE TEMP TABLE'));
    for(const table of Object.values(interlocutorStorageTables))await client.query(table.ddl.replace('CREATE TABLE','CREATE TEMP TABLE'));
    for(const statement of [...interlocutorStorageFKs,...interlocutorStorageIndexes])await client.query(statement);
    await client.query("INSERT INTO phones VALUES(1,'character'),(2,'character'),(3,'self')");
    await client.query('INSERT INTO character_drafts VALUES(1,1),(2,1),(3,1)');
    await client.query('INSERT INTO character_versions VALUES(1,1),(1,2),(2,1),(3,1)');
    await client.query('INSERT INTO personal_canon_contacts VALUES(2)');
    const scope='a'.repeat(64),actor={role:'personal-owner',workspaceKey:scope};
    const binding={workspaceKey:scope,sessionId:'fixture-session',characterWorkspaceKey:scope,phoneId:1,version:1,profileId:'fixture',revision:0,turns:[],attempts:[],pending:null};
    await client.query('INSERT INTO ai_dialogue_sessions(session_id,revision,state) VALUES($1,$2,$3)',[binding.sessionId,0,JSON.stringify(binding)]);
    const q={async all(sql,...args){
      const result=await client.query(sql,args);
      const names=result.fields.filter(f=>[20,21,23,1700].includes(f.dataTypeID)).map(f=>f.name);
      return result.rows.map(row=>{for(const name of names)if(row[name]!==null)row[name]=Number(row[name]);return row;});
    },async one(sql,...args){return (await this.all(sql,...args))[0];},
    async run(sql,...args){return (await client.query(sql,args)).rowCount;}};
    const store=createPostgresInterlocutorStorage({key:scope,read:fn=>fn(q),write:fn=>fn(q)});
    const personaId='fixture-persona',definition={mode:'self',displayName:'Alias',interests:'Piano',description:'Unshared fixture'};
    const save={personaId,expectedRevision:0,definition};
    const deny=(p,code)=>assert.rejects(p,e=>e.code===code);
    assert.deepEqual(await store.listProfiles(actor),[]);
    await deny(store.saveProfile({...actor,workspaceKey:'b'.repeat(64)},save),'forbidden');
    await deny(store.saveProfile({...actor,role:'reader'},save),'forbidden');
    assert.equal((await store.saveProfile(actor,save)).revision,1);
    await deny(store.saveProfile(actor,save),'conflict');
    const relationship={personaId,phoneId:1,version:1,expectedRevision:0,definition:{relationship:'Friends',sharedHistory:'Private fixture'}};
    assert.equal((await store.saveRelationship(actor,relationship)).revision,1);
    await deny(store.saveRelationship(actor,{...relationship,phoneId:2}),'forbidden');
    await deny(store.saveRelationship(actor,{...relationship,phoneId:3}),'forbidden');
    await deny(store.saveRelationship(actor,{...relationship,version:2}),'forbidden');
    const grant={sessionId:binding.sessionId,personaId,expectedRevision:0,enabled:true,profileFields:['displayName'],relationshipFields:['relationship']};
    assert.equal(await store.loadContext(actor,binding.sessionId),null);
    assert.equal(await store.loadGrant(actor,binding.sessionId),null);
    const reviewed={...grant,expectedProfileRevision:1,expectedRelationshipRevision:1};
    await deny(store.setGrant(actor,{...reviewed,expectedProfileRevision:2}),'conflict');
    await deny(store.setGrant(actor,{...reviewed,expectedRelationshipRevision:2}),'conflict');
    assert.equal((await store.setGrant(actor,reviewed)).revision,1);
    assert.equal((await store.loadGrant(actor,binding.sessionId)).status,'current');
    const projected=async()=>projectInterlocutorContext({binding,context:await store.loadContext(actor,binding.sessionId)});
    assert.deepEqual(await projected(),{mode:'self',profile:{displayName:'Alias'},relationship:{relationship:'Friends'}});
    await store.saveProfile(actor,{...save,expectedRevision:1,definition:{...definition,displayName:'New alias'}});
    await deny(store.loadContext(actor,binding.sessionId),'stale_grant');
    assert.equal((await store.loadGrant(actor,binding.sessionId)).status,'stale');
    await deny(store.setGrant(actor,{...reviewed,expectedRevision:1}),'conflict');
    await store.setGrant(actor,{...reviewed,expectedRevision:1,expectedProfileRevision:2});
    assert.equal((await store.loadGrant(actor,binding.sessionId)).status,'current');
    assert.equal((await projected()).profile.displayName,'New alias');
    await client.query('UPDATE character_drafts SET approved_version=2 WHERE phone_id=1');
    await deny(store.loadContext(actor,binding.sessionId),'forbidden');
    assert.equal((await store.loadGrant(actor,binding.sessionId)).status,'stale');
    await store.setGrant(actor,{sessionId:binding.sessionId,expectedRevision:2,enabled:false});
    assert.equal(await projected(),null);
    assert.equal((await store.loadGrant(actor,binding.sessionId)).status,'revoked');
    await client.query('UPDATE character_drafts SET approved_version=1 WHERE phone_id=1');
    await store.setGrant(actor,{...grant,expectedRevision:3});
    assert.equal((await projected()).profile.displayName,'New alias');
    const other=await store.saveProfile(actor,{...save,personaId:'other-persona',definition:{mode:'fictional',displayName:'Other'}});
    assert.equal(other.revision,1);
    await deny(store.setGrant(actor,{...grant,personaId:'other-persona',expectedRevision:4,relationshipFields:[]}),'invalid_grant');
    assert.deepEqual(await store.deleteProfile(actor,{personaId,expectedRevision:2}),{deleted:true});
    assert.equal(await projected(),null);
    assert.equal((await store.listProfiles(actor)).length,1);
    await deny(store.saveProfile(actor,save),'conflict');
    assert.equal((await client.query('SELECT state FROM ai_interlocutor_profiles WHERE persona_id=$1',[personaId])).rows[0].state,null);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM ai_interlocutor_relationships')).rows[0].n,0);
    const state=JSON.parse((await client.query('SELECT state FROM ai_interlocutor_grants')).rows[0].state);
    assert.equal(state.enabled,false);assert.deepEqual(state.profileFields,[]);assert.deepEqual(state.relationshipFields,[]);
    // The real dialogue CAS and the grant writer use the same scoped
    // transaction callback. A stale completion is rejected inside that CAS.
    const dialogue=createPostgresDialogueStorage({key:scope,read:fn=>fn(q),write:fn=>fn(q),verifyInterlocutorContext:store.matchesContextInTransaction});
    const second={...binding,sessionId:'fixture-consent-race'};
    assert.equal(await dialogue.insert(second),true);
    const secondGrant=await store.setGrant(actor,{sessionId:second.sessionId,personaId:other.personaId,
      expectedRevision:0,enabled:true,profileFields:['displayName'],expectedProfileRevision:1,expectedRelationshipRevision:0});
    const approvedContext=await store.loadContext(actor,second.sessionId);
    const requestId='fixture-request',text='Hello',textHash=createHash('sha256').update(text,'utf8').digest('hex');
    const pending={...second,revision:1,attempts:[{requestId,textHash,status:'pending'}],pending:{requestId}};
    assert.equal(await dialogue.compareAndSwap(scope,second.sessionId,0,pending,{interlocutorContext:approvedContext}),true);
    await store.setGrant(actor,{sessionId:second.sessionId,expectedRevision:secondGrant.revision,enabled:false});
    const completed={...pending,revision:2,pending:null,attempts:[{requestId,textHash,status:'completed'}],turns:[{requestId,user:text,assistant:'Discarded fixture'}]};
    assert.equal(await dialogue.compareAndSwap(scope,second.sessionId,1,completed,{interlocutorContext:approvedContext}),false);
    const failed={...pending,revision:2,pending:null,attempts:[{requestId,textHash,status:'failed'}]};
    assert.equal(await dialogue.compareAndSwap(scope,second.sessionId,1,failed),true);
    assert.deepEqual((await dialogue.load(scope,second.sessionId)).turns,[]);
    await client.query('SET CONSTRAINTS ALL IMMEDIATE');
  }finally{await client.query('ROLLBACK');}
}
