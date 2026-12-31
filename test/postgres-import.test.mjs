import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import pg from 'pg';
import {makeFixture,READER} from './fixtures.mjs';
import {inspectImage,StorageFull} from '../server/store.mjs';
import {createHash} from 'node:crypto';
import {createMediaJournal} from '../server/media-storage.mjs';
import {createTopicJournal} from '../server/device-storage-topics.mjs';
import {bindStorageIdentity} from '../server/telegram-storage.mjs';
import {createBackup} from '../server/backup.mjs';
import {exportMigrationBundle} from '../server/migration-bundle.mjs';
import {importMigrationBundle} from '../server/postgres-import.mjs';
import {openPrivateMediaFiles} from '../server/private-media-files.mjs';
import {openPostgresRepository} from '../server/postgres-repository.mjs';
import {upgradePostgresDossierTranslations,upgradePostgresWallpaperPairs} from '../server/postgres-maintenance.mjs';
import {inspectVersionedSchema} from '../server/postgres-migration-attestation.mjs';
import {migrationCatalog,planVersionedMigrations} from '../server/postgres-migration-catalog.mjs';
import {runVersionedMigration} from '../server/postgres-migration-executor.mjs';
import {advanceOfflineMigration,readOfflineMigrationPlan} from '../server/postgres-migration-plan.mjs';
import {personalMediaLedgerDdl,personalMediaLedgerIndex} from '../server/personal-media-ledger.mjs';
import {createPersonalEncryptedRelay} from '../server/personal-encrypted-relay.mjs';
import {createPersonalMediaCoordinator} from '../server/personal-media-coordinator.mjs';
import {openPostgresRehearsal,inspectPostgresRuntime} from '../server/postgres-runtime.mjs';
import {inspectPilotReadiness} from '../server/private-ai-preflight.mjs';
import {createVLQuoteContract} from '../server/ai-vl-quote.mjs';
import {backupPostgres,reconcilePostgresMedia,upgradePostgresTextRecords,upgradePostgresWalnutTheme,upgradePostgresPersonalLedger,upgradePostgresCharacterStorage,upgradePostgresReleaseSchemas,upgradePostgresDialogueStorage,upgradePostgresMemoryStorage,upgradePostgresLoreStorage,upgradePostgresAIBudget,reconcilePostgresAIRequest,upgradePostgresAICache,upgradePostgresInterlocutors,upgradePostgresAIAccessPolicy} from '../server/postgres-maintenance.mjs';
import {validateRestoreFixture,verifyRestoredBundle,editorialRestoreProbe} from './postgres-restore-acceptance.mjs';
import {serialSourceRoot} from './postgres-serial-restore.mjs';
import {createApp} from '../server/app.mjs';
import {rolePolicy,newSession,sessionHash} from '../server/auth.mjs';
import {spawn,spawnSync} from 'node:child_process';
import {createServer as createTCPServer} from 'node:net';
import {createDialogueEngine} from '../server/dialogue-engine.mjs';
import {createModelGateway} from '../server/model-gateway.mjs';
import {once} from 'node:events';

