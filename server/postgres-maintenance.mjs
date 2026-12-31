import {captureMigrationHistory} from './postgres-migration-history.mjs';
import {projectedSharedTurnSchema,sharedTurnSchemaAt,sharedTurnEpochName} from './postgres-shared-turn-migration.mjs';
import {validateSharedTurnJournalSnapshot,decodeSharedTurnRecord,sharedTurnJournalName} from './shared-ai-turn-journal.mjs';
import {decodeDialogueState,validateDialogueState} from './postgres-dialogue-storage.mjs';
import {normalizeWallpaperSelection} from './wallpaper-pair-selection.mjs';
import {wallpaperPairName,wallpaperPairTable,wallpaperPairFK,assertWallpaperPairTable} from './wallpaper-pair-schema.mjs';
import {dossierTranslationName,dossierTranslationTable,dossierTranslationFK} from './dossier-translation-schema.mjs';
import {validatePostgresInterlocutorSnapshot} from './postgres-interlocutor-storage.mjs';
import {interlocutorStorageNames,interlocutorStorageTables,interlocutorStorageFKs,interlocutorStorageIndexes,interlocutorLayout,legacyInterlocutorExpected as legacyInterlocutorLayoutExpected} from './interlocutor-storage-schema.mjs';
import {aiAccessPolicyName,aiAccessPolicyTable,legacyAIPolicyExpected,validatePostgresAIPolicyHistory} from './postgres-ai-access-policy.mjs';
import {MAX_NATIVE_BINARY_BYTES} from './media-limits.mjs';
// Operator-only maintenance, never an HTTP endpoint. Stop application and
// relay worker before entering; the advisory lock covers cooperating repositories.
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,fsyncSync,fstatSync,readSync,writeFileSync,
  readdirSync,lstatSync,realpathSync,mkdirSync,mkdtempSync,linkSync,unlinkSync,existsSync} from 'node:fs';
import {join,relative,isAbsolute} from 'node:path';
import {canonicalSchema,personalSchema,identityTables,textRecordsDefinition,textRecordsFK,textRecordsIndex} from './postgres-schema.mjs';
import {themeConstraintState} from './postgres-theme.mjs';
import {characterStorageTables,characterStorageFKs,characterStorageNames} from './character-storage-schema.mjs';
import {dialogueStorageName,dialogueStorageTable} from './dialogue-storage-schema.mjs';
import {memoryStorageName,memoryStorageTable,memoryStorageFK} from './memory-storage-schema.mjs';
import {loreStorageName,loreStorageTable} from './lore-storage-schema.mjs';
import {aiBudgetName,aiBudgetTable,AI_BUDGET_MAX_MICROS,aiCacheName,aiCacheTable,aiCacheFK} from './ai-budget-schema.mjs';
import {openPrivateMediaFiles,validatePrivateMediaRoot,MAX_PRIVATE_OBJECT_BYTES} from './private-media-files.mjs';
import {personalMediaLedgerIndex} from './personal-media-ledger.mjs';

const legacyInterlocutorExpected=(expected,actual,personal)=>legacyAIPolicyExpected(legacyInterlocutorLayoutExpected(expected,actual,personal),actual,personal);
const shaPattern=/^[a-f0-9]{64}$/;
const objectPattern=/^([a-f0-9]{64})\.(original|thumb)$/;
const integerPattern=/^-?(?:0|[1-9][0-9]*)$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const ident=s=>'"'+s.replaceAll('"','""')+'"';
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(!r.startsWith('../')&&!isAbsolute(r));};
function separate(a,b){
  validatePrivateMediaRoot(a);validatePrivateMediaRoot(b);
  assert(!inside(a,b)&&!inside(b,a),'Separate private roots required');
}
function privateDir(path){
  const st=lstatSync(path);
  assert(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o077)===0&&realpathSync(path)===path,'Unsafe private directory');
}
function syncDir(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{fsyncSync(fd);}finally{closeSync(fd);}
}
function privateBytes(path,max=MAX_PRIVATE_OBJECT_BYTES){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const s=fstatSync(fd);
    assert(s.isFile()&&s.uid===process.getuid()&&(s.mode&0o077)===0&&s.size>=0&&s.size<=max,'Invalid private file');
    const data=Buffer.alloc(s.size);let offset=0;
    while(offset<data.length){const n=readSync(fd,data,offset,data.length-offset,null);assert(n>0,'Truncated private file');offset+=n;}
    assert(readSync(fd,Buffer.alloc(1),0,1,null)===0,'Private file changed');
    return data;
  }finally{closeSync(fd);}
}
function writeVerified(path,data){
  const bytes=Buffer.isBuffer(data)?data:Buffer.from(data);
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
  const actual=privateBytes(path,Math.max(bytes.length,1));
  assert(actual.equals(bytes),'Backup readback mismatch');
  return {bytes:bytes.length,sha256:hash(bytes)};
}
function newDir(path){mkdirSync(path,{mode:0o700});return path;}
function json(path,data){return writeVerified(path,JSON.stringify(data,null,2)+'\n');}
function sameNames(actual,expected){return JSON.stringify([...actual].sort())===JSON.stringify([...expected].sort());}
// Earlier offline migrations do not install this later canonical-only table.
const earlierTableNames=(definition,actual)=>Object.keys(definition.tables).filter(n=>n!==wallpaperPairName||actual.includes(n));

