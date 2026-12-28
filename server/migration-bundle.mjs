// Operator-only export from a verified, closed backup. Never point at a live store.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,fsyncSync,writeFileSync,readSync,writeSync,
  mkdtempSync,mkdirSync,rmSync,lstatSync,realpathSync,existsSync,readdirSync} from 'node:fs';
import {dirname,join,relative,isAbsolute,resolve,basename} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {verifyArchive} from './backup.mjs';

const shaPattern=/^[a-f0-9]{64}$/;
const knownTables=new Set(('phones albums blobs photos sessions photo_views album_id_sequence photo_id_sequence storage_usage character_dossiers dossier_translations phone_wallpaper_pairs phone_theme_versions phone_appearance_versions conversations conversation_members messages message_views message_details message_reactions conversation_preferences personal_canon_contacts still_profiles still_follows still_posts still_media still_likes still_comments text_records sqlite_sequence storage_device_outbox storage_media_outbox media_storage_identity media_device_topics media_receipts').split(' '));
const maxMedia=100*1024*1024;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(!r.startsWith('../')&&!isAbsolute(r));};
function privatePath(path,directory){
  if(typeof path!=='string'||!isAbsolute(path)||realpathSync(path)!==path)
    throw Error('Canonical absolute private path required');
  const st=lstatSync(path);
  if(!(directory?st.isDirectory():st.isFile())||st.uid!==process.getuid()||(st.mode&0o077)!==0)
    throw Error('Operator-owned private path required');
}
function syncDir(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{fsyncSync(fd);}finally{closeSync(fd);}
}
function digestFile(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const digest=createHash('sha256');let bytes=0;
  try{
    const b=Buffer.alloc(64*1024);let n;
    while((n=readSync(fd,b,0,b.length,null))>0){digest.update(b.subarray(0,n));bytes+=n;}
  }finally{closeSync(fd);}
  return {bytes,sha256:digest.digest('hex')};
}
function writeVerified(path,bytes){
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
  const actual=digestFile(path),expected=hash(bytes);
  if(actual.bytes!==Buffer.byteLength(bytes)||actual.sha256!==expected)throw Error('Export readback mismatch');
  return actual;
}
const encode=value=>{
  if(value===null||typeof value==='string')return value;
  if(typeof value==='bigint')return {integer:value.toString()};
  if(typeof value==='number'&&Number.isFinite(value))return {real:value};
  throw Error('Unexpected non-scalar metadata');
};
const quote=name=>'"'+name.replaceAll('"','""')+'"';
function assertOffline(file){
  privatePath(file,false);
  for(const suffix of ['-wal','-shm','-journal'])
    if(existsSync(file+suffix))throw Error('Snapshot must be offline');
}
function exportSpace(source,dest,{personal}){
  assertOffline(source);
  const db=new DatabaseSync(source,{readOnly:true});
  try{
    db.exec('BEGIN');
    if(db.prepare('SELECT count(*) n FROM sessions').get().n!==0)throw Error('Snapshot contains sessions');
    if(db.prepare("SELECT 1 FROM blobs WHERE original_location<>'local' OR original_size<=0 OR length(original)<>original_size OR length(original)>? OR length(thumb)<=0 OR length(thumb)>? LIMIT 1").get(maxMedia,maxMedia))
      throw Error('Incomplete or oversized original/thumbnail');
    const verified=verifyArchive(source);
    if(personal&&db.prepare("SELECT 1 FROM sqlite_schema WHERE name IN ('storage_device_outbox','storage_media_outbox','media_storage_identity','media_device_topics','media_receipts') LIMIT 1").get())
      throw Error('Personal space contains canonical storage tables');
    mkdirSync(dest,{mode:0o700});
    const rowsDir=join(dest,'tables'),mediaDir=join(dest,'media');
    mkdirSync(rowsDir,{mode:0o700});mkdirSync(mediaDir,{mode:0o700});
    const schema=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND (name NOT LIKE 'sqlite_%' OR name='sqlite_sequence') ORDER BY type,name").all();
    const tables=schema.filter(x=>x.type==='table');
    if(!tables.some(x=>x.name==='blobs')||!tables.some(x=>x.name==='sessions'))throw Error('Missing core tables');
    const list=new Map(db.prepare('PRAGMA table_list').all().filter(x=>x.schema==='main').map(x=>[x.name,x]));
    const descriptors=[];let mediaCount=0,mediaBytes=0,metadataRows=0;
    for(const table of tables){
      const name=table.name,info=list.get(name);
      if(!knownTables.has(name)||info?.type!=='table'||info.wr!==0)throw Error('Unsupported table layout');
      const columns=db.prepare('PRAGMA table_xinfo('+quote(name)+')').all();
      if(columns.some(c=>c.hidden!==0||['rowid','_rowid_','oid','__migration_rowid'].includes(c.name.toLowerCase())))throw Error('Unsupported column layout');
      const exportColumns=columns.filter(c=>name!=='blobs'||!['original','thumb'].includes(c.name));
      const stmt=db.prepare('SELECT rowid AS "__migration_rowid",* FROM '+quote(name)+' ORDER BY rowid');
      stmt.setReadBigInts(true);
      const target=join(rowsDir,name+'.jsonl'),fd=openSync(target,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
      const digest=createHash('sha256');let count=0,length=0;
      try{
        for(const row of stmt.iterate()){
          if(name==='sessions')throw Error('Unexpected session row');
          const line={rowid:encode(row.__migration_rowid),values:exportColumns.map(c=>encode(row[c.name]))};
          if(name==='blobs'){
            const original=Buffer.from(row.original),thumb=Buffer.from(row.thumb);
            if(!shaPattern.test(row.sha)||hash(original)!==row.sha||BigInt(original.length)!==row.original_size||!thumb.length)
              throw Error('Media integrity mismatch');
            const originalPath=row.sha+'.original',thumbPath=row.sha+'.thumb';
            const originalInfo=writeVerified(join(mediaDir,originalPath),original);
            const thumbInfo=writeVerified(join(mediaDir,thumbPath),thumb);
            line.media={original:{file:originalPath,...originalInfo},thumb:{file:thumbPath,...thumbInfo}};
            mediaCount++;mediaBytes+=originalInfo.bytes+thumbInfo.bytes;
          }
          const bytes=Buffer.from(JSON.stringify(line)+'\n');
          let offset=0;
          while(offset<bytes.length){const n=writeSync(fd,bytes,offset,bytes.length-offset);if(!n)throw Error('Short write');offset+=n;}
          digest.update(bytes);length+=bytes.length;count++;
        }
        fsyncSync(fd);
      }finally{closeSync(fd);}
      const actual=digestFile(target);
      if(actual.bytes!==length||actual.sha256!==digest.digest('hex'))throw Error('Metadata readback mismatch');
      const countStmt=db.prepare('SELECT count(*) n FROM '+quote(name));countStmt.setReadBigInts(true);
      if(BigInt(count)!==countStmt.get().n)
        throw Error('Metadata count mismatch');
      metadataRows+=count;
      descriptors.push({name,columns:exportColumns.map(c=>c.name),rows:count,...actual});
    }
    if(mediaCount!==verified.blobs||mediaBytes!==verified.bytes||descriptors.find(t=>t.name==='photos')?.rows!==verified.photos)
      throw Error('Archive accounting mismatch');
    syncDir(rowsDir);syncDir(mediaDir);
    const manifest=writeVerified(join(dest,'manifest.json'),JSON.stringify({format:1,personal,schema,tables:descriptors,mediaCount,mediaBytes,metadataRows},null,2)+'\n');
    syncDir(dest);db.exec('COMMIT');
    return {mediaCount,mediaBytes,metadataRows,manifest};
  }finally{db.close();}
}

export function exportMigrationBundle({snapshotDir,bundleDir}){
  privatePath(snapshotDir,true);privatePath(bundleDir,true);
  const checkout=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  if(!/^snapshot-[A-Za-z0-9]+$/.test(basename(snapshotDir))||
      [snapshotDir,bundleDir].some(p=>inside(checkout,p)||inside(p,checkout))||
      inside(snapshotDir,bundleDir)||inside(bundleDir,snapshotDir))
    throw Error('Separate verified snapshot and private output required');
  const source=join(snapshotDir,'archive.sqlite');assertOffline(source);
  const root=join(snapshotDir,'personal'),spaces=[];
  if(existsSync(root)){
    privatePath(root,true);
    for(const entry of readdirSync(root,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      if(!entry.isDirectory()||!shaPattern.test(entry.name))throw Error('Invalid workspace directory');
      const dir=join(root,entry.name);privatePath(dir,true);
      assertOffline(join(dir,'archive.sqlite'));spaces.push(entry.name);
    }
    if(spaces.length>32)throw Error('Workspace limit exceeded');
  }
  const output=mkdtempSync(join(bundleDir,'bundle-'));
  try{
    const canonical=exportSpace(source,join(output,'canonical'),{personal:false});
    const personalRoot=join(output,'personal');mkdirSync(personalRoot,{mode:0o700});
    const workspaces=[];
    for(const key of spaces){
      const counts=exportSpace(join(root,key,'archive.sqlite'),join(personalRoot,key),{personal:true});
      workspaces.push({key,...counts});
    }
    const totals=[canonical,...workspaces].reduce((sum,x)=>({
      mediaCount:sum.mediaCount+x.mediaCount,mediaBytes:sum.mediaBytes+x.mediaBytes,metadataRows:sum.metadataRows+x.metadataRows
    }),{mediaCount:0,mediaBytes:0,metadataRows:0});
    syncDir(personalRoot);
    writeVerified(join(output,'manifest.json'),JSON.stringify({format:1,canonical,workspaces,totals},null,2)+'\n');
    syncDir(output);syncDir(bundleDir);
    return {output,workspaces:spaces.length,...totals};
  }catch(error){rmSync(output,{recursive:true,force:true});throw error;}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  process.umask(0o077);
  try{
    if(process.env.MIGRATION_EXPORT_CONFIRM!=='verified-offline-snapshot')throw Error('Explicit offline confirmation required');
    const {workspaces,mediaCount,mediaBytes,metadataRows}=exportMigrationBundle({
      snapshotDir:process.env.MIGRATION_SNAPSHOT_DIR,bundleDir:process.env.MIGRATION_BUNDLE_DIR});
    console.log('Private migration bundle verified',{workspaces,mediaCount,mediaBytes,metadataRows});
  }catch{console.error('Migration export failed; source remains untouched. Inspect private inputs.');process.exitCode=1;}
}