async function fixture(t){
  const f=await makeFixture();
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Canonical fixture');
  const a=f.store.createAlbum(phone,'Shared fixture',false);
  const info=await inspectImage(f.image);
  f.store.savePhoto(a,f.image,info);
  const b=f.store.createAlbum(phone,'Restricted fixture',true);
  f.store.savePhoto(b,f.image,info,{confirmedSha:info.sha});
  const space=f.store.personalFor(String(READER));
  const privatePhone=space.store.createPhone('Personal fixture','self');
  const privateAlbum=space.store.createAlbum(privatePhone,'Private fixture',true);
  space.store.savePhoto(privateAlbum,f.image,info);
  const source=new DatabaseSync(join(f.dir,'archive.sqlite'));
  try{
    bindStorageIdentity(source,{botId:'12345678',chatId:'-12345678'});
    const journal=createMediaJournal(source);journal.reserve(info.sha,f.image.length,info.mime);journal.markUncertain(info.sha);
    const topics=createTopicJournal(source,'-12345678');topics.reserve(phone,'Fixture topic');topics.record(phone,{chatId:'-12345678',threadId:42});
    source.exec('UPDATE album_id_sequence SET last_id=20; UPDATE photo_id_sequence SET last_id=30');
    // Model deleted Tact history: high-water values must survive export with no surviving rows.
    source.exec("INSERT INTO sqlite_sequence(name,seq) VALUES('conversations',20),('messages',30)");
  }finally{source.close();}
  const root=mkdtempSync(join(tmpdir(),'pu-pg-import-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const snapshot=await createBackup(f.dir,join(root,'backup'));
  const dest=join(root,'bundles');mkdirSync(dest,{mode:0o700});
  const result=exportMigrationBundle({snapshotDir:dirname(snapshot.file),bundleDir:dest});
  const newMediaRoot=()=>mkdtempSync(join(root,'media-'));
  return {f,info,space,result,newMediaRoot};
}
test('PostgreSQL importer rejects invalid confirmation and tampered manifest before touching the target',async t=>{
  const {result,newMediaRoot}=await fixture(t);let calls=0;
  const client={async query(){calls++;throw Error('Target must not be contacted');}};
  await assert.rejects(importMigrationBundle({bundleRoot:result.output,mediaRoot:newMediaRoot(),client,confirm:'wrong'}),/confirmation/);
  const path=join(result.output,'canonical','manifest.json');
  const bytes=readFileSync(path);bytes[0]^=1;writeFileSync(path,bytes);
  await assert.rejects(importMigrationBundle({bundleRoot:result.output,mediaRoot:newMediaRoot(),client,confirm:'empty-dedicated-velour'}),/digest mismatch/);
  assert.equal(calls,0);
});
test('PostgreSQL importer refuses the wrong database and rolls back before DDL',async t=>{
  const {result,newMediaRoot}=await fixture(t);const calls=[];
  const client={async query(sql){calls.push(sql);
    if(sql.startsWith('SELECT current_database()'))return {rows:[{db:'other',version:180007,rolsuper:false}]};
    return {rows:[]};}};
  await assert.rejects(importMigrationBundle({bundleRoot:result.output,mediaRoot:newMediaRoot(),client,confirm:'empty-dedicated-velour'}),/Wrong database/);
  assert.equal(calls.at(-1),'ROLLBACK');
  assert.ok(calls.every(sql=>!sql.includes('CREATE SCHEMA')));
});
test('PostgreSQL 18 disposable integration: media, ACL flags, workspace identities, receipts, sequences, rollback',{skip:process.env.VELOUR_PG_FIXTURE!=='disposable'},async t=>{
  assert.equal(process.env.PGDATABASE,'velour');
  const {f,info,space,result,newMediaRoot}=await fixture(t);
  let client=new pg.Client({connectionTimeoutMillis:5000});await client.connect();t.after(()=>client.end());
  const options={bundleRoot:result.output,mediaRoot:newMediaRoot(),get client(){return client;},confirm:'empty-dedicated-velour'};
  const media=join(result.output,'canonical','media',info.sha+'.original');
  const original=readFileSync(media);writeFileSync(media,Buffer.alloc(original.length));
  await assert.rejects(importMigrationBundle(options),/digest mismatch/);
  const schemas=await client.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'vu_%'");
  assert.equal(schemas.rowCount,0);
  writeFileSync(media,original);
  const mediaRoot=newMediaRoot();
  const counts=await importMigrationBundle({...options,mediaRoot});
  assert.equal(counts.mediaCount,2);assert.equal(counts.workspaces,1);
  assert.equal(counts.metadataRows,result.metadataRows);
  const registry=await client.query('SELECT schema_name,workspace_key FROM vu_registry.workspaces ORDER BY schema_name');
  assert.equal(registry.rowCount,2);assert.equal(registry.rows[1].workspace_key,space.key);
  const personal='"'+registry.rows[1].schema_name+'"';
  async function resetEmptySharedTurnFixture(){
    const spaces=(await client.query('SELECT schema_name AS name FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL')).rows;
    for(const s of spaces){
      assert.match(s.name,/^vu_p_[a-f0-9]{52}$/);
      const table='"'+s.name+'".ai_shared_turn_evidence';
      assert.equal((await client.query('SELECT count(*)::int AS n FROM '+table)).rows[0].n,0);
      await client.query('DROP TABLE '+table);
    }
    assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_canonical.ai_shared_turn_schema_epoch')).rows[0].n,0);
    await client.query('DROP TABLE vu_canonical.ai_shared_turn_schema_epoch');
  }

  await t.test('reviewed UI fixed legacy probe checks both known layouts and rejects drift',async()=>{
    assert.match(process.env.PGHOST,/\/vu-pg\.[A-Za-z0-9]+\/socket$/);
    assert.equal(process.env.PGDATABASE,'velour');assert.equal(process.env.PGUSER,'velour_fixture');
    const cwd=new URL('../',import.meta.url);
    const program=spawnSync('python3',['-B','-c','from ops.release_schema_probe import LEGACY_UI_PROGRAM; print(LEGACY_UI_PROGRAM)'],
      {cwd,encoding:'utf8',timeout:5000});
    assert.ifError(program.error);assert.equal(program.status,0,program.stderr);
    const dir=mkdtempSync(join(tmpdir(),'vu-legacy-ui-fixture-'));
    const passwordFile=join(dir,'password');
    writeFileSync(passwordFile,'synthetic-fixture-only-password',{mode:0o600,flag:'wx'});
    const env={PATH:process.env.PATH,PGHOST:process.env.PGHOST,PGPORT:'5432',
      PGDATABASE:'velour',PGUSER:'velour_fixture',PGPASSWORD_FILE:passwordFile};
    const run=()=>spawnSync(process.execPath,['--disable-warning=ExperimentalWarning','--input-type=module','-e',program.stdout],
      {cwd,env,encoding:'utf8',timeout:60000});
    const reject=r=>{assert.ifError(r.error);assert.equal(r.status,2);assert.equal(r.stdout,'');
      assert.equal(r.stderr.trim(),'LEGACY_UI_SCHEMA_HOLD');};
    const offline=async()=>{
      await client.end();
      try{return run();}
      finally{client=new pg.Client({connectionTimeoutMillis:5000});await client.connect();}
    };
    const accepted=async()=>{
      const r=await offline();assert.ifError(r.error);assert.equal(r.status,0,r.stderr);
      const value=JSON.parse(r.stdout);
      assert.equal(value.operation,'legacy-ui-check');assert.equal(value.decision,'compatible-runtime');
      assert.equal(value.versionedLedgerPresent,false);assert.equal(value.writeAuthorized,false);
      assert.equal(value.deployAuthorized,false);assert.match(value.evidenceSha256,/^[a-f0-9]{64}$/);
      return value;
    };
    const create=async entry=>{
      await client.query('BEGIN');
      try{
        await client.query('SET LOCAL search_path TO vu_canonical,pg_catalog');
        for(const sql of entry.statements)await client.query(sql);
        await client.query('COMMIT');
      }catch(error){await client.query('ROLLBACK');throw error;}
    };
    // These are empty additive tables in this disposable synthetic import.
    // Restore both original definitions before any other fixture test runs.
    try{
      assert.equal((await client.query('SELECT count(*)::text AS n FROM vu_canonical.ai_access_policy_versions')).rows[0].n,'0');
      assert.equal((await client.query('SELECT count(*)::text AS n FROM vu_canonical.phone_wallpaper_pairs')).rows[0].n,'0');
      reject(await offline()); // newer AI policy layout is not a legacy UI layout
      await client.query('DROP TABLE vu_canonical.ai_access_policy_versions');
      try{
        reject(run()); // another client connection is still open
        const expanded=await accepted();
        assert.equal(expanded.legacyLayoutSha256,'7a102e71fbd1b8efe4e196c12a753b3f4a9818af9b33d350a24a9e3e7a52e0b4');
        assert.deepEqual(await accepted(),expanded);
        await client.query('CREATE INDEX fixture_legacy_drift ON vu_canonical.phones(name)');
        try{reject(await offline());}
        finally{await client.query('DROP INDEX vu_canonical.fixture_legacy_drift');}
        await client.query('DROP TABLE vu_canonical.phone_wallpaper_pairs');
        try{
          const baseline=await accepted();
          assert.equal(baseline.legacyLayoutSha256,'3f9e695694f9719c05e15b5b66652c6cc2e7c0826ab3bfcc1eebebb1c6f93194');
          assert.notEqual(baseline.evidenceSha256,expanded.evidenceSha256);
        }finally{await create(migrationCatalog[1]);}
        assert.deepEqual(await accepted(),expanded);
      }finally{await create(migrationCatalog[2]);}
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  await t.test('versioned schema attestation accepts actual import and detects structural drift',async()=>{
    const pool=new pg.Pool({max:1,connectionTimeoutMillis:5000});
    try{
      const current=await inspectVersionedSchema(pool);
      assert.equal(current.schemaContractSha256,migrationCatalog[2].after);
      assert.match(current.evidenceSha256,/^[a-f0-9]{64}$/);
      assert.deepEqual(await inspectVersionedSchema(pool),current);
      assert.equal(planVersionedMigrations({ledger:null,attestation:current}).decision,'reconciliation-required');
      for(const [change,undo] of [
        ['CREATE INDEX fixture_extra_index ON vu_canonical.phones(name)','DROP INDEX vu_canonical.fixture_extra_index'],
        ['ALTER TABLE vu_canonical.phone_wallpaper_pairs ADD CONSTRAINT fixture_extra CHECK(true)','ALTER TABLE vu_canonical.phone_wallpaper_pairs DROP CONSTRAINT fixture_extra'],
        ["ALTER TABLE vu_canonical.phones ALTER COLUMN name SET DEFAULT 'fixture'","ALTER TABLE vu_canonical.phones ALTER COLUMN name DROP DEFAULT"],
        ['CREATE TABLE '+personal+'.fixture_extra(id bigint)','DROP TABLE '+personal+'.fixture_extra'],
        ['CREATE SCHEMA fixture_unknown','DROP SCHEMA fixture_unknown'],
      ]){
        await client.query(change);
        try{await assert.rejects(inspectVersionedSchema(pool),/Unknown|Unexpected/);}
        finally{await client.query(undo);}
        assert.deepEqual(await inspectVersionedSchema(pool),current);
      }
    }finally{await pool.end();}
  });
  await t.test('versioned migration journal reconciles expanded import without replay or domain writes',async()=>{
    // This borrowed connection is the only connected fixture session.
    const pool={connect:async()=>({query:client.query.bind(client),release(){}})};
    const options={pool,confirm:'velour-offline-maintenance'};
    const before=(await client.query('SELECT * FROM vu_canonical.phones ORDER BY id')).rows;
    const plan=await runVersionedMigration(options);
    assert.equal(plan.plan.decision,'reconciliation-required');
    assert.equal(plan.ledger,null);
    assert.equal(plan.plan.reconciliation.length,3);
    const readOnly=await readOfflineMigrationPlan(pool);
    assert.equal(readOnly.decision,'reconciliation-required');
    assert.equal(readOnly.expectedStateSha256,plan.expectedStateSha256);
    assert.deepEqual(readOnly.reconciliation,plan.plan.reconciliation);
    assert.equal(readOnly.writeAuthorized,false);
    assert.equal(readOnly.deployAuthorized,false);
    assert.equal((await runVersionedMigration(options)).ledger,null);
    await assert.rejects(runVersionedMigration({...options,mode:'apply',expectedStateSha256:plan.expectedStateSha256}),/Reconcile/);
    await assert.rejects(runVersionedMigration({...options,mode:'reconcile',expectedStateSha256:'0'.repeat(64)}),/Stale/);
    const reconciled=await runVersionedMigration({...options,mode:'reconcile',expectedStateSha256:plan.expectedStateSha256});
    assert.equal(reconciled.reconciled,3);assert.equal(reconciled.applied,0);
    assert.equal(reconciled.plan.decision,'pending');
    assert.deepEqual(reconciled.ledger.map(x=>x.origin),['reconciled','reconciled','reconciled']);
    assert.ok(reconciled.ledger.every(x=>x.evidenceSha256===plan.attestation.evidenceSha256));
    const repeated=await runVersionedMigration({...options,mode:'apply',expectedStateSha256:reconciled.expectedStateSha256});
    assert.deepEqual(repeated.ledger.slice(0,3),reconciled.ledger);
    assert.equal(repeated.applied,1);
    const noChange=await readOfflineMigrationPlan(pool);
    assert.equal(noChange.decision,'no-op');
    assert.deepEqual(noChange.pending,[]);
    assert.deepEqual((await client.query('SELECT * FROM vu_canonical.phones ORDER BY id')).rows,before);
    await assert.rejects(runVersionedMigration({...options,mode:'reconcile',expectedStateSha256:repeated.expectedStateSha256}),/absent ledger/);
    await client.query("UPDATE vu_registry.migration_history SET checksum=$1 WHERE id=$2",['0'.repeat(64),migrationCatalog[0].id]);
    const damaged=await runVersionedMigration(options);
    assert.equal(damaged.plan.decision,'hold');
    assert.equal((await readOfflineMigrationPlan(pool)).decision,'hold');
    await assert.rejects(backupPostgres({client,mediaRoot,backupRoot:newMediaRoot(),confirm:'velour-offline-maintenance'}),/Native migration history HOLD/);
    await assert.rejects(runVersionedMigration({...options,mode:'apply',expectedStateSha256:damaged.expectedStateSha256}),/HOLD/);
    await client.query('UPDATE vu_registry.migration_history SET checksum=$1 WHERE id=$2',[migrationCatalog[0].checksum,migrationCatalog[0].id]);
    const versioned=await backupPostgres({client,mediaRoot,backupRoot:newMediaRoot(),confirm:'velour-offline-maintenance'});
    const rootPath=join(versioned.output,'manifest.json'),historyPath=join(versioned.output,'migration-history.json');
    const rootBytes=readFileSync(rootPath),historyBytes=readFileSync(historyPath);
    const root=JSON.parse(rootBytes),history=JSON.parse(historyBytes);
    assert.equal(root.format,3);
    assert.deepEqual(history.ledger,repeated.ledger);
    assert.equal(root.migrationHistory.sha256,createHash('sha256').update(historyBytes).digest('hex'));
    let calls=0;
    const unreachable={async query(){calls++;throw Error('Target must not be contacted');}};
    const invalid=()=>importMigrationBundle({bundleRoot:versioned.output,mediaRoot:newMediaRoot(),client:unreachable,confirm:'empty-dedicated-velour'});
    try{
      const changed=Buffer.from(historyBytes);changed[0]^=1;writeFileSync(historyPath,changed);
      await assert.rejects(invalid(),/File digest mismatch/);
      history.ledger[0].checksum='0'.repeat(64);
      const invalidBytes=Buffer.from(JSON.stringify(history));
      writeFileSync(historyPath,invalidBytes);
      writeFileSync(rootPath,JSON.stringify({...root,migrationHistory:{bytes:invalidBytes.length,sha256:createHash('sha256').update(invalidBytes).digest('hex')}}));
      await assert.rejects(invalid(),/Native migration history HOLD/);
      writeFileSync(rootPath,JSON.stringify({...root,format:2}));
      await assert.rejects(invalid(),/Unexpected bundle entries/);
      assert.equal(calls,0);
    }finally{writeFileSync(rootPath,rootBytes);writeFileSync(historyPath,historyBytes);}
    // Test-only cleanup, so the existing historical migration and restore
    // fixtures continue to exercise their original unversioned schema.
    await resetEmptySharedTurnFixture();
    await client.query('DROP TABLE vu_registry.migration_history');
  });
  assert.deepEqual((await client.query('SELECT id,name FROM vu_canonical.phones')).rows.map(r=>r.name),['Canonical fixture']);
  assert.deepEqual((await client.query('SELECT id,name FROM '+personal+'.phones')).rows.map(r=>r.name),['Personal fixture']);
  assert.deepEqual((await client.query('SELECT restricted FROM vu_canonical.albums ORDER BY id')).rows.map(r=>r.restricted),['0','1']);
  assert.equal((await client.query('SELECT state FROM vu_canonical.media_receipts')).rows[0].state,'uncertain');
  assert.equal((await client.query('SELECT thread_id FROM vu_canonical.media_device_topics')).rows[0].thread_id,'42');
  const blob=(await client.query('SELECT sha,original_size,thumb_sha,thumb_size FROM vu_canonical.blobs')).rows[0];
  assert.equal(blob.sha,info.sha);assert.equal(blob.original_size,String(original.length));
  const canonicalFiles=openPrivateMediaFiles({root:mediaRoot});
  const personalFiles=openPrivateMediaFiles({root:mediaRoot,workspaceKey:space.key});
  assert.deepEqual(canonicalFiles.read(blob,'original'),original);
  assert.deepEqual(personalFiles.read(blob,'original'),original);
  assert.deepEqual(canonicalFiles.read(blob,'thumbnail'),info.thumb);
  assert.deepEqual(personalFiles.read(blob,'thumbnail'),info.thumb);
  assert.deepEqual(readFileSync(media),original);
  assert.equal((await client.query("SELECT count(*)::text AS n FROM information_schema.columns WHERE table_schema='vu_canonical' AND data_type='bytea'")).rows[0].n,'0');
  assert.equal((await client.query("SELECT nextval(pg_get_serial_sequence('vu_canonical.albums','id'))::text n")).rows[0].n,'21');
  assert.equal((await client.query("SELECT nextval(pg_get_serial_sequence('vu_canonical.photos','id'))::text n")).rows[0].n,'31');
  assert.equal((await client.query("SELECT nextval(pg_get_serial_sequence('vu_canonical.conversations','id'))::text n")).rows[0].n,'21');
  assert.equal((await client.query("SELECT nextval(pg_get_serial_sequence('vu_canonical.messages','id'))::text n")).rows[0].n,'31');
  await assert.rejects(client.query("INSERT INTO vu_canonical.photos(album_id,sha) VALUES (99999,$1)",[info.sha]),/foreign key/);
  await assert.rejects(importMigrationBundle({...options,mediaRoot:newMediaRoot()}),/not empty/);
  // Historical migration fixtures must first remove later dependent tables.
  async function dropInterlocutors(schemaName){
    if(!schemaName.startsWith('vu_p_'))return;
    const schema='"'+schemaName+'"';
    for(const table of ['ai_interlocutor_grants','ai_interlocutor_relationships','ai_interlocutor_profiles']){
      assert.equal((await client.query('SELECT count(*)::int AS n FROM '+schema+'.'+table)).rows[0].n,0);
      await client.query('DROP TABLE '+schema+'.'+table);
    }
  }
  await t.test('joint offline release migrates old character and personal ledger layouts atomically',async()=>{
    // Reproduce the actual pre-release 5-workspace production layout: no
    // character_drafts, character_versions or personal_media_outbox.
    const all=(await client.query('SELECT schema_name,workspace_key FROM vu_registry.workspaces ORDER BY schema_name')).rows;
    for(const entry of all){
      const schema='"'+entry.schema_name+'"';
      await dropInterlocutors(entry.schema_name);
      await client.query('DROP TABLE '+schema+'.character_drafts; DROP TABLE '+schema+'.character_versions');
      if(entry.workspace_key!==null)await client.query('DROP TABLE '+schema+'.personal_media_outbox');
    }
    const params={client,confirm:'velour-offline-maintenance'};
    await assert.rejects(upgradePostgresReleaseSchemas({...params,confirm:'no'}),/confirmation/);
    const expected={workspaces:all.length,personalWorkspaces:all.length-1,
      characterPending:all.length,personalLedgerPending:all.length-1,
      characterApplied:0,personalLedgerApplied:0};
    assert.deepEqual(await upgradePostgresReleaseSchemas(params),expected);
    for(const entry of all){
      const schema='"'+entry.schema_name+'"';
      const tables=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',
        [entry.schema_name])).rows.map(r=>r.tablename);
      assert.equal(tables.includes('character_drafts'),false,'dry-run cannot write');
      if(entry.workspace_key!==null)assert.equal(tables.includes('personal_media_outbox'),false);
      assert.equal((await client.query('SELECT count(*)::text AS n FROM '+schema+'.blobs')).rows[0].n==='0',false);
    }
    assert.deepEqual(await upgradePostgresReleaseSchemas({...params,apply:true}),
      {...expected,characterApplied:all.length,personalLedgerApplied:all.length-1});
    assert.deepEqual(await upgradePostgresReleaseSchemas({...params,apply:true}),
      {...expected,characterPending:0,personalLedgerPending:0,characterApplied:0,personalLedgerApplied:0});
    await upgradePostgresInterlocutors({...params,apply:true});
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      assert.deepEqual(await inspectPostgresRuntime(pool,null,{requirePersonalLedger:true}),
        {workspaces:all.length-1});
    }finally{await pool.end();}
    for(const entry of all){
      const schema='"'+entry.schema_name+'"';
      assert.equal((await client.query('SELECT count(*)::text AS n FROM '+schema+'.character_versions')).rows[0].n,'0');
      if(entry.workspace_key!==null)
        assert.equal((await client.query('SELECT count(*)::text AS n FROM '+schema+'.personal_media_outbox')).rows[0].n,'0');
    }
  });
  await t.test('offline personal ledger migration: legacy runtime, atomic upgrade and no data loss',async()=>{
    // Synthetic older PostgreSQL 18 deployment may lack the additive table.
    const personalSchemas=registry.rows.filter(r=>r.workspace_key!==null).map(r=>r.schema_name);
    for(const name of personalSchemas){
      const schema='"'+name+'"';
      assert.equal((await client.query('SELECT count(*)::text AS n FROM '+schema+'.personal_media_outbox')).rows[0].n,'0');
      await client.query('DROP TABLE '+schema+'.personal_media_outbox');
    }
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      assert.deepEqual(await inspectPostgresRuntime(pool),{workspaces:1});
      await assert.rejects(inspectPostgresRuntime(pool,null,{requirePersonalLedger:true}),/table layout/);
    }finally{await pool.end();}
    const params={client,confirm:'velour-offline-maintenance'};
    await assert.rejects(upgradePostgresPersonalLedger({...params,confirm:'no'}),/confirmation/);
    assert.deepEqual(await upgradePostgresPersonalLedger(params),{workspaces:1,pending:1,applied:0});
    assert.deepEqual(await upgradePostgresPersonalLedger({...params,apply:true}),{workspaces:1,pending:1,applied:1});
    assert.deepEqual(await upgradePostgresPersonalLedger({...params,apply:true}),{workspaces:1,pending:0,applied:0});
    const pool2=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      assert.deepEqual(await inspectPostgresRuntime(pool2,null,{requirePersonalLedger:true}),{workspaces:1});
    }finally{await pool2.end();}
    for(const name of personalSchemas){
      const schema='"'+name+'"';
      assert.equal((await client.query('SELECT count(*)::text AS n FROM '+schema+'.personal_media_outbox')).rows[0].n,'0');
    }
  });
  await t.test('offline walnut upgrade preserves dated themes',async()=>{
    const migration={client,confirm:'velour-offline-maintenance'};
    for(const entry of registry.rows){
      const schema='"'+entry.schema_name+'"';
      await client.query(`ALTER TABLE `+schema+`.phone_theme_versions DROP CONSTRAINT phone_theme_versions_theme_check, ADD CONSTRAINT phone_theme_versions_theme_check CHECK(theme IN('graphite','champagne','velvet','gunmetal'))`);
    }
    const before=(await client.query('SELECT * FROM vu_canonical.phone_theme_versions ORDER BY phone_id,effective_date')).rows;
    assert.deepEqual(await upgradePostgresWalnutTheme(migration),{workspaces:2,pending:2,applied:0});
    assert.deepEqual(await upgradePostgresWalnutTheme({...migration,apply:true}),{workspaces:2,pending:2,applied:2});
    assert.deepEqual(await upgradePostgresWalnutTheme({...migration,apply:true}),{workspaces:2,pending:0,applied:0});
    assert.deepEqual((await client.query('SELECT * FROM vu_canonical.phone_theme_versions ORDER BY phone_id,effective_date')).rows,before);
  });
  await t.test('offline text schema upgrade and runtime parity',async()=>{
    // Only the fresh isolated fixture's empty newly-created text relations are
    // removed, to simulate the previous production schema. No real database.
    for(const entry of registry.rows){
      const schema='"'+entry.schema_name+'"';
      assert.equal((await client.query('SELECT count(*)::text AS n FROM '+schema+'.text_records')).rows[0].n,'0');
      await client.query('DROP TABLE '+schema+'.text_records');
    }
    const migration={client,confirm:'velour-offline-maintenance'};
    await assert.rejects(upgradePostgresTextRecords({...migration,confirm:'wrong'}),/confirmation/);
    assert.deepEqual(await upgradePostgresTextRecords(migration),{workspaces:2,pending:2,applied:0});
    assert.deepEqual(await upgradePostgresTextRecords({...migration,apply:true}),{workspaces:2,pending:2,applied:2});
    assert.deepEqual(await upgradePostgresTextRecords({...migration,apply:true}),{workspaces:2,pending:0,applied:0});
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const p=(await repo.phones())[0].id;
      const record={title:'Synthetic record',body:'Neutral fixture',counterpart:'Example',status:'open',storyAt:'2030-01-02T09:30',restricted:true};
      const id=await repo.textApps.save(p,'mail',null,record);
      assert.equal(typeof id,'number');
      assert.equal((await repo.textApps.list(p,'mail','reader',null)).items.length,0);
      assert.equal(await repo.textApps.get(p,'mail',id,'reader',null),null);
      assert.equal(await repo.textApps.get(p,'mail',id,'author','2030-01-01'),null);
      assert.equal(await repo.textApps.save(p,'mail',id,record,'2030-01-01'),null);
      assert.equal(await repo.textApps.remove(p,'mail',id,'2030-01-01'),false);
      assert.equal(await repo.textApps.save(p,'notes',id,record),null);
      assert.equal(await repo.textApps.save(p,'mail',id,{...record,restricted:false}),id);
      assert.equal((await repo.chronicle(p,'reader',{type:'text'})).items[0].target,id);
      assert.equal((await repo.chronicle(p,'reader',{month:'2030-01'})).days[0].records,1);
      const personal=await repo.personalFor(String(READER)),own=(await personal.store.phones())[0].id;
      assert.equal((await personal.store.textApps.list(own,'mail','author',null)).items.length,0);
      assert.equal(typeof await personal.store.textApps.save(own,'diary',null,record),'number');
      assert.equal((await repo.textApps.list(p,'diary','author',null)).items.length,0);
      const filters={q:'ёлка %_',state:'open',sort:'title',visibility:'all'};
      const task={...record,title:'ЁЛКА %_',body:'Neutral fixture',counterpart:'TEAM ALPHA',restricted:false};
      const taskId=await repo.textApps.save(p,'tasks',null,task);
      const privateId=await repo.textApps.save(p,'tasks',null,{...task,restricted:true});
      const otherId=await personal.store.textApps.save(own,'tasks',null,task);
      const visible=await repo.textApps.list(p,'tasks','reader',null,0,filters);
      assert.equal(visible.total,1);assert.deepEqual(visible.items.map(x=>x.id),[taskId]);
      assert.equal((await repo.textApps.list(p,'tasks','author',null,0,filters)).total,2);
      assert.equal((await repo.textApps.list(p,'tasks','reader','2030-01-01',0,filters)).total,0);
      assert.equal((await repo.textApps.list(p,'tasks','reader',null,0,{...filters,q:'team alpha'})).total,1);
      assert.equal(await repo.textApps.setStatus(p,'tasks',taskId,'done','2030-01-01'),false);
      assert.equal(await repo.textApps.setStatus(p,'mail',id,'done'),false);
      const original=await repo.textApps.get(p,'tasks',taskId,'author',null);
      assert.equal(await repo.textApps.setStatus(p,'tasks',taskId,'done'),true);
      assert.deepEqual(await repo.textApps.get(p,'tasks',taskId,'author',null),{...original,status:'done'});
      assert.equal((await repo.textApps.list(p,'tasks','reader',null,0,filters)).total,0);
      assert.equal((await repo.textApps.list(p,'tasks','reader',null,0,{...filters,state:'done'})).total,1);
      assert.equal((await personal.store.textApps.list(own,'tasks','author',null,0,filters)).total,1);
      await repo.textApps.remove(p,'tasks',taskId);
      await repo.textApps.remove(p,'tasks',privateId);
      await personal.store.textApps.remove(own,'tasks',otherId);
      // Retain earlier mail/diary records for native export/restore parity below.
    }finally{await pool.end();}
  });
  await t.test('offline dossier translation table upgrade, check and mixed-state refusal',async()=>{
    const spaces=(await client.query('SELECT schema_name FROM vu_registry.workspaces')).rows;
    const n=spaces.length,options={client,confirm:'velour-offline-maintenance'};
    for(const s of spaces)await client.query('DROP TABLE "'+s.schema_name+'".dossier_translations');
    await client.query('DROP TABLE vu_canonical.ai_access_policy_versions');
    await assert.rejects(upgradePostgresAIAccessPolicy(options),/Unexpected workspace table layout/);
    await assert.rejects(upgradePostgresDossierTranslations({...options,confirm:'wrong'}),/confirmation/);
    assert.deepEqual(await upgradePostgresDossierTranslations(options),{workspaces:n,pending:n,applied:0});
    assert.deepEqual(await upgradePostgresDossierTranslations({...options,apply:true}),{workspaces:n,pending:n,applied:n});
    assert.deepEqual(await upgradePostgresDossierTranslations(options),{workspaces:n,pending:0,applied:0});
    assert.deepEqual(await upgradePostgresAIAccessPolicy(options),{pending:1,applied:0});
    assert.deepEqual(await upgradePostgresAIAccessPolicy({...options,apply:true}),{pending:1,applied:1});
    assert.deepEqual(await upgradePostgresDossierTranslations(options),{workspaces:n,pending:0,applied:0});
    if(n>1){
      await client.query('DROP TABLE "'+spaces[0].schema_name+'".dossier_translations');
      await assert.rejects(upgradePostgresDossierTranslations({...options,apply:true}),/Mixed dossier translation migration state/);
      for(const s of spaces.slice(1))await client.query('DROP TABLE "'+s.schema_name+'".dossier_translations');
      assert.deepEqual(await upgradePostgresDossierTranslations({...options,apply:true}),{workspaces:n,pending:n,applied:n});
    }
  });
  await t.test('AI policy and wallpaper expansions are independent in either migration order',async()=>{
    const options={client,confirm:'velour-offline-maintenance'};
    for(const table of ['ai_access_policy_versions','phone_wallpaper_pairs']){
      assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_canonical.'+table)).rows[0].n,0);
      await client.query('DROP TABLE vu_canonical.'+table);
    }
    const absent=async table=>(await client.query('SELECT to_regclass($1) AS name',['vu_canonical.'+table])).rows[0].name===null;
    assert.deepEqual(await upgradePostgresAIAccessPolicy(options),{pending:1,applied:0});
    assert.deepEqual(await upgradePostgresWallpaperPairs(options),{pending:1,applied:0});
    assert.deepEqual(await upgradePostgresAIAccessPolicy({...options,apply:true}),{pending:1,applied:1});
    assert.equal(await absent('phone_wallpaper_pairs'),true);
    assert.deepEqual(await upgradePostgresAIAccessPolicy(options),{pending:0,applied:0});
    await client.query('DROP TABLE vu_canonical.ai_access_policy_versions');
    assert.deepEqual(await upgradePostgresWallpaperPairs({...options,apply:true}),{pending:1,applied:1});
    assert.equal(await absent('ai_access_policy_versions'),true);
    assert.deepEqual(await upgradePostgresWallpaperPairs(options),{pending:0,applied:0});
    assert.deepEqual(await upgradePostgresAIAccessPolicy({...options,apply:true}),{pending:1,applied:1});
    assert.deepEqual(await upgradePostgresAIAccessPolicy(options),{pending:0,applied:0});
    assert.deepEqual(await upgradePostgresWallpaperPairs(options),{pending:0,applied:0});
  });
  await t.test('canonical wallpaper pair migration and transactional explicit assignments',async()=>{
    const options={client,confirm:'velour-offline-maintenance'};
    await client.query('DROP TABLE vu_canonical.ai_access_policy_versions');
    await client.query('DROP TABLE vu_canonical.phone_wallpaper_pairs');
    {
      const pool=new pg.Pool({max:1,connectionTimeoutMillis:5000});
      try{
        const attestation=await inspectVersionedSchema(pool);
        assert.equal(attestation.schemaContractSha256,migrationCatalog[0].after);
        assert.equal(planVersionedMigrations({ledger:null,attestation}).reconciliation.length,1);
      }finally{await pool.end();}
    }

    await assert.rejects(upgradePostgresWallpaperPairs({...options,confirm:'wrong'}),/confirmation/);
    assert.deepEqual(await upgradePostgresWallpaperPairs(options),{pending:1,applied:0});
    assert.equal((await client.query("SELECT to_regclass('vu_canonical.phone_wallpaper_pairs') AS name")).rows[0].name,null);
    {
      const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
      try{
        await assert.rejects(inspectPostgresRuntime(pool),/table layout/);
        assert.deepEqual(await inspectPostgresRuntime(pool,null,{allowLegacyWallpaperPairs:true}),{workspaces:1,wallpaperPairsAvailable:false});
        const repo=openPostgresRepository({pool,mediaRoot,wallpaperPairMode:'legacy'});
        const id=(await repo.phones('author'))[0].id;
        assert.equal(await repo.wallpaperPairSelection(id,'author'),null);
        assert.equal(await repo.setWallpaperPairSelection(id,null),false);
        assert.ok(await repo.phoneAppearance(id,'reader'));
      }finally{await pool.end();}
      const legacyEnv={...process.env,VELOUR_DB_BACKEND:'postgresql-rehearsal',NODE_ENV:'test',
        BIND_HOST:'127.0.0.1',VELOUR_REHEARSAL_CONFIRM:'isolated-local-fixture',VELOUR_MEDIA_ROOT:mediaRoot,MEDIA_STORAGE_MODE:'local'};
      const runtime=await openPostgresRehearsal({env:legacyEnv,dataDir:f.dir});
      try{
        assert.equal(runtime.wallpaperPairMode,'legacy');
        assert.equal(await runtime.healthCheck(),true);
        assert.ok((await runtime.phones('reader')).length);
      }finally{await runtime.close();}
      const legacy=await backupPostgres({client,mediaRoot,backupRoot:newMediaRoot(),confirm:'velour-offline-maintenance'});
      const manifest=JSON.parse(readFileSync(join(legacy.output,'canonical','manifest.json'),'utf8'));
      assert.ok(!manifest.tables.some(t=>t.name==='phone_wallpaper_pairs'));
    }
    {
      // Only the disposable PostgreSQL fixture. Use the actual database
      // transaction, inject an error after DDL and before journal insertion.
      const pool={connect:async()=>({query:client.query.bind(client),release(){}})};
      const opt={pool,confirm:'velour-offline-maintenance'};
      const before=(await client.query('SELECT * FROM vu_canonical.phones ORDER BY id')).rows;
      const plan=await runVersionedMigration(opt);
      assert.equal(plan.plan.decision,'reconciliation-required');
      assert.equal(plan.plan.reconciliation.length,1);
      const reconciled=await runVersionedMigration({...opt,mode:'reconcile',expectedStateSha256:plan.expectedStateSha256});
      assert.equal(reconciled.reconciled,1);assert.equal(reconciled.plan.decision,'pending');
      await assert.rejects(upgradePostgresAIAccessPolicy({...options,apply:true}),/Versioned migration journal/);
      assert.deepEqual(await upgradePostgresWallpaperPairs(options),{pending:1,applied:0});
      await assert.rejects(upgradePostgresWallpaperPairs({...options,apply:true}),/Versioned migration journal/);
      assert.deepEqual((await runVersionedMigration(opt)).ledger,reconciled.ledger);
      const other=new pg.Client({connectionTimeoutMillis:5000});
      await other.connect();
      try{
        await other.query('BEGIN');
        await other.query('SELECT pg_advisory_xact_lock(462017317)');
        await assert.rejects(runVersionedMigration({...opt,mode:'apply',expectedStateSha256:reconciled.expectedStateSha256}),/Concurrent/);
        await other.query('ROLLBACK');
        await assert.rejects(runVersionedMigration(opt),/Stop all other/);
      }finally{await other.end();}
      let injected=false;
      const failingPool={connect:async()=>({release(){},async query(sql,params){
        if(sql.startsWith('INSERT INTO vu_registry.migration_history')){
          injected=true;throw Error('fixture journal insertion failure');
        }
        return client.query(sql,params);
      }})};
      await assert.rejects(runVersionedMigration({...opt,pool:failingPool,mode:'apply',expectedStateSha256:reconciled.expectedStateSha256}),/fixture journal insertion failure/);
      assert.ok(injected);
      assert.equal((await client.query("SELECT to_regclass('vu_canonical.phone_wallpaper_pairs') AS name")).rows[0].name,null);
      assert.deepEqual((await runVersionedMigration(opt)).ledger,reconciled.ledger);
      const applied=await runVersionedMigration({...opt,mode:'apply',expectedStateSha256:reconciled.expectedStateSha256});
      assert.equal(applied.applied,3);assert.equal(applied.plan.decision,'no-op');
      assert.deepEqual(applied.ledger.map(x=>x.origin),['reconciled','applied','applied','applied']);
      assert.deepEqual((await client.query('SELECT * FROM vu_canonical.phones ORDER BY id')).rows,before);
      await assert.rejects(runVersionedMigration({...opt,mode:'apply',expectedStateSha256:reconciled.expectedStateSha256}),/Stale/);
      const repeated=await runVersionedMigration({...opt,mode:'apply',expectedStateSha256:applied.expectedStateSha256});
      assert.equal(repeated.applied,0);assert.deepEqual(repeated.ledger,applied.ledger);
      assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_canonical.phone_wallpaper_pairs')).rows[0].n,0);
      // Reset only the newly created empty fixture objects to exercise
      // the existing independently tested legacy upgrade command below.
      assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_canonical.ai_access_policy_versions')).rows[0].n,0);
      await resetEmptySharedTurnFixture();
      await client.query('DROP TABLE vu_registry.migration_history');
      await client.query('DROP TABLE vu_canonical.ai_access_policy_versions');
      await client.query('DROP TABLE vu_canonical.phone_wallpaper_pairs');

      // One-command advancement must be one transaction, even across legacy
      // reconciliation and multiple additive DDL entries. Fail after the last
      // table has been created and before its history insert.
      const legacy=await runVersionedMigration(opt);
      assert.equal(legacy.plan.decision,'reconciliation-required');
      await assert.rejects(runVersionedMigration({...opt,mode:'advance'}),/Exact expected state/);
      await assert.rejects(runVersionedMigration({...opt,mode:'advance',expectedStateSha256:'0'.repeat(64)}),/Stale/);
      let lateFailure=false;
      const latePool={connect:async()=>({release(){},async query(sql,params){
        if(sql.startsWith('INSERT INTO vu_registry.migration_history')&&params[0]===migrationCatalog[3].id){
          const inTx=await client.query("SELECT to_regclass('vu_canonical.phone_wallpaper_pairs') AS pairs,to_regclass('vu_canonical.ai_access_policy_versions') AS policy");
          assert.ok(inTx.rows[0].pairs&&inTx.rows[0].policy);
          assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_registry.migration_history')).rows[0].n,3);
          assert.ok((await client.query("SELECT to_regclass('vu_canonical.ai_shared_turn_schema_epoch') AS name")).rows[0].name);
          lateFailure=true;throw Error('fixture late advance failure');
        }
        return client.query(sql,params);
      }})};
      await assert.rejects(runVersionedMigration({...opt,pool:latePool,mode:'advance',expectedStateSha256:legacy.expectedStateSha256}),/fixture late advance failure/);
      assert.ok(lateFailure);
      const rolledBack=await runVersionedMigration(opt);
      assert.deepEqual(rolledBack,legacy);
      for(const name of ['vu_registry.migration_history','vu_canonical.phone_wallpaper_pairs','vu_canonical.ai_access_policy_versions','vu_canonical.ai_shared_turn_schema_epoch']){
        assert.equal((await client.query('SELECT to_regclass($1) AS name',[name])).rows[0].name,null);
      }
      const beforePlan=await readOfflineMigrationPlan(pool);
      await assert.rejects(advanceOfflineMigration({pool,confirm:'wrong',expectedPlan:beforePlan,expectedCounts:[3,1]}),/Invalid offline/);
      await assert.rejects(advanceOfflineMigration({...opt,expectedPlan:{...beforePlan,evidenceSha256:'0'.repeat(64)},expectedCounts:[3,1]}),/Invalid offline/);
      assert.deepEqual(await runVersionedMigration(opt),legacy);
      await assert.rejects(advanceOfflineMigration({...opt,expectedPlan:beforePlan,expectedCounts:[1,1]}),/Invalid offline/);
      assert.deepEqual(await runVersionedMigration(opt),legacy,'incorrect approved counts must not write schema or ledger');
      const receipt=await advanceOfflineMigration({...opt,expectedPlan:beforePlan,expectedCounts:[3,1]});
      assert.equal(receipt.operation,'advance');
      assert.deepEqual(receipt.before,beforePlan);
      assert.equal(receipt.applied,3);assert.equal(receipt.reconciled,1);
      assert.equal(receipt.writeAuthorized,false);assert.equal(receipt.deployAuthorized,false);
      assert.deepEqual(receipt.after,await readOfflineMigrationPlan(pool));
      assert.equal(Object.hasOwn(receipt,'ledger'),false);
      const advanced=await runVersionedMigration(opt);
      assert.equal(advanced.operation,'check');
      assert.equal(advanced.plan.decision,'no-op');
      assert.equal(advanced.deployAuthorized,false);
      assert.deepEqual(advanced.ledger.map(x=>x.origin),['reconciled','applied','applied','applied']);
      assert.deepEqual(advanced.ledger.map(x=>x.checksum),migrationCatalog.map(x=>x.checksum));
      assert.deepEqual((await client.query('SELECT * FROM vu_canonical.phones ORDER BY id')).rows,before);
      await assert.rejects(runVersionedMigration({...opt,mode:'advance',expectedStateSha256:legacy.expectedStateSha256}),/Stale/);
      const noop=await runVersionedMigration({...opt,mode:'advance',expectedStateSha256:advanced.expectedStateSha256});
      assert.equal(noop.applied,0);assert.equal(noop.reconciled,0);assert.deepEqual(noop.ledger,advanced.ledger);
      assert.equal(noop.expectedStateSha256,advanced.expectedStateSha256);
      await assert.rejects(advanceOfflineMigration({...opt,expectedPlan:beforePlan,expectedCounts:[3,1]}),/Invalid offline/);
      const repeatedReceipt=await advanceOfflineMigration({...opt,expectedPlan:receipt.after,expectedCounts:[0,0]});
      assert.equal(repeatedReceipt.applied,0);assert.equal(repeatedReceipt.reconciled,0);
      assert.deepEqual(repeatedReceipt.before,repeatedReceipt.after);
      // Reset only the newly created empty fixture objects.
      for(const name of ['phone_wallpaper_pairs','ai_access_policy_versions']){
        assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_canonical.'+name)).rows[0].n,0);
      }
      await resetEmptySharedTurnFixture();
      await client.query('DROP TABLE vu_registry.migration_history');
      await client.query('DROP TABLE vu_canonical.ai_access_policy_versions');
      await client.query('DROP TABLE vu_canonical.phone_wallpaper_pairs');
    }
    assert.deepEqual(await upgradePostgresWallpaperPairs({...options,apply:true}),{pending:1,applied:1});
    {
      const pool=new pg.Pool({max:1,connectionTimeoutMillis:5000});
      try{assert.equal((await inspectVersionedSchema(pool)).schemaContractSha256,migrationCatalog[1].after);}
      finally{await pool.end();}
    }

    assert.deepEqual(await upgradePostgresWallpaperPairs(options),{pending:0,applied:0});
    assert.deepEqual(await upgradePostgresAIAccessPolicy({...options,apply:true}),{pending:1,applied:1});
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const p=(await repo.phones('author'))[0].id;
      const rows=(await client.query('SELECT p.id::int id,a.restricted FROM vu_canonical.photos p JOIN vu_canonical.albums a ON a.id=p.album_id WHERE a.phone_id=$1 ORDER BY a.restricted,p.id',[p])).rows;
      const shared=rows.find(x=>x.restricted==='0').id,secret=rows.find(x=>x.restricted==='1').id;
      const selection={style:'heart',before:{lockscreen:shared,wallpaper:shared},after:{lockscreen:secret,wallpaper:shared}};
      assert.equal(await repo.setWallpaperPairSelection(p,selection),true);
      assert.deepEqual((await repo.wallpaperPairSelection(p,'author')).selection,selection);
      assert.equal((await repo.wallpaperPairSelection(p,'author')).pair.after.lockscreen.id,secret);
      assert.equal((await repo.wallpaperPairSelection(p,'reader')).pair,null);
      assert.equal(await repo.setWallpaperPairSelection(p,{...selection,after:{lockscreen:999999,wallpaper:shared}}),false);
      assert.deepEqual((await repo.wallpaperPairSelection(p,'author')).selection,selection);
      const personal=await repo.personalFor(String(READER));
      assert.equal(await personal.store.setWallpaperPairSelection(p,selection),false);
      assert.deepEqual(await inspectPostgresRuntime(pool,null,{allowLegacyWallpaperPairs:true}),{workspaces:(await client.query('SELECT count(*)::int AS n FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL')).rows[0].n,wallpaperPairsAvailable:true});
      const suspended=openPostgresRepository({pool,mediaRoot,wallpaperPairMode:'off'});
      assert.equal(await suspended.wallpaperPairSelection(p,'author'),null);
      assert.equal(await suspended.setWallpaperPairSelection(p,null),false);
      assert.deepEqual((await repo.wallpaperPairSelection(p,'author')).selection,selection);
      const expandedEnv={...process.env,VELOUR_DB_BACKEND:'postgresql-rehearsal',NODE_ENV:'test',
        BIND_HOST:'127.0.0.1',VELOUR_REHEARSAL_CONFIRM:'isolated-local-fixture',VELOUR_MEDIA_ROOT:mediaRoot,MEDIA_STORAGE_MODE:'local'};
      for(const mode of ['on','off']){
        const runtime=await openPostgresRehearsal({env:{...expandedEnv,VELOUR_WALLPAPER_MODE:mode},dataDir:f.dir});
        try{
          assert.equal(runtime.wallpaperPairMode,mode);
          assert.equal(await runtime.healthCheck(),true);
          assert.ok(await runtime.phoneAppearance(p,'reader'));
          if(mode==='off'){
            assert.equal(await runtime.setWallpaperPairSelection(p,null),false);
            assert.equal(await runtime.wallpaperPairSelection(p,'author'),null);
          }else assert.deepEqual((await runtime.wallpaperPairSelection(p,'author')).selection,selection);
        }finally{await runtime.close();}
      }
      assert.deepEqual((await repo.wallpaperPairSelection(p,'author')).selection,selection);
      // Leave valid explicit config in the canonical table for native restore.
    }finally{await pool.end();}
  });
  await t.test('native repository sessions, dated dossiers, versioned workspace and concurrent creation',async()=>{
    const options={pool:{connect:async()=>({query:client.query.bind(client),release(){}})},confirm:'velour-offline-maintenance'};
    const check=await runVersionedMigration(options);
    const history=await runVersionedMigration({...options,mode:'advance',expectedStateSha256:check.expectedStateSha256});
    assert.equal(history.plan.decision,'no-op');
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const canonical=(await repo.phones('reader'))[0];
      assert.equal(canonical.name,'Canonical fixture');
      const hash='e'.repeat(64),now=1800000000;
      await repo.createSession(hash,'222222',now+60,now);
      assert.equal(await repo.session(hash,now),'222222');
      assert.equal(await repo.session(hash,now+60),undefined);
      await repo.revoke(hash);
      assert.equal(await repo.session(hash,now),undefined);
      const phone=await repo.createPhone('New canonical fixture');
      assert.equal(typeof phone,'number');
      assert.equal((await client.query('SELECT count(*)::text AS n FROM vu_canonical.storage_device_outbox WHERE device_id=$1',[phone])).rows[0].n,'1');
      assert.equal(await repo.setBaseTheme(phone,'gunmetal'),true);
      assert.equal(await repo.setTheme(phone,'velvet','2026-01-02'),true);
      assert.equal((await repo.phoneAppearance(phone,'reader','2026-01-01')).theme,'gunmetal');
      assert.equal((await repo.phoneAppearance(phone,'reader','2026-01-02')).theme,'velvet');
      assert.equal(await repo.setTheme(phone,'walnut','2026-01-03'),true);
      assert.equal((await repo.phoneAppearance(phone,'reader','2026-01-03')).theme,'walnut');
      assert.equal(await repo.saveDossier(phone,'2026-01-02',{fullName:'Synthetic fixture'},false),true);
      assert.equal((await repo.dossier(phone,'reader','2026-01-02')).dossier,null);
      assert.equal((await repo.dossier(phone,'author','2026-01-02')).dossier.fields.fullName,'Synthetic fixture');
      await repo.saveDossier(phone,'2026-01-02',{fullName:'Synthetic fixture'},true);
      assert.equal((await repo.dossier(phone,'reader','2026-01-03')).dossier.published,true);
      const dated='2026-01-02',revision=(await repo.dossier(phone,'author',dated,'ru')).sourceRevision;
      const fields={fullName:'Нейтральный пример'},english={fullName:'Neutral fixture'};
      assert.equal(await repo.saveDossier(phone,dated,fields,true,{expectedSource:revision,fields:english}),true);
      assert.deepEqual((await repo.dossier(phone,'reader','2026-01-03','en')).dossier.fields,english);
      const current=(await repo.dossier(phone,'author',dated,'ru')).sourceRevision;
      const writes=await Promise.all([repo.saveDossier(phone,dated,{fullName:'Версия один'},true,{expectedSource:current,fields:{fullName:'Version one'}}),repo.saveDossier(phone,dated,{fullName:'Версия два'},true,{expectedSource:current,fields:{fullName:'Version two'}})]);
      assert.equal(writes.filter(x=>x===true).length,1);assert.equal(writes.filter(x=>x==='conflict').length,1);
      const fresh=openPostgresRepository({pool,mediaRoot});
      assert.equal((await fresh.dossier(phone,'reader',dated,'en')).translationStatus,'current');
      await repo.saveDossier(phone,dated,fields,true);
      assert.equal((await fresh.dossier(phone,'reader',dated,'en')).translationStatus,'stale');
      const final=(await repo.dossier(phone,'author',dated,'ru')).sourceRevision;
      assert.equal(await repo.saveDossier(phone,dated,fields,true,{expectedSource:final,fields:english}),true);
      // Retain a real populated translation for subsequent native backup and exact restore parity.

      const albums=await Promise.all(Array.from({length:6},(_,i)=>repo.createAlbum(phone,'Fixture '+i,i%2===0)));
      assert.equal(new Set(albums).size,6);
      assert.deepEqual([...albums].sort((a,b)=>a-b),[21,22,23,24,25,26]);
      assert.equal((await repo.albums(phone,'reader')).length,3);
      assert.equal(await repo.album(albums[0],'reader'),null);
      assert.equal(await repo.updateAlbum(albums[0],{restricted:false}),'confirm');
      assert.equal(await repo.updateAlbum(albums[0],{restricted:false,confirmOpen:true}),'ok');
      assert.ok(await repo.album(albums[0],'reader'));
      assert.equal(await repo.updateAlbum(albums[0],{coverId:99999}),'invalid-cover');
      assert.equal(await repo.reorderAlbum(albums[0],1),true);
      assert.equal(await repo.deleteEmptyAlbum(albums[0]),'ok');
      const old=await repo.personalFor('222222');
      assert.equal(old.key,space.key);
      assert.equal((await old.store.phones())[0].name,'Personal fixture');
      const beforeCount=(await client.query('SELECT count(*)::int AS n FROM vu_registry.workspaces')).rows[0].n;
      await client.query('UPDATE vu_registry.migration_history SET checksum=$1 WHERE id=$2',['0'.repeat(64),migrationCatalog[0].id]);
      try{
        await assert.rejects(inspectPostgresRuntime(pool,null,{allowLegacyWallpaperPairs:true}),/Native migration history HOLD/);
        await assert.rejects(repo.personalFor('333333'),/Native migration history HOLD/);
        assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_registry.workspaces')).rows[0].n,beforeCount);
      }finally{
        await client.query('UPDATE vu_registry.migration_history SET checksum=$1 WHERE id=$2',[migrationCatalog[0].checksum,migrationCatalog[0].id]);
      }
      const newSpaces=await Promise.all([repo.personalFor('333333'),repo.personalFor('333333')]);
      assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_registry.workspaces')).rows[0].n,beforeCount+1);
      const afterAttestation=await inspectVersionedSchema(pool);
      assert.equal(afterAttestation.schemaContractSha256,history.attestation.schemaContractSha256);
      assert.notEqual(afterAttestation.evidenceSha256,history.attestation.evidenceSha256);
      assert.deepEqual((await client.query('SELECT id,checksum,schema_contract_sha256 AS "schemaContractSha256",origin,evidence_sha256 AS "evidenceSha256",recorded_at AS "recordedAt" FROM vu_registry.migration_history ORDER BY id')).rows,history.ledger);
      assert.equal(newSpaces[0].key,newSpaces[1].key);
      const own=await Promise.all(newSpaces.map(({store})=>store.createPhone('Private self','self')));
      assert.equal(own.filter(Boolean).length,1);
      const p=own.find(Boolean);
      assert.equal((await newSpaces[0].store.phones()).length,1);
      assert.equal(await newSpaces[1].store.renamePersonal(p,'Renamed fixture'),true);
      assert.equal((await newSpaces[0].store.phone(p)).name,'Renamed fixture');
      assert.equal((await old.store.phones())[0].name,'Personal fixture');
      assert.equal((await repo.phone(canonical.id)).name,'Canonical fixture');
      assert.equal(await repo.hasRemoteOnlyOriginals(),false);
      assert.equal((await newSpaces[0].store.usage()).usedBytes,0);
      assert.equal((await newSpaces[0].store.usage()).quotaBytes,512*1024*1024);
      await assert.rejects(repo.personalFor('../bad'),/Invalid workspace/);
      await assert.rejects(repo.phones('outsider'),/Invalid repository role/);
    }finally{await pool.end();}
    // Remaining legacy fixtures intentionally retain their unversioned schema.
    await resetEmptySharedTurnFixture();
    await client.query('DROP TABLE vu_registry.migration_history');
  });  await t.test('native gallery: concurrent upload, access, accounting, transfer, video and metadata purge',async()=>{
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const phone=await repo.createPhone('Gallery fixture');
      const open=await repo.createAlbum(phone,'Shared fixture',false);
      const closed=await repo.createAlbum(phone,'Private fixture',true);
      const target=await repo.createAlbum(phone,'Transfer fixture',true);
      const baseline=await repo.usage();
      const image=f.image2,meta=await inspectImage(image);
      const before=Number.MAX_SAFE_INTEGER;
      const uploaded=await Promise.all([repo.savePhoto(open,image,meta,{storyDate:'2026-01-02'}),repo.savePhoto(open,image,meta)]);
      assert.equal(uploaded.filter(x=>!x.duplicate).length,1);
      const id=uploaded.find(x=>!x.duplicate).id;
      assert.equal(uploaded.find(x=>x.duplicate).id,id);
      const total=baseline.usedBytes+image.length+meta.thumb.length;
      assert.equal((await repo.usage()).usedBytes,total);
      const copy=await repo.savePhoto(closed,image,meta,{confirmedSha:meta.sha});
      assert.equal(copy.duplicate,false);
      assert.notEqual(copy.id,id);
      assert.equal(await repo.setAppearance(phone,'avatar',copy.id),true);
      assert.deepEqual((await repo.phoneAppearance(phone,'reader')).avatar,{id:copy.id,appearancePhone:phone,appearanceKind:'avatar'});
      assert.equal(await repo.photoRef(phone,copy.id,'reader'),null);
      assert.ok(await repo.mediaRef(closed,copy.id,'author'));
      assert.ok(!(await repo.mediaRef(closed,copy.id,'reader')));
      assert.equal(await repo.setAppearance(phone,'avatar',copy.id,'2026-01-02'),true);
      assert.equal((await repo.phoneAppearance(phone,'reader','2026-01-02')).avatar,null);
      assert.equal(await repo.setAppearance(phone,'avatar',null),true);
      assert.equal((await repo.phoneAppearance(phone,'reader')).avatar,null);
      assert.equal((await repo.usage()).usedBytes,total);
      assert.equal((await repo.gallerySummary(phone,'reader')).count,1);
      assert.equal((await repo.gallerySummary(phone,'author')).count,2);
      assert.deepEqual(await repo.photos(closed,before,null,'reader'),[]);
      assert.equal(await repo.media(closed,copy.id,'original','reader'),undefined);
      assert.equal(await repo.mediaRef(closed,copy.id,'reader'),undefined);
      assert.deepEqual((await repo.media(open,id,'original','reader')).bytes,image);
      assert.deepEqual((await repo.media(open,id,'thumbnail','reader')).bytes,meta.thumb);
      assert.equal((await repo.phonePhotos(phone,'reader',before,null,'images')).length,1);
      assert.equal(await repo.setPhotoDates(open,id,'2026-01-02','2026-01-03'),true);
      assert.equal((await repo.photos(open,before,'2026-01-02','reader'))[0].source_date,'2026-01-03');
      assert.equal(await repo.setFavorite(open,id,true),true);
      assert.equal((await repo.phonePhotos(phone,'reader',before,null,'favorites'))[0].id,id);
      assert.equal((await repo.unseenPhotos('222222','reader',phone))[0].count,1);
      assert.equal(await repo.markPhotoViewed('222222','reader',closed,copy.id),false);
      assert.equal(await repo.markPhotoViewed('222222','reader',open,id),true);
      assert.deepEqual(await repo.viewedPhotoIds('222222',[id,copy.id]),new Set([id]));
      assert.deepEqual(await repo.unseenPhotos('222222','reader',phone),[]);
      assert.equal((await repo.transferAlbumPhotos(closed,open,'move',copy.id)).status,'restricted');
      assert.equal((await repo.transferAlbumPhotos(open,closed,'copy',id)).status,'duplicate');
      assert.equal(await repo.updateAlbum(closed,{coverId:copy.id}),'ok');
      assert.deepEqual(await repo.transferAlbumPhotos(closed,target,'move',copy.id),{status:'ok',count:1});
      assert.equal((await repo.albums(phone,'author')).find(a=>a.id===closed).manual_cover_id,null);
      const extraMeta=await inspectImage(f.image);
      const extra=(await repo.savePhoto(target,f.image,extraMeta,{confirmedSha:extraMeta.sha})).id;
      const bulk=await repo.createAlbum(phone,'Bulk transfer fixture',true);
      const storedBefore=(await repo.usage()).usedBytes;
      assert.deepEqual(await repo.transferAlbumPhotos(target,bulk,'move',[copy.id,999999]),{status:'missing'});
      assert.deepEqual((await repo.photos(target,before,null,'author')).map(p=>p.id).sort((a,b)=>a-b),[copy.id,extra].sort((a,b)=>a-b));
      assert.deepEqual(await repo.transferAlbumPhotos(target,bulk,'move',[copy.id,extra]),{status:'ok',count:2});
      assert.deepEqual((await repo.photos(target,before,null,'author')),[]);
      assert.deepEqual((await repo.photos(bulk,before,null,'author')).map(p=>p.id).sort((a,b)=>a-b),[copy.id,extra].sort((a,b)=>a-b));
      assert.deepEqual(await repo.photos(bulk,before,null,'reader'),[]);
      assert.deepEqual(await repo.transferAlbumPhotos(bulk,target,'move'),{status:'ok',count:2});
      assert.equal((await repo.usage()).usedBytes,storedBefore);
      assert.equal(await repo.deletePhoto(target,extra),true);
      assert.equal((await repo.usage()).usedBytes,total);
      assert.equal(await repo.batchPhotos(phone,[id,999999],'trash'),false);
      assert.equal(await repo.batchPhotos(phone,[id],'trash'),true);
      assert.equal(await repo.media(open,id,'original','author'),undefined);
      assert.equal(await repo.mediaRef(phone,id,'reader',true),undefined);
      assert.deepEqual((await repo.trashMedia(phone,id,'original')).bytes,image);
      assert.equal((await repo.trashPhotos(phone,before))[0].id,id);
      assert.equal(await repo.batchPhotos(phone,[id],'restore'),true);
      assert.equal(await repo.deletePhoto(open,id),true);
      assert.equal((await repo.usage()).usedBytes,total);
      assert.equal(await repo.batchPhotos(phone,[copy.id],'trash'),true);
      assert.equal(await repo.batchPhotos(phone,[copy.id],'purge'),true);
      assert.equal((await repo.usage()).usedBytes,baseline.usedBytes);
      assert.equal((await repo.trashPhotos(phone,before)).length,0);
      assert.equal((await client.query('SELECT count(*)::text AS n FROM vu_canonical.storage_media_outbox WHERE sha=$1',[meta.sha])).rows[0].n,'0');
      const video=Buffer.from('synthetic video range fixture');
      const vi={sha:createHash('sha256').update(video).digest('hex'),mime:'video/mp4',width:16,height:16,durationMs:1000,thumb:Buffer.from('poster fixture')};
      const tiny=openPostgresRepository({pool,mediaRoot,quotaBytes:1});
      await assert.rejects(tiny.savePhoto(open,video,vi),StorageFull);
      const v=(await repo.savePhoto(open,video,vi)).id;
      assert.equal((await repo.videoInfo(open,v,'reader')).size,video.length);
      assert.deepEqual((await repo.videoSlice(open,v,'reader',false,2,5)).bytes,video.subarray(2,7));
      assert.equal((await repo.phonePhotos(phone,'reader',before,null,'videos'))[0].id,v);
      assert.equal((await client.query('SELECT device_id::text FROM vu_canonical.storage_media_outbox WHERE sha=$1',[vi.sha])).rows[0].device_id,String(phone));
      assert.equal(await repo.setAppearance(phone,'avatar',v),false);
      const ws=await repo.personalFor('333333');
      const personalPhone=(await ws.store.phones())[0].id;
      const personalAlbum=await ws.store.createAlbum(personalPhone,'Own gallery',true);
      const p=(await ws.store.savePhoto(personalAlbum,video,vi)).id;
      assert.deepEqual((await ws.store.media(personalAlbum,p,'original','author')).bytes,video);
      assert.equal((await ws.store.usage()).usedBytes,video.length+vi.thumb.length);
      assert.equal((await repo.usage()).usedBytes,baseline.usedBytes+video.length+vi.thumb.length);
      assert.equal((await client.query('SELECT count(*)::text AS n FROM vu_canonical.storage_media_outbox WHERE sha=$1',[vi.sha])).rows[0].n,'1');
      // Use the real asynchronous HTTP app, not the SQLite fixture, for
      // gallery access, authentication, original/thumbnail and video ranges.
      let origin;
      const server=createApp({store:repo,botId:'12345678',roleFor:rolePolicy('111111',['222222']),
        origin:()=>origin,verifyData:raw=>['111111','222222'].includes(raw)?raw:null,
        now:()=>1800000000});
      server.listen(0,'127.0.0.1');await once(server,'listening');
      origin='http://127.0.0.1:'+server.address().port;
      try{
        const login=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({initData:'222222'})});
        assert.equal(login.status,200);
        const cookie=login.headers.get('set-cookie').split(';')[0];
        const request=(path,headers={})=>fetch(origin+path,{headers:{Cookie:cookie,...headers}});
        const list=await request('/api/albums/'+open+'/photos');
        assert.equal(list.status,200);assert.equal((await list.json()).items[0].id,v);
        const url='/api/albums/'+open+'/photos/'+v+'/original';
        const range=await request(url,{Range:'bytes=2-6'});
        assert.equal(range.status,206);assert.deepEqual(Buffer.from(await range.arrayBuffer()),video.subarray(2,7));
        const thumb=await request('/api/albums/'+open+'/photos/'+v+'/thumbnail');
        assert.equal(thumb.status,200);assert.deepEqual(Buffer.from(await thumb.arrayBuffer()),vi.thumb);
        const own=await request('/api/personal/albums/'+personalAlbum+'/photos/'+p+'/original');
        // Numeric IDs may overlap. The reader can only resolve their own
        // workspace; if present, its bytes are the distinct imported image.
        assert.equal(own.status,200);
        assert.deepEqual(Buffer.from(await own.arrayBuffer()),original);
        await repo.updateAlbum(open,{restricted:true});
        assert.equal((await request(url)).status,404);
        assert.equal((await request('/api/albums/'+open+'/photos')).status,404);
        assert.equal((await fetch(origin+url)).status,401);
      }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}

    }finally{await pool.end();}
  });  await t.test('native Tact: concurrency, ACL, dated cursor, replies, preferences and personal contacts',async()=>{
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const a=await repo.createPhone('Tact A'),b=await repo.createPhone('Tact B'),c=await repo.createPhone('Tact C');
      const results=await Promise.all([repo.createConversation([a,b],'direct',null,false),repo.createConversation([b,a],'direct',null,false)]);
      assert.equal(results[0].id,results[1].id);
      assert.equal(results.filter(x=>!x.existing).length,1);
      const chat=results[0].id;
      const secret=(await repo.createConversation([a,b,c],'group','Restricted fixture',true)).id;
      assert.equal(await repo.conversation(a,secret,'reader'),null);
      assert.equal(await repo.conversation(c,chat,'author'),null);
      assert.equal(await repo.messages(c,chat,'author',null),null);
      const first=await repo.addMessage(a,chat,a,'First fixture','2026-01-02T10:00');
      assert.equal(await repo.addMessage(a,chat,c,'Not a member','2026-01-02T10:01'),null);
      assert.equal(await repo.addMessage(a,chat,b,'Too early','2026-01-01T10:00',first),null);
      const reply=await repo.addMessage(a,chat,b,'Reply fixture','2026-01-02T10:01',first);
      assert.equal(await repo.editMessage(c,chat,reply,'Unauthorized'),false);
      assert.equal(await repo.editMessage(a,chat,reply,'Edited fixture'),true);
      assert.equal(await repo.reactMessage(a,chat,reply,c,'👍'),false);
      assert.equal(await repo.reactMessage(a,chat,reply,a,'👍'),true);
      const page=await repo.messages(a,chat,'reader',null,'2026-01-02');
      assert.equal(page.items[1].body,'Edited fixture');
      assert.equal(page.items[1].reply.id,first);
      assert.ok(page.items[1].edited_at);
      assert.deepEqual(page.items[1].reactions,[{phone_id:a,reaction:'👍'}]);
      assert.equal(await repo.reactMessage(a,chat,reply,a,null),true);
      assert.deepEqual((await repo.messages(a,chat,'reader',reply)).items.map(m=>m.id),[first]);
      assert.equal(await repo.messages(a,chat,'reader',first,'2026-01-03'),null);
      assert.equal(await repo.markMessagesViewed('222222','reader',a,chat,[first,999999]),false);
      assert.deepEqual(await repo.viewedMessageIds('222222',a,[first,reply]),new Set());
      assert.equal(await repo.markMessagesViewed('222222','reader',a,chat,[first,reply]),true);
      assert.deepEqual(await repo.viewedMessageIds('222222',a,[first,reply]),new Set([first,reply]));
      assert.deepEqual(await repo.viewedMessageIds('222222',b,[first,reply]),new Set());
      assert.equal(await repo.setConversationPreferences(a,chat,{alias:'Fixture alias',pinned:true,archived:true}),true);
      const view=await repo.conversation(a,chat,'reader');
      assert.equal(view.title,'Fixture alias');assert.equal(view.originalTitle,'Tact B');
      assert.equal(view.pinned,true);assert.equal(view.archived,true);
      assert.equal((await repo.conversation(b,chat,'reader')).alias,null);
      const hidden=await repo.addMessage(a,secret,a,'Private fixture','2026-01-03T10:00');
      assert.equal(await repo.markMessagesViewed('222222','reader',a,secret,[hidden]),false);
      assert.deepEqual(await repo.unseenMessages('222222','reader',a),[]);
      assert.equal((await repo.conversations(a,'reader')).length,1);
      assert.equal((await repo.conversations(a,'author'))[0].id,secret);
      for(let i=0;i<61;i++)await repo.addMessage(a,chat,a,'Page '+i,'2026-01-04T10:00');
      const latest=await repo.messages(a,chat,'reader',null,'2026-01-04');
      assert.equal(latest.items.length,60);assert.ok(latest.next);
      assert.equal((await repo.messages(a,chat,'reader',latest.next,'2026-01-04')).items.length,1);
      const ws=await repo.personalFor('333333'),own=(await ws.store.phones())[0].id;
      const contact=await Promise.all([ws.store.ensureCanonChat(own,{id:a,name:'Tact A'}),ws.store.ensureCanonChat(own,{id:a,name:'Tact A'})]);
      assert.equal(contact[0].id,contact[1].id);
      const cv=await ws.store.conversation(own,contact[0].id,'author');
      assert.equal(cv.nonCanon,true);
      const guest=cv.participants.find(x=>x.canonGuest);
      assert.equal(await ws.store.isCanonGuest(guest.id),true);
      assert.equal((await ws.store.phones()).length,1);
      assert.equal(await ws.store.createConversation([own,guest.id],'direct',null,false),null);
      assert.equal(await repo.ensureCanonChat(a,{id:b,name:'Tact B'}),null);
      const pm=await ws.store.addMessage(own,contact[0].id,own,'Personal fixture','2026-01-02T10:00');
      assert.ok(pm);
      assert.equal((await repo.messages(a,chat,'author',null)).items.some(m=>m.body==='Personal fixture'),false);
      let origin;
      const server=createApp({store:repo,botId:'12345678',roleFor:rolePolicy('111111',['222222']),origin:()=>origin,verifyData:raw=>['111111','222222'].includes(raw)?raw:null,now:()=>1800000000});
      server.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port;
      try{
        async function login(id){const r=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({initData:id})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];}
        const reader=await login('222222'),author=await login('111111');
        const base='/api/phones/'+a+'/conversations/';
        const request=(path,cookie,body)=>fetch(origin+path,{headers:{Cookie:cookie,...(body?{Origin:origin,'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
        const list=await request(base.slice(0,-1),reader);assert.equal(list.status,200);assert.equal((await list.json()).items.length,1);
        assert.equal((await request(base+secret+'/messages',reader)).status,404);
        assert.equal((await request(base+chat+'/messages',reader,{senderId:a,body:'Denied',storyAt:'2026-01-05T10:00'})).status,403);
        const sent=await request(base+chat+'/messages',author,{senderId:a,body:'HTTP fixture',storyAt:'2026-01-05T10:00'});assert.equal(sent.status,201);
        const messages=await request(base+chat+'/messages?storyDate=2026-01-05',reader);assert.equal(messages.status,200);assert.equal((await messages.json()).items[0].body,'HTTP fixture');
        const del=(path,cookie=author)=>fetch(origin+path,{method:'DELETE',headers:{Cookie:cookie,Origin:origin}});
        assert.equal((await del(base+chat+'/messages/'+first,reader)).status,403);
        assert.equal((await del(base+chat+'/messages/'+hidden)).status,404);
        assert.equal(await repo.deleteMessage(a,chat,reply,a),false);
        assert.equal(await repo.deleteConversation(a,chat,a),false);
        assert.equal(await repo.reactMessage(a,chat,first,b,'👍'),true);
        assert.equal((await del(base+chat+'/messages/'+first)).status,200);
        assert.equal((await del(base+chat+'/messages/'+first)).status,404);
        const remaining=(await repo.messages(b,chat,'author',null,'2026-01-02')).items;
        assert.deepEqual(remaining.map(x=>[x.id,x.reply]),[[reply,null]]);
        assert.deepEqual(await repo.viewedMessageIds('222222',a,[first,reply]),new Set([reply]));
        assert.equal((await del(base+chat,reader)).status,403);
        assert.equal((await del(base+chat)).status,200);
        assert.equal((await del(base+chat)).status,404);
        assert.equal(await repo.conversation(b,chat,'author'),null);
        assert.deepEqual(await repo.viewedMessageIds('222222',a,[first,reply]),new Set());
        assert.equal((await repo.messages(a,secret,'author',null)).items[0].id,hidden);
        const recreated=(await repo.createConversation([a,b],'direct',null,false)).id;
        assert.ok(recreated>chat);
        assert.ok(await repo.addMessage(a,recreated,a,'New fixture','2026-01-05T10:00')>reply);
        assert.equal((await ws.store.messages(own,contact[0].id,'author',null)).items[0].id,pm);
        assert.equal(await ws.store.deleteConversation(own,contact[0].id),true);
        assert.equal(await ws.store.isCanonGuest(guest.id),true);
        assert.equal(await ws.store.conversation(own,contact[0].id,'author'),null);
        assert.equal(await repo.conversation(a,recreated,'author')!==null,true);
      }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
    }finally{await pool.end();}
  });  await t.test('native Still and Chronicle: visibility, dated interactions, grouped history and HTTP parity',async()=>{
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const a=await repo.createPhone('Still fixture A'),b=await repo.createPhone('Still fixture B'),c=await repo.createPhone('Still fixture C');
      const social=repo.still;
      const names=await Promise.all([social.saveProfile(a,'Alpha_fixture','Fixture bio',true),social.saveProfile(b,'ALPHA_FIXTURE','',false)]);
      assert.equal(names.filter(n=>n==='ok').length,1);assert.equal(names.filter(n=>n==='conflict').length,1);
      // Ensure deterministic ownership regardless of lock scheduling.
      await social.saveProfile(b,'beta_fixture','',false);
      assert.equal(await social.saveProfile(a,'Alpha_fixture','Fixture bio',true),'ok');
      assert.equal(await social.saveProfile(c,'gamma_fixture','',false),'ok');
      assert.deepEqual((await social.directory(b)).map(x=>x.handle),['Alpha_fixture','beta_fixture','gamma_fixture']);
      const open=await repo.createAlbum(a,'Shared fixture',false),closed=await repo.createAlbum(a,'Private fixture',true),other=await repo.createAlbum(c,'Other fixture',false);
      const meta=await inspectImage(f.image2);
      const shared=(await repo.savePhoto(open,f.image,info,{confirmedSha:info.sha,storyDate:'2026-01-01'})).id;
      const secret=(await repo.savePhoto(closed,f.image2,meta,{confirmedSha:meta.sha})).id;
      const foreign=(await repo.savePhoto(other,f.image,info,{confirmedSha:info.sha})).id;
      const undated=(await repo.savePhoto(open,f.image2,meta,{confirmedSha:meta.sha})).id;
      const payload={caption:'Fixture publication',location:'Fixture location',at:'2026-01-02T10:00',restricted:false,photoIds:[shared]};
      const usage=await repo.usage();
      assert.equal(await social.createPost(a,{...payload,photoIds:[foreign]}),null);
      assert.equal(await social.createPost(a,{...payload,photoIds:[secret]}),null);
      assert.equal(await social.createPost(a,{...payload,at:'2025-01-01T10:00'}),null);
      const post=await social.createPost(a,payload),privatePost=await social.createPost(a,{...payload,restricted:true,photoIds:[secret]});
      assert.ok(post&&privatePost);
      assert.deepEqual(await repo.usage(),usage);
      assert.equal(await social.post(b,post,'reader'),null);
      assert.equal((await social.posts(b,'reader',{owner:a})).items.length,0);
      assert.equal(await social.like(b,post,true,'2026-01-03T10:00'),false);
      assert.equal(await social.follow(b,a,true),true);
      assert.equal((await social.directory(b))[0].followed,1);
      assert.equal((await social.posts(b,'reader')).items.length,1);
      assert.equal(await social.post(b,privatePost,'reader'),null);
      assert.equal((await social.post(b,post,'reader')).media[0].id,shared);
      assert.equal(await social.like(b,post,true,'2026-01-01T10:00'),false);
      assert.equal(await social.like(b,post,true,'2026-01-03T10:00'),true);
      assert.ok(await social.comment(b,post,'Fixture comment','2026-01-03T10:01'));
      assert.equal((await social.post(b,post,'reader','2026-01-02')).likes,0);
      assert.equal((await social.post(b,post,'reader','2026-01-02')).comments.length,0);
      assert.equal((await social.post(b,post,'reader')).likes,1);
      assert.equal((await social.post(b,post,'reader')).liked,true);
      assert.equal((await social.post(b,post,'reader')).comments[0].body,'Fixture comment');
      assert.equal(await social.deletePost(b,post),false);
      const chat=(await repo.createConversation([a,b],'direct',null,false)).id,hidden=(await repo.createConversation([a,b],'group','Private chat',true)).id;
      await repo.addMessage(a,chat,a,'One','2026-01-01T10:00');
      await repo.addMessage(a,chat,b,'Two','2026-01-01T10:01');
      await repo.addMessage(a,hidden,a,'Hidden','2026-01-01T10:02');
      await repo.addMessage(a,chat,a,'Future','2026-01-03T10:00');
      const history=await repo.chronicle(a,'reader');
      assert.equal(history.items.length,5);assert.equal(history.items.at(-1).day,null);
      assert.ok(history.items.every(e=>!e.restricted));
      assert.deepEqual(history.items.filter(e=>e.type==='frames').map(e=>[e.day,e.previewId]),[['2026-01-01',shared],[null,undated]]);
      assert.ok(history.items.filter(e=>e.type!=='frames').every(e=>!Object.hasOwn(e,'previewId')));
      assert.equal((await repo.chronicle(a,'author',{type:'frames'})).items.find(e=>e.target===closed).previewId,secret);
      assert.deepEqual((await repo.chronicle(a,'reader',{month:'2026-01'})).days,[
        {day:'2026-01-01',groups:2,messages:2,media:1,posts:0},
        {day:'2026-01-02',groups:1,messages:0,media:0,posts:1},
        {day:'2026-01-03',groups:1,messages:1,media:0,posts:0}
      ]);
      assert.deepEqual((await repo.chronicle(a,'author',{month:'2026-01'})).days[0],{day:'2026-01-01',groups:3,messages:3,media:1,posts:0});
      assert.equal((await repo.chronicle(a,'reader',{date:'2026-01-01',exact:true})).items.length,2);
      assert.equal((await repo.chronicle(a,'reader',{date:'2026-01-02',exact:true})).items[0].target,post);
      assert.equal((await repo.chronicle(a,'reader',{date:'2026-01-01',month:'2026-01'})).days.length,1);
      assert.equal((await repo.chronicle(c,'reader',{type:'tact'})).items.length,0);
      assert.equal((await repo.chronicle(a,'reader',{type:'tact'})).items.at(-1).sent,1);
      await repo.setConversationPreferences(a,chat,{alias:'Fixture alias'});
      assert.equal((await repo.chronicle(a,'reader',{type:'tact'})).items[0].title,'Fixture alias');
      assert.equal(await repo.updateAlbum(open,{restricted:true}),'ok');
      assert.equal(await social.post(b,post,'reader'),null);
      assert.equal((await repo.chronicle(a,'reader',{type:'still'})).items.length,0);
      assert.equal(await repo.updateAlbum(open,{restricted:false,confirmOpen:true}),'ok');
      assert.equal(await repo.batchPhotos(a,[shared],'trash'),true);
      assert.equal(await social.post(b,post,'author'),null);
      assert.equal((await repo.chronicle(a,'author',{type:'still'})).items.length,1);
      assert.equal(await repo.batchPhotos(a,[shared],'restore'),true);
      assert.equal((await repo.chronicle(a,'reader',{type:'still'})).items.length,1);
      const ws=await repo.personalFor('333333'),own=(await ws.store.phones())[0].id;
      assert.equal(await ws.store.still.saveProfile(own,'Alpha_fixture','Private scope',false),'ok');
      assert.equal((await ws.store.still.directory(own)).length,1);
      assert.equal((await social.directory(a)).length,3);
      let origin;
      const server=createApp({store:repo,botId:'12345678',roleFor:rolePolicy('111111',['222222']),origin:()=>origin,verifyData:raw=>['111111','222222'].includes(raw)?raw:null,now:()=>1800000000});
      server.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port;
      try{
        async function login(id){const r=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({initData:id})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];}
        const reader=await login('222222'),author=await login('111111');
        const base='/api/phones/'+b+'/still';
        const request=(path,cookie,body)=>fetch(origin+path,{headers:{Cookie:cookie,...(body?{Origin:origin,'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
        const list=await request(base+'/posts',reader);assert.equal(list.status,200);assert.equal((await list.json()).items[0].id,post);
        assert.equal((await request(base+'/post/'+privatePost,reader)).status,404);
        assert.equal((await request(base+'/post/'+post+'/like',reader,{like:false,storyAt:'2026-01-03T10:00'})).status,403);
        assert.equal((await request(base+'/post/'+post+'/like',author,{like:false,storyAt:'2026-01-03T10:00'})).status,200);
        const cal=await request('/api/phones/'+a+'/chronicle?month=2026-01',reader);assert.equal(cal.status,200);assert.equal((await cal.json()).days.length,3);
        assert.equal((await request('/api/phones/'+a+'/chronicle?month=2026-13',reader)).status,400);
        // The editorial metadata uses the existing versioned dossier storage.
        // Confirm real PostgreSQL-backed HTTP ACL and roundtrip, not only SQLite.
        const dossier='/api/phones/'+a+'/dossier?storyDate=2026-03-02';
        const fields={biography:'## Fixture chapter\n\n2026-03-01 — Fixture event\n\n[[photo:'+shared+']]\n\n[[photo:'+secret+']]',relationships:'## Fixture group\n\nFixture person — Fixture role\n[[portrait:'+shared+']]'};
        assert.equal((await request(dossier,author,{fields:{...fields,biography:'[[photo:'+foreign+']]'},published:true})).status,400);
        assert.equal((await request(dossier,author,{fields,published:false})).status,200);
        assert.equal((await (await request(dossier,reader)).json()).dossier,null);
        assert.equal((await request(dossier,author,{fields,published:true})).status,200);
        assert.deepEqual((await repo.dossier(a,'author','2026-03-02')).dossier.fields,fields);
        let visible=await (await request(dossier,reader)).json();
        assert.deepEqual(visible.dossierMedia,[{id:shared,album_id:open}]);
        assert.ok(!visible.dossier.fields.biography.includes('[[photo:'+secret+']]'));
        assert.equal(await repo.updateAlbum(open,{restricted:true}),'ok');
        visible=await (await request(dossier,reader)).json();
        assert.deepEqual(visible.dossierMedia,[]);
        assert.ok(!visible.dossier.fields.relationships.includes('[[portrait:'));
        assert.equal(await repo.updateAlbum(open,{restricted:false,confirmOpen:true}),'ok');

      }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
      // Exercise feed and Chronicle page boundaries without any live data.
      const pages=[];
      for(let i=0;i<41;i++){
        const created=await social.createPost(a,{...payload,caption:'Page '+i});
        assert.ok(created);pages.push(created);
      }
      const feed=await social.posts(b,'reader',{owner:a});
      assert.equal(feed.items.length,20);assert.equal(feed.next,20);
      assert.deepEqual(feed.items.map(x=>x.id),pages.slice(-20).reverse());
      const feedMore=await social.posts(b,'reader',{owner:a,offset:20});
      assert.equal(feedMore.items.length,20);assert.equal(feedMore.next,40);
      const feedEnd=await social.posts(b,'reader',{owner:a,offset:40});
      assert.deepEqual(feedEnd.items.map(x=>x.id),[pages[0],post]);assert.equal(feedEnd.next,null);
      const timeline=await repo.chronicle(a,'reader',{type:'still'});
      assert.equal(timeline.items.length,40);assert.equal(timeline.next,40);
      const timelineMore=await repo.chronicle(a,'reader',{type:'still',offset:40});
      assert.equal(timelineMore.items.length,2);assert.equal(timelineMore.next,null);
      assert.equal(await social.follow(b,a,false),true);
      assert.equal((await social.posts(b,'reader',{owner:a})).items.length,0);
      assert.equal(await social.follow(b,a,true),true);
      assert.equal(await repo.deletePhoto(open,shared),true);
      assert.equal((await repo.chronicle(a,'reader',{type:'still'})).items.length,0);
      assert.equal(await social.post(b,post,'author'),null);
      assert.equal(await social.deletePost(a,post),true);
      assert.equal(await repo.deletePhoto(open,undated),true);
    }finally{await pool.end();}
  });
  let primaryFixture;
  await t.test('native storage worker: durable reservations, restart, exact receipt verification and cache',async()=>{
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const sent=[],created=[],remote=new Map();
      let clock=1800000000000,failRead=false,loseSha=null,loseTopic=null,reads=0;
      const transport={
        botId:'12345678',chatId:'-12345678',
        async createTopic(title,deviceId){
          created.push(deviceId);
          if(deviceId===loseTopic)throw Error('Synthetic lost topic response');
          return {chatId:this.chatId,threadId:1000+created.length};
        },
        async sendDocument(bytes,d){
          sent.push(d.sha);
          const fileId='fixture_worker_'+sent.length;
          remote.set(fileId,Buffer.from(bytes));
          // The reservation must be visible to a different connection before sending.
          const row=(await client.query('SELECT state FROM vu_canonical.media_receipts WHERE sha=$1',[d.sha])).rows[0];
          assert.equal(row.state,'pending');
          if(d.sha===loseSha)throw Error('Synthetic lost upload response');
          return {chatId:this.chatId,threadId:d.threadId,messageId:sent.length,fileId,fileUniqueId:fileId,size:bytes.length};
        },
        async fetchOriginal(r,{maxBytes}){
          reads++;
          if(failRead)throw Error('Synthetic readback failure');
          const bytes=remote.get(r.fileId);
          assert.equal(bytes.length,maxBytes);return Buffer.from(bytes);
        }
      };
      const worker=()=>repo.storageWorker(transport,{now:()=>clock});
      await assert.rejects(repo.storageWorker({...transport,chatId:'-1009'}),/identity mismatch/);
      let w=await worker();
      async function drain(){
        for(let i=0;i<100;i++){const r=await w.step();if(r.state==='idle')return;}
        assert.fail('Outbox did not settle');
      }
      await drain();
      assert.equal(sent.includes(info.sha),false,'Imported uncertain receipt must not resend');
      const old=(await client.query('SELECT state FROM vu_canonical.media_receipts WHERE sha=$1',[info.sha])).rows[0];
      assert.equal(old.state,'uncertain');
      const bad=await repo.createPhone('Uncertain fixture topic');
      loseTopic=bad;
      assert.equal((await w.step()).state,'deferred');
      const good=await repo.createPhone('Worker fixture');
      w=await worker();loseTopic=null;
      assert.equal((await w.step()).state,'topic-confirmed');
      assert.equal(created.filter(x=>x===bad).length,1);
      const album=await repo.createAlbum(good,'Worker media',false);
      const make=label=>{
        const bytes=Buffer.from(label),sha=createHash('sha256').update(bytes).digest('hex');
        return {bytes,sha,meta:{sha,mime:'video/mp4',width:16,height:16,durationMs:1000,thumb:Buffer.from('fixture poster')}};
      };
      const lost=make('synthetic uncertain worker media');
      await repo.savePhoto(album,lost.bytes,lost.meta);loseSha=lost.sha;
      assert.equal((await w.step()).state,'deferred');
      assert.equal((await client.query('SELECT state FROM vu_canonical.media_receipts WHERE sha=$1',[lost.sha])).rows[0].state,'uncertain');
      w=await worker();loseSha=null;clock+=3600001;
      assert.equal((await w.step()).state,'idle');
      assert.equal(sent.filter(s=>s===lost.sha).length,1);
      const retry=make('synthetic readback retry media');
      const photo=(await repo.savePhoto(album,retry.bytes,retry.meta)).id;
      failRead=true;assert.equal((await w.step()).state,'deferred');
      assert.equal((await client.query('SELECT state FROM vu_canonical.media_receipts WHERE sha=$1',[retry.sha])).rows[0].state,'received');
      assert.equal(await w.hasConfirmedOriginal({sha:retry.sha,size:retry.bytes.length,mime:retry.meta.mime}),false);
      w=await worker();failRead=false;
      assert.equal((await w.step()).state,'idle');
      clock+=60000;assert.equal((await w.step()).state,'media-confirmed');
      assert.equal(sent.filter(s=>s===retry.sha).length,1);
      assert.equal(await w.hasConfirmedOriginal({sha:retry.sha,size:retry.bytes.length,mime:retry.meta.mime}),true);
      const priorReads=reads;
      const cached=await w.readCachedOriginal(retry.sha);cached.fill(0);
      assert.deepEqual(await w.readCachedOriginal(retry.sha),retry.bytes);
      assert.equal(reads,priorReads+1);
      const simultaneous=make('synthetic concurrent worker media');
      await repo.savePhoto(album,simultaneous.bytes,simultaneous.meta);
      const otherWorker=await worker();
      await Promise.all([w.step(),otherWorker.step()]);
      await drain();assert.equal(sent.filter(s=>s===simultaneous.sha).length,1);
      assert.deepEqual((await repo.media(album,photo,'original','reader')).bytes,retry.bytes);
      const ws=await repo.personalFor('333333');
      assert.equal(typeof ws.store.storageWorker,'undefined');
      const privateMedia=make('synthetic local only worker media');
      const own=(await ws.store.phones())[0].id,pa=await ws.store.createAlbum(own,'Local fixture',true);
      await ws.store.savePhoto(pa,privateMedia.bytes,privateMedia.meta);
      await drain();assert.equal(sent.includes(privateMedia.sha),false);
      assert.equal(created.filter(x=>x===bad).length,1);
      primaryFixture={transport,clock,album,photo,retry,ws,privateMedia,readCount:()=>reads};
    }finally{await pool.end();}
  });
  await t.test('explicit local PostgreSQL rehearsal startup and health',async()=>{
    const env={...process.env,VELOUR_DB_BACKEND:'postgresql-rehearsal',NODE_ENV:'test',
      BIND_HOST:'127.0.0.1',VELOUR_REHEARSAL_CONFIRM:'isolated-local-fixture',
      VELOUR_MEDIA_ROOT:mediaRoot,MEDIA_STORAGE_MODE:'local'};
    const runtime=await openPostgresRehearsal({env,dataDir:f.dir});
    try{
      assert.equal(await runtime.healthCheck(),true);
      assert.ok((await runtime.phones('reader')).length>0);
      assert.equal(await runtime.hasRemoteOnlyOriginals(),false);
    }finally{await runtime.close();}
    await assert.rejects(openPostgresRehearsal({env:{...env,NODE_ENV:'production'},dataDir:f.dir}),/isolated local test mode/);
  });
  await t.test('cold PostgreSQL server restart: rejected optional AI assembly leaves core and ACL available',async()=>{
    // Only the fresh, networkless disposable fixture may exercise this entrypoint.
    assert.equal(process.env.VELOUR_PG_FIXTURE,'disposable');
    assert.match(process.env.PGHOST,/\/vu-pg\.[A-Za-z0-9]+\/socket$/);
    const secretDir=mkdtempSync(join(tmpdir(),'pu-optional-ai-'));
    const password=join(secretDir,'synthetic-password.txt');
    writeFileSync(password,'synthetic-fixture-only',{mode:0o600});
    const pool=new pg.Pool({max:2,connectionTimeoutMillis:5000});
    const repo=openPostgresRepository({pool,mediaRoot});
    const owner=newSession(),reader=newSession(),now=Math.floor(Date.now()/1000);
    const hashes=[sessionHash(owner),sessionHash(reader)];
    try{
      await repo.createSession(hashes[0],'111111',now+120,now);
      await repo.createSession(hashes[1],String(READER),now+120,now);
      const childSource=`import {startVelour} from './server/main.mjs';
        globalThis.fetch=async()=>{throw Error('fixture forbids outbound network');};
        await startVelour({prepareAIDependencies:async()=>{
          console.log('SYNTHETIC_LAUNCHER_EVIDENCE_REJECTED');
          throw Error('Expired synthetic operator evidence');
        }});`;
      for(let restart=0;restart<2;restart++){
        const probe=createTCPServer();
        probe.listen(0,'127.0.0.1');await once(probe,'listening');
        const port=probe.address().port;
        await new Promise((resolve,reject)=>probe.close(e=>e?reject(e):resolve()));
        const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',
          VELOUR_DB_BACKEND:'postgresql',VELOUR_CUTOVER_CONFIRM:'verified-dedicated-cutover',
          PGHOST:process.env.PGHOST,PGPORT:process.env.PGPORT,PGDATABASE:'velour',
          PGUSER:process.env.PGUSER,PGPASSWORD_FILE:password,VELOUR_MEDIA_ROOT:mediaRoot,
          DATA_DIR:secretDir,MEDIA_STORAGE_MODE:'local',BIND_HOST:'127.0.0.1',PORT:String(port),
          TELEGRAM_BOT_ID:'12345678',AUTHOR_ID:'111111',READER_IDS:String(READER),
          APP_ORIGIN:'https://fixture.invalid',VELOUR_STUDIO_MODE:'personal',
          VELOUR_AI_MODE:'pilot',VELOUR_AI_ACTIVATION_CONFIRM:'operator-approved-paid-pilot'};
        const child=spawn(process.execPath,['--input-type=module','-e',childSource],{env,stdio:['ignore','pipe','pipe']});
        let output='';
        for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{output=(output+data).slice(-16000);});
        const closed=once(child,'close');
        const base='http://127.0.0.1:'+port;
        try{
          let ready=false;
          for(let attempt=0;attempt<80;attempt++){
            if(child.exitCode!==null)break;
            try{const response=await fetch(base+'/healthz',{signal:AbortSignal.timeout(1000)});if(response.status===200){assert.deepEqual(await response.json(),{ok:true});ready=true;break;}}
            catch{}
            await new Promise(r=>setTimeout(r,100));
          }
          assert.ok(ready,output);
          assert.match(output,/SYNTHETIC_LAUNCHER_EVIDENCE_REJECTED/);
          assert.match(output,/Private AI unavailable at startup/);
          assert.equal((await fetch(base+'/api/phones')).status,401);
          for(const [token,role] of [[owner,'author'],[reader,'reader']]){
            const headers={Cookie:'__Host-pu='+token};
            const me=await fetch(base+'/api/me',{headers});assert.equal(me.status,200);
            const capabilities=await me.json();assert.equal(capabilities.role,role);assert.equal(capabilities.privateAI,undefined);
            assert.equal((await fetch(base+'/api/phones',{headers})).status,200);
            assert.equal((await fetch(base+'/api/personal/ai/sessions',{headers})).status,404);
          }
        }finally{
          child.kill('SIGTERM');
          const killer=setTimeout(()=>child.kill('SIGKILL'),5000);
          try{const [code,signal]=await closed;assert.equal(code,0,output);assert.equal(signal,null);}finally{clearTimeout(killer);}
        }
      }
    }finally{
      for(const hash of hashes)await repo.revoke(hash);
      await pool.end();rmSync(secretDir,{recursive:true,force:true});
    }
  });
  await t.test('read-only orphan inventory: scope isolation, age and exact accounting',async()=>{
    const quarantineRoot=newMediaRoot();
    const opts={client,mediaRoot,quarantineRoot,confirm:'velour-offline-maintenance',now:()=>Date.now()+3*86400000};
    const before=await reconcilePostgresMedia(opts);
    const original=Buffer.from('synthetic unreferenced inventory object');
    const thumb=Buffer.from('synthetic inventory thumbnail');
    const sha=createHash('sha256').update(original).digest('hex');
    const files=openPrivateMediaFiles({root:mediaRoot,workspaceKey:space.key});
    const descriptor=files.put({sha,original,thumb});
    const after=await reconcilePostgresMedia(opts);
    assert.equal(after.objects,before.objects+2);
    assert.equal(after.bytes,before.bytes+original.length+thumb.length);
    assert.equal(after.quarantined,false);
    assert.deepEqual(files.read(descriptor,'original'),original);
    assert.deepEqual(files.read(descriptor,'thumbnail'),thumb);
    const fresh=await reconcilePostgresMedia({...opts,now:()=>Date.now()});
    assert.ok(fresh.objects<after.objects);
    assert.deepEqual(files.read(descriptor,'original'),original);
    await assert.rejects(reconcilePostgresMedia({...opts,confirm:'wrong'}),/confirmation/);
    await assert.rejects(reconcilePostgresMedia({...opts,quarantineRoot:mediaRoot}),/Separate private roots/);
  });
  await t.test('native scoped coauthor: duplicate isolation, upload and media ACL',async()=>{
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const own=await repo.createPhone('Coauthor fixture'),foreign=await repo.createPhone('Foreign fixture');
      const album=await repo.createAlbum(own,'Scoped album',true),other=await repo.createAlbum(foreign,'Foreign album',true);
      const original=await repo.savePhoto(other,f.image,info,{confirmedSha:info.sha});
      assert.equal(original.duplicate,false);
      await assert.rejects(repo.savePhoto(other,f.image,info,{scopedPhone:own}),/Missing album/);
      let grants=[own],origin;
      const server=createApp({store:repo,botId:'12345678',roleFor:rolePolicy('111111',['222222']),editablePhonesFor:id=>id==='222222'?grants:[],origin:()=>origin,verifyData:raw=>raw==='222222'?raw:null,now:()=>1800000000});
      server.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port;
      try{
        const login=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({initData:'222222'})});
        assert.equal(login.status,200);assert.deepEqual(await login.json(),{role:'reader',editablePhones:[own]});
        const Cookie=login.headers.get('set-cookie').split(';')[0];
        const upload=id=>fetch(origin+'/api/albums/'+id+'/photos',{method:'POST',headers:{Cookie,Origin:origin,'Content-Type':'application/octet-stream'},body:f.image});
        const first=await upload(album);assert.equal(first.status,201);const photo=(await first.json()).id;
        const duplicate=await upload(album);assert.equal(duplicate.status,409);
        const details=await duplicate.json();assert.equal(details.count,1);assert.deepEqual(details.locations.map(x=>x.phone_id),[own]);
        const read=(id,photo)=>fetch(origin+'/api/albums/'+id+'/photos/'+photo+'/original',{headers:{Cookie}});
        assert.equal((await read(album,photo)).status,200);
        assert.equal((await read(other,original.id)).status,404);
        assert.equal((await upload(other)).status,403);
        const chat=(await repo.createConversation([own,foreign],'direct',null,true)).id,at='2030-01-02T10:00';
        const mine=await repo.addMessage(own,chat,own,'Mine',at),theirs=await repo.addMessage(foreign,chat,foreign,'Theirs',at);
        const request=(path,body)=>fetch(origin+path,{headers:{Cookie,...(body?{Origin:origin,'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
        const messages='/api/phones/'+own+'/conversations/'+chat+'/messages';
        assert.equal((await request(messages)).status,200);
        assert.equal((await request('/api/phones/'+foreign+'/conversations/'+chat+'/messages')).status,404);
        assert.equal((await request(messages,{senderId:foreign,body:'Denied',storyAt:at})).status,403);
        assert.equal((await request(messages,{senderId:own,body:'Allowed',storyAt:at})).status,201);
        assert.equal((await request(messages+'/'+theirs+'/edit',{body:'Denied'})).status,404);
        assert.equal((await request(messages+'/'+mine+'/edit',{body:'Updated'})).status,200);
        const del=path=>fetch(origin+path,{method:'DELETE',headers:{Cookie,Origin:origin}});
        assert.equal((await del(messages+'/'+theirs)).status,404);
        assert.equal((await del(messages+'/'+mine)).status,200);
        assert.equal((await del(messages.slice(0,-'/messages'.length))).status,403);
        assert.equal((await request(messages+'/'+theirs+'/reaction',{actorId:foreign,reaction:'👍'})).status,403);
        assert.equal((await request(messages+'/'+theirs+'/reaction',{actorId:own,reaction:'👍'})).status,200);
        await repo.still.saveProfile(foreign,'foreign_scope_fixture','',false);
        const social='/api/phones/'+own+'/still';
        assert.equal((await request(social+'/profile',{handle:'scope_fixture',bio:'',private:false})).status,200);
        const payload={caption:'Synthetic',location:'',at,restricted:true};
        const privateForeign=await repo.still.createPost(foreign,{...payload,photoIds:[original.id]});
        const ownPost=await request(social+'/posts',{caption:payload.caption,location:'',storyAt:at,restricted:true,photoIds:[photo]});
        assert.equal(ownPost.status,201);const ownId=(await ownPost.json()).id;
        assert.equal((await request(social+'/follow/'+foreign,{follow:true})).status,200);
        assert.equal((await request(social+'/post/'+privateForeign)).status,404);
        assert.deepEqual((await (await request(social+'/posts')).json()).items.map(x=>x.id),[ownId]);
        assert.equal((await request(social+'/post/'+privateForeign+'/delete',{})).status,404);
        grants=[];assert.equal((await read(album,photo)).status,404);
        assert.equal((await request(messages)).status,404);
      }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
    }finally{await pool.end();}
  });
  await t.test('character storage offline upgrade and private version isolation',async()=>{
    // Only on a disposable fixture: reproduce the exact pre-#171 table set.
    for(const entry of registry.rows){
      const schema='"'+entry.schema_name+'"';
      await dropInterlocutors(entry.schema_name);
      await client.query('DROP TABLE '+schema+'.character_drafts; DROP TABLE '+schema+'.character_versions');
    }
    // Other tests may have provisioned personal schemas in the meantime.
    const all=(await client.query('SELECT schema_name FROM vu_registry.workspaces')).rows;
    for(const entry of all.filter(x=>!registry.rows.some(y=>y.schema_name===x.schema_name))){
      const schema='"'+entry.schema_name+'"';
      await dropInterlocutors(entry.schema_name);
      await client.query('DROP TABLE '+schema+'.character_drafts; DROP TABLE '+schema+'.character_versions');
    }
    const migration={client,confirm:'velour-offline-maintenance'},n=all.length;
    await assert.rejects(upgradePostgresCharacterStorage({...migration,confirm:'wrong'}),/confirmation/);
    assert.deepEqual(await upgradePostgresCharacterStorage(migration),{workspaces:n,pending:n,applied:0});
    assert.deepEqual(await upgradePostgresCharacterStorage({...migration,apply:true}),{workspaces:n,pending:n,applied:n});
    assert.deepEqual(await upgradePostgresCharacterStorage(migration),{workspaces:n,pending:0,applied:0});
    await upgradePostgresInterlocutors({...migration,apply:true});
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    const denied=e=>e?.code==='forbidden', conflict=e=>e?.code==='conflict';
    const make=name=>({identity:{name},voice:{style:'Neutral fixture'}});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const canonical=(await repo.phones('reader'))[0].id;
      const owner={role:'author',workspaceKey:null},reader={role:'reader',workspaceKey:null};
      const editor={...reader,editablePhones:[canonical]};
      const api=repo.characters;
      assert.equal(await api.readDraft(owner,canonical),null);
      await assert.rejects(api.readDraft(reader,canonical),denied);
      await assert.rejects(api.saveDraft(editor,999999,0,make('Denied')),denied);
      const a=await api.saveDraft(editor,canonical,0,make('Version one'));
      assert.equal(a.revision,1);
      await assert.rejects(api.approveDraft(editor,canonical,1),denied);
      const v1=await api.approveDraft(owner,canonical,1);
      assert.equal(v1.version,1);
      const race=await Promise.allSettled([api.saveDraft(owner,canonical,2,make('Version two')),api.saveDraft(editor,canonical,2,make('Concurrent draft'))]);
      assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(race.filter(r=>r.status==='rejected'&&conflict(r.reason)).length,1);
      await api.approveDraft(owner,canonical,3);
      assert.deepEqual(await api.listVersions(owner,canonical),[{version:2,sourceRevision:3},{version:1,sourceRevision:1}]);
      assert.equal((await api.readVersion(editor,canonical,1)).definition.identity.name,'Version one');
      await assert.rejects(api.readVersion(reader,canonical,1),denied);
      const personalSpace=await repo.personalFor('111111'); // synthetic author fixture
      const personalOwner={role:'personal-owner',workspaceKey:personalSpace.key};
      const self=await personalSpace.store.createPhone('Synthetic owner phone','self');
      assert.ok(self);
      const own=await personalSpace.store.createPhone('Synthetic character','character');
      assert.ok(own);
      await assert.rejects(personalSpace.store.characters.saveDraft(personalOwner,self,0,make('Self')),denied);
      await assert.rejects(personalSpace.store.characters.readDraft(owner,own),denied);
      await assert.rejects(personalSpace.store.characters.readDraft({...personalOwner,workspaceKey:'f'.repeat(64)},own),denied);
      await personalSpace.store.characters.saveDraft(personalOwner,own,0,make('Private definition'));
      await personalSpace.store.characters.approveDraft(personalOwner,own,1);
      await personalSpace.store.ensureCanonChat(self,{id:canonical,name:'Synthetic contact'});
      const guestSchema='"vu_p_'+personalSpace.key.slice(0,52)+'"';
      const guestId=Number((await client.query('SELECT phone_id FROM '+guestSchema+'.personal_canon_contacts WHERE canonical_id=$1',[canonical])).rows[0].phone_id);
      await assert.rejects(personalSpace.store.characters.saveDraft(personalOwner,guestId,0,make('Guest')),denied);
      assert.equal((await personalSpace.store.characters.readVersion(personalOwner,own,1)).definition.identity.name,'Private definition');
      // Exercise HTTP with real workspace transactions and the same session gates.
      let origin,grants=[canonical];
      const roleFor=id=>id==='111111'?'author':id==='222222'||id==='444444'?'reader':null;
      async function withStudio(mode,fn){
        const server=createApp({store:repo,botId:'12345678',roleFor,origin:()=>origin,
          editablePhonesFor:id=>id==='222222'?grants:[],studioMode:mode,
          verifyData:id=>roleFor(id)?id:null});
        server.listen(0,'127.0.0.1');await once(server,'listening');
        origin='http://127.0.0.1:'+server.address().port;
        const request=(path,cookie,value)=>fetch(origin+path,{method:value===undefined?'GET':'POST',
          headers:{...(cookie?{Cookie:cookie}:{}),...(value===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
          body:value===undefined?undefined:JSON.stringify(value)});
        const login=async id=>{const response=await request('/api/session',null,{initData:id});assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0];};
        try{await fn(request,login);}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
      }
      const root='/api/phones/'+canonical+'/studio/',personalRoot='/api/personal/phones/'+own+'/studio/';
      await withStudio('off',async(request,login)=>{
        const cookie=await login('111111');assert.equal((await request(root+'draft',cookie)).status,404);
        assert.equal(Object.hasOwn(await (await request('/api/phones/'+canonical+'/dossier',cookie)).json(),'studio'),false);
      });
      await withStudio('canonical',async(request,login)=>{
        const ownerCookie=await login('111111'),editorCookie=await login('222222'),readerCookie=await login('444444');
        assert.equal((await request(root+'draft')).status,401);
        assert.equal((await request(root+'draft',readerCookie)).status,404);
        assert.equal((await request(personalRoot+'draft',editorCookie)).status,404);
        const profile=await request('/api/phones/'+canonical+'/dossier',editorCookie);assert.equal((await profile.json()).studio.canApprove,false);
        assert.equal(Object.hasOwn(await (await request('/api/phones/'+canonical+'/dossier',readerCookie)).json(),'studio'),false);
        const response=await request(root+'draft',editorCookie);
        assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);
        const state=await response.json();assert.equal(state.canApprove,false);assert.equal(state.draft.approvedVersion,2);
        assert.equal(Object.hasOwn(state.draft,'workspaceKey'),false);
        assert.equal((await request(root+'approve',editorCookie,{expectedRevision:4})).status,404);
        assert.equal((await request(root+'draft',ownerCookie,{expectedRevision:3,definition:make('Stale')})).status,409);
        assert.equal((await request(root+'draft',ownerCookie,{expectedRevision:4,definition:make('Forged'),actor:'author'})).status,400);
        assert.equal((await request(root+'versions/1',ownerCookie)).status,200);
        grants=[];assert.equal((await request(root+'draft',editorCookie)).status,404);
      });
      await withStudio('personal',async(request,login)=>{
        const cookie=await login('111111');
        const response=await request(personalRoot+'draft',cookie);
        assert.equal(response.status,200);assert.equal((await response.json()).draft.definition.identity.name,'Private definition');
        assert.equal((await request('/api/personal/phones/'+self+'/studio/draft',cookie)).status,404);
        assert.equal((await request('/api/personal/phones/'+guestId+'/studio/draft',cookie)).status,404);
        const foreignCookie=await login('222222');
        // Reader cannot open any personal Studio, including their own workspace.
        const other=await request(personalRoot+'draft',foreignCookie);
        assert.equal(other.status,404);
        // Enabling personal Studio does not implicitly expose canonical Studio.
        assert.equal((await request(root+'draft',cookie)).status,404);
      });
    }finally{await pool.end();}
    // The following existing native backup/independent restore tests include
    // both canonical and personal approved versions and their drafts.
  });
  await t.test('private interlocutor storage: temporary PostgreSQL schema, consent and deletion',async()=>{
    const fixtureClient=new pg.Client({connectionTimeoutMillis:5000});await fixtureClient.connect();
    try{const {testInterlocutorStorage}=await import('./postgres-interlocutor-fixture.mjs');await testInterlocutorStorage(fixtureClient);}
    finally{await fixtureClient.end();}
  });

  await t.test('private dialogue storage offline upgrade and atomic persistence',async()=>{
    const spaces=(await client.query('SELECT schema_name,workspace_key FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL')).rows;
    for(const s of spaces){await dropInterlocutors(s.schema_name);await client.query('DROP TABLE "'+s.schema_name+'".ai_dialogue_memory');await client.query('DROP TABLE "'+s.schema_name+'".ai_dialogue_sessions');}
    const migration={client,confirm:'velour-offline-maintenance'},n=spaces.length;
    await assert.rejects(upgradePostgresDialogueStorage({...migration,confirm:'wrong'}),/confirmation/);
    assert.deepEqual(await upgradePostgresDialogueStorage(migration),{workspaces:n,pending:n,applied:0});
    assert.deepEqual(await upgradePostgresDialogueStorage({...migration,apply:true}),{workspaces:n,pending:n,applied:n});
    assert.deepEqual(await upgradePostgresDialogueStorage(migration),{workspaces:n,pending:0,applied:0});
    assert.deepEqual(await upgradePostgresMemoryStorage(migration),{workspaces:n,pending:n,applied:0});
    assert.deepEqual(await upgradePostgresMemoryStorage({...migration,apply:true}),{workspaces:n,pending:n,applied:n});
    assert.deepEqual(await upgradePostgresMemoryStorage(migration),{workspaces:n,pending:0,applied:0});
    await upgradePostgresInterlocutors({...migration,apply:true});
    assert.equal((await client.query("SELECT to_regclass('vu_canonical.ai_dialogue_sessions') AS name")).rows[0].name,null);
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      assert.equal(repo.dialogues,undefined);
      const personal=await repo.personalFor(String(READER)),storage=personal.store.dialogues;
      const scope=personal.key,phone=(await repo.phones('reader'))[0].id;
      const target={characterWorkspaceKey:null,phoneId:phone,version:1};
      const snapshot=await repo.characters.readVersion({role:'author',workspaceKey:null},phone,1);
      const scopeInput={workspaceKey:scope,sessionId:'fixture-dialogue'};
      const authorize=async({workspaceKey})=>workspaceKey===scope;
      let calls=0;
      const engine=createDialogueEngine({enabled:true,repository:storage,authorize,loadSnapshot:async()=>snapshot,
        makeId:()=>scopeInput.sessionId,outputPolicy:async()=>true,
        gateway:{generate:async x=>{calls++;return {profileId:x.profileId,text:'Neutral reply'};}}});
      await engine.create({workspaceKey:scope,target,profileId:'fixture'});
      const request={...scopeInput,requestId:'fixture-request',expectedRevision:0,text:'Neutral message'};
      const raced=await Promise.allSettled([engine.send(request),engine.send({...request,requestId:'fixture-other'})]);
      assert.equal(raced.filter(x=>x.status==='fulfilled').length,1);
      assert.equal(calls,1);
      const current=await storage.load(scope,scopeInput.sessionId);
      assert.equal(current.revision,2);assert.equal(current.turns.length,1);
      const restarted=openPostgresRepository({pool,mediaRoot});
      const fresh=(await restarted.personalFor(String(READER))).store.dialogues;
      assert.deepEqual(await fresh.load(scope,scopeInput.sessionId),current);
      await assert.rejects(fresh.load('f'.repeat(64),scopeInput.sessionId),e=>e.code==='forbidden');
      const foreign=(await repo.personalFor('444444')).store.dialogues;
      await assert.rejects(foreign.load(scope,scopeInput.sessionId),e=>e.code==='forbidden');
      await assert.rejects(fresh.compareAndSwap(scope,scopeInput.sessionId,2,{...current,revision:3}),e=>e.code==='invalid_state');
      const other={...current,sessionId:'fixture-deleted',revision:0,turns:[],attempts:[],pending:null};
      assert.equal(await storage.insert(other),true);
      assert.equal(await storage.remove(scope,other.sessionId,0),true);
      assert.equal(await storage.load(scope,other.sessionId),null);
      assert.equal(await storage.insert(other),false);
      // A pending attempt is durable across repository instances. No automatic replay.
      const hash=createHash('sha256').update('Pending fixture').digest('hex');
      const pending={...current,revision:3,attempts:[...current.attempts,{requestId:'fixture-pending',textHash:hash,status:'pending'}],pending:{requestId:'fixture-pending'}};
      assert.equal(await storage.compareAndSwap(scope,scopeInput.sessionId,2,pending),true);
      assert.deepEqual(await fresh.load(scope,scopeInput.sessionId),pending);
      assert.equal(await fresh.compareAndSwap(scope,scopeInput.sessionId,2,pending),false);
      // Both the pending transcript and content-free tombstone are retained for
      // the following native backup/independent restore parity tests.
    }finally{await pool.end();}
  });
  await t.test('private memory consent, durable source binding and atomic deletion',async()=>{
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      assert.equal(repo.memory,undefined);
      const p=await repo.personalFor(String(READER)),scope=p.key,store=p.store;
      const phone=await store.createPhone('Memory fixture','character');
      const actor={role:'personal-owner',workspaceKey:scope};
      const draft=await store.characters.saveDraft(actor,phone,0,{identity:{name:'Memory fixture'},memory:{rememberPreferences:true}});
      const snapshot=await store.characters.approveDraft(actor,phone,draft.revision);
      const target={characterWorkspaceKey:scope,phoneId:phone,version:snapshot.version};
      let seq=0,seen=[];
      const engine=createDialogueEngine({enabled:true,repository:store.dialogues,authorize:async({workspaceKey})=>workspaceKey===scope,
        loadSnapshot:async()=>snapshot,loadMemory:async b=>store.memory.load(b.workspaceKey,b.sessionId),
        makeId:()=> 'memory-fixture-'+(++seq),outputPolicy:async()=>true,
        gateway:{generate:async x=>{seen.push(JSON.parse(x.messages[1].content));return {profileId:x.profileId,text:'Neutral reply'};}}});
      const s=await engine.create({workspaceKey:scope,target,profileId:'fixture'}),id=s.sessionId;
      const first=await engine.send({workspaceKey:scope,sessionId:id,requestId:'first',expectedRevision:0,text:'I like apples.'});
      const input={id:'fixture-memory',kind:'preference',quote:'like apples',sourceRequestId:'first',pinned:true};
      assert.equal((await store.memory.load(scope,id)).consent,false);
      await assert.rejects(store.memory.confirm(scope,id,0,input),e=>e.code==='consent_required');
      const consent=await store.memory.setConsent(scope,id,0,true);
      assert.equal(consent.state.revision,1);
      const results=await Promise.allSettled([store.memory.confirm(scope,id,1,input),store.memory.confirm(scope,id,1,input)]);
      assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
      assert.equal(results.filter(x=>x.status==='rejected'&&x.reason.code==='conflict').length,1);
      const fresh=(await openPostgresRepository({pool,mediaRoot}).personalFor(String(READER))).store.memory;
      assert.equal((await fresh.load(scope,id)).state.records[0].quote,'like apples');
      await assert.rejects(fresh.load('f'.repeat(64),id),e=>e.code==='forbidden');
      const second=await engine.send({workspaceKey:scope,sessionId:id,requestId:'second',expectedRevision:first.session.revision,text:'Apples?'});
      assert.deepEqual(seen.at(-1).memory,[{kind:'preference',quote:'like apples'}]);
      const forgotten=await fresh.forget(scope,id,2,input.id);
      assert.deepEqual(forgotten.state.records,[]);
      await fresh.confirm(scope,id,3,input);
      const revoked=await fresh.setConsent(scope,id,4,false);
      assert.equal(revoked.consent,false);assert.deepEqual(revoked.state.records,[]);
      await fresh.setConsent(scope,id,5,true);
      await fresh.confirm(scope,id,6,input);
      assert.equal(await store.dialogues.remove(scope,id,second.session.revision),true);
      assert.equal(await fresh.load(scope,id),null);
      await assert.rejects(fresh.setConsent(scope,id,7,true),e=>e.code==='not_found');
      // Keep another confirmed memory for the existing native restore parity test.
      const retained=await engine.create({workspaceKey:scope,target,profileId:'fixture'});
      await engine.send({workspaceKey:scope,sessionId:retained.sessionId,requestId:'first',expectedRevision:0,text:'I like apples.'});
      await fresh.setConsent(scope,retained.sessionId,0,true);
      await fresh.confirm(scope,retained.sessionId,1,input);
    }finally{await pool.end();}
  });
  await t.test('owner lore versions, disclosure and offline storage upgrade',async()=>{
    const spaces=(await client.query('SELECT schema_name FROM vu_registry.workspaces')).rows;
    for(const s of spaces)await client.query('DROP TABLE "'+s.schema_name+'".ai_lore_book');
    const migration={client,confirm:'velour-offline-maintenance'},n=spaces.length;
    await assert.rejects(upgradePostgresLoreStorage({...migration,confirm:'wrong'}),/confirmation/);
    assert.deepEqual(await upgradePostgresLoreStorage(migration),{workspaces:n,pending:n,applied:0});
    assert.deepEqual(await upgradePostgresLoreStorage({...migration,apply:true}),{workspaces:n,pending:n,applied:n});
    assert.deepEqual(await upgradePostgresLoreStorage(migration),{workspaces:n,pending:0,applied:0});
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const p=await repo.personalFor(String(READER)),scope=p.key,store=p.store;
      const actor={role:'personal-owner',workspaceKey:scope};
      const phone=await store.createPhone('Lore fixture','character');
      const draft=await store.characters.saveDraft(actor,phone,0,{identity:{name:'Lore fixture'},lore:{references:['museum']}});
      const snapshot=await store.characters.approveDraft(actor,phone,draft.revision);
      const binding={workspaceKey:scope,sessionId:'lore-fixture',characterWorkspaceKey:scope,phoneId:phone,version:snapshot.version};
      const access={asOf:3,recipientAllowedIds:['museum']};
      const entry={id:'museum',workspaceKey:scope,status:'draft',kind:'canon',title:'Museum',text:'Approved detail.',keywords:['museum'],knownBy:[phone],from:2,until:null,always:true};
      const save=(revision,disclosure,text=entry.text)=>store.lore.change(actor,{expectedRevision:revision,action:'save',entryId:'museum',draft:{entry:{...entry,text},disclosure}});
      const change=(expectedRevision,action)=>store.lore.change(actor,{expectedRevision,action,entryId:'museum'});
      await assert.rejects(store.lore.readBook({role:'author',workspaceKey:null}),e=>e.code==='forbidden');
      await assert.rejects(repo.lore.readBook(actor),e=>e.code==='forbidden');
      await save(0,'closed');await change(1,'approve');
      assert.deepEqual((await store.lore.loadContext(binding,access)).entries,[]);
      await save(2,'admitted');await change(3,'approve');
      assert.equal((await store.lore.loadContext(binding,access)).entries[0].text,'Approved detail.');
      assert.deepEqual((await store.lore.loadContext(binding,{...access,asOf:1})).entries,[]);
      assert.deepEqual((await store.lore.loadContext(binding,{...access,recipientAllowedIds:[]})).entries,[]);
      const raced=await Promise.allSettled([save(4,'admitted','New draft A'),save(4,'admitted','New draft B')]);
      assert.equal(raced.filter(x=>x.status==='fulfilled').length,1);
      assert.equal((await store.lore.loadContext(binding,access)).entries[0].text,'Approved detail.');
      const fresh=(await openPostgresRepository({pool,mediaRoot}).personalFor(String(READER))).store.lore;
      assert.equal((await fresh.readBook(actor)).records[0].versions.length,2);
      await change(5,'revoke');
      assert.deepEqual((await fresh.loadContext(binding,access)).entries,[]);
      await assert.rejects(fresh.loadContext({...binding,workspaceKey:'f'.repeat(64)},access),e=>e.code==='binding_mismatch');
      await change(6,'approve');
      assert.equal((await fresh.readBook(actor)).records[0].versions.length,3);
      // Retain neutral book and approved versions for native backup parity.
    }finally{await pool.end();}
  });
  await t.test('shared provider budget serializes independent workspace reservations and retains all spend',async()=>{
    // Synthetic registered workspaces, independent pools/connections. The next
    // existing offline migration test resets these disposable budget tables.
    const poolA=new pg.Pool({max:2,connectionTimeoutMillis:5000});
    const poolB=new pg.Pool({max:2,connectionTimeoutMillis:5000});
    try{
      const a=openPostgresRepository({pool:poolA,mediaRoot});
      const b=openPostgresRepository({pool:poolB,mediaRoot});
      const spaces=await a.registeredPersonalWorkspaces();
      assert.ok(spaces.length>=2);
      const [x,y]=spaces;
      const global=a.sharedAiBudget({limitMicros:100}),other=b.sharedAiBudget({limitMicros:100});
      assert.deepEqual(await global.status(),{currency:'USD',spentMicros:0,heldMicros:0,usedMicros:0,outstanding:0,requests:0,limitMicros:100});
      const localA=global.forWorkspace({workspaceKey:x.key,limitMicros:80});
      const localB=other.forWorkspace({workspaceKey:y.key,limitMicros:70});
      const argsA={scopeId:x.key,requestId:'shared-fixture-a',profileId:'fixture',ceilingMicros:60};
      const argsB={scopeId:y.key,requestId:'shared-fixture-b',profileId:'fixture',ceilingMicros:60};
      const results=await Promise.all([localA.reserve(argsA),localB.reserve(argsB)]);
      assert.equal(results.filter(Boolean).length,1);
      const [winner,won,loser,lost]=results[0]?[localA,argsA,localB,argsB]:[localB,argsB,localA,argsA];
      assert.equal((await other.status()).outstanding,1);
      assert.equal((await other.status()).heldMicros,60);
      await assert.rejects(loser.settle({...won,outcome:'released'}),e=>e.code==='accounting_unavailable');
      assert.equal(await loser.reserve({...lost,ceilingMicros:1}),false,'single unresolved hold across all scopes');
      const settled={scopeId:won.scopeId,requestId:won.requestId,profileId:won.profileId,outcome:'completed',actualMicros:45,inputTokens:10,outputTokens:4};
      assert.equal(await winner.settle(settled),true);
      assert.equal(await winner.settle(settled),true);
      assert.equal(await winner.reserve(won),false,'completed request cannot replay');
      assert.equal((await winner.status()).spentMicros,45);
      assert.equal((await loser.status()).spentMicros,0);
      assert.equal((await global.status()).spentMicros,45);
      assert.equal(await loser.reserve({...lost,ceilingMicros:56}),false,'global limit');
      assert.equal(await winner.reserve({...won,requestId:'shared-local-limit',ceilingMicros:36}),false,'local limit');
      // A new repository instance does not forget earlier/disabled scope spend.
      const fresh=openPostgresRepository({pool:poolB,mediaRoot}).sharedAiBudget({limitMicros:100});
      const retry=fresh.forWorkspace({workspaceKey:lost.scopeId,limitMicros:55});
      assert.equal((await fresh.status()).spentMicros,45);
      assert.equal(await retry.reserve({...lost,ceilingMicros:55}),true);
      assert.equal(await retry.settle({...lost,outcome:'uncertain'}),true);
      assert.equal((await global.status()).heldMicros,55);
      assert.equal((await global.status()).outstanding,1);
      assert.equal((await global.status()).usedMicros,100);
      assert.equal(await winner.reserve({...won,requestId:'shared-blocked',ceilingMicros:0}),false);
      assert.equal(await retry.settle({...lost,outcome:'released'}),false,'uncertain requires offline evidence');
      assert.throws(()=>global.forWorkspace({workspaceKey:x.key,limitMicros:101}),e=>e.code==='accounting_unavailable');
      await assert.rejects(global.forWorkspace({workspaceKey:'f'.repeat(64),limitMicros:1}).status(),/Workspace registry mismatch/);
    }finally{await poolA.end();await poolB.end();}
  });
  await t.test('durable provider budget holds through restart and offline reconciliation',async()=>{
    const spaces=(await client.query('SELECT schema_name FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL')).rows;
    for(const s of spaces){await client.query('DROP TABLE "'+s.schema_name+'".ai_budget_cache_usage');await client.query('DROP TABLE "'+s.schema_name+'".ai_budget_requests');}
    const migration={client,confirm:'velour-offline-maintenance'},n=spaces.length;
    await assert.rejects(upgradePostgresAIBudget({...migration,confirm:'wrong'}),/confirmation/);
    assert.deepEqual(await upgradePostgresAIBudget(migration),{workspaces:n,pending:n,applied:0});
    assert.deepEqual(await upgradePostgresAIBudget({...migration,apply:true}),{workspaces:n,pending:n,applied:n});
    assert.deepEqual(await upgradePostgresAIBudget(migration),{workspaces:n,pending:0,applied:0});
    await assert.rejects(upgradePostgresAICache({...migration,confirm:'wrong'}),/confirmation/);
    assert.deepEqual(await upgradePostgresAICache(migration),{workspaces:n,pending:n,applied:0});
    const pending=await inspectPilotReadiness({client,authorId:String(READER)});
    assert.equal(pending.schemaState,'cache_migration_pending');
    assert.equal(pending.cachePending,n);assert.equal(pending.liveReady,false);
    const absent=await inspectPilotReadiness({client,authorId:'987654321012345'});
    assert.equal(absent.ownerWorkspace,false);assert.equal(absent.accounting,null);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL')).rows[0].n,n);

    assert.deepEqual(await upgradePostgresAICache({...migration,apply:true}),{workspaces:n,pending:n,applied:n});
    assert.deepEqual(await upgradePostgresAICache(migration),{workspaces:n,pending:0,applied:0});
    const current=await inspectPilotReadiness({client,authorId:String(READER),targetPhoneId:9007199254740991});
    assert.equal(current.schemaState,'current_layout');
    assert.equal(current.ownerWorkspace,true);
    assert.equal(current.character.selection,'unavailable');
    assert.equal(current.accounting.outstanding,0);
    assert.equal(current.liveReady,false);
    assert.equal(current.cachePending,0);
    assert.ok(!JSON.stringify(current).includes(String(READER)));
    if(n>1){
      await client.query('DROP TABLE "'+spaces[0].schema_name+'".ai_budget_cache_usage');
      await assert.rejects(inspectPilotReadiness({client,authorId:String(READER)}),/Mixed cache migration state/);
      // Restore fixture layout using the same reviewed additive DDL below.
      for(const row of spaces.slice(1))await client.query('DROP TABLE "'+row.schema_name+'".ai_budget_cache_usage');
      await upgradePostgresAICache({...migration,apply:true});
    }

    assert.equal((await client.query("SELECT to_regclass('vu_canonical.ai_budget_requests') AS name")).rows[0].name,null);
    let pool=new pg.Pool({max:4,connectionTimeoutMillis:5000}),scope,uncertainId;
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      assert.equal(repo.aiBudget,undefined);
      const p=await repo.personalFor(String(READER));scope=p.key;
      const budget=p.store.aiBudget({currency:'USD',limitMicros:100});
      const args={scopeId:scope,profileId:'fixture',ceilingMicros:60};
      const race=await Promise.all([budget.reserve({...args,requestId:'budget-a'}),budget.reserve({...args,requestId:'budget-b'})]);
      assert.equal(race.filter(Boolean).length,1);
      const first=race[0]?'budget-a':'budget-b';
      assert.equal((await budget.status()).heldMicros,60);
      await assert.rejects(budget.reserve({...args,scopeId:'f'.repeat(64),requestId:'foreign'}),e=>e.code==='accounting_unavailable');
      await assert.rejects(p.store.aiBudget({currency:'EUR',limitMicros:100}).status(),e=>e.code==='accounting_unavailable');
      const settled={scopeId:scope,profileId:'fixture',requestId:first,outcome:'completed',actualMicros:25,inputTokens:10,outputTokens:4};
      assert.equal(await budget.settle(settled),true);
      assert.equal(await budget.settle(settled),true);
      assert.equal(await budget.settle({...settled,actualMicros:26}),false);
      assert.equal(await budget.reserve({...args,requestId:first}),false);
      assert.equal(await budget.reserve({...args,requestId:'over-limit',ceilingMicros:76}),false);
      assert.equal(await budget.reserve({...args,requestId:'released',ceilingMicros:75}),true);
      assert.equal(await budget.settle({scopeId:scope,profileId:'fixture',requestId:'released',outcome:'released'}),true);
      assert.equal(await budget.reserve({...args,requestId:'released'}),false);
      uncertainId='budget-uncertain';
      assert.equal(await budget.reserve({...args,requestId:uncertainId}),true);
      assert.equal(await budget.settle({scopeId:scope,profileId:'fixture',requestId:uncertainId,outcome:'uncertain'}),true);
      assert.equal(await budget.settle({...settled,requestId:uncertainId}),false);
      await pool.end();pool=null;
      pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
      const fresh=(await openPostgresRepository({pool,mediaRoot}).personalFor(String(READER))).store.aiBudget({currency:'USD',limitMicros:100});
      assert.equal((await fresh.status()).heldMicros,60);
      assert.equal((await fresh.status()).spentMicros,25);
      assert.equal(await fresh.reserve({...args,requestId:'blocked-after-restart',ceilingMicros:1}),false);
      await pool.end();pool=null;
      // pool.end() closes client sockets; PostgreSQL may still be removing
      // their backend entries. Wait only in the disposable test, never
      // relax the production offline guard or terminate a connection.
      let remaining=1;
      for(let i=0;i<80;i++){
        remaining=(await client.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' LIMIT 1")).rowCount;
        if(!remaining)break;
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      assert.equal(remaining,0,'Fixture pool backends did not exit');
      const evidence={client,confirm:'velour-offline-maintenance',workspaceKey:scope,requestId:uncertainId,profileId:'fixture',currency:'USD',actualMicros:80,evidenceSha:'a'.repeat(64)};
      await assert.rejects(reconcilePostgresAIRequest({...evidence,confirm:'wrong'}),/confirmation/);
      assert.deepEqual(await reconcilePostgresAIRequest(evidence),{reconciled:true,replayed:false});
      assert.deepEqual(await reconcilePostgresAIRequest(evidence),{reconciled:true,replayed:true});
      await assert.rejects(reconcilePostgresAIRequest({...evidence,actualMicros:0}),/conflicting/);
      pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
      const repaired=(await openPostgresRepository({pool,mediaRoot}).personalFor(String(READER))).store.aiBudget({currency:'USD',limitMicros:100});
      assert.equal((await repaired.status()).spentMicros,105);
      assert.equal((await repaired.status()).heldMicros,0);
      assert.equal(await repaired.reserve({...args,requestId:'cap-exceeded',ceilingMicros:0}),false);
      const raised=(await openPostgresRepository({pool,mediaRoot}).personalFor(String(READER))).store.aiBudget({currency:'USD',limitMicros:200});
      assert.equal(await raised.reserve({...args,requestId:'crash-pending'}),true);
      // Leave pending state in native backup; a restart must not release it.
      await pool.end();pool=null;
      pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
      const afterCrash=(await openPostgresRepository({pool,mediaRoot}).personalFor(String(READER))).store.aiBudget({currency:'USD',limitMicros:200});
      assert.equal((await afterCrash.status()).heldMicros,60);
      assert.equal(await afterCrash.reserve({...args,requestId:'no-auto-refund',ceilingMicros:1}),false);
    }finally{if(pool)await pool.end();}
  });
  await t.test('durable cache counters and estimates survive restart without changing budget',async()=>{
    let pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const p=await openPostgresRepository({pool,mediaRoot}).personalFor('333333'),scope=p.key;
      const budget=p.store.aiBudget({currency:'USD',limitMicros:10000});
      const profileId='wavespeed-gpt6-luna-v1';
      const reserve={scopeId:scope,profileId,requestId:'cache-warm-fixture',ceilingMicros:2000};
      assert.equal(await budget.reserve(reserve),true);
      const settle={scopeId:scope,profileId,requestId:reserve.requestId,outcome:'completed',actualMicros:1800,inputTokens:5000,outputTokens:300,
        cache:{readTokens:4000,writeTokens:0,estimatedMicros:290}};
      assert.equal(await budget.settle(settle),true);
      assert.equal(await budget.settle(settle),true);
      assert.equal(await budget.settle({...settle,cache:{readTokens:0,writeTokens:0,estimatedMicros:650}}),false);
      const unknown={...reserve,requestId:'cache-unknown-fixture',ceilingMicros:2000};
      assert.equal(await budget.reserve(unknown),true);
      assert.equal(await budget.settle({...settle,requestId:unknown.requestId,cache:{readTokens:null,writeTokens:null,estimatedMicros:null}}),true);
      assert.equal((await budget.status()).spentMicros,3600);
      assert.deepEqual(await budget.cacheStatus(),{requests:2,inputTokens:10000,knownReadRequests:1,knownReadInputTokens:5000,readTokens:4000,knownWriteRequests:1,writeTokens:0,estimatedRequests:1,estimatedMicros:290});
      await pool.end();pool=null;
      pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
      const fresh=(await openPostgresRepository({pool,mediaRoot}).personalFor('333333')).store.aiBudget({currency:'USD',limitMicros:10000});
      assert.equal((await fresh.cacheStatus()).readTokens,4000);
      assert.equal((await fresh.cacheStatus()).estimatedRequests,1);
      assert.equal((await fresh.status()).spentMicros,3600);
      // Retain numeric telemetry for native backup parity. No prompt text.
    }finally{if(pool)await pool.end();}
  });
  await t.test('offline interlocutor migration, real private repository and native restore fixture',async()=>{
    const spaces=(await client.query('SELECT schema_name FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL ORDER BY schema_name')).rows;
    const migration={client,confirm:'velour-offline-maintenance'},n=spaces.length,first='"'+spaces[0].schema_name+'"';
    await assert.rejects(upgradePostgresInterlocutors({...migration,confirm:'wrong'}),/confirmation/);
    await client.query('DROP TABLE '+first+'.ai_interlocutor_grants');
    await assert.rejects(upgradePostgresInterlocutors(migration),/Partial or canonical/);
    await client.query('DROP TABLE '+first+'.ai_interlocutor_relationships');
    await client.query('DROP TABLE '+first+'.ai_interlocutor_profiles');
    if(n>1)await assert.rejects(upgradePostgresInterlocutors(migration),/Mixed interlocutor/);
    for(const s of spaces.slice(1))await dropInterlocutors(s.schema_name);
    assert.deepEqual(await upgradePostgresInterlocutors(migration),{workspaces:n,pending:n,applied:0});
    const pending=await inspectPilotReadiness({client,authorId:String(READER)});
    assert.equal(pending.schemaState,'interlocutor_migration_pending');
    assert.equal(pending.interlocutorPending,n);
    assert.equal(pending.liveReady,false);
    // Previous cache migration remains operable before profile migration.
    assert.deepEqual(await upgradePostgresAICache(migration),{workspaces:n,pending:0,applied:0});
    assert.deepEqual(await upgradePostgresInterlocutors({...migration,apply:true}),{workspaces:n,pending:n,applied:n});
    assert.deepEqual(await upgradePostgresInterlocutors(migration),{workspaces:n,pending:0,applied:0});
    assert.equal((await client.query("SELECT to_regclass('vu_canonical.ai_interlocutor_profiles') AS name")).rows[0].name,null);
    let pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const root=openPostgresRepository({pool,mediaRoot});
      assert.equal(root.interlocutors,undefined);
      const p=await root.personalFor(String(READER)),scope=p.key,store=p.store,actor={role:'personal-owner',workspaceKey:scope};
      const phoneId=await store.createPhone('Neutral interlocutor fixture','character');
      await store.characters.saveDraft(actor,phoneId,0,{identity:{name:'Synthetic fixture',adultStatus:'adult'}});
      const approved=await store.characters.approveDraft(actor,phoneId,1);
      const version=approved.version;
      const base={workspaceKey:scope,characterWorkspaceKey:scope,phoneId,version,profileId:'fixture',revision:0,turns:[],attempts:[],pending:null};
      const sessionId='interlocutor-backup-fixture',personaId='interlocutor-backup-persona';
      assert.equal(await store.dialogues.insert({...base,sessionId}),true);
      const profile={personaId,expectedRevision:0,definition:{mode:'self',displayName:'Synthetic alias',interests:'Music'}};
      const writes=await Promise.allSettled([store.interlocutors.saveProfile(actor,profile),store.interlocutors.saveProfile(actor,profile)]);
      assert.equal(writes.filter(x=>x.status==='fulfilled').length,1);
      assert.equal(writes.filter(x=>x.status==='rejected'&&x.reason.code==='conflict').length,1);
      await store.interlocutors.saveRelationship(actor,{personaId,phoneId,version,expectedRevision:0,definition:{relationship:'Acquaintances'}});
      const grant={sessionId,personaId,expectedRevision:0,enabled:true,profileFields:['displayName'],relationshipFields:['relationship']};
      await store.interlocutors.setGrant(actor,grant);
      const context=await store.interlocutors.loadContext(actor,sessionId);
      assert.equal(context.profile.definition.displayName,'Synthetic alias');
      assert.deepEqual(context.grant.profileFields,['displayName']);
      await assert.rejects(store.interlocutors.listProfiles({...actor,workspaceKey:'f'.repeat(64)}),e=>e.code==='forbidden');
      const deletedSession='interlocutor-deletion-fixture';
      assert.equal(await store.dialogues.insert({...base,sessionId:deletedSession}),true);
      await store.interlocutors.setGrant(actor,{...grant,sessionId:deletedSession});
      assert.equal(await store.dialogues.remove(scope,deletedSession,0),true);
      await assert.rejects(store.interlocutors.loadContext(actor,deletedSession),e=>e.code==='not_found');
      const schema='"vu_p_'+scope.slice(0,52)+'"';
      assert.equal((await client.query('SELECT count(*)::int AS n FROM '+schema+'.ai_interlocutor_grants WHERE session_id=$1',[deletedSession])).rows[0].n,0);
      await pool.end();pool=null;
      pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
      const fresh=(await openPostgresRepository({pool,mediaRoot}).personalFor(String(READER))).store.interlocutors;
      assert.deepEqual(await fresh.loadContext(actor,sessionId),context);
      // Keep synthetic live grant and a tombstone for native backup/restore parity.
      await fresh.saveProfile(actor,{...profile,personaId:'interlocutor-deleted-persona'});
      await fresh.deleteProfile(actor,{personaId:'interlocutor-deleted-persona',expectedRevision:1});
    }finally{if(pool)await pool.end();}
  });
  await t.test('owner private AI HTTP pilot with synthetic metered gateway',async()=>{
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    let server,origin;
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const p=await repo.personalFor('111111'),scope=p.key,store=p.store,actor={role:'personal-owner',workspaceKey:scope};
      const phoneId=await store.createPhone('AI fixture','character');
      const draft=await store.characters.saveDraft(actor,phoneId,0,{identity:{name:'AI fixture'},memory:{rememberPreferences:true},lore:{references:['pilot-open','pilot-closed','pilot-future']}});
      await store.characters.approveDraft(actor,phoneId,draft.revision);
      let book=await store.lore.readBook(actor);
      for(const [id,disclosure,from] of [['pilot-open','admitted',0],['pilot-closed','closed',0],['pilot-future','admitted',20]]){
        const entry={id,workspaceKey:scope,status:'draft',kind:'canon',title:'Fixture museum',text:id==='pilot-open'?'Open fixture fact.':id==='pilot-closed'?'CLOSED-FIXTURE':'FUTURE-FIXTURE',keywords:['museum'],knownBy:[phoneId],from,until:null,always:true};
        book=await store.lore.change(actor,{expectedRevision:book.revision,action:'save',entryId:id,draft:{entry,disclosure}});
        book=await store.lore.change(actor,{expectedRevision:book.revision,action:'approve',entryId:id});
      }
      let calls=0,reservations=0,settlements=0,contexts=[],admitted=true;
      const durable=store.aiBudget({currency:'USD',limitMicros:100});
      const gateway=createModelGateway({enabled:true,authorize:async({scopeId})=>scopeId===scope,
        budget:{reserve:async args=>{reservations++;return durable.reserve(args);},settle:async args=>{settlements++;return durable.settle(args);}},
        profiles:[{id:'pilot',model:'fixture',contextTokens:10000,outputTokens:20,inputMicrosPerMillion:1,outputMicrosPerMillion:1,
          countInput:async()=>1000,stream:async function*(args){
            calls++;contexts.push(JSON.parse(args.messages[1].content));
            yield {type:'delta',text:'Neutral reply.'};yield {type:'usage',inputTokens:1000,outputTokens:4};
          }}]});
      const runtime={profileId:'pilot',gateway,target:{phoneId,version:1},loreAccess:async()=>({asOf:3,recipientAllowedIds:['pilot-open','pilot-closed','pilot-future']}),admit:async()=>admitted,inputPolicy:async({text})=>text!=='Rejected fixture',outputPolicy:async()=>true};
      const roleFor=id=>id==='111111'?'author':id==='222222'?'reader':null;
      async function start(privateAI){
        server=createApp({store:repo,botId:'12345678',roleFor,origin:()=>origin,privateAI,studioMode:'personal',interlocutorMode:'owner',verifyData:id=>roleFor(id)?id:null});
        server.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port;
      }
      async function stop(){server.closeAllConnections();await new Promise(r=>server.close(r));server=null;}
      const request=(path,cookie,value,foreignOrigin=false)=>fetch(origin+path,{method:value===undefined?'GET':'POST',
        headers:{...(cookie?{Cookie:cookie}:{}),...(value===undefined?{}:{Origin:foreignOrigin?'https://invalid.example':origin,'Content-Type':'application/json'})},
        body:value===undefined?undefined:JSON.stringify(value)});
      const login=async id=>{const r=await request('/api/session',null,{initData:id});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
      const root='/api/personal/ai/sessions';
      await start(null);
      let owner=await login('111111');assert.equal((await request(root,owner)).status,404);
      assert.equal(Object.hasOwn(await (await request('/api/me',owner)).json(),'privateAI'),false);
      await stop();await start(runtime);
      owner=await login('111111');const reader=await login('222222');
      assert.equal((await request(root)).status,401);
      assert.equal((await request(root,reader)).status,404);
      assert.equal((await request(root,reader,{phoneId})).status,404);
      assert.equal((await request(root,owner,{phoneId},true)).status,403);
      assert.equal((await request(root,owner,{phoneId,profileId:'other'})).status,400);
      assert.equal((await request(root,owner,{phoneId:999999})).status,404);
      const created=await request(root,owner,{phoneId});assert.equal(created.status,201);
      const {session}=await created.json(),path=root+'/'+session.sessionId;
      assert.equal(session.version,1);assert.equal(session.revision,0);
      assert.equal(Object.hasOwn(session,'workspaceKey'),false);
      const list=await (await request(root,owner)).json();assert.ok(list.items.some(x=>x.sessionId===session.sessionId));
      assert.deepEqual(list.pilot,{phoneId,version:1,available:true,provider:'WaveSpeed'});
      assert.equal((await request(path,reader)).status,404);
      const identities='/api/personal/interlocutors';
      const profileResponse=await request(identities,owner,{definition:{mode:'self',displayName:'Synthetic alias',description:'UNSHARED-FIXTURE'}});
      assert.equal(profileResponse.status,201);
      const {profile}=await profileResponse.json(),relationshipPath=identities+'/'+profile.personaId+'/relationships/'+phoneId+'/1';
      assert.equal((await request(relationshipPath,owner,{expectedRevision:0,definition:{relationship:'Acquaintances',sharedHistory:'UNSHARED-RELATIONSHIP'}})).status,200);
      const grantPath=identities+'/sessions/'+session.sessionId+'/grant';
      const selection={enabled:true,personaId:profile.personaId,expectedRevision:0,expectedProfileRevision:1,expectedRelationshipRevision:1,profileFields:['displayName'],relationshipFields:['relationship']};
      assert.equal((await request(grantPath,reader,selection)).status,404);
      assert.equal((await request(grantPath,owner,selection)).status,200);
      const send={requestId:'first',expectedRevision:0,text:'I like apples.',consent:true,expectedInterlocutorRevision:1};
      const {expectedInterlocutorRevision:unusedRevision,...missingConsentRevision}=send;
      assert.equal((await request(path+'/send',owner,missingConsentRevision)).status,409);
      assert.equal((await request(path+'/send',owner,{...send,expectedInterlocutorRevision:0})).status,409);
      assert.equal((await request(path+'/send',owner,{...send,consent:false})).status,403);
      assert.equal((await request(path+'/send',owner,{...send,text:'Rejected fixture'})).status,403);
      admitted=false;assert.equal((await request(path+'/send',owner,send)).status,404);admitted=true;
      assert.equal(calls,0);
      const first=await request(path+'/send',owner,send);assert.equal(first.status,200);
      const reply=await first.json();assert.equal(reply.turn.assistant,'Neutral reply.');
      const replay=await request(path+'/send',owner,send);assert.equal(replay.status,200);assert.equal((await replay.json()).replayed,true);
      assert.equal(calls,1);assert.equal(reservations,1);assert.equal(settlements,1);
      assert.deepEqual(contexts.at(-1).knowledge,[{kind:'canon',title:'Fixture museum',text:'Open fixture fact.'}]);
      assert.deepEqual(contexts.at(-1).interlocutor,{mode:'self',profile:{displayName:'Synthetic alias'},relationship:{relationship:'Acquaintances'}});
      assert.ok(!JSON.stringify(contexts).includes('UNSHARED-FIXTURE')&&!JSON.stringify(contexts).includes('UNSHARED-RELATIONSHIP'));
      assert.ok(!JSON.stringify(contexts).includes('CLOSED-FIXTURE')&&!JSON.stringify(contexts).includes('FUTURE-FIXTURE'));
      book=await store.lore.change(actor,{expectedRevision:book.revision,action:'revoke',entryId:'pilot-open'});
      const memory=await (await request(path+'/memory',owner)).json();assert.equal(memory.memory.consent,false);
      assert.equal((await request(path+'/memory/consent',owner,{expectedRevision:0,consent:true})).status,200);
      const input={id:'fixture-memory',kind:'preference',quote:'like apples',sourceRequestId:'first',pinned:true};
      assert.equal((await request(path+'/memory/confirm',owner,{expectedRevision:1,input})).status,200);
      assert.equal((await request(grantPath,owner,{enabled:false,expectedRevision:1})).status,200);
      const second=await request(path+'/send',owner,{requestId:'second',expectedRevision:2,text:'Apples?',consent:true,expectedInterlocutorRevision:2});
      assert.equal(second.status,200);assert.deepEqual(contexts.at(-1).memory,[{kind:'preference',quote:'like apples'}]);
      assert.equal(contexts.at(-1).knowledge,undefined);
      assert.equal(contexts.at(-1).interlocutor,undefined);
      assert.equal((await request(path+'/memory/consent',owner,{expectedRevision:2,consent:false})).status,200);
      assert.deepEqual((await (await request(path+'/memory',owner)).json()).memory.records,[]);
      assert.equal((await request(path+'/delete',owner,{expectedRevision:4})).status,200);
      assert.equal((await request(path,owner)).status,404);
      assert.equal((await request(path+'/memory',owner)).status,404);
      assert.equal(calls,2);
      assert.equal((await durable.status()).requests,2);assert.equal((await durable.status()).spentMicros,2);assert.equal((await durable.status()).heldMicros,0);
    }finally{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await pool.end();}
  });
  await t.test('canonical AI policy offline migration, guarded CAS and durable revision history',async()=>{
    assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_canonical.ai_access_policy_versions')).rows[0].n,0);
    await client.query('DROP TABLE vu_canonical.ai_access_policy_versions');
    const opts={client,confirm:'velour-offline-maintenance'};
    assert.deepEqual(await upgradePostgresAIAccessPolicy(opts),{pending:1,applied:0});
    assert.deepEqual(await upgradePostgresAIAccessPolicy({...opts,apply:true}),{pending:1,applied:1});
    assert.deepEqual(await upgradePostgresAIAccessPolicy(opts),{pending:0,applied:0});
    assert.equal((await client.query("SELECT count(*)::int AS n FROM pg_tables WHERE tablename='ai_access_policy_versions'")).rows[0].n,1);
    const poolA=new pg.Pool({max:2,connectionTimeoutMillis:5000}),poolB=new pg.Pool({max:2,connectionTimeoutMillis:5000});
    try{
      const a=openPostgresRepository({pool:poolA,mediaRoot});
      const b=openPostgresRepository({pool:poolB,mediaRoot});
      const one=a.aiAccessPolicy({authorize:()=>true}),two=b.aiAccessPolicy({authorize:()=>true});
      assert.equal((await one.current()).revision,0);
      const policy={users:[{workspaceKey:space.key,enabled:true,mode:'paid',limitMicros:800}],
        grants:[{workspaceKey:space.key,target:{kind:'canonical',workspaceKey:null,phoneId:1,version:1,definitionSha256:'c'.repeat(64)},profileId:'fixture',enabled:true}],
        tariffs:[{profileId:'fixture',enabled:true,priceVL:3}]};
      const race=await Promise.allSettled([one.replace({expectedRevision:0,policy}),two.replace({expectedRevision:0,policy})]);
      assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
      const rejected=race.find(x=>x.status==='rejected');assert.match(rejected.reason.message,/ai_policy_conflict/);
      assert.equal((await two.current()).revision,1);
      assert.equal((await two.current()).policy.tariffs[0].priceVL,3);
      await assert.rejects(a.aiAccessPolicy({authorize:()=>false}).replace({expectedRevision:1,policy}),/ai_policy_forbidden/);
      assert.equal((await one.replace({expectedRevision:1,policy:{...policy,grants:[]}})).revision,2);
      assert.equal((await two.current()).policy.grants.length,0);
    }finally{await poolA.end();await poolB.end();}
    assert.equal((await client.query('SELECT count(*)::int AS n FROM vu_canonical.ai_access_policy_versions')).rows[0].n,2);
    // Generic exact native backup and independent re-export below include all
    // policy revisions; leave the journal intact for those checks.
  });
  await t.test('shared AI target catalog: real PG scoped approvals and revocation',async()=>{
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const a=await repo.personalFor('111111'),b=await repo.personalFor('222222');
      const owner={role:'author',workspaceKey:null},actor={role:'personal-owner',workspaceKey:a.key};
      const make=name=>({identity:{name,adultStatus:'adult'},lore:{background:'Synthetic private fixture'}});
      const common=await repo.createPhone('Shared AI fixture');
      await repo.characters.saveDraft(owner,common,0,make('Shared approved fixture'));
      const shared=await repo.characters.approveDraft(owner,common,1);
      const own=await a.store.createPhone('Own AI fixture','character');
      await a.store.characters.saveDraft(actor,own,0,make('Own approved fixture'));
      const ownVersion=await a.store.characters.approveDraft(actor,own,1);
      const target=(kind,version)=>({kind,workspaceKey:version.workspaceKey,phoneId:version.phoneId,version:version.version,definitionSha256:createHash('sha256').update(JSON.stringify(version.definition)).digest('hex')});
      const grant=(workspaceKey,t)=>({workspaceKey,target:t,profileId:'fixture',enabled:true});
      const sharedTarget=target('canonical',shared),ownTarget=target('personal',ownVersion);
      const policy={users:[{workspaceKey:a.key,enabled:true,mode:'paid',limitMicros:800},{workspaceKey:b.key,enabled:true,mode:'free',limitMicros:100}],
        grants:[grant(a.key,sharedTarget),grant(b.key,sharedTarget),grant(a.key,ownTarget)],tariffs:[{profileId:'fixture',enabled:true,priceVL:3}]};
      const control=repo.aiAccessPolicy({authorize:()=>true});
      const selection=x=>Object.fromEntries(['kind','phoneId','version','definitionSha256','profileId','policyRevision'].map(k=>[k,x[k]]));
      const first=repo.aiTargetAccess({userId:'111111',guard:id=>id==='111111'}),second=repo.aiTargetAccess({userId:'222222',guard:id=>id==='222222'});
      assert.deepEqual(await first.catalog(),[]);
      const initial=await control.current();
      const p=await control.replace({expectedRevision:initial.revision,policy});
      const aItems=await first.catalog(),bItems=await second.catalog();
      assert.equal(aItems.length,2);assert.equal(bItems.length,1);assert.equal(bItems[0].priceVL,0);
      const privateItem=aItems.find(x=>x.kind==='personal');
      assert.equal((await first.resolve(selection(privateItem))).target.characterWorkspaceKey,a.key);
      await assert.rejects(second.resolve(selection(privateItem)),/ai_target_forbidden/);
      const sharedItem=bItems[0];
      assert.equal((await second.resolve(selection(sharedItem))).target.characterWorkspaceKey,null);
      // The new service uses the same durable session and memory repositories.
      const chatsA=repo.aiSessions({userId:'111111',guard:id=>id==='111111'});
      const chatsB=repo.aiSessions({userId:'222222',guard:id=>id==='222222'});
      const chat1=await chatsA.create(selection(privateItem)),chat2=await chatsA.create(selection(privateItem));
      const chat3=await chatsB.create(selection(sharedItem));
      const turn=(chat,item)=>({sessionId:chat.sessionId,expectedRevision:0,requestId:'fixture-turn',
        text:'Neutral synthetic greeting',policyRevision:item.policyRevision,definitionSha256:item.definitionSha256,providerConsent:true});
      const preparedA=await chatsA.prepareTurn(turn(chat1,privateItem));
      const preparedB=await chatsB.prepareTurn(turn(chat3,sharedItem));
      assert.equal(preparedA.binding.workspaceKey,a.key);assert.equal(preparedA.binding.characterWorkspaceKey,a.key);
      assert.equal(preparedB.binding.workspaceKey,b.key);assert.equal(preparedB.binding.characterWorkspaceKey,null);
      assert.equal(preparedA.priceVL,3);assert.equal(preparedB.priceVL,0);
      assert.equal(preparedA.dispatchAllowed,false);assert.equal(preparedB.requiresReservation,true);
      // Existing synthetic crash-pending ledger must block a different
      // user's shared reservation. Keep it intact for backup/restore proof.
      const quoteContract=createVLQuoteContract({signingKey:Buffer.alloc(32,9),now:()=>1800000000});
      const offerFor=({binding,grant,tariff})=>quoteContract.issue({binding,grant,tariff});
      const budgetBefore=await repo.sharedAiBudget({limitMicros:10000}).status();
      assert.ok(budgetBefore.outstanding>0);
      const opts={quoteContract,globalLimitMicros:10000,ceilingMicros:1};
      const admitA=repo.aiTurnAdmission({...opts,userId:'111111',guard:id=>id==='111111'});
      const admitB=repo.aiTurnAdmission({...opts,userId:'222222',guard:id=>id==='222222'});
      await assert.rejects(admitA.reserve({turn:turn(chat1,privateItem),offer:offerFor(preparedA)}),e=>e.code==='wallet_unavailable');
      await assert.rejects(admitB.reserve({turn:turn(chat3,sharedItem),offer:offerFor(preparedB)}),e=>e.code==='budget_unavailable');
      assert.deepEqual(await repo.sharedAiBudget({limitMicros:10000}).status(),budgetBefore);
      assert.equal((await chatsB.read(chat3.sessionId)).revision,0);

      assert.equal((await chatsA.read(chat1.sessionId)).revision,0);
      await assert.rejects(chatsB.prepareTurn(turn(chat1,privateItem)),e=>e.code==='not_found');

      // A one-connection pool must be sufficient: in-transaction auth checks
      // must not acquire another connection from the same pool.
      const oneConnection=new pg.Pool({max:1,connectionTimeoutMillis:1500});
      const sessionDigest='9'.repeat(64),at=1800000000;
      try{
        const boundRepo=openPostgresRepository({pool:oneConnection,mediaRoot});
        await boundRepo.createSession(sessionDigest,'111111',at+60,at);
        const bound=boundRepo.aiSessionsForSession({userId:'111111',sessionDigest,now:()=>at,roleAllowed:id=>id==='111111'});
        assert.equal((await bound.catalog()).length,2);
        const extra=await bound.create(selection(privateItem));
        assert.equal((await bound.read(extra.sessionId)).kind,'personal');
        assert.equal((await bound.prepareTurn(turn(extra,privateItem))).binding.sessionId,extra.sessionId);

        await bound.remove({sessionId:extra.sessionId,expectedRevision:0});
        const foreign=boundRepo.aiSessionsForSession({userId:'222222',sessionDigest,now:()=>at,roleAllowed:()=>true});
        await assert.rejects(foreign.list(),e=>e.code==='forbidden');
        await boundRepo.revoke(sessionDigest);
        await assert.rejects(bound.list(),e=>e.code==='forbidden');
        await assert.rejects(bound.prepareTurn(turn(chat1,privateItem)),e=>e.code==='forbidden');
      }finally{await oneConnection.end();}

      assert.notEqual(chat1.sessionId,chat2.sessionId);
      assert.equal(chat1.kind,'personal');assert.equal(chat3.kind,'canonical');
      assert.equal(Object.hasOwn(chatsA,'send'),false);
      assert.ok((await chatsA.list()).some(s=>s.sessionId===chat1.sessionId));
      assert.ok(!(await chatsB.list()).some(s=>s.sessionId===chat1.sessionId));
      await assert.rejects(chatsB.read(chat1.sessionId),e=>e.code==='not_found');
      await assert.rejects(chatsB.remove({sessionId:chat1.sessionId,expectedRevision:0}),e=>e.code==='not_found');
      await assert.rejects(chatsB.create(selection(privateItem)),/ai_target_forbidden/);
      await a.store.memory.setConsent(a.key,chat1.sessionId,0,true);
      await a.store.memory.setConsent(a.key,chat2.sessionId,0,true);
      await b.store.memory.setConsent(b.key,chat3.sessionId,0,true);

      await repo.characters.saveDraft(owner,common,2,make('Shared next fixture'));
      await repo.characters.approveDraft(owner,common,3);
      assert.deepEqual(await second.catalog(),[]);
      await assert.rejects(second.resolve(selection(sharedItem)),/ai_target_forbidden/);
      await assert.rejects(chatsB.prepareTurn(turn(chat3,sharedItem)),/ai_target_forbidden/);
      await control.replace({expectedRevision:p.revision,policy:{...policy,grants:[]}});
      assert.deepEqual(await first.catalog(),[]);
      await assert.rejects(first.resolve(selection(privateItem)),/ai_target_forbidden/);
      await assert.rejects(chatsA.create(selection(privateItem)),/ai_target_forbidden/);
      await assert.rejects(chatsA.prepareTurn(turn(chat1,privateItem)),/ai_target_forbidden/);
      await assert.rejects(chatsB.create(selection(sharedItem)),/ai_target_forbidden/);
      // Revocation must not take away the user's own history or delete control.
      assert.equal((await chatsA.read(chat1.sessionId)).kind,'personal');
      assert.equal((await chatsB.read(chat3.sessionId)).kind,'canonical');
      await assert.rejects(chatsA.remove({sessionId:chat1.sessionId,expectedRevision:1}),e=>e.code==='conflict');
      assert.deepEqual(await chatsA.remove({sessionId:chat1.sessionId,expectedRevision:0}),{deleted:true});
      assert.equal(await a.store.memory.load(a.key,chat1.sessionId),null);
      assert.equal((await a.store.memory.load(a.key,chat2.sessionId)).consent,true);
      assert.equal((await b.store.memory.load(b.key,chat3.sessionId)).consent,true);
      await assert.rejects(chatsA.read(chat1.sessionId),e=>e.code==='not_found');
      assert.deepEqual(await chatsA.remove({sessionId:chat2.sessionId,expectedRevision:0}),{deleted:true});
      assert.deepEqual(await chatsB.remove({sessionId:chat3.sessionId,expectedRevision:0}),{deleted:true});

    }finally{await pool.end();}
  });
  await t.test('release editorial HTTP ACL survives fresh PostgreSQL repository and retains native rows',async()=>{
    const options={pool:{connect:async()=>({query:client.query.bind(client),release(){}})}};
    const before=await readOfflineMigrationPlan(options.pool);
    for(const seed of [{image:f.image,info},null]){
      const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
      try{await editorialRestoreProbe(openPostgresRepository({pool,mediaRoot}),{seed});}
      finally{await pool.end();}
    }
    assert.deepEqual(await readOfflineMigrationPlan(options.pool),before);
  });
  await t.test('native logical backup: metadata, media hashes, sessions and identity state',async backupTest=>{
    const serial=process.env.VELOUR_SERIAL_RESTORE_PHASE==='source';
    const backupRoot=serial?serialSourceRoot():newMediaRoot();
    let expectedHistory=null;
    if(serial){
      const pool={connect:async()=>({query:client.query.bind(client),release(){}})};
      const options={pool,confirm:'velour-offline-maintenance'};
      const check=await runVersionedMigration(options);
      expectedHistory=await runVersionedMigration({...options,mode:'advance',expectedStateSha256:check.expectedStateSha256});
      assert.equal(expectedHistory.plan.decision,'no-op');
    }
    const backup=await backupPostgres({client,mediaRoot,backupRoot,confirm:'velour-offline-maintenance'});
    const root=JSON.parse(readFileSync(join(backup.output,'manifest.json'),'utf8'));
    assert.equal(root.format,serial?3:2);
    if(serial){
      const history=JSON.parse(readFileSync(join(backup.output,'migration-history.json'),'utf8'));
      assert.deepEqual(history.ledger,expectedHistory.ledger);
      assert.deepEqual(history.attestation,expectedHistory.attestation);
      // Reset only after verifying all backup rows below.
    }
    assert.deepEqual(root.totals,{mediaCount:backup.mediaCount,mediaBytes:backup.mediaBytes,metadataRows:backup.metadataRows});
    assert.equal(root.workspaces.length,backup.workspaces);
    let count=0,bytes=0,rows=0;
    for(const entry of [{key:null,...root.canonical},...root.workspaces]){
      const dir=entry.key===null?join(backup.output,'canonical'):join(backup.output,'personal',entry.key);
      const schema=entry.key===null?'vu_canonical':'vu_p_'+entry.key.slice(0,52);
      const manifestBytes=readFileSync(join(dir,'manifest.json'));
      assert.equal(createHash('sha256').update(manifestBytes).digest('hex'),entry.manifest.sha256);
      assert.equal(manifestBytes.length,entry.manifest.bytes);
      const manifest=JSON.parse(manifestBytes);
      for(const table of manifest.tables){
        const data=readFileSync(join(dir,'tables',table.name+'.jsonl'));
        assert.equal(data.length,table.bytes);
        assert.equal(createHash('sha256').update(data).digest('hex'),table.sha256);
        const records=data.length?data.toString('utf8').trimEnd().split('\n').map(JSON.parse):[];
        assert.equal(records.length,table.rows);
        const columns=[...table.columns,'migration_rowid'];
        if(table.name==='blobs')columns.push('thumb_sha','thumb_size');
        const quoted=columns.map(x=>'"'+x+'"').join(',');
        const sql='SELECT '+quoted+' FROM "'+schema+'"."'+table.name+'" ORDER BY '+quoted;
        const expected=table.name==='sessions'?[]:(await client.query(sql)).rows;
        assert.equal(expected.length,records.length);
        for(let i=0;i<records.length;i++){
          const record=records[i],row=expected[i];
          assert.equal(record.rowid?.integer??null,row.migration_rowid);
          const decoded=record.values.map(v=>v!==null&&typeof v==='object'?v.integer:v);
          assert.deepEqual(decoded,table.columns.map(c=>row[c]));
          if(table.name==='blobs'){
            for(const object of Object.values(record.media)){
              const data=readFileSync(join(dir,'media',object.file));
              assert.equal(data.length,object.bytes);
              assert.equal(createHash('sha256').update(data).digest('hex'),object.sha256);
              bytes+=data.length;
            }
            assert.equal(record.media.original.sha256,row.sha);
            assert.equal(record.media.thumb.sha256,row.thumb_sha);
            assert.equal(String(record.media.original.bytes),row.original_size);
            assert.equal(String(record.media.thumb.bytes),row.thumb_size);
            count++;
          }
        }
        rows+=records.length;
      }
      for(const [table,seq] of Object.entries(manifest.sequences)){
        const {rows:[current]}=await client.query('SELECT last_value,is_called FROM "'+schema+'"."'+table+'_id_seq"');
        assert.equal(seq.lastValue,current.last_value);
        assert.equal(seq.isCalled,current.is_called);
      }
    }
    assert.deepEqual({mediaCount:count,mediaBytes:bytes,metadataRows:rows},root.totals);
    assert.equal((await client.query('SELECT count(*)::text AS n FROM vu_canonical.sessions')).rows[0].n!=='0',true);
    if(serial){await resetEmptySharedTurnFixture();await client.query('DROP TABLE vu_registry.migration_history');}
    await backupTest.test('independent native format-2 restore and full re-export parity',
      {skip:!process.env.VELOUR_RESTORE_PGHOST},async()=>{
        const host=validateRestoreFixture(process.env.VELOUR_RESTORE_PGHOST,process.env.PGHOST);
        const target=new pg.Client({host,port:5432,database:'velour',user:'velour_fixture',connectionTimeoutMillis:5000});
        await target.connect();
        try{
          const {rows:[identity]}=await target.query("SELECT current_database() AS db,current_user AS role,current_setting('listen_addresses') AS listen,inet_server_addr() AS addr");
          assert.deepEqual(identity,{db:'velour',role:'velour_fixture',listen:'',addr:null});
          const restoreRoot=newMediaRoot();
          const restored=await importMigrationBundle({bundleRoot:backup.output,mediaRoot:restoreRoot,client:target,confirm:'empty-dedicated-velour'});
          assert.deepEqual(restored,{workspaces:backup.workspaces,mediaCount:backup.mediaCount,mediaBytes:backup.mediaBytes,metadataRows:backup.metadataRows});
          const second=await backupPostgres({client:target,mediaRoot:restoreRoot,backupRoot:newMediaRoot(),confirm:'velour-offline-maintenance'});
          await verifyRestoredBundle(backup.output,second.output);
        }finally{await target.end();}
      });
  });

  await t.test('opt-in Telegram-primary original eviction after verified backup acceptance',async()=>{
    const {transport,clock,album,photo,retry,ws,privateMedia,readCount}=primaryFixture;
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      // Telegram-primary mode is opt-in. The old worker above retained the
      // confirmed canonical originals, and personal media is never evicted.
      const primary=await repo.storageWorker(transport,{now:()=>clock,remoteOnly:true});
      const originalPath=join(mediaRoot,'canonical','media',retry.sha+'.original');
      assert.deepEqual(readFileSync(originalPath),retry.bytes);
      const oldReads=readCount();
      let removed=0,settled=false;
      for(let i=0;i<100;i++){
        const result=await primary.step();
        if(result.state==='idle'){settled=true;break;}
        if(result.state==='original-remote-only')removed++;
        else assert.ok(['topic-confirmed','media-confirmed','deferred'].includes(result.state),result.state);
      }
      assert.ok(settled&&removed>=2,'canonical originals must drain to remote-only');
      assert.ok(readCount()>oldReads,'remote confirmation must be checked afresh');
      assert.equal((await client.query('SELECT original_location FROM vu_canonical.blobs WHERE sha=$1',[retry.sha])).rows[0].original_location,'remote');
      assert.throws(()=>readFileSync(originalPath),{code:'ENOENT'});
      assert.deepEqual((await repo.media(album,photo,'thumbnail','reader')).bytes,retry.meta.thumb);
      assert.equal((await repo.mediaRef(album,photo,'reader')).location,'remote');
      // Exercise HTTP with no persistent local video original; the Telegram
      // relay must provide the bytes through the existing ACL and range path.
      let origin;
      const server=createApp({store:repo,botId:'12345678',
        roleFor:rolePolicy('111111',['222222']),remoteOriginals:primary,
        origin:()=>origin,verifyData:raw=>raw==='222222'?raw:null,now:()=>1800000000});
      server.listen(0,'127.0.0.1');await once(server,'listening');
      origin='http://127.0.0.1:'+server.address().port;
      try{
        const login=await fetch(origin+'/api/session',{method:'POST',
          headers:{Origin:origin,'Content-Type':'application/json'},
          body:JSON.stringify({initData:'222222'})});
        assert.equal(login.status,200);
        const Cookie=login.headers.get('set-cookie').split(';')[0];
        const url=origin+'/api/albums/'+album+'/photos/'+photo+'/original';
        assert.equal((await fetch(url)).status,401);
        const partial=await fetch(url,{headers:{Cookie,Range:'bytes=3-9'}});
        assert.equal(partial.status,206);
        assert.deepEqual(Buffer.from(await partial.arrayBuffer()),retry.bytes.subarray(3,10));
        const whole=await fetch(url,{headers:{Cookie}});
        assert.equal(whole.status,200);
        assert.deepEqual(Buffer.from(await whole.arrayBuffer()),retry.bytes);
      }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
      const afterUsage=await repo.usage();
      assert.ok(afterUsage.remoteOnlyBytes>=retry.bytes.length);
      assert.deepEqual(readFileSync(join(mediaRoot,'personal',ws.key,'media',privateMedia.sha+'.original')),privateMedia.bytes);
      // Restart cleanup must remove leftover verified bytes from a crash
      // after PostgreSQL commit but before the physical unlink.
      openPrivateMediaFiles({root:mediaRoot}).put({sha:retry.sha,original:retry.bytes,thumb:retry.meta.thumb});
      const fetchCopy=transport.fetchOriginal;
      transport.fetchOriginal=async()=>{throw Error('Synthetic Telegram outage');};
      assert.equal(await primary.reconcileCommittedOriginals(),0,'never purge when remote no longer reads');
      assert.deepEqual(readFileSync(originalPath),retry.bytes);
      transport.fetchOriginal=fetchCopy;
      assert.equal(await primary.reconcileCommittedOriginals(),1);
      assert.throws(()=>readFileSync(originalPath),{code:'ENOENT'});
    }finally{await pool.end();}
  });
  await t.test('offline Telegram-only backup: authenticated readback, fail closed, restored-local manifest',async()=>{
    const backupRoot=newMediaRoot();
    const backupArgs={client,mediaRoot,backupRoot,confirm:'velour-offline-maintenance'};
    await assert.rejects(backupPostgres(backupArgs),/verified private Telegram readback/);
    await assert.rejects(backupPostgres({...backupArgs,
      fetchRemoteOriginal:async()=>Buffer.alloc(10)}),/integrity verification/);
    const {transport,retry}=primaryFixture;
    const fetchRemoteOriginal=receipt=>transport.fetchOriginal(receipt,{maxBytes:receipt.size});
    const before=(await client.query('SELECT bytes FROM vu_canonical.storage_usage WHERE id=1')).rows[0].bytes;
    const backup=await backupPostgres({...backupArgs,fetchRemoteOriginal});
    const canonical=join(backup.output,'canonical');
    const blobText=readFileSync(join(canonical,'tables','blobs.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    const definitions=(await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema='vu_canonical' AND table_name='blobs' ORDER BY ordinal_position")).rows.map(r=>r.column_name);
    const originCol=definitions.indexOf('original_location'),shaCol=definitions.indexOf('sha');
    // Exported blobs refer to restored local copies, even where the source
    // currently has no local original at all.
    for(const row of blobText){
      const ix=row.values.findIndex((v,i)=>i===shaCol&&v===retry.sha);
      if(ix>=0)assert.equal(row.values[originCol],'local');
    }
    const remote=blobText.find(row=>row.values[shaCol]===retry.sha);
    assert.ok(remote,'retained original must appear in backup');
    assert.equal(remote.values[originCol],'local');
    assert.deepEqual(readFileSync(join(canonical,'media',retry.sha+'.original')),retry.bytes);
    const restoredUsage=JSON.parse(readFileSync(join(canonical,'tables','storage_usage.jsonl'),'utf8').trim());
    assert.ok(BigInt(restoredUsage.values[1].integer)>BigInt(before));
    assert.equal((await client.query('SELECT bytes FROM vu_canonical.storage_usage WHERE id=1')).rows[0].bytes,before,
      'backup must not mutate source accounting');
    assert.ok(backup.mediaBytes>0);
  });

  let remoteRestoreFixture;
  await t.test('durable personal encrypted outbox: two workspaces, restart, uncertain-send and verification',async()=>{
    // This is an isolated fixture-only additive DDL. It is not applied on
    // main or bootstrapped by production startup.
    const chatId='-12345678';
    const pool=new pg.Pool({max:4,connectionTimeoutMillis:5000});
    try{
      const repo=openPostgresRepository({pool,mediaRoot});
      const originalA=await repo.personalFor(String(READER));
      const originalB=await repo.personalFor('100009999');
      const p=await originalB.store.createPhone('Encrypted fixture','self');
      const album=await originalB.store.createAlbum(p,'Encrypted album',true);
      await originalB.store.savePhoto(album,f.image,info);
      for(const scope of [originalA,originalB]){
        const name='vu_p_'+scope.key.slice(0,52);
        await client.query('SET search_path TO "'+name+'",pg_catalog');
        // Additive migration or creation of a new personal workspace installed this table.
        assert.equal((await client.query('SELECT count(*)::text AS n FROM personal_media_outbox')).rows[0].n,'0');
      }
      const master=Buffer.alloc(32,0xc3), remote=new Map();let sends=0,downloads=0,failReads=false,failSend=false;
      const transport={
        chatId,maxBytes:20*1024*1024,
        async createTopic(title,deviceId){
          assert.match(title,/^Velour · Private /);assert.ok(deviceId>2**52);
          return {chatId,threadId:200+Number(deviceId%100000)};
        },
        async sendDocument(bytes,d){
          sends++;
          if(failSend)throw Error('Synthetic send outcome unknown');
          const fileId='fixture_encrypted_'+sends;
          remote.set(fileId,Buffer.from(bytes));
          assert.equal(d.mime,'application/octet-stream');
          assert.ok(!bytes.equals(f.image),'forum must never contain plaintext');
          return {chatId,threadId:d.threadId,messageId:100+sends,
            fileId,fileUniqueId:'unique_'+sends,size:bytes.length};
        },
        async fetchOriginal(receipt){
          downloads++;
          if(failReads)throw Error('Synthetic readback unavailable');
          return Buffer.from(remote.get(receipt.fileId));
        }
      };
      const make=space=>{
        const adapter=createPersonalEncryptedRelay({masterKey:master,workspace:space.key,transport});
        return space.store.encryptedMediaLedger(adapter);
      };
      const a=make(originalA),b=make(originalB);
      assert.equal(await a.prepare(f.image,info.mime),info.sha);
      await assert.rejects(a.prepare(f.image,info.mime),/reconciliation/);
      assert.deepEqual(await a.status(info.sha),{state:'pending',originalSha:info.sha,
        cipherSha:(await a.status(info.sha)).cipherSha,hasStaging:true});
      const aReceipt=await a.deliver(info.sha);
      assert.equal(aReceipt.originalSha,info.sha);
      assert.equal((await a.status(info.sha)).state,'confirmed');
      assert.equal((await a.status(info.sha)).hasStaging,false);
      assert.deepEqual(await a.restoreConfirmed(info.sha),f.image);
      await assert.rejects(a.deliver(info.sha),/reconciliation/);
      assert.equal(sends,1);
      // A different user may upload the same original SHA: its ciphertext,
      // private topic and receipt are independent.
      assert.equal(await b.prepare(f.image,info.mime),info.sha);
      failReads=true;
      await assert.rejects(b.deliver(info.sha));
      const received=await b.status(info.sha);
      assert.equal(received.state,'received','receipt committed before readback');
      assert.equal(received.hasStaging,true);
      assert.equal(sends,2);
      await assert.rejects(b.deliver(info.sha),/reconciliation/);
      failReads=false;
      const restarted=make(originalB);
      assert.equal(await restarted.confirmReceived(info.sha),true);
      assert.equal(sends,2,'restarted worker must not re-upload');
      assert.deepEqual(await restarted.restoreConfirmed(info.sha),f.image);
      const bReceipt=await restarted.status(info.sha);
      assert.notEqual(aReceipt.cipherSha,bReceipt.cipherSha);
      assert.equal(bReceipt.hasStaging,false);
      await assert.rejects(a.restoreConfirmed('f'.repeat(64)),/reconciliation/);
      assert.deepEqual(openPrivateMediaFiles({root:mediaRoot,workspaceKey:originalA.key})
        .read({sha:info.sha,original_size:f.image.length},'original'),f.image,
        'the staged feature must never delete personal server originals');
      assert.ok(downloads>=4);
      // Optional, server-injected remote-only personal reader: no user may
      // choose the workspace key, Telegram receipt or decryption key.
      const scopes=[originalA,originalB],ledgers=new Map([[originalA.key,a],[originalB.key,restarted]]);
      await assert.rejects(a.evictOneConfirmed(),/reconciliation/,
        'an ordinary upload can never release the only local copy');
      assert.equal(await a.evictOneConfirmed({operatorRecoveryAccepted:true}),true);
      failReads=true;
      await assert.rejects(restarted.evictOneConfirmed({operatorRecoveryAccepted:true}),
        /Synthetic readback unavailable|unavailable/);
      failReads=false;
      assert.deepEqual(openPrivateMediaFiles({root:mediaRoot,workspaceKey:originalB.key})
        .read({sha:info.sha,original_size:f.image.length},'original'),f.image,
        'Telegram outage cannot delete the unverified local original');
      assert.equal(await restarted.evictOneConfirmed({operatorRecoveryAccepted:true}),true);
      for(const entry of scopes){
        const schema='"vu_p_'+entry.key.slice(0,52)+'"';
        assert.equal((await client.query('SELECT original_location FROM '+schema+'.blobs WHERE sha=$1',[info.sha])).rows[0].original_location,'remote');
        assert.throws(()=>openPrivateMediaFiles({root:mediaRoot,workspaceKey:entry.key})
          .read({sha:info.sha,original_size:f.image.length},'original'),{code:'ENOENT'});
      }
      const {rows:[photoA]}=await client.query(
        'SELECT id,album_id FROM "vu_p_'+originalA.key.slice(0,52)+'".photos WHERE sha=$1 LIMIT 1',[info.sha]);
      const {rows:[photoB]}=await client.query(
        'SELECT id,album_id FROM "vu_p_'+originalB.key.slice(0,52)+'".photos WHERE sha=$1 LIMIT 1',[info.sha]);
      assert.ok(photoA&&photoB);
      const coordinator=createPersonalMediaCoordinator({archiveStore:repo,transport,masterKey:master});
      let origin,injectWrongScope=false;const requestedScopes=[];
      const app=createApp({store:repo,botId:'12345678',origin:()=>origin,
        roleFor:rolePolicy('999999999',[String(READER),'100009999']),
        verifyData:raw=>[String(READER),'100009999'].includes(raw)?raw:null,
        personalUploadQueue:coordinator,
        personalRemoteOriginals:(workspaceKey,scopeStore)=>{
          assert.equal(typeof scopeStore.encryptedMediaLedger,'function');
          requestedScopes.push(workspaceKey);
          return injectWrongScope?a:coordinator.forWorkspace(workspaceKey,scopeStore);
        },
        now:()=>1800000000
      });
      app.listen(0,'127.0.0.1');await once(app,'listening');
      origin='http://127.0.0.1:'+app.address().port;
      try{
        const auth=async who=>{
          const response=await fetch(origin+'/api/session',{method:'POST',
            headers:{Origin:origin,'Content-Type':'application/json'},
            body:JSON.stringify({initData:who})});
          assert.equal(response.status,200);
          return response.headers.get('set-cookie').split(';')[0];
        };
        const aCookie=await auth(String(READER)),bCookie=await auth('100009999');
        const urlA=origin+'/api/personal/albums/'+photoA.album_id+'/photos/'+photoA.id+'/original';
        const urlB=origin+'/api/personal/albums/'+photoB.album_id+'/photos/'+photoB.id+'/original';
        assert.equal((await fetch(urlA)).status,401,'private original requires authentication');
        const aResponse=await fetch(urlA,{headers:{Cookie:aCookie}});
        assert.equal(aResponse.status,200);
        assert.deepEqual(Buffer.from(await aResponse.arrayBuffer()),f.image);
        const bResponse=await fetch(urlB,{headers:{Cookie:bCookie}});
        assert.equal(bResponse.status,200);
        assert.deepEqual(Buffer.from(await bResponse.arrayBuffer()),f.image);
        assert.deepEqual(requestedScopes,[originalA.key,originalB.key]);
        const downloaded=downloads;
        const repeated=await Promise.all([
          fetch(urlA,{headers:{Cookie:aCookie}}),fetch(urlA,{headers:{Cookie:aCookie}}),
          fetch(urlB,{headers:{Cookie:bCookie}})
        ]);
        assert.deepEqual(repeated.map(r=>r.status),[200,200,200]);
        for(const response of repeated)assert.deepEqual(Buffer.from(await response.arrayBuffer()),f.image);
        assert.equal(downloads,downloaded,'repeated viewing must use process RAM, not Telegram');
        // Upload through the same My Space HTTP form path used by the browser.
        // The API commits the file locally and stages ciphertext automatically;
        // the trusted worker sends it afterwards with no extra user step.
        const newMeta=await inspectImage(f.image2);
        const upload=await fetch(origin+'/api/personal/albums/'+album+'/photos',{
          method:'POST',headers:{Cookie:bCookie,Origin:origin,'Content-Type':'application/octet-stream'},body:f.image2
        });
        assert.equal(upload.status,201);
        const uploaded=await upload.json();
        assert.equal(uploaded.storageState,'queued');
        assert.equal((await coordinator.forWorkspace(originalB.key,originalB.store).status(newMeta.sha)).state,'pending');
        const countBefore=sends;
        for(let i=0;i<8;i++){
          if((await coordinator.forWorkspace(originalB.key,originalB.store).status(newMeta.sha)).state==='confirmed')break;
          await coordinator.tick();
        }
        assert.equal((await coordinator.forWorkspace(originalB.key,originalB.store).status(newMeta.sha)).state,'confirmed');
        assert.equal(sends,countBefore+1,'one automatic encrypted upload per original');
        assert.deepEqual((await originalB.store.media(album,uploaded.id,'original','author')).bytes,f.image2);
        // Simulate process death after savePhoto commits but BEFORE app upload
        // enqueue: the startup scanner must discover this local original.
        const crashSaved=await originalA.store.savePhoto(photoA.album_id,f.image2,newMeta);
        assert.ok(!crashSaved.duplicate);
        assert.equal(await coordinator.forWorkspace(originalA.key,originalA.store).status(newMeta.sha),null);
        const countAfterUpload=sends;
        for(let i=0;i<10;i++){
          if((await coordinator.forWorkspace(originalA.key,originalA.store).status(newMeta.sha))?.state==='confirmed')break;
          await coordinator.tick();
        }
        assert.equal((await coordinator.forWorkspace(originalA.key,originalA.store).status(newMeta.sha)).state,'confirmed');
        assert.equal(sends,countAfterUpload+1,'recovery scanner sends once and only once');
        // Video byte-range requests re-use one verified decrypted copy even
        // when the browser asks for different ranges (seek/rewind).
        const clip=Buffer.from('synthetic encrypted clip range verification fixture');
        const vi={sha:createHash('sha256').update(clip).digest('hex'),mime:'video/mp4',
          width:16,height:16,durationMs:1000,thumb:Buffer.from('poster fixture')};
        const videoPhoto=await originalB.store.savePhoto(album,clip,vi);
        assert.ok(!videoPhoto.duplicate);
        await coordinator.enqueue({workspaceKey:originalB.key,store:originalB.store,bytes:clip,mime:vi.mime,originalSha:vi.sha});
        for(let i=0;i<8;i++){
          if((await coordinator.forWorkspace(originalB.key,originalB.store).status(vi.sha)).state==='confirmed')break;
          await coordinator.tick();
        }
        assert.equal((await coordinator.forWorkspace(originalB.key,originalB.store).status(vi.sha)).state,'confirmed');
        const schemaB='"vu_p_'+originalB.key.slice(0,52)+'"';
        for(let i=0;i<3;i++){
          const {rows:[current]}=await client.query('SELECT original_location FROM '+schemaB+'.blobs WHERE sha=$1',[vi.sha]);
          if(current.original_location==='remote')break;
          assert.equal(await coordinator.forWorkspace(originalB.key,originalB.store)
            .evictOneConfirmed({operatorRecoveryAccepted:true}),true);
        }
        assert.equal((await client.query('SELECT original_location FROM '+schemaB+'.blobs WHERE sha=$1',[vi.sha])).rows[0].original_location,'remote');
        assert.throws(()=>openPrivateMediaFiles({root:mediaRoot,workspaceKey:originalB.key})
          .read({sha:vi.sha,original_size:clip.length},'original'),{code:'ENOENT'});
        const vUrl=origin+'/api/personal/albums/'+album+'/photos/'+videoPhoto.id+'/original';
        const fetchesBeforeRange=downloads;
        const rangeA=await fetch(vUrl,{headers:{Cookie:bCookie,Range:'bytes=2-11'}});
        assert.equal(rangeA.status,206);
        assert.deepEqual(Buffer.from(await rangeA.arrayBuffer()),clip.subarray(2,12));
        assert.equal(downloads,fetchesBeforeRange+1);
        const rangeB=await fetch(vUrl,{headers:{Cookie:bCookie,Range:'bytes=12-20'}});
        assert.equal(rangeB.status,206);
        assert.deepEqual(Buffer.from(await rangeB.arrayBuffer()),clip.subarray(12,21));
        assert.equal(downloads,fetchesBeforeRange+1,'seek must reuse decrypted video in bounded RAM');
        injectWrongScope=true;
        assert.equal((await fetch(urlB,{headers:{Cookie:bCookie}})).status,503,
          'a misconfigured cross-workspace reader must not decrypt another user media');
        injectWrongScope=false;
        // Deliberately clear ephemeral RAM before simulating a corrupt *remote*
        // source. A valid cached copy remains readable only until TTL/restart.
        coordinator.close();
        const old=remote.get(aReceipt.receipt.fileId);
        remote.set(aReceipt.receipt.fileId,Buffer.alloc(old.length));
        assert.equal((await fetch(urlA,{headers:{Cookie:aCookie}})).status,503,
          'corrupt remote ciphertext must not silently fall back to local plaintext');
        remote.set(aReceipt.receipt.fileId,old);
        assert.equal((await fetch(origin+'/api/personal/albums/99999/photos/99999/original',
          {headers:{Cookie:bCookie}})).status,404);
      }finally{app.closeAllConnections();await new Promise(r=>app.close(r));}
      // A transport timeout after claiming the staged ciphertext can be an
      // accepted but unacknowledged Telegram send. Never blindly resend.
      const blockedSpace=await repo.personalFor('100008888');
      const blockedPhone=await blockedSpace.store.createPhone('Uncertain fixture','self');
      const blockedAlbum=await blockedSpace.store.createAlbum(blockedPhone,'Uncertain album',true);
      await blockedSpace.store.savePhoto(blockedAlbum,f.image,info);
      const blockedSchema='vu_p_'+blockedSpace.key.slice(0,52);
      await client.query('SET search_path TO "'+blockedSchema+'",pg_catalog');
      assert.equal((await client.query('SELECT count(*)::text AS n FROM personal_media_outbox')).rows[0].n,'0');
      const blocked=make(blockedSpace);
      await blocked.prepare(f.image,info.mime);
      const sendsBeforeUncertain=sends;
      failSend=true;
      await assert.rejects(blocked.deliver(info.sha));
      assert.equal((await blocked.status(info.sha)).state,'uncertain');
      assert.equal((await blocked.status(info.sha)).hasStaging,true);
      assert.equal(sends,sendsBeforeUncertain+1,'only one possible Telegram send occurred');
      failSend=false;
      await assert.rejects(make(blockedSpace).deliver(info.sha),/reconciliation/);
      assert.equal(sends,sendsBeforeUncertain+1,'a restart must not blindly resend an uncertain upload');
      remoteRestoreFixture={master,transport,sourceA:originalA,sourceB:originalB};
    }finally{await pool.end();}
  });
  await t.test('remote-only encrypted My Space native backup fails closed and rehydrates without altering source',async()=>{
    assert.ok(remoteRestoreFixture);
    const {master,transport,sourceA,sourceB}=remoteRestoreFixture;
    const backupRoot=newMediaRoot(),params={client,mediaRoot,backupRoot,
      confirm:'velour-offline-maintenance',
      fetchRemoteOriginal:receipt=>primaryFixture.transport.fetchOriginal(receipt,{maxBytes:receipt.size})};
    await assert.rejects(backupPostgres(params),/verified encrypted Telegram readback/);
    await assert.rejects(backupPostgres({...params,
      fetchPersonalOriginal:async()=>Buffer.alloc(10)}),/integrity verification/);
    const adapters=new Map();
    const fetchPersonalOriginal=(workspace,r)=>{
      let adapter=adapters.get(workspace);
      if(!adapter){
        adapter=createPersonalEncryptedRelay({masterKey:master,workspace,transport});
        adapters.set(workspace,adapter);
      }
      return adapter.readOriginal({
        workspace,topicDeviceId:adapter.topic.deviceId,
        cipherSha:r.cipher_sha,cipherSize:Number(r.cipher_size),
        originalSha:r.original_sha,originalSize:Number(r.original_size),
        mime:r.original_mime,keyId:r.key_id,format:Number(r.format),
        receipt:{chatId:r.chat_id,threadId:Number(r.thread_id),messageId:Number(r.message_id),
          fileId:r.file_id,fileUniqueId:r.file_unique_id,size:Number(r.cipher_size)}
      });
    };
    const previousUsage=new Map();
    for(const entry of [sourceA,sourceB]){
      const schema='"vu_p_'+entry.key.slice(0,52)+'"';
      previousUsage.set(entry.key,(await client.query('SELECT bytes FROM '+schema+'.storage_usage WHERE id=1')).rows[0].bytes);
      assert.equal((await client.query('SELECT original_location FROM '+schema+'.blobs WHERE sha=$1',[info.sha])).rows[0].original_location,'remote');
      assert.throws(()=>openPrivateMediaFiles({root:mediaRoot,workspaceKey:entry.key})
        .read({sha:info.sha,original_size:f.image.length},'original'),{code:'ENOENT'});
    }
    const backup=await backupPostgres({...params,fetchPersonalOriginal});
    assert.ok(backup.mediaBytes>0&&backup.metadataRows>0);
    for(const entry of [sourceA,sourceB]){
      const dir=join(backup.output,'personal',entry.key);
      assert.deepEqual(readFileSync(join(dir,'media',info.sha+'.original')),f.image);
      const manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
      const blobs=manifest.tables.find(t=>t.name==='blobs');
      const contents=readFileSync(join(dir,'tables','blobs.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
      const index=blobs.columns.indexOf('original_location'),shaIndex=blobs.columns.indexOf('sha');
      assert.equal(contents.find(x=>x.values[shaIndex]===info.sha).values[index],'local',
        'restore from Telegram-only source must have locally readable originals');
      const schema='"vu_p_'+entry.key.slice(0,52)+'"';
      assert.equal((await client.query('SELECT bytes FROM '+schema+'.storage_usage WHERE id=1')).rows[0].bytes,previousUsage.get(entry.key));
      assert.equal((await client.query('SELECT original_location FROM '+schema+'.blobs WHERE sha=$1',[info.sha])).rows[0].original_location,'remote',
        'backup must leave the Telegram-only source unchanged');
    }
    // A non-confirmed, staged ciphertext must survive native backup exactly.
    const all=(await client.query('SELECT schema_name,workspace_key FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL')).rows;
    let staged=null;
    for(const entry of all){
      if([sourceA.key,sourceB.key].includes(entry.workspace_key))continue;
      const name='"'+entry.schema_name+'"';
      const count=(await client.query("SELECT count(*)::text AS n FROM "+name+".personal_media_outbox WHERE state='uncertain'")).rows[0].n;
      if(count!=='0'){staged=entry;break;}
    }
    assert.ok(staged,'synthetic uncertain personal media must be retained in native backup');
    const tableRoot=join(backup.output,'personal',staged.workspace_key,'tables');
    const ledgerManifest=JSON.parse(readFileSync(join(backup.output,'personal',staged.workspace_key,'manifest.json'),'utf8'));
    const table=ledgerManifest.tables.find(t=>t.name==='personal_media_outbox');
    assert.ok(table);
    const stagedRow=JSON.parse(readFileSync(join(tableRoot,'personal_media_outbox.jsonl'),'utf8').trim());
    const encodedCipher=stagedRow.values[table.columns.indexOf('ciphertext')];
    assert.ok(encodedCipher.base64&&Buffer.from(encodedCipher.base64,'base64').length>0);
    if(process.env.VELOUR_REMOTE_RESTORE_PGHOST){
      const host=validateRestoreFixture(process.env.VELOUR_REMOTE_RESTORE_PGHOST,process.env.PGHOST);
      const target=new pg.Client({host,port:5432,database:'velour',user:'velour_fixture',connectionTimeoutMillis:5000});
      await target.connect();
      try{
        const restoreRoot=newMediaRoot();
        const restored=await importMigrationBundle({bundleRoot:backup.output,mediaRoot:restoreRoot,client:target,confirm:'empty-dedicated-velour'});
        assert.deepEqual(restored,{workspaces:backup.workspaces,mediaCount:backup.mediaCount,mediaBytes:backup.mediaBytes,metadataRows:backup.metadataRows});
        for(const entry of [sourceA,sourceB]){
          const schema='"vu_p_'+entry.key.slice(0,52)+'"';
          assert.equal((await target.query('SELECT original_location FROM '+schema+'.blobs WHERE sha=$1',[info.sha])).rows[0].original_location,'local');
          assert.deepEqual(openPrivateMediaFiles({root:restoreRoot,workspaceKey:entry.key}).read({sha:info.sha,original_size:f.image.length},'original'),f.image);
        }
        const {retry}=primaryFixture;
        const {rows:[canonicalLocation]}=await target.query(
          'SELECT original_location FROM vu_canonical.blobs WHERE sha=$1',[retry.sha]);
        assert.equal(canonicalLocation.original_location,'local');
        assert.deepEqual(readFileSync(join(restoreRoot,'canonical','media',retry.sha+'.original')),retry.bytes);
        const restoreLedger=(await target.query('SELECT ciphertext,state FROM "vu_p_'+staged.workspace_key.slice(0,52)+'".personal_media_outbox')).rows;
        assert.equal(restoreLedger[0].state,'uncertain');
        assert.deepEqual(restoreLedger[0].ciphertext,Buffer.from(encodedCipher.base64,'base64'));
      }finally{await target.end();}
    }
  });
});

// The previous integration suite deliberately leaves a complete unversioned
// fixture. Exercise the exact fixed host program in a separate process, not
// merely the imported function. No real credentials or remote connections.
test('offline fixed migration worker checks approved counts before write and rejects stale replay',
  {skip:process.env.VELOUR_PG_FIXTURE!=='disposable'},async t=>{
  assert.match(process.env.PGHOST,/\/vu-pg\.[A-Za-z0-9]+\/socket$/);
  assert.equal(process.env.PGDATABASE,'velour');assert.equal(process.env.PGUSER,'velour_fixture');
  const cwd=new URL('../',import.meta.url);
  const program=spawnSync('python3',['-B','-c','from ops.release_schema_probe import ADVANCE_PROGRAM; print(ADVANCE_PROGRAM)'],
    {cwd,encoding:'utf8',timeout:5000});
  assert.ifError(program.error);assert.equal(program.status,0,program.stderr);
  const dir=mkdtempSync(join(tmpdir(),'vu-migration-worker-fixture-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const passwordFile=join(dir,'password');
  writeFileSync(passwordFile,'synthetic-fixture-only-password',{mode:0o600,flag:'wx'});
  const env={PATH:process.env.PATH,PGHOST:process.env.PGHOST,PGPORT:'5432',
    PGDATABASE:'velour',PGUSER:'velour_fixture',PGPASSWORD_FILE:passwordFile};
  const invoke=(args,extra={})=>spawnSync(process.execPath,args,{cwd,env:{...env,...extra},encoding:'utf8',timeout:60000});
  const read=()=>{
    const r=invoke(['server/postgres-migration-plan-cli.mjs','--check']);
    assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
  };
  const before=read();
  assert.equal(before.decision,'reconciliation-required');
  assert.equal(before.reconciliation.length,migrationCatalog.length-1);
  const counts=[1,migrationCatalog.length-1];
  const advance=(expectedPlan,expectedCounts,extra={})=>invoke(['--input-type=module','-e',program.stdout,
    JSON.stringify({expectedPlan,expectedCounts})],extra);
  const failed=r=>{assert.ifError(r.error);assert.equal(r.status,2);assert.equal(r.stdout,'');
    assert.equal(r.stderr.trim(),'MIGRATION_ADVANCE_HOLD');};
  failed(advance(before,[0,counts[1]]));
  failed(advance(before,counts,{PGOPTIONS:'-c statement_timeout=1'}));
  assert.deepEqual(read(),before);
  const result=advance(before,counts);
  assert.ifError(result.error);assert.equal(result.status,0,result.stderr);
  const receipt=JSON.parse(result.stdout);
  assert.deepEqual(receipt.before,before);
  assert.equal(receipt.applied,1);assert.equal(receipt.reconciled,counts[1]);
  assert.equal(receipt.writeAuthorized,false);assert.equal(receipt.deployAuthorized,false);
  assert.deepEqual(receipt.after,read());
  assert.equal(receipt.after.decision,'no-op');
  failed(advance(before,counts));
  assert.deepEqual(read(),receipt.after);
});