async function offline(client,confirm,fn){
  assert(confirm==='velour-offline-maintenance','Explicit offline maintenance confirmation required');
  await client.query('BEGIN');
  try{
    await client.query("SET LOCAL search_path TO pg_catalog; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'");
    const {rows:[r]}=await client.query("SELECT current_database() AS db,current_setting('server_version_num')::integer AS version,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user");
    assert(r?.db==='velour'&&r.version>=180000&&r.version<190000&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolreplication&&!r.rolbypassrls,'Wrong PostgreSQL database or role');
    await client.query('SELECT pg_advisory_xact_lock(462017317)');
    await client.query('SELECT pg_advisory_xact_lock(462017318)');
    // Never compete with a running application/pool. This is a conservative
    // extra guard, not a replacement for the operator's offline procedure.
    const active=await client.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' LIMIT 1");
    assert(active.rowCount===0,'Stop all other Velour database connections first');
    const {rows:spaces}=await client.query('SELECT schema_name AS name,workspace_key AS key FROM vu_registry.workspaces ORDER BY schema_name');
    assert(spaces.length>=1&&spaces.length<=33&&spaces.filter(s=>s.key===null).length===1,'Invalid workspace registry');
    const seen=new Set();
    for(const s of spaces){
      assert(s.key===null?s.name==='vu_canonical':typeof s.key==='string'&&shaPattern.test(s.key)&&s.name==='vu_p_'+s.key.slice(0,52),'Invalid workspace identity');
      assert(!seen.has(s.name),'Duplicate workspace');seen.add(s.name);
    }
    const schemas=await client.query("SELECT nspname FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_%'");
    assert(sameNames(schemas.rows.map(x=>x.nspname),['vu_registry',...seen]),'Unexpected database schema');
    const result=await fn(spaces);
    await client.query('COMMIT');return result;
  }catch(e){await client.query('ROLLBACK');throw e;}
}
function validateLayout(root,spaces){
  const entries=readdirSync(root,{withFileTypes:true});
  for(const entry of entries){
    assert(entry.isDirectory()&&['canonical','personal'].includes(entry.name),'Unexpected media root entry');
    const dir=join(root,entry.name);privateDir(dir);
    if(entry.name==='canonical'){
      for(const child of readdirSync(dir,{withFileTypes:true})){
        assert(child.isDirectory()&&child.name==='media','Unexpected canonical media entry');privateDir(join(dir,child.name));
      }
    }else{
      const keys=new Set(spaces.map(s=>s.key).filter(Boolean));
      for(const workspace of readdirSync(dir,{withFileTypes:true})){
        assert(workspace.isDirectory()&&keys.has(workspace.name),'Unregistered media workspace');
        const scope=join(dir,workspace.name);privateDir(scope);
        for(const child of readdirSync(scope,{withFileTypes:true})){
          assert(child.isDirectory()&&child.name==='media','Unexpected personal media entry');privateDir(join(scope,child.name));
        }
      }
    }
  }
}
async function inspect(client,mediaRoot,s){
  await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
  const {rows}=await client.query('SELECT sha,mime,original_size,original_location,thumb_sha,thumb_size FROM blobs ORDER BY sha');
  const unresolved=s.key===null?(await client.query("SELECT sha FROM media_receipts WHERE state IN ('pending','uncertain','received')")).rows.map(x=>x.sha):[];
  const descriptors=new Map(rows.map(r=>[r.sha,r])),held=new Set(unresolved);
  const remoteRows=rows.filter(r=>r.original_location==='remote'),remoteRecords=new Map(),canonicalReceipts=new Map();
  let remoteBytes=0;
  if(remoteRows.length){
    if(s.key===null){
      const {rows:[identity]}=await client.query('SELECT bot_id,chat_id FROM media_storage_identity WHERE id=1');
      assert(identity?.chat_id&&identity?.bot_id,'Missing Telegram storage identity');
      const confirmed=await client.query(`SELECT sha,size,mime,state,chat_id AS "chatId",
        message_id AS "messageId",file_id AS "fileId",file_unique_id AS "fileUniqueId",
        thread_id AS "threadId" FROM media_receipts WHERE sha=ANY($1::text[])`,
        [remoteRows.map(r=>r.sha)]);
      for(const row of confirmed.rows)canonicalReceipts.set(row.sha,{
        ...row,size:Number(row.size),messageId:Number(row.messageId),
        threadId:row.threadId===null?null:Number(row.threadId)
      });
      for(const d of remoteRows){
        const r=canonicalReceipts.get(d.sha),size=Number(d.original_size);
        assert(r&&r.state==='confirmed'&&r.chatId===identity.chat_id&&
          Number.isSafeInteger(size)&&size>0&&size<=MAX_PRIVATE_OBJECT_BYTES&&
          r.size===size&&r.mime===d.mime&&Number.isSafeInteger(r.messageId)&&r.messageId>0&&
          typeof r.fileId==='string'&&r.fileId.length>0&&
          typeof r.fileUniqueId==='string'&&r.fileUniqueId.length>0,
          'Missing or mismatched confirmed Telegram original');
        remoteBytes+=size;
      }
    }else{
    const receipts=await client.query(`SELECT b.sha,o.original_sha,o.original_size,o.original_mime,
      o.cipher_sha,o.cipher_size,o.key_id,o.format,o.state,
      o.chat_id,o.thread_id,o.message_id,o.file_id,o.file_unique_id
      FROM blobs b JOIN personal_media_outbox o ON o.original_sha=b.sha
      WHERE b.original_location='remote' AND o.state='confirmed'`);
    for(const entry of receipts.rows){
      assert(!remoteRecords.has(entry.sha),'Duplicate remote receipt');
      remoteRecords.set(entry.sha,entry);
    }
    for(const d of remoteRows){
      const o=remoteRecords.get(d.sha),size=Number(d.original_size);
      assert(o&&o.original_sha===d.sha&&o.original_mime===d.mime&&
        Number(o.original_size)===size&&Number.isSafeInteger(size)&&size>0&&
        Number.isSafeInteger(Number(o.cipher_size))&&Number(o.cipher_size)>0&&
        /^[a-f0-9]{64}$/.test(o.cipher_sha)&&
        typeof o.chat_id==='string'&&/^-\d{3,16}$/.test(o.chat_id)&&
        Number.isSafeInteger(Number(o.thread_id))&&Number(o.thread_id)>1&&
        Number.isSafeInteger(Number(o.message_id))&&Number(o.message_id)>0&&
        typeof o.file_id==='string'&&o.file_id.length>0&&
        typeof o.file_unique_id==='string'&&o.file_unique_id.length>0&&
        typeof o.key_id==='string'&&/^[a-z0-9][a-z0-9._-]{0,31}$/.test(o.key_id)&&
        Number(o.format)===1,'Missing or invalid confirmed encrypted personal receipt');
      remoteBytes+=size;
    }
    }
  }
  const directory=s.key===null?join(mediaRoot,'canonical','media'):join(mediaRoot,'personal',s.key,'media');
  // Empty workspaces can exist before their first media write.
  if(!existsSync(directory)){
    assert(rows.length===0,'Referenced media directory missing');
    const {rows:[usage]}=await client.query('SELECT bytes FROM storage_usage WHERE id=1');
    assert(usage?.bytes==='0','Media accounting mismatch');
    return {directory,rows,remoteRecords,canonicalReceipts,remoteBytes,orphans:[],held:0,skipped:0,bytes:0};
  }
  privateDir(directory);
  const files=openPrivateMediaFiles({root:mediaRoot,workspaceKey:s.key});
  let bytes=0;
  for(const d of rows){
    assert(['local','remote'].includes(d.original_location),'Invalid original location');
    if(d.original_location==='local')bytes+=files.read(d,'original').length;
    bytes+=files.read(d,'thumbnail').length;
  }
  const {rows:[usage]}=await client.query('SELECT bytes FROM storage_usage WHERE id=1');
  assert(usage?.bytes===String(bytes),'Media accounting mismatch');
  const entries=readdirSync(directory,{withFileTypes:true}),pairs=new Map();
  let skipped=0,heldCount=0;
  for(const entry of entries){
    const m=objectPattern.exec(entry.name);
    if(!m){
      // Crash-staging directories are retained; all unknown names fail closed.
      if(entry.isDirectory()&&/^\.publish-[A-Za-z0-9]+$/.test(entry.name)){skipped++;continue;}
      throw Error('Unexpected media directory entry');
    }
    const st=lstatSync(join(directory,entry.name));
    assert(st.isFile()&&st.uid===process.getuid()&&(st.mode&0o077)===0,'Unsafe media object');
    if(descriptors.has(m[1]))continue;
    if(held.has(m[1])){heldCount++;continue;}
    const pair=pairs.get(m[1])??{};pair[m[2]]={name:entry.name,mtime:st.mtimeMs};pairs.set(m[1],pair);
  }
  const orphans=[];
  for(const [sha,pair] of pairs){
    if(!pair.original||!pair.thumb){skipped++;continue;}
    const original=privateBytes(join(directory,pair.original.name)),thumb=privateBytes(join(directory,pair.thumb.name));
    assert(original.length>0&&thumb.length>0&&hash(original)===sha,'Orphan integrity mismatch');
    orphans.push({sha,original:{...pair.original,bytes:original.length,sha256:sha},thumb:{...pair.thumb,bytes:thumb.length,sha256:hash(thumb)}});
  }
  return {directory,rows,remoteRecords,canonicalReceipts,remoteBytes,orphans,held:heldCount,skipped,bytes};
}
export async function reconcilePostgresMedia({client,mediaRoot,quarantineRoot,confirm,apply=false,minimumAgeMs=86400000,now=()=>Date.now()}){
  separate(mediaRoot,quarantineRoot);
  assert(typeof apply==='boolean'&&Number.isSafeInteger(minimumAgeMs)&&minimumAgeMs>=86400000,'Minimum orphan age is one day');
  return offline(client,confirm,async spaces=>{
    // Complete validation first: no mutation when any scope is corrupt.
    validateLayout(mediaRoot,spaces);
    const profileLayouts=new Set(),cacheLayouts=new Set();
    for(const s of spaces){
      const names=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const layout=interlocutorLayout(names,s.key!==null);
      if(s.key!==null){profileLayouts.add(layout);cacheLayouts.add(names.includes(aiCacheName));}
    }
    assert(profileLayouts.size<=1&&cacheLayouts.size<=1,'Mixed AI storage migration state');
    const inventories=[];
    for(const s of spaces)inventories.push({s,...await inspect(client,mediaRoot,s)});
    const summary={workspaces:spaces.length-1,objects:0,bytes:0,held:0,skipped:0,quarantined:false};
    const candidates=[];
    const cutoff=now()-minimumAgeMs;
    for(const inv of inventories){
      summary.held+=inv.held;summary.skipped+=inv.skipped;
      for(const pair of inv.orphans){
        if(Math.max(pair.original.mtime,pair.thumb.mtime)>cutoff){summary.skipped++;continue;}
        candidates.push({inv,pair});summary.objects+=2;summary.bytes+=pair.original.bytes+pair.thumb.bytes;
      }
    }
    if(!apply||!candidates.length)return summary;
    // A verified, fsynced hard link preserves the only copy before removing
    // the old directory entry. Never overwrite or recursively delete files.
    assert(lstatSync(mediaRoot).dev===lstatSync(quarantineRoot).dev,'Quarantine must use the same filesystem');
    const output=mkdtempSync(join(quarantineRoot,'quarantine-'));
    const destinations=new Map(),manifest=[];
    for(const {inv,pair} of candidates){
      let dir=destinations.get(inv.s.name);
      if(!dir){dir=newDir(join(output,inv.s.name));destinations.set(inv.s.name,dir);}
      for(const d of [pair.original,pair.thumb]){
        const source=join(inv.directory,d.name),target=join(dir,d.name);
        linkSync(source,target);
        assert(hash(privateBytes(target))===d.sha256,'Quarantine integrity mismatch');
        syncDir(dir);
        manifest.push({scope:inv.s.name,file:d.name,bytes:d.bytes,sha256:d.sha256});
      }
    }
    json(join(output,'manifest.json'),{format:1,objects:manifest});syncDir(output);syncDir(quarantineRoot);
    // Manifest and all copies are durable before any source link is removed.
    for(const {inv,pair} of candidates){
      for(const d of [pair.original,pair.thumb])unlinkSync(join(inv.directory,d.name));
      syncDir(inv.directory);
    }
    return {...summary,quarantined:true,output};
  });
}
function encoded(v,type){
  if(v===null)return null;
  if(type==='integer'){assert(typeof v==='string'&&integerPattern.test(v),'Invalid native integer');return {integer:v};}
  if(type==='binary'){
    assert(Buffer.isBuffer(v)&&v.length<=MAX_NATIVE_BINARY_BYTES,'Invalid native binary payload');
    return {base64:v.toString('base64')};
  }
  assert(typeof v==='string'&&!v.includes('\0'),'Invalid native text');return v;
}
async function exportSpace(client,s,inv,dest,mediaRoot,fetchRemoteOriginal,fetchPersonalOriginal,shared){
  const v4=shared?projectedSharedTurnSchema():null;
  const schema=v4?(s.key===null?v4.canonical:v4.personal):(s.key===null?canonicalSchema:personalSchema);
  await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
  const existing=await client.query("SELECT tablename FROM pg_tables WHERE schemaname=$1",[s.name]);
  const actualNames=existing.rows.map(r=>r.tablename);
  const optional=s.key!==null?['personal_media_outbox',aiCacheName,dossierTranslationName]:[dossierTranslationName,wallpaperPairName];
  const required=legacyInterlocutorExpected(Object.keys(schema.tables),actualNames,s.key!==null)
    .filter(n=>!optional.includes(n)||actualNames.includes(n));
  assert(sameNames(actualNames,required),
    'Unexpected native table set');
  if(shared&&s.key!==null)await validateSharedTurnJournalSnapshot(client,s.key);
  if(s.key!==null&&interlocutorLayout(actualNames,true)==='current')await validatePostgresInterlocutorSnapshot({client,workspaceKey:s.key});
  if(s.key===null&&actualNames.includes(aiAccessPolicyName))await validatePostgresAIPolicyHistory({client});
  const tableDir=newDir(join(dest,'tables')),mediaDir=newDir(join(dest,'media'));
  const tables=[],files=inv.rows.length?openPrivateMediaFiles({root:mediaRoot,workspaceKey:s.key}):null;
  let metadataRows=0,mediaBytes=0,mediaCount=0;
  for(const [name,definition] of Object.entries(schema.tables)){
    if(!actualNames.includes(name))continue; // pre-upgrade personal snapshots
    const columns=definition.columns.map(c=>c[0]),extra=name==='blobs'?['thumb_sha','thumb_size']:[];
    const fields=[...columns,'migration_rowid',...extra];
    const actual=await client.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,name]);
    assert(sameNames(actual.rows.map(r=>r.column_name),fields),'Unexpected native table columns');
    const result=name==='sessions'?{rows:[]}:await client.query('SELECT '+fields.map(ident).join(',')+' FROM '+ident(name)+' ORDER BY '+fields.map(ident).join(',')+' LIMIT 100001');
    assert(result.rows.length<=100000,'Native backup row limit exceeded');
    const lines=[];let length=0;
    for(const r of result.rows){
      // A native restore needs local original bytes, so remote-only source
      // metadata is normalized exclusively in the exported snapshot.
      const copy={...r};
      if(name===wallpaperPairName)normalizeWallpaperSelection(JSON.parse(copy.selection));
      if(name==='blobs'&&r.original_location==='remote')copy.original_location='local';
      if(name==='storage_usage'&&inv.remoteBytes)
        copy.bytes=(BigInt(r.bytes)+BigInt(inv.remoteBytes)).toString();
      const row={rowid:encoded(copy.migration_rowid,'integer'),values:definition.columns.map(([c,t])=>encoded(copy[c],t))};
      if(name==='blobs'){
        const canonicalReceipt=inv.canonicalReceipts.get(r.sha);
        const personalReceipt=inv.remoteRecords.get(r.sha);
        const original=canonicalReceipt?await fetchRemoteOriginal(canonicalReceipt)
          :personalReceipt?await fetchPersonalOriginal(s.key,personalReceipt)
          :files.read(r,'original');
        const thumb=files.read(r,'thumbnail'),o=r.sha+'.original',t=r.sha+'.thumb';
        assert(Buffer.isBuffer(original)&&original.length===Number(r.original_size)&&
          original.length>0&&original.length<=MAX_PRIVATE_OBJECT_BYTES&&hash(original)===r.sha,
          'Remote encrypted original recovery failed integrity verification');
        row.media={original:{file:o,...writeVerified(join(mediaDir,o),original)},thumb:{file:t,...writeVerified(join(mediaDir,t),thumb)}};
        mediaCount++;mediaBytes+=original.length+thumb.length;
      }
      const line=JSON.stringify(row)+'\n';length+=Buffer.byteLength(line);
      assert(length<=64*1024*1024,'Native backup table byte limit exceeded');lines.push(line);
    }
    const descriptor=writeVerified(join(tableDir,name+'.jsonl'),lines.join(''));
    metadataRows+=result.rows.length;tables.push({name,columns,rows:result.rows.length,...descriptor});
  }
  const sequences={};
  for(const table of identityTables){
    // Name is generated from a static, reviewed PostgreSQL identity definition.
    const sequence=table+'_id_seq';
    const {rows:[r]}=await client.query('SELECT last_value,is_called FROM '+ident(sequence));
    assert(integerPattern.test(r.last_value)&&typeof r.is_called==='boolean','Invalid native sequence');
    sequences[table]={lastValue:r.last_value,isCalled:r.is_called};
  }
  assert(mediaBytes===inv.bytes+inv.remoteBytes&&mediaCount===inv.rows.length,'Native backup media count mismatch');
  syncDir(tableDir);syncDir(mediaDir);
  const manifest=json(join(dest,'manifest.json'),{format:2,personal:s.key!==null,tables,sequences,mediaCount,mediaBytes,metadataRows});
  syncDir(dest);return {mediaCount,mediaBytes,metadataRows,manifest};
}
export async function backupPostgres({client,mediaRoot,backupRoot,confirm,fetchRemoteOriginal=null,fetchPersonalOriginal=null}){
  separate(mediaRoot,backupRoot);
  return offline(client,confirm,async spaces=>{
    const migrationHistory=await captureMigrationHistory(client),shared=sharedTurnSchemaAt(migrationHistory);
    const {rows:[marker]}=await client.query('SELECT to_regclass($1)::text AS name',['vu_canonical.'+sharedTurnEpochName]);
    assert(Boolean(marker?.name)===shared,'Shared turn epoch/history mismatch');
    validateLayout(mediaRoot,spaces);
    const inventories=[];
    for(const s of spaces)inventories.push({s,...await inspect(client,mediaRoot,s)});
    assert(inventories.every(inv=>inv.s.key!==null||!inv.remoteBytes||typeof fetchRemoteOriginal==='function'),
      'Remote-only backup requires verified private Telegram readback');
    assert(inventories.every(inv=>inv.s.key===null||!inv.remoteBytes||typeof fetchPersonalOriginal==='function'),
      'Remote-only backup requires verified encrypted Telegram readback');
    const output=mkdtempSync(join(backupRoot,'bundle-'));
    const personal=newDir(join(output,'personal')),workspaces=[];
    let canonical=null;
    for(const inv of inventories){
      const {s}=inv;
      const dest=newDir(s.key===null?join(output,'canonical'):join(personal,s.key));
      const info=await exportSpace(client,s,inv,dest,mediaRoot,fetchRemoteOriginal,fetchPersonalOriginal,shared);
      if(s.key===null)canonical=info;else workspaces.push({key:s.key,...info});
    }
    const totals=[canonical,...workspaces].reduce((a,b)=>({mediaCount:a.mediaCount+b.mediaCount,mediaBytes:a.mediaBytes+b.mediaBytes,metadataRows:a.metadataRows+b.metadataRows}),{mediaCount:0,mediaBytes:0,metadataRows:0});
    syncDir(personal);
    const historyDescriptor=migrationHistory===null?null:json(join(output,'migration-history.json'),migrationHistory);
    json(join(output,'manifest.json'),{format:historyDescriptor?3:2,canonical,workspaces,totals,
      ...(historyDescriptor?{migrationHistory:historyDescriptor}:{})});
    syncDir(output);syncDir(backupRoot);
    return {output,workspaces:workspaces.length,...totals};
  });
}

