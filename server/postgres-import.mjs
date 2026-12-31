import {aiAccessPolicyName,validatePostgresAIPolicyHistory} from './postgres-ai-access-policy.mjs';
import {validateMigrationHistory,restoreMigrationHistory} from './postgres-migration-history.mjs';
import {projectedSharedTurnSchema,sharedTurnSchemaAt} from './postgres-shared-turn-migration.mjs';
import {sharedTurnJournalName,decodeSharedTurnRecord,validateSharedTurnJournalSnapshot} from './shared-ai-turn-journal.mjs';
import {normalizeWallpaperSelection} from './wallpaper-pair-selection.mjs';
import {wallpaperPairName,wallpaperPairFK,restoreWallpaperPairTable} from './wallpaper-pair-schema.mjs';
import {MAX_NATIVE_BINARY_BYTES} from './media-limits.mjs';
// Explicit, offline import into a new dedicated Velour database. No live adapter.
import pg from 'pg';
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,fstatSync,lstatSync,readSync,realpathSync,readdirSync} from 'node:fs';
import {join,basename,isAbsolute,relative,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {canonicalSchema,personalSchema,identityTables} from './postgres-schema.mjs';
import {characterStorageNames} from './character-storage-schema.mjs';
import {interlocutorStorageNames,interlocutorLayout} from './interlocutor-storage-schema.mjs';
import {validatePostgresInterlocutorSnapshot} from './postgres-interlocutor-storage.mjs';
import {dialogueStorageName} from './dialogue-storage-schema.mjs';
import {memoryStorageName} from './memory-storage-schema.mjs';
import {loreStorageName} from './lore-storage-schema.mjs';
import {aiBudgetName,AI_BUDGET_MAX_ROWS,aiCacheName} from './ai-budget-schema.mjs';
import {budgetSummary,cacheRowsSQL,cacheUsageSummary} from './postgres-ai-budget.mjs';
import {decodeLoreBook} from './postgres-lore-storage.mjs';
import {decodeStoredMemory} from './postgres-memory-storage.mjs';
import {decodeDialogueState,DIALOGUE_WORKSPACE_BYTES,DIALOGUE_ACTIVE_LIMIT,DIALOGUE_ID_LIMIT} from './postgres-dialogue-storage.mjs';
import {privatePostgresConfig} from './postgres-connection.mjs';
import {openPrivateMediaFiles,validatePrivateMediaRoot} from './private-media-files.mjs';

const shaPattern=/^[a-f0-9]{64}$/;
const integerPattern=/^-?(?:0|[1-9][0-9]*)$/;
const maxMedia=100*1024*1024,maxTable=64*1024*1024,maxManifest=2*1024*1024;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const ident=name=>'"'+name.replaceAll('"','""')+'"';
const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(!r.startsWith('../')&&!isAbsolute(r));};
const assert=(ok,message)=>{if(!ok)throw Error(message);};
function privateDir(path){
  assert(isAbsolute(path)&&realpathSync(path)===path,'Private canonical directory required');
  const st=lstatSync(path);
  assert(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o077)===0,'Private operator-owned directory required');
}
function readPrivate(path,max,descriptor=null){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const st=fstatSync(fd);
    assert(st.isFile()&&st.uid===process.getuid()&&(st.mode&0o077)===0&&st.size<=max,'Invalid private file or size');
    if(descriptor)assert(Number.isSafeInteger(descriptor.bytes)&&st.size===descriptor.bytes&&shaPattern.test(descriptor.sha256),'Invalid file descriptor');
    const data=Buffer.alloc(st.size);
    let offset=0;
    while(offset<data.length){const n=readSync(fd,data,offset,data.length-offset,null);assert(n>0,'File changed while reading');offset+=n;}
    assert(readSync(fd,Buffer.alloc(1),0,1,null)===0,'File changed while reading');
    if(descriptor)assert(hash(data)===descriptor.sha256,'File digest mismatch');
    return data;
  }finally{closeSync(fd);}
}
const utf8=new TextDecoder('utf-8',{fatal:true});
function jsonFile(path,descriptor=null){return JSON.parse(utf8.decode(readPrivate(path,maxManifest,descriptor)));}
function exactEntries(path,expected){
  const names=readdirSync(path).sort(),wanted=[...expected].sort();
  assert(names.length===wanted.length&&names.every((n,i)=>n===wanted[i]),'Unexpected bundle entries');
}
function integer(value){
  assert(value&&typeof value==='object'&&Object.keys(value).length===1&&typeof value.integer==='string'&&integerPattern.test(value.integer),'Expected exact integer');
  const n=BigInt(value.integer);
  assert(n>=-(2n**63n)&&n<2n**63n,'Integer outside bigint range');
  return n.toString();
}
function decode(value,type){
  if(value===null)return null;
  if(type==='integer')return integer(value);
  if(type==='binary'){
    assert(value&&typeof value==='object'&&Object.keys(value).length===1&&typeof value.base64==='string'&&
      value.base64.length<=Math.ceil(MAX_NATIVE_BINARY_BYTES/3)*4,'Invalid native binary envelope');
    const buf=Buffer.from(value.base64,'base64');
    assert(buf.length<=MAX_NATIVE_BINARY_BYTES&&buf.toString('base64')===value.base64,'Invalid native binary encoding');
    return buf;
  }
  assert(typeof value==='string'&&!value.includes('\0'),'Expected PostgreSQL-compatible text');
  return value;
}
const totalsOf=items=>items.reduce((sum,x)=>({
  mediaCount:sum.mediaCount+x.mediaCount,mediaBytes:sum.mediaBytes+x.mediaBytes,metadataRows:sum.metadataRows+x.metadataRows
}),{mediaCount:0,mediaBytes:0,metadataRows:0});
function assertCounts(actual,expected){
  for(const key of ['mediaCount','mediaBytes','metadataRows'])
    assert(Number.isSafeInteger(expected[key])&&expected[key]>=0&&actual[key]===expected[key],'Bundle accounting mismatch');
}
function checkSpace(root,expected,personal,format,shared=false){
  privateDir(root);exactEntries(root,['manifest.json','tables','media']);
  const tableDir=join(root,'tables'),mediaDir=join(root,'media');
  privateDir(tableDir);privateDir(mediaDir);
  assert(expected?.manifest&&Number.isSafeInteger(expected.manifest.bytes)&&shaPattern.test(expected.manifest.sha256),'Missing workspace manifest digest');
  const manifest=jsonFile(join(root,'manifest.json'),expected.manifest);
  assert(manifest.format===format&&manifest.personal===personal&&Array.isArray(manifest.tables),'Invalid workspace manifest');
  const v4=shared?projectedSharedTurnSchema():null;
  const schema=v4?(personal?v4.personal:v4.canonical):(personal?personalSchema:canonicalSchema);
  const optional=new Set(format===1&&!personal?['media_storage_identity','media_device_topics','media_receipts']:[]);
  // Verified native snapshots taken before #159 did not contain personal
  // encrypted upload journals. Restore them with an empty ledger.
  if(personal){optional.add('personal_media_outbox');optional.add(dialogueStorageName);optional.add(memoryStorageName);optional.add(aiBudgetName);optional.add(aiCacheName);}
  optional.add(loreStorageName);
  if(!personal)optional.add(aiAccessPolicyName);
  optional.add('dossier_translations');
  if(!personal)optional.add('phone_wallpaper_pairs'); // verified legacy snapshots
  // Older verified snapshots predate #114. Missing record table AND its
  // sequence are the only compatible omission; a partial new snapshot fails.
  const legacyText=!manifest.tables.some(t=>t.name==='text_records');
  if(legacyText)optional.add('text_records');
  // #171: verified legacy bundles omit both character tables, never just one.
  const characterTables=characterStorageNames.filter(name=>manifest.tables.some(t=>t.name===name));
  assert(characterTables.length===0||characterTables.length===characterStorageNames.length,'Partial character storage bundle');
  if(!characterTables.length)for(const name of characterStorageNames)optional.add(name);
  const profileLayout=interlocutorLayout(manifest.tables.map(t=>t.name),personal);
  if(personal&&profileLayout==='absent')for(const name of interlocutorStorageNames)optional.add(name);
  if(format===2){
    const required=identityTables.filter(t=>!(legacyText&&t==='text_records'));
    assert(manifest.sequences&&Object.keys(manifest.sequences).length===required.length,'Invalid native sequences');
    for(const table of required){const seq=manifest.sequences[table];assert(seq&&typeof seq.lastValue==='string'&&typeof seq.isCalled==='boolean','Invalid native sequence');integer({integer:seq.lastValue});}
  }
  const names=new Set();
  for(const t of manifest.tables){
    assert(t&&typeof t.name==='string'&&Object.hasOwn(schema.tables,t.name)&&!names.has(t.name),'Unexpected/duplicate table');
    names.add(t.name);
    const cols=schema.tables[t.name].columns.map(c=>c[0]);
    assert(Array.isArray(t.columns)&&t.columns.length===cols.length&&new Set(t.columns).size===cols.length&&t.columns.every(c=>cols.includes(c)),'Unexpected table columns');
    assert(Number.isSafeInteger(t.rows)&&t.rows>=0,'Invalid row count');
  }
  for(const name of Object.keys(schema.tables))
    assert(names.has(name)||optional.has(name),'Required table missing');
  assert(manifest.tables.find(t=>t.name==='sessions').rows===0,'Sessions must not be migrated');
  exactEntries(tableDir,[...names].map(name=>name+'.jsonl'));
  assertCounts(manifest,expected);
  return {root,tableDir,mediaDir,manifest,schema};
}

