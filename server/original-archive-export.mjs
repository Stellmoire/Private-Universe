import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,fsyncSync,writeFileSync,mkdtempSync,linkSync,
  rmSync,lstatSync,realpathSync,existsSync} from 'node:fs';
import {isAbsolute,dirname,join,relative,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {archivedOriginal,verifyArchive} from './backup.mjs';

const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(!r.startsWith('../')&&!isAbsolute(r));};
const hash=b=>createHash('sha256').update(b).digest('hex');
const maxOriginal=100*1024*1024;
function privatePath(path,directory){
  if(typeof path!=='string'||!isAbsolute(path)||realpathSync(path)!==path)
    throw new Error('Absolute canonical private path required');
  const st=lstatSync(path);
  if(!(directory?st.isDirectory():st.isFile())||st.uid!==process.getuid()||(st.mode&0o077)!==0)
    throw new Error('Private operator-owned path required');
}
function syncDirectory(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{fsyncSync(fd);}finally{closeSync(fd);}
}
function publish(root,sha,bytes){
  if(!/^[a-f0-9]{64}$/.test(sha)||!bytes.length||bytes.length>maxOriginal||hash(bytes)!==sha)
    throw new Error('Invalid snapshot original');
  const dest=join(root,sha);
  // Never overwrite or silently repair a suspicious archive object.
  if(existsSync(dest)){
    archivedOriginal(root,sha,bytes.length);
    return false;
  }
  const temp=mkdtempSync(join(root,'.export-'));
  try{
    const path=join(temp,'original');
    const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
    let created=true;
    try{linkSync(path,dest);}catch(e){if(e.code!=='EEXIST')throw e;created=false;}
    archivedOriginal(root,sha,bytes.length);
    syncDirectory(root);
    return created;
  }finally{rmSync(temp,{recursive:true,force:true});}
}

// Explicit offline operator action. Source must be a complete, private
// createBackup snapshot; never export a live DB or a personal workspace.
export function exportIndependentOriginals({snapshotFile,archiveDir}){
  privatePath(snapshotFile,false);privatePath(dirname(snapshotFile),true);privatePath(archiveDir,true);
  const checkout=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  if(!/^snapshot-[A-Za-z0-9]+$/.test(dirname(snapshotFile).split('/').at(-1))||
     !snapshotFile.endsWith('/archive.sqlite')||
     inside(dirname(snapshotFile),archiveDir)||inside(archiveDir,dirname(snapshotFile))||
     inside(checkout,archiveDir)||inside(checkout,snapshotFile))
    throw new Error('Separate offline snapshot and archive required');
  for(const suffix of ['-wal','-shm','-journal'])
    if(existsSync(snapshotFile+suffix))throw new Error('Snapshot must be offline');
  const db=new DatabaseSync(snapshotFile,{readOnly:true});
  try{
    db.exec('BEGIN');
    if(db.prepare('SELECT count(*) AS n FROM sessions').get().n!==0||
       db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||
       db.prepare('PRAGMA foreign_key_check').get())
      throw new Error('Invalid offline snapshot');
    const columns=db.prepare('PRAGMA table_info(blobs)').all().map(row=>row.name);
    if(columns.includes('original_location')&&db.prepare("SELECT 1 FROM blobs WHERE original_location<>'local' LIMIT 1").get())
      throw new Error('Remote originals must be independently restored before export');
    // Preflight every size before writing anything. Do not select huge BLOBs.
    if(db.prepare('SELECT 1 FROM blobs WHERE length(original)<=0 OR length(original)>? LIMIT 1').get(maxOriginal))
      throw new Error('Original exceeds export bound');
    const verified=verifyArchive(snapshotFile);
    let originals=0,bytes=0,created=0,reused=0;
    for(const row of db.prepare('SELECT sha,original FROM blobs ORDER BY sha').iterate()){
      const data=Buffer.from(row.original);
      if(publish(archiveDir,row.sha,data))created++;else reused++;
      originals++;bytes+=data.length;
    }
    if(originals!==verified.blobs)throw new Error('Snapshot count mismatch');
    syncDirectory(archiveDir);
    db.exec('COMMIT');
    return {originals,bytes,created,reused};
  }finally{db.close();}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  process.umask(0o077);
  try{
    if(process.env.ORIGINAL_EXPORT_CONFIRM!=='verified-offline-snapshot')
      throw new Error('Explicit offline export required');
    const result=exportIndependentOriginals({snapshotFile:process.env.ORIGINAL_EXPORT_SNAPSHOT,
      archiveDir:process.env.ORIGINAL_ARCHIVE_DIR});
    console.log('Independent original export verified',result);
  }catch{console.error('Independent original export failed; inspect private snapshot and archive. No source originals removed.');process.exitCode=1;}
}