// #159: deliberate additive migration across all registered personal spaces.
// Application writers must be stopped before this maintenance transaction.
export async function upgradePostgresPersonalLedger({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const personal=spaces.filter(s=>s.key!==null),pending=[];
    for(const s of personal){
      const definition=personalSchema;
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(definition,actual),actual,true);
      const exists=actual.includes('personal_media_outbox');
      assert(sameNames(actual,exists?expected:expected.filter(n=>n!=='personal_media_outbox')),
        'Unexpected personal ledger schema layout');
      if(!exists){pending.push(s);continue;}
      const columns=(await client.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',
        [s.name,'personal_media_outbox'])).rows.map(r=>r.column_name);
      assert(sameNames(columns,[...definition.tables.personal_media_outbox.columns.map(c=>c[0]),'migration_rowid']),
        'Unexpected personal ledger column layout');
      const {rows:[usage]}=await client.query('SELECT count(*)::text AS n FROM '+ident(s.name)+'.personal_media_outbox');
      assert(usage&&/^\d+$/.test(usage.n),'Invalid ledger');
    }
    assert(pending.length===0||pending.length===personal.length,'Mixed personal ledger migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      await client.query(personalSchema.tables.personal_media_outbox.ddl);
      await client.query(personalMediaLedgerIndex);
    }
    return {workspaces:personal.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

// #114: add only the empty text record table, in one exclusive offline
// transaction. Existing rows, sequences, permissions and media are untouched.
export async function upgradePostgresTextRecords({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const pending=[];
    for(const s of spaces){
      const definition=s.key===null?canonicalSchema:personalSchema;
      const existing=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(definition,existing),existing,s.key!==null);
      const complete=sameNames(existing,expected);
      assert(complete||sameNames(existing,expected.filter(n=>n!=='text_records')),'Unexpected workspace table layout');
      if(!complete)pending.push(s);
      else{
        const columns=(await client.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,'text_records'])).rows.map(r=>r.column_name);
        assert(sameNames(columns,[...textRecordsDefinition.columns.map(c=>c[0]),'migration_rowid']),'Unexpected text record columns');
      }
    }
    assert(pending.length===0||pending.length===spaces.length,'Mixed workspace migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      await client.query(textRecordsDefinition.ddl);
      await client.query(textRecordsFK);
      await client.query(textRecordsIndex);
    }
    return {workspaces:spaces.length,pending:pending.length,applied:apply?pending.length:0};
  });
}