async function importSpace(client,space,schemaName,mediaRoot){
  const {schema,manifest,tableDir,mediaDir}=space;
  const counts={mediaCount:0,mediaBytes:0,metadataRows:0};
  const files=openPrivateMediaFiles({root:mediaRoot,workspaceKey:space.key});
  const stagedDir=space.key===null?join(mediaRoot,'canonical','media'):join(mediaRoot,'personal',space.key,'media');
  await client.query('CREATE SCHEMA '+ident(schemaName));
  await client.query('SET LOCAL search_path TO '+ident(schemaName)+', pg_catalog');
  const includeWallpaperPairs=restoreWallpaperPairTable(manifest,space.key!==null);
  const includeAIPolicy=space.key===null&&(manifest.format!==2||manifest.tables.some(t=>t.name===aiAccessPolicyName));
  for(const [name,t] of Object.entries(schema.tables))
    if((name!==wallpaperPairName||includeWallpaperPairs)&&(name!==aiAccessPolicyName||includeAIPolicy))await client.query(t.ddl);
  for(const fk of schema.fks)if(fk!==wallpaperPairFK||includeWallpaperPairs)await client.query(fk);
  for(const index of schema.indexes)await client.query(index);
  const mediaNames=[];
  for(const descriptor of manifest.tables){
    const definition=schema.tables[descriptor.name];
    const types=new Map(definition.columns);
    const bytes=readPrivate(join(tableDir,descriptor.name+'.jsonl'),maxTable,descriptor);
    assert(!bytes.length||bytes.at(-1)===10,'Metadata line ending missing');
    const lines=bytes.length?utf8.decode(bytes).slice(0,-1).split('\n'):[];
    assert(lines.length===descriptor.rows,'Metadata count mismatch');
    const columns=[...descriptor.columns,'migration_rowid'];
    if(descriptor.name==='blobs')columns.push('thumb_sha','thumb_size');
    const sql='INSERT INTO '+ident(descriptor.name)+' ('+columns.map(ident).join(',')+') VALUES ('+
      columns.map((_,i)=>'$'+(i+1)).join(',')+') RETURNING '+columns.map(ident).join(',');
    let previous=null;
    for(const line of lines){
      const row=JSON.parse(line),rowid=manifest.format===2&&row.rowid===null?null:integer(row.rowid);
      if(manifest.format===1){assert(previous===null||BigInt(rowid)>previous,'Invalid source row order');previous=BigInt(rowid);}
      assert(Array.isArray(row.values)&&row.values.length===descriptor.columns.length,'Invalid row values');
      const values=row.values.map((v,i)=>decode(v,types.get(descriptor.columns[i])));
      if(descriptor.name==='phone_wallpaper_pairs')normalizeWallpaperSelection(JSON.parse(values[descriptor.columns.indexOf('selection')]));
      if(descriptor.name===sharedTurnJournalName){
        const fields=Object.fromEntries(descriptor.columns.map((c,i)=>[c,values[i]]));
        decodeSharedTurnRecord({scope:space.key,reservationId:fields.reservation_id,encoded:fields.record,recordSha256:fields.record_sha});
      }
      if(descriptor.name===dialogueStorageName){
        const fields=Object.fromEntries(descriptor.columns.map((c,i)=>[c,values[i]]));
        if(fields.state!==null)decodeDialogueState(fields.state,space.key,fields.session_id,Number(fields.revision));
      }
      if(descriptor.name==='blobs'){
        const fields=Object.fromEntries(descriptor.columns.map((c,i)=>[c,values[i]]));
        assert(shaPattern.test(fields.sha)&&fields.original_location==='local','Invalid local original');
        const original=row.media?.original,thumb=row.media?.thumb;
        assert(original?.file===fields.sha+'.original'&&thumb?.file===fields.sha+'.thumb'&&original.sha256===fields.sha,'Invalid media reference');
        const o=readPrivate(join(mediaDir,original.file),maxMedia,original),t=readPrivate(join(mediaDir,thumb.file),maxMedia,thumb);
        assert(o.length>0&&t.length>0&&String(o.length)===fields.original_size,'Media size mismatch');
        const staged=files.put({sha:fields.sha,original:o,thumb:t});
        assert(staged.sha===fields.sha&&String(staged.original_size)===fields.original_size&&
          staged.thumb_sha===thumb.sha256&&staged.thumb_size===t.length,'Staged media descriptor mismatch');
        mediaNames.push(original.file,thumb.file);counts.mediaCount++;counts.mediaBytes+=o.length+t.length;
        values.push(rowid,staged.thumb_sha,String(staged.thumb_size));
      }else{
        assert(row.media===undefined,'Unexpected media payload');values.push(rowid);
      }
      const result=await client.query(sql,values);
      assert(result.rowCount===1&&columns.every((c,i)=>{
        const actual=result.rows[0][c],expected=values[i];
        return Buffer.isBuffer(expected)?Buffer.isBuffer(actual)&&actual.equals(expected):actual===expected;
      }),'Inserted row differs from source');
      counts.metadataRows++;
    }
    const result=await client.query('SELECT count(*)::text AS n FROM '+ident(descriptor.name));
    assert(result.rows[0].n===String(descriptor.rows),'PostgreSQL table count mismatch');
    if(descriptor.name===dialogueStorageName){
      const {rows:[usage]}=await client.query('SELECT count(*)::text AS ids,count(state)::text AS active,coalesce(sum(octet_length(state)),0)::text AS bytes FROM ai_dialogue_sessions');
      assert(Number(usage.ids)<=DIALOGUE_ID_LIMIT&&Number(usage.active)<=DIALOGUE_ACTIVE_LIMIT&&Number(usage.bytes)<=DIALOGUE_WORKSPACE_BYTES,'Dialogue storage quota exceeded');
    }
  }
  if(space.key!==null){
    const {rows}=await client.query('SELECT m.session_id,m.consent,m.revision,m.state,d.revision AS dialogue_revision,d.state AS dialogue_state FROM ai_dialogue_memory m LEFT JOIN ai_dialogue_sessions d ON d.session_id=m.session_id LIMIT 65');
    assert(rows.length<=64,'Memory storage quota exceeded');
    for(const r of rows){
      const session=r.dialogue_state==null?null:decodeDialogueState(r.dialogue_state,space.key,r.session_id,Number(r.dialogue_revision));
      decodeStoredMemory({...r,consent:Number(r.consent),revision:Number(r.revision)},session);
    }
  }
  if(space.key!==null){
    const {rows}=await client.query('SELECT request_id,profile_id,currency,ceiling_micros,status,actual_micros,input_tokens,output_tokens,evidence_sha FROM ai_budget_requests LIMIT '+(AI_BUDGET_MAX_ROWS+1));
    budgetSummary(rows.map(r=>({...r,ceiling_micros:Number(r.ceiling_micros),
      actual_micros:r.actual_micros===null?null:Number(r.actual_micros),
      input_tokens:r.input_tokens===null?null:Number(r.input_tokens),
      output_tokens:r.output_tokens===null?null:Number(r.output_tokens)})));
    const cacheRows=(await client.query(cacheRowsSQL)).rows;
    cacheUsageSummary(cacheRows.map(r=>({...r,...Object.fromEntries(['read_tokens','write_tokens','estimated_micros','input_tokens','output_tokens'].map(k=>[k,r[k]===null?null:Number(r[k])]))})));
  }
  if(space.key!==null&&Object.hasOwn(schema.tables,sharedTurnJournalName))await validateSharedTurnJournalSnapshot(client,space.key);
  if(space.key!==null)await validatePostgresInterlocutorSnapshot({client,workspaceKey:space.key});
  else if(includeAIPolicy)await validatePostgresAIPolicyHistory({client});
  const loreRows=(await client.query('SELECT id,revision,state FROM ai_lore_book LIMIT 2')).rows;
  assert(loreRows.length<=1,'Unexpected lore book rows');
  if(loreRows.length){const r=loreRows[0];decodeLoreBook({...r,id:Number(r.id),revision:Number(r.revision)},space.key);}
  exactEntries(mediaDir,mediaNames);
  exactEntries(stagedDir,mediaNames);
  assertCounts(counts,manifest);
  const usage=await client.query('SELECT bytes FROM storage_usage WHERE id=1');
  assert(usage.rowCount===1&&usage.rows[0].bytes===String(counts.mediaBytes),'PostgreSQL media accounting mismatch');
  // Preserve AUTOINCREMENT and explicit album/photo high-water marks even
  // where the highest previously issued ID is no longer present.
  for(const table of identityTables){
    const high=await client.query('SELECT coalesce(max(id),0)::text AS n FROM '+ident(table));
    let n=BigInt(high.rows[0].n);
    if(manifest.format===2&&!(table==='text_records'&&!manifest.sequences[table])){
      const sequence=manifest.sequences[table],last=BigInt(sequence.lastValue);
      assert(last>=1n&&last<2n**63n-1n,'Invalid native sequence value');
      // Album/photo ids are allocated from their explicit high-water tables;
      // their unused identity sequences are preserved exactly, not advanced.
      if(table!=='albums'&&table!=='photos')assert(last+(sequence.isCalled?1n:0n)>n,'Native identity sequence would reuse an ID');
      if(table==='albums'||table==='photos'){
        const {rows:[row]}=await client.query('SELECT last_id FROM '+ident(table==='albums'?'album_id_sequence':'photo_id_sequence')+' WHERE id=1');
        assert(row&&BigInt(row.last_id)>=n,'Invalid native high-water mark');
      }
      await client.query('SELECT setval(pg_get_serial_sequence($1,$2),$3::bigint,$4::boolean)',[schemaName+'.'+table,'id',sequence.lastValue,sequence.isCalled]);
      continue;
    }
    if(table==='albums'||table==='photos'){
      const seq=await client.query('SELECT last_id FROM '+ident(table==='albums'?'album_id_sequence':'photo_id_sequence')+' WHERE id=1');
      assert(seq.rowCount===1,'Missing ID sequence');
      const old=BigInt(seq.rows[0].last_id);assert(old>=n,'Invalid sequence high-water mark');n=old;
    }
    if(['still_posts','still_comments','text_records','conversations','messages'].includes(table)){
      const seq=await client.query('SELECT seq FROM sqlite_sequence WHERE name=$1',[table]);
      if(seq.rowCount){const old=BigInt(seq.rows[0].seq);assert(old>=n,'Invalid AUTOINCREMENT high-water mark');n=old;}
    }
    assert(n>=0n&&n<2n**63n-1n,'ID sequence exhausted');
    await client.query('SELECT setval(pg_get_serial_sequence($1,$2),$3::bigint,false)',[schemaName+'.'+table,'id',(n+1n).toString()]);
  }
  // Foreign keys deferred to permit album/photo/appearance cycles.
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');
  await client.query('SET CONSTRAINTS ALL DEFERRED');
  return counts;
}

