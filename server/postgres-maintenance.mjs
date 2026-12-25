// Operator-only maintenance, never an HTTP endpoint. Stop application and
// relay worker before entering; the advisory lock covers cooperating repositories.
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,fsyncSync,fstatSync,readSync,writeFileSync,
  readdirSync,lstatSync,realpathSync,mkdirSync,mkdtempSync,linkSync,unlinkSync,existsSync} from 'node:fs';
import {join,relative,isAbsolute} from 'node:path';
import {canonicalSchema,personalSchema,identityTables,textRecordsDefinition,textRecordsFK,textRecordsIndex} from './postgres-schema.mjs';
import {themeConstraintState} from './postgres-theme.mjs';
import {openPrivateMediaFiles,validatePrivateMediaRoot,MAX_PRIVATE_OBJECT_BYTES} from './private-media-files.mjs';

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
  const remote=rows.filter(r=>r.original_location==='remote'),receipts=new Map();
  let remoteBytes=0;
  if(remote.length){
    assert(s.key===null,'Personal workspace cannot use remote-only originals');
    const {rows:[identity]}=await client.query('SELECT bot_id,chat_id FROM media_storage_identity WHERE id=1');
    assert(identity?.chat_id&&identity?.bot_id,'Missing Telegram storage identity');
    const confirmed=await client.query(`SELECT sha,size,mime,state,chat_id AS "chatId",
      message_id AS "messageId",file_id AS "fileId",file_unique_id AS "fileUniqueId",
      thread_id AS "threadId" FROM media_receipts WHERE sha=ANY($1::text[])`,[remote.map(r=>r.sha)]);
    for(const entry of confirmed.rows)receipts.set(entry.sha,{
      ...entry,size:Number(entry.size),messageId:Number(entry.messageId),
      threadId:entry.threadId===null?null:Number(entry.threadId)
    });
    for(const d of remote){
      const r=receipts.get(d.sha),size=Number(d.original_size);
      assert(r&&r.state==='confirmed'&&r.chatId===identity.chat_id&&
        Number.isSafeInteger(size)&&size>0&&size<=MAX_PRIVATE_OBJECT_BYTES&&
        r.size===size&&r.mime===d.mime&&Number.isSafeInteger(r.messageId)&&r.messageId>0&&
        typeof r.fileId==='string'&&r.fileId.length>0&&typeof r.fileUniqueId==='string'&&
        r.fileUniqueId.length>0,'Missing or mismatched confirmed Telegram original');
      remoteBytes+=size;
    }
  }
  const directory=s.key===null?join(mediaRoot,'canonical','media'):join(mediaRoot,'personal',s.key,'media');
  // Empty workspaces can exist before their first media write.
  if(!existsSync(directory)){
    assert(rows.length===0,'Referenced media directory missing');
    const {rows:[usage]}=await client.query('SELECT bytes FROM storage_usage WHERE id=1');
    assert(usage?.bytes==='0','Media accounting mismatch');
    return {directory,rows,receipts,remoteBytes,orphans:[],held:0,skipped:0,bytes:0};
  }
  privateDir(directory);
  const files=openPrivateMediaFiles({root:mediaRoot,workspaceKey:s.key});
  let bytes=0;
  for(const d of rows){
    assert(['local','remote'].includes(d.original_location),'Unknown media location');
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
  return {directory,rows,receipts,remoteBytes,orphans,held:heldCount,skipped,bytes};
}
export async function reconcilePostgresMedia({client,mediaRoot,quarantineRoot,confirm,apply=false,minimumAgeMs=86400000,now=()=>Date.now()}){
  separate(mediaRoot,quarantineRoot);
  assert(typeof apply==='boolean'&&Number.isSafeInteger(minimumAgeMs)&&minimumAgeMs>=86400000,'Minimum orphan age is one day');
  return offline(client,confirm,async spaces=>{
    // Complete validation first: no mutation when any scope is corrupt.
    validateLayout(mediaRoot,spaces);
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
  assert(typeof v==='string'&&!v.includes('\0'),'Invalid native text');return v;
}
async function exportSpace(client,s,inv,dest,mediaRoot,fetchRemoteOriginal){
  const schema=s.key===null?canonicalSchema:personalSchema;
  await client.query('SET LOCAL search_path TO '+ident(s.name)+',pg_catalog');
  const existing=await client.query("SELECT tablename FROM pg_tables WHERE schemaname=$1",[s.name]);
  assert(sameNames(existing.rows.map(r=>r.tablename),Object.keys(schema.tables)),'Unexpected native table set');
  const tableDir=newDir(join(dest,'tables')),mediaDir=newDir(join(dest,'media'));
  const tables=[],files=inv.rows.length?openPrivateMediaFiles({root:mediaRoot,workspaceKey:s.key}):null;
  let metadataRows=0,mediaBytes=0,mediaCount=0;
  for(const [name,definition] of Object.entries(schema.tables)){
    const columns=definition.columns.map(c=>c[0]),extra=name==='blobs'?['thumb_sha','thumb_size']:[];
    const fields=[...columns,'migration_rowid',...extra];
    const actual=await client.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',[s.name,name]);
    assert(sameNames(actual.rows.map(r=>r.column_name),fields),'Unexpected native table columns');
    const result=name==='sessions'?{rows:[]}:await client.query('SELECT '+fields.map(ident).join(',')+' FROM '+ident(name)+' ORDER BY '+fields.map(ident).join(',')+' LIMIT 100001');
    assert(result.rows.length<=100000,'Native backup row limit exceeded');
    const lines=[];let length=0;
    for(const r of result.rows){
      // A native restore needs local original bytes, so an offline backup
      // materializes verified Telegram originals and normalizes the exported
      // location/quota. The source database stays unchanged.
      const copy={...r};
      if(name==='blobs'&&r.original_location==='remote')copy.original_location='local';
      if(name==='storage_usage'&&inv.remoteBytes)copy.bytes=(BigInt(r.bytes)+BigInt(inv.remoteBytes)).toString();
      const row={rowid:encoded(copy.migration_rowid,'integer'),values:definition.columns.map(([c,t])=>encoded(copy[c],t))};
      if(name==='blobs'){
        const receipt=inv.receipts.get(r.sha);
        const original=receipt?await fetchRemoteOriginal(receipt):files.read(r,'original');
        const thumb=files.read(r,'thumbnail'),o=r.sha+'.original',t=r.sha+'.thumb';
        assert(Buffer.isBuffer(original)&&original.length===Number(r.original_size)&&
          original.length>0&&original.length<=MAX_PRIVATE_OBJECT_BYTES&&hash(original)===r.sha,
          'Remote original recovery failed integrity verification');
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
export async function backupPostgres({client,mediaRoot,backupRoot,confirm,fetchRemoteOriginal=null}){
  separate(mediaRoot,backupRoot);
  return offline(client,confirm,async spaces=>{
    validateLayout(mediaRoot,spaces);
    const inventories=[];
    for(const s of spaces)inventories.push({s,...await inspect(client,mediaRoot,s)});
    // Refuse to begin a partial remote-only backup unless a trusted private
    // retrieval capability is explicitly provided by the offline operator.
    assert(inventories.every(inv=>!inv.remoteBytes)||typeof fetchRemoteOriginal==='function',
      'Remote-only backup requires verified private Telegram readback');
    const output=mkdtempSync(join(backupRoot,'bundle-'));
    const personal=newDir(join(output,'personal')),workspaces=[];
    let canonical=null;
    for(const inv of inventories){
      const {s}=inv;
      const dest=newDir(s.key===null?join(output,'canonical'):join(personal,s.key));
      const info=await exportSpace(client,s,inv,dest,mediaRoot,fetchRemoteOriginal);
      if(s.key===null)canonical=info;else workspaces.push({key:s.key,...info});
    }
    const totals=[canonical,...workspaces].reduce((a,b)=>({mediaCount:a.mediaCount+b.mediaCount,mediaBytes:a.mediaBytes+b.mediaBytes,metadataRows:a.metadataRows+b.metadataRows}),{mediaCount:0,mediaBytes:0,metadataRows:0});
    syncDir(personal);json(join(output,'manifest.json'),{format:2,canonical,workspaces,totals});
    syncDir(output);syncDir(backupRoot);
    return {output,workspaces:workspaces.length,...totals};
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
      const expected=Object.keys(definition.tables);
      const existing=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name])).rows.map(r=>r.tablename);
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