// #155: expand only the existing dated-theme check in each registered schema.
// A recognized old or new definition is required; unknown/mixed layouts fail closed.
export async function upgradePostgresWalnutTheme({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const pending=[];
    for(const s of spaces){
      const state=await themeConstraintState(client,s.name);
      if(state==='old')pending.push(s);
    }
    assert(pending.length===0||pending.length===spaces.length,'Mixed theme migration state');
    if(apply)for(const s of pending){
      await client.query('ALTER TABLE '+ident(s.name)+`.phone_theme_versions DROP CONSTRAINT phone_theme_versions_theme_check, ADD CONSTRAINT phone_theme_versions_theme_check CHECK(theme IN('graphite','champagne','velvet','gunmetal','walnut'))`);
      assert(await themeConstraintState(client,s.name)==='current','Theme constraint verification failed');
    }
    return {workspaces:spaces.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

// #159 + #171: coupled additive schema migration for pre-release databases.
// The original two independent migrators each expected the other's new tables,
// so neither could run on an untouched deployment. This single offline
// transaction verifies both layouts and installs every missing table and FK.
export async function upgradePostgresReleaseSchemas({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const jobs=[];
    let missingCharacter=0,missingLedger=0;
    for(const s of spaces){
      const definition=s.key===null?canonicalSchema:personalSchema;
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name]))
        .rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(definition,actual),actual,s.key!==null);
      const missing=expected.filter(n=>!actual.includes(n));
      const extra=actual.filter(n=>!expected.includes(n));
      const charCount=characterStorageNames.filter(n=>actual.includes(n)).length;
      const ledgerPresent=s.key===null?false:actual.includes('personal_media_outbox');
      assert(!extra.length&&missing.every(n=>characterStorageNames.includes(n)||
        (s.key!==null&&n==='personal_media_outbox')),
        'Unexpected release schema layout');
      assert(charCount===0||charCount===characterStorageNames.length,
        'Partial character table migration');
      const needCharacter=charCount===0,needLedger=s.key!==null&&!ledgerPresent;
      if(!needCharacter){
        for(const [name,table] of Object.entries(characterStorageTables)){
          const columns=(await client.query(
            'SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',
            [s.name,name])).rows;
          const expectedCols=[...table.columns,['migration_rowid','integer']]
            .map(([n,t])=>n+':'+(t==='integer'?'bigint':'text'));
          assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),expectedCols),
            'Unexpected character table columns');
        }
        const fk=(await client.query("SELECT conname FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname=$1 AND c.conname IN ('character_drafts_phone_fk','character_versions_phone_fk','character_drafts_version_fk') AND c.contype='f' AND c.condeferrable AND c.condeferred AND c.convalidated",
          [s.name])).rows.map(r=>r.conname);
        assert(fk.length===3&&new Set(fk).size===3,
          'Unexpected character storage foreign keys');
      }
      if(s.key!==null&&ledgerPresent){
        const cols=(await client.query(
          'SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',
          [s.name,'personal_media_outbox'])).rows;
        const expectedCols=[...definition.tables.personal_media_outbox.columns,['migration_rowid','integer']]
          .map(([n,t])=>n+':'+(t==='integer'?'bigint':t==='binary'?'bytea':'text'));
        assert(sameNames(cols.map(r=>r.column_name+':'+r.data_type),expectedCols),
          'Unexpected personal ledger columns');
      }
      if(needCharacter)missingCharacter++;
      if(needLedger)missingLedger++;
      jobs.push({s,needCharacter,needLedger});
    }
    const totalPersonal=spaces.filter(s=>s.key!==null).length;
    assert(missingCharacter===0||missingCharacter===spaces.length,
      'Mixed character migration state');
    assert(missingLedger===0||missingLedger===totalPersonal,
      'Mixed personal ledger migration state');
    if(apply)for(const {s,needCharacter,needLedger} of jobs){
      if(!needCharacter&&!needLedger)continue;
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      if(needLedger){
        await client.query(personalSchema.tables.personal_media_outbox.ddl);
        await client.query(personalMediaLedgerIndex);
      }
      if(needCharacter){
        for(const table of Object.values(characterStorageTables))await client.query(table.ddl);
        for(const fk of characterStorageFKs)await client.query(fk);
      }
    }
    return {
      workspaces:spaces.length,personalWorkspaces:totalPersonal,
      characterPending:missingCharacter,personalLedgerPending:missingLedger,
      characterApplied:apply?missingCharacter:0,
      personalLedgerApplied:apply?missingLedger:0
    };
  });
}