export async function importMigrationBundle({bundleRoot,mediaRoot,client,confirm}){
  assert(confirm==='empty-dedicated-velour','Explicit empty dedicated database confirmation required');
  privateDir(bundleRoot);
  const checkout=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  assert(/^bundle-[A-Za-z0-9]+$/.test(basename(bundleRoot))&&!inside(checkout,bundleRoot)&&!inside(bundleRoot,checkout),'Separate private bundle required');
  const root=jsonFile(join(bundleRoot,'manifest.json'));
  assert([1,2,3].includes(root.format)&&Array.isArray(root.workspaces)&&root.workspaces.length<=32,'Invalid root manifest');
  const versioned=root.format===3;
  exactEntries(bundleRoot,['manifest.json','canonical','personal',...(versioned?['migration-history.json']:[])]);
  assert(Object.hasOwn(root,'migrationHistory')===versioned,'Unexpected migration history descriptor');
  let migrationHistory=null;
  if(versioned){
    const d=root.migrationHistory;
    assert(d&&Object.keys(d).sort().join(',')==='bytes,sha256'&&Number.isSafeInteger(d.bytes)&&d.bytes>0&&d.bytes<=16384&&shaPattern.test(d.sha256),'Invalid migration history descriptor');
    migrationHistory=JSON.parse(utf8.decode(readPrivate(join(bundleRoot,'migration-history.json'),16384,d)));
    validateMigrationHistory(migrationHistory);
  }
  const workspaceFormat=versioned?2:root.format,shared=sharedTurnSchemaAt(migrationHistory);
  const personalRoot=join(bundleRoot,'personal');privateDir(personalRoot);
  const keys=new Set(),schemas=new Set(['vu_canonical']);
  const spaces=[{key:null,name:'vu_canonical',...checkSpace(join(bundleRoot,'canonical'),root.canonical,false,workspaceFormat,shared)}];
  for(const w of root.workspaces){
    assert(shaPattern.test(w.key)&&!keys.has(w.key),'Invalid workspace key');keys.add(w.key);
    const name='vu_p_'+w.key.slice(0,52);
    assert(!schemas.has(name),'Workspace schema name collision');schemas.add(name);
    spaces.push({key:w.key,name,...checkSpace(join(personalRoot,w.key),w,true,workspaceFormat,shared)});
  }
  const profileLayouts=new Set(spaces.filter(s=>s.key!==null).map(s=>interlocutorLayout(s.manifest.tables.map(t=>t.name),true)));
  assert(profileLayouts.size<=1,'Mixed interlocutor backup layout');
  exactEntries(personalRoot,[...keys]);
  assertCounts(totalsOf([root.canonical,...root.workspaces]),root.totals);
  validatePrivateMediaRoot(mediaRoot);
  assert(!inside(bundleRoot,mediaRoot)&&!inside(mediaRoot,bundleRoot),'Separate private media staging root required');
  assert(readdirSync(mediaRoot).length===0,'Media staging root must be empty');
  await client.query('BEGIN');
  try{
    await client.query("SET LOCAL search_path TO pg_catalog; SET LOCAL lock_timeout='5s'");
    const target=await client.query("SELECT current_database() AS db,current_setting('server_version_num')::integer AS version,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user");
    const role=target.rows[0];
    assert(role?.db==='velour'&&role.version>=180000&&role.version<190000&&!role.rolsuper&&!role.rolcreaterole&&!role.rolcreatedb&&!role.rolreplication&&!role.rolbypassrls,'Wrong database, PostgreSQL version or privileged role');
    if(versioned)await client.query('SELECT pg_advisory_xact_lock(462017317)');
    await client.query('SELECT pg_advisory_xact_lock(462017318)');
    const nonempty=await client.query("SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_%' UNION ALL SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' LIMIT 1");
    assert(nonempty.rowCount===0,'Destination is not empty');
    await client.query('CREATE SCHEMA vu_registry');
    await client.query("CREATE TABLE vu_registry.workspaces (schema_name text PRIMARY KEY, workspace_key text UNIQUE CHECK(workspace_key ~ '^[0-9a-f]{64}$'), CHECK((schema_name='vu_canonical')=(workspace_key IS NULL)))");
    const result=[];
    for(const space of spaces){
      const counts=await importSpace(client,space,space.name,mediaRoot);result.push(counts);
      await client.query('INSERT INTO vu_registry.workspaces VALUES($1,$2)',[space.name,space.key]);
    }
    exactEntries(mediaRoot,keys.size?['canonical','personal']:['canonical']);
    if(keys.size)exactEntries(join(mediaRoot,'personal'),[...keys]);
    const totals=totalsOf(result);assertCounts(totals,root.totals);
    if(versioned)await restoreMigrationHistory(client,migrationHistory);
    await client.query('COMMIT');
    return {workspaces:spaces.length-1,...totals};
  }catch(error){await client.query('ROLLBACK');throw error;}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  process.umask(0o077);
  let client;
  try{
    assert(process.env.PGDATABASE==='velour'&&process.env.PGHOST&&process.env.PGUSER&&process.env.MIGRATION_IMPORT_CONFIRM==='empty-dedicated-velour','Explicit dedicated target required');
    client=new pg.Client(privatePostgresConfig(process.env,{requirePassword:true}));
    await client.connect();
    const counts=await importMigrationBundle({bundleRoot:process.env.MIGRATION_BUNDLE_ROOT,mediaRoot:process.env.MIGRATION_MEDIA_ROOT,client,confirm:process.env.MIGRATION_IMPORT_CONFIRM});
    console.log('Offline PostgreSQL import verified',counts);
  }catch{console.error('Offline PostgreSQL import failed. Inspect private inputs/target; use a fresh media staging root after failure; no cutover performed.');process.exitCode=1;}
  finally{if(client)await client.end();}
}