// #171: all registered workspaces are migrated together, never at startup.
export async function upgradePostgresCharacterStorage({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const pending=[];
    for(const s of spaces){
      const definition=s.key===null?canonicalSchema:personalSchema;
      const existing=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(definition,existing),existing,s.key!==null);
      const complete=sameNames(existing,expected);
      assert(complete||sameNames(existing,expected.filter(n=>!characterStorageNames.includes(n))),'Unexpected workspace table layout');
      if(!complete){pending.push(s);continue;}
      for(const [name,table] of Object.entries(characterStorageTables)){
        const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,name])).rows;
        const expectedColumns=[...table.columns,['migration_rowid','integer']].map(([n,t])=>n+':'+(t==='integer'?'bigint':'text'));
        assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),expectedColumns),'Unexpected character storage columns');
      }
      const constraints=(await client.query("SELECT conname FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname=$1 AND c.conname IN ('character_drafts_phone_fk','character_versions_phone_fk','character_drafts_version_fk') AND c.contype='f' AND c.condeferrable AND c.condeferred AND c.convalidated",[s.name])).rows.map(r=>r.conname);
      assert(constraints.length===3&&new Set(constraints).size===3,'Unexpected character storage foreign keys');
    }
    assert(pending.length===0||pending.length===spaces.length,'Mixed workspace migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      for(const table of Object.values(characterStorageTables))await client.query(table.ddl);
      for(const fk of characterStorageFKs)await client.query(fk);
    }
    return {workspaces:spaces.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

// #186: after all preceding offline upgrades, add the personal-only table.
export async function upgradePostgresDialogueStorage({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const personal=spaces.filter(s=>s.key!==null),pending=[];
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(s.key===null?canonicalSchema:personalSchema,actual),actual,s.key!==null).filter(n=>n!==memoryStorageName||actual.includes(n));
      const complete=sameNames(actual,expected);
      assert(complete||s.key!==null&&!actual.includes(memoryStorageName)&&sameNames(actual,expected.filter(n=>n!==dialogueStorageName)),'Unexpected workspace table layout');
      if(!complete){pending.push(s);continue;}
      if(s.key===null)continue;
      const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,dialogueStorageName])).rows;
      assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),['session_id:text','revision:bigint','state:text','migration_rowid:bigint']),'Unexpected dialogue storage columns');
      const {rows:[pk]}=await client.query("SELECT count(*)::text AS n FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=$2 AND c.contype='p' AND pg_get_constraintdef(c.oid)='PRIMARY KEY (session_id)'",[s.name,dialogueStorageName]);
      assert(pk.n==='1','Unexpected dialogue storage primary key');
    }
    assert(pending.length===0||pending.length===personal.length,'Mixed dialogue migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      await client.query(dialogueStorageTable.ddl);
    }
    return {workspaces:personal.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

export async function upgradePostgresMemoryStorage({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const personal=spaces.filter(s=>s.key!==null),pending=[];
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(s.key===null?canonicalSchema:personalSchema,actual),actual,s.key!==null);
      const complete=sameNames(actual,expected);
      assert(complete||s.key!==null&&sameNames(actual,expected.filter(n=>n!==memoryStorageName)),'Unexpected workspace table layout');
      if(!complete){pending.push(s);continue;}
      if(s.key===null)continue;
      const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,memoryStorageName])).rows;
      assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),['session_id:text','consent:bigint','revision:bigint','state:text','migration_rowid:bigint']),'Unexpected memory storage columns');
      const {rows:[constraints]}=await client.query("SELECT count(*) FILTER(WHERE c.contype='p' AND pg_get_constraintdef(c.oid)='PRIMARY KEY (session_id)')::text AS pk,count(*) FILTER(WHERE c.contype='f' AND c.conname='ai_dialogue_memory_session_fk' AND c.condeferrable AND c.condeferred AND c.convalidated AND c.confdeltype='c')::text AS fk FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=$2",[s.name,memoryStorageName]);
      assert(constraints.pk==='1'&&constraints.fk==='1','Unexpected memory storage constraints');
    }
    assert(pending.length===0||pending.length===personal.length,'Mixed memory migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      await client.query(memoryStorageTable.ddl);
      await client.query(memoryStorageFK);
    }
    return {workspaces:personal.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

export async function upgradePostgresLoreStorage({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const pending=[];
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(s.key===null?canonicalSchema:personalSchema,actual),actual,s.key!==null);
      const complete=sameNames(actual,expected);
      assert(complete||sameNames(actual,expected.filter(n=>n!==loreStorageName)),'Unexpected workspace table layout');
      if(!complete){pending.push(s);continue;}
      const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,loreStorageName])).rows;
      assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),['id:bigint','revision:bigint','state:text','migration_rowid:bigint']),'Unexpected lore storage columns');
      const {rows:[pk]}=await client.query("SELECT count(*)::text AS n FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=$2 AND c.contype='p' AND pg_get_constraintdef(c.oid)='PRIMARY KEY (id)'",[s.name,loreStorageName]);
      assert(pk.n==='1','Unexpected lore storage primary key');
    }
    assert(pending.length===0||pending.length===spaces.length,'Mixed lore migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      await client.query(loreStorageTable.ddl);
    }
    return {workspaces:spaces.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

export async function upgradePostgresAIBudget({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const personal=spaces.filter(s=>s.key!==null),pending=[];
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(s.key===null?canonicalSchema:personalSchema,actual),actual,s.key!==null).filter(n=>n!==aiCacheName||actual.includes(n));
      const complete=sameNames(actual,expected);
      assert(complete||s.key!==null&&!actual.includes(aiCacheName)&&sameNames(actual,expected.filter(n=>n!==aiBudgetName)),'Unexpected workspace table layout');
      if(!complete){pending.push(s);continue;}
      if(s.key===null)continue;
      const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,aiBudgetName])).rows;
      assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),['request_id:text','profile_id:text','currency:text','ceiling_micros:bigint','status:text','actual_micros:bigint','input_tokens:bigint','output_tokens:bigint','evidence_sha:text','migration_rowid:bigint']),'Unexpected budget ledger columns');
      const {rows:[constraints]}=await client.query("SELECT count(*) FILTER(WHERE c.contype='p' AND pg_get_constraintdef(c.oid)='PRIMARY KEY (request_id)')::text AS pk,count(*) FILTER(WHERE c.contype='c' AND c.conname='ai_budget_outcome_check' AND c.convalidated)::text AS outcome FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=$2",[s.name,aiBudgetName]);
      assert(constraints.pk==='1'&&constraints.outcome==='1','Unexpected budget ledger constraints');
    }
    assert(pending.length===0||pending.length===personal.length,'Mixed budget migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      await client.query(aiBudgetTable.ddl);
    }
    return {workspaces:personal.length,pending:pending.length,applied:apply?pending.length:0};
  });
}
// Explicit offline operator action only; evidence digest is a reference to
// externally verified provider billing, NOT proof or automatic reconciliation.
export async function reconcilePostgresAIRequest({client,confirm,workspaceKey,requestId,profileId,currency,actualMicros,evidenceSha,sharedEvidence=null}){
  assert(typeof workspaceKey==='string'&&shaPattern.test(workspaceKey)&&typeof requestId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(requestId)&&
    typeof profileId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(profileId)&&typeof currency==='string'&&/^[A-Z]{3}$/.test(currency)&&
    Number.isSafeInteger(actualMicros)&&actualMicros>=0&&actualMicros<=AI_BUDGET_MAX_MICROS&&typeof evidenceSha==='string'&&shaPattern.test(evidenceSha),'Invalid reconciliation evidence');
  const evidence=sharedEvidence===null?null:structuredClone(sharedEvidence);
  return offline(client,confirm,async spaces=>{
    const space=spaces.find(s=>s.key===workspaceKey);
    assert(space,'Unknown personal workspace');
    const {rows:[layout]}=await client.query('SELECT to_regclass($1) IS NOT NULL AS marker,to_regclass($2) IS NOT NULL AS journal',
      ['vu_canonical.'+sharedTurnEpochName,space.name+'.'+sharedTurnJournalName]);
    let journal=null;
    if(layout.marker||layout.journal){
      assert(layout.marker&&layout.journal&&sharedTurnSchemaAt(await captureMigrationHistory(client)),
        'Shared turn recovery requires exact versioned schema');
      const {rows:[r]}=await client.query('SELECT record,record_sha FROM '+ident(space.name)+'.'+sharedTurnJournalName+' WHERE reservation_id=$1',[requestId]);
      if(r)journal={record:decodeSharedTurnRecord({scope:workspaceKey,reservationId:requestId,encoded:r.record,recordSha256:r.record_sha}),sha:r.record_sha};
    }
    await client.query('SET LOCAL search_path TO '+ident(space.name)+',pg_catalog');
    if(journal||evidence!==null){
      assert(journal&&evidence&&typeof evidence==='object'&&!Array.isArray(evidence)&&
        Object.keys(evidence).length===2&&Object.hasOwn(evidence,'journalSha256')&&Object.hasOwn(evidence,'outcome')&&
        evidence.journalSha256===journal.sha&&
        (evidence.outcome==='verified-no-charge'?actualMicros===0:evidence.outcome==='verified-charge'&&actualMicros>0),
        'Explicit shared journal reconciliation evidence required');
      const {record}=journal,b=record.evidence.binding;
      assert(currency==='USD'&&profileId===record.audience.profileId,'Shared reconciliation audience mismatch');
      const {rows:[hold]}=await client.query('SELECT status,profile_id,currency,ceiling_micros,actual_micros,evidence_sha FROM ai_budget_requests WHERE request_id=$1',[requestId]);
      assert(hold&&hold.profile_id===profileId&&hold.currency===currency&&hold.ceiling_micros===String(record.ceilingMicros),
        'Shared reconciliation hold mismatch');
      // A repeated digest in a different ledger row is not new proof. This
      // does not independently authenticate the external invoice or its ID.
      for(const s of spaces.filter(s=>s.key!==null)){
        const {rowCount}=await client.query('SELECT 1 FROM '+ident(s.name)+'.ai_budget_requests WHERE evidence_sha=$1 AND status=\'reconciled\''+
          (s.key===workspaceKey?' AND request_id<>$2':'')+' LIMIT 1',s.key===workspaceKey?[evidenceSha,requestId]:[evidenceSha]);
        assert(rowCount===0,'Shared reconciliation evidence already used');
      }
      const replayed=hold.status==='reconciled';
      assert(replayed?hold.actual_micros===String(actualMicros)&&hold.evidence_sha===evidenceSha:
        ['pending','uncertain'].includes(hold.status),'Unknown or conflicting reconciliation');
      const {rows:[dialogue]}=await client.query('SELECT revision,state FROM ai_dialogue_sessions WHERE session_id=$1',[b.sessionId]);
      const revision=Number(dialogue?.revision),terminal=b.sessionRevision+2;
      assert(dialogue&&Number.isSafeInteger(revision)&&revision>=0&&revision<=201,'Shared reconciliation dialogue missing');
      if(dialogue.state===null){
        // Deletion is a durable tombstone; never reinsert text or change it.
        assert(replayed?revision>=terminal:revision===terminal,'Shared reconciliation tombstone mismatch');
      }else{
        const state=decodeDialogueState(dialogue.state,workspaceKey,b.sessionId,revision);
        const attempt=state.attempts[b.sessionRevision/2];
        assert(state.characterWorkspaceKey===b.characterWorkspaceKey&&state.phoneId===b.phoneId&&state.version===b.characterVersion&&
          state.profileId===b.profileId&&attempt?.requestId===b.requestId&&attempt.textHash===b.payloadSha256,'Shared reconciliation dialogue mismatch');
        if(replayed){
          assert(revision>=terminal&&attempt.status==='failed','Shared reconciliation replay mismatch');
        }else{
          assert(revision===terminal-1&&state.pending?.requestId===b.requestId&&attempt.status==='pending','Shared reconciliation pending mismatch');
          const next=validateDialogueState({...state,revision:terminal,pending:null,
            attempts:[...state.attempts.slice(0,-1),{...attempt,status:'failed'}]},workspaceKey,b.sessionId,terminal);
          const changed=await client.query('UPDATE ai_dialogue_sessions SET revision=$1,state=$2 WHERE session_id=$3 AND revision=$4 AND state IS NOT NULL',
            [terminal,JSON.stringify(next),b.sessionId,revision]);
          assert(changed.rowCount===1,'Shared reconciliation dialogue conflict');
        }
      }
      if(!replayed){
        // Actual verified charge may exceed the original ceiling: account for
        // it honestly; admission subsequently refuses further overspend.
        const changed=await client.query("UPDATE ai_budget_requests SET status='reconciled',actual_micros=$1,evidence_sha=$2 WHERE request_id=$3 AND status=$4",
          [actualMicros,evidenceSha,requestId,hold.status]);
        assert(changed.rowCount===1,'Shared reconciliation budget conflict');
      }
      return {reconciled:true,replayed,dialogue:dialogue.state===null?'deleted':'failed',dispatchAllowed:false};
    }
    const result=await client.query("UPDATE ai_budget_requests SET status='reconciled',actual_micros=$1,evidence_sha=$2 WHERE request_id=$3 AND profile_id=$4 AND currency=$5 AND status IN('pending','uncertain')",
      [actualMicros,evidenceSha,requestId,profileId,currency]);
    if(result.rowCount===1)return {reconciled:true,replayed:false};
    const {rows:[r]}=await client.query('SELECT status,actual_micros,evidence_sha FROM ai_budget_requests WHERE request_id=$1 AND profile_id=$2 AND currency=$3',[requestId,profileId,currency]);
    assert(r?.status==='reconciled'&&r.actual_micros===String(actualMicros)&&r.evidence_sha===evidenceSha,'Unknown or conflicting reconciliation');
    return {reconciled:true,replayed:true};
  });
}

export async function upgradePostgresAICache({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const personal=spaces.filter(s=>s.key!==null),pending=[];
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyInterlocutorExpected(earlierTableNames(s.key===null?canonicalSchema:personalSchema,actual),actual,s.key!==null);
      const complete=sameNames(actual,expected);
      assert(complete||s.key!==null&&sameNames(actual,expected.filter(n=>n!==aiCacheName)),'Unexpected workspace table layout');
      if(!complete){pending.push(s);continue;}
      if(s.key===null)continue;
      const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,aiCacheName])).rows;
      assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),['request_id:text','read_tokens:bigint','write_tokens:bigint','estimated_micros:bigint','migration_rowid:bigint']),'Unexpected cache usage columns');
      const {rows:[constraints]}=await client.query("SELECT count(*) FILTER(WHERE c.contype='p' AND pg_get_constraintdef(c.oid)='PRIMARY KEY (request_id)')::text AS pk,count(*) FILTER(WHERE c.contype='c' AND c.conname='ai_cache_estimate_check' AND c.convalidated)::text AS estimate,count(*) FILTER(WHERE c.contype='f' AND c.conname='ai_cache_request_fk' AND c.condeferrable AND c.condeferred AND c.convalidated AND c.confdeltype='c')::text AS fk FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=$2",[s.name,aiCacheName]);
      assert(constraints.pk==='1'&&constraints.estimate==='1'&&constraints.fk==='1','Unexpected cache usage constraints');
    }
    assert(pending.length===0||pending.length===personal.length,'Mixed cache migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      await client.query(aiCacheTable.ddl);
      await client.query(aiCacheFK);
    }
    return {workspaces:personal.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

// #235: additive private schema upgrade. The preceding cache migration must
// already be complete; no table/column alterations or data backfill.
export async function upgradePostgresInterlocutors({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const personal=spaces.filter(s=>s.key!==null),pending=[];
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const names=earlierTableNames(s.key===null?canonicalSchema:personalSchema,actual);
      const layout=interlocutorLayout(actual,s.key!==null);
      const expected=legacyInterlocutorExpected(names,actual,s.key!==null);
      assert(sameNames(actual,expected),'Unexpected workspace table layout; complete preceding upgrades first');
      if(s.key===null)continue;
      if(layout==='absent'){pending.push(s);continue;}
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      for(const [name,table] of Object.entries(interlocutorStorageTables)){
        const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,name])).rows;
        const expectedColumns=[...table.columns,['migration_rowid','integer']].map(([n,t])=>n+':'+(t==='integer'?'bigint':'text'));
        assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),expectedColumns),'Unexpected interlocutor columns');
      }
      const pk=(await client.query("SELECT t.relname,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=ANY($2::text[]) AND c.contype='p'",[s.name,interlocutorStorageNames])).rows;
      assert(sameNames(pk.map(r=>r.relname+':'+r.definition),[
        'ai_interlocutor_profiles:PRIMARY KEY (persona_id)','ai_interlocutor_relationships:PRIMARY KEY (persona_id, phone_id, version)','ai_interlocutor_grants:PRIMARY KEY (session_id)']),'Unexpected interlocutor primary keys');
      const fks=(await client.query("SELECT t.relname,c.conname,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=ANY($2::text[]) AND c.contype='f' AND c.convalidated",[s.name,interlocutorStorageNames])).rows;
      const normalizeFK=v=>v.replace(/\s+/g,' ').replace(/\s*([(),])\s*/g,'$1');
      const expectedFKs=interlocutorStorageFKs.map(sql=>{const m=sql.match(/^ALTER TABLE (\w+) ADD CONSTRAINT (\w+) (.+)$/);return m[1]+':'+m[2]+':'+normalizeFK(m[3]);});
      assert(sameNames(fks.map(r=>r.relname+':'+r.conname+':'+normalizeFK(r.definition)),expectedFKs),'Unexpected interlocutor foreign keys');
      const indexes=(await client.query('SELECT indexname FROM pg_indexes WHERE schemaname=$1 AND tablename=ANY($2::text[])',[s.name,interlocutorStorageNames])).rows.map(r=>r.indexname);
      assert(interlocutorStorageIndexes.every(sql=>indexes.includes(sql.split(' ')[2])),'Missing interlocutor indexes');
    }
    assert(pending.length===0||pending.length===personal.length,'Mixed interlocutor migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      for(const table of Object.values(interlocutorStorageTables))await client.query(table.ddl);
      for(const fk of interlocutorStorageFKs)await client.query(fk);
      for(const index of interlocutorStorageIndexes)await client.query(index);
    }
    return {workspaces:personal.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

// #278: canonical-only additive migration. Existing runtime may continue
// with absent policy (shared AI denied); old binaries require schema rollback
// or a new compatible image, so production installation is a separate gate.
export async function upgradePostgresAIAccessPolicy({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    let pending=0;
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const required=earlierTableNames(s.key===null?canonicalSchema:personalSchema,actual);
      const expected=legacyAIPolicyExpected(required,actual,s.key!==null);
      assert(sameNames(actual,expected),'Unexpected workspace table layout; complete preceding upgrades first');
      if(s.key!==null)continue;
      if(!actual.includes(aiAccessPolicyName)){pending=1;continue;}
      const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,aiAccessPolicyName])).rows;
      assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type),['revision:bigint','state:text','state_sha:text','migration_rowid:bigint']),'Unexpected AI policy columns');
      const constraints=(await client.query("SELECT c.contype,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=$2 AND c.convalidated",[s.name,aiAccessPolicyName])).rows;
      assert(constraints.filter(c=>c.contype==='p'&&c.definition==='PRIMARY KEY (revision)').length===1,'Unexpected AI policy primary key');
      await validatePostgresAIPolicyHistory({client});
    }
    if(apply&&pending){
      const {rows:[journal]}=await client.query("SELECT to_regclass('vu_registry.migration_history') IS NOT NULL AS present");
      assert(journal?.present===false,'Versioned migration journal requires ordered executor');
      await client.query('SET LOCAL search_path TO vu_canonical,pg_catalog');
      await client.query(aiAccessPolicyTable.ddl);
      await validatePostgresAIPolicyHistory({client});
    }
    return {pending,applied:apply?pending:0};
  });
}

// #280: explicit additive maintenance, never from application startup.
export async function upgradePostgresDossierTranslations({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    const pending=[];
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyAIPolicyExpected(earlierTableNames(s.key===null?canonicalSchema:personalSchema,actual),actual,s.key!==null);
      const complete=sameNames(actual,expected);
      assert(complete||sameNames(actual,expected.filter(n=>n!==dossierTranslationName)),'Unexpected workspace table layout');
      if(!complete){pending.push(s);continue;}
      const columns=(await client.query('SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,dossierTranslationName])).rows;
      assert(sameNames(columns.map(r=>r.column_name+':'+r.data_type+':'+r.is_nullable),['phone_id:bigint:NO','effective_date:text:NO','fields:text:NO','source_hashes:text:NO','migration_rowid:bigint:YES']),'Unexpected dossier translation columns');
      const constraints=(await client.query("SELECT c.contype AS type,c.convalidated AS valid,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 AND t.relname=$2",[s.name,dossierTranslationName])).rows;
      assert(constraints.some(c=>c.type==='p'&&c.valid&&c.definition==='PRIMARY KEY (phone_id, effective_date)')&&
        constraints.some(c=>c.type==='f'&&c.valid&&c.definition==='FOREIGN KEY (phone_id, effective_date) REFERENCES '+s.name+'.character_dossiers(phone_id, effective_date) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED')&&
        constraints.some(c=>c.type==='u'&&c.valid&&c.definition==='UNIQUE (migration_rowid)')&&constraints.filter(c=>c.type==='c'&&c.valid).length===2,'Unexpected dossier translation constraints');
    }
    assert(pending.length===0||pending.length===spaces.length,'Mixed dossier translation migration state');
    if(apply)for(const s of pending){
      await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
      await client.query(dossierTranslationTable.ddl);
      await client.query(dossierTranslationFK);
    }
    return {workspaces:spaces.length,pending:pending.length,applied:apply?pending.length:0};
  });
}

 // #324: exact additive canonical-only migration, no startup/HTTP DDL.
export async function upgradePostgresWallpaperPairs({client,confirm,apply=false}){
  assert(typeof apply==='boolean','Explicit migration mode required');
  return offline(client,confirm,async spaces=>{
    let pending=false;
    for(const s of spaces){
      const actual=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
      const expected=legacyAIPolicyExpected(Object.keys((s.key===null?canonicalSchema:personalSchema).tables),actual,s.key!==null);
      const complete=sameNames(actual,expected);
      assert(complete||(s.key===null&&sameNames(actual,expected.filter(n=>n!==wallpaperPairName))),'Unexpected workspace table layout');
      if(s.key!==null)continue;
      if(!complete){pending=true;continue;}
      await assertWallpaperPairTable(client,s.name);
    }
    if(apply&&pending){
      const {rows:[journal]}=await client.query("SELECT to_regclass('vu_registry.migration_history') IS NOT NULL AS present");
      assert(journal?.present===false,'Versioned migration journal requires ordered executor');
      await client.query('SET LOCAL search_path TO vu_canonical,pg_catalog');
      await client.query(wallpaperPairTable.ddl);
      await client.query(wallpaperPairFK);
    }
    return {pending:Number(pending),applied:Number(apply&&pending)};
  });
}
