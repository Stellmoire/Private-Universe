import {DatabaseSync,backup} from 'node:sqlite';
import {realpathSync,statSync,mkdirSync,mkdtempSync,chmodSync,rmSync,readdirSync,lstatSync,existsSync} from 'node:fs';
import {resolve,join,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';

const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(!r.startsWith('../')&&!isAbsolute(r));};
export function verifyArchive(file) {
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw new Error('Database integrity failed');
    if(db.prepare('PRAGMA foreign_key_check').get())throw new Error('Foreign key check failed');
    let bytes=0,blobs=0;
    for(const row of db.prepare('SELECT sha,original,length(thumb) AS thumbBytes FROM blobs').iterate()){
      if(createHash('sha256').update(row.original).digest('hex')!==row.sha)throw new Error('Original hash mismatch');
      bytes+=row.original.length+row.thumbBytes;blobs++;
    }
    const usage=db.prepare('SELECT bytes FROM storage_usage WHERE id=1').get();
    if(usage?.bytes!==bytes)throw new Error('Storage accounting mismatch');
    return {blobs,bytes,photos:db.prepare('SELECT COUNT(*) AS n FROM photos').get().n};
  }finally{db.close();}
}
export async function createBackup(dataDir,backupDir){
  if(!isAbsolute(dataDir)||!isAbsolute(backupDir))throw new Error('Absolute paths required');
  const source=realpathSync(dataDir);
  const sourceDb=join(source,'archive.sqlite');
  if(!statSync(sourceDb).isFile())throw new Error('Existing database required');
  mkdirSync(backupDir,{recursive:true,mode:0o700});
  const destination=realpathSync(backupDir),root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  if(inside(source,destination)||inside(root,destination))throw new Error('Backup must be outside source and checkout');
  if((statSync(destination).mode&0o077)!==0)throw new Error('Private backup directory required');
  const snapshotDir=mkdtempSync(join(destination,'snapshot-'));
  chmodSync(snapshotDir,0o700);
  const file=join(snapshotDir,'archive.sqlite');
  try{
    async function snapshotOne(from,to){
      if(!lstatSync(from).isFile())throw new Error('Invalid archive file');
      const live=new DatabaseSync(from,{readOnly:true});
      try{await backup(live,to);}finally{live.close();}
      chmodSync(to,0o600);
      const copy=new DatabaseSync(to);
      try{copy.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM sessions;');}
      finally{copy.close();}
      return verifyArchive(to);
    }
    const counts=await snapshotOne(sourceDb,file);
    const personalRoot=join(source,'personal'),personalTarget=join(snapshotDir,'personal');
    let workspaces=0,personalBlobs=0,personalBytes=0,personalPhotos=0;
    if(existsSync(personalRoot)){
      if(!lstatSync(personalRoot).isDirectory())throw new Error('Invalid personal storage root');
      mkdirSync(personalTarget,{mode:0o700});
      for(const entry of readdirSync(personalRoot,{withFileTypes:true})){
        if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name))throw new Error('Invalid personal workspace directory');
        const target=join(personalTarget,entry.name);mkdirSync(target,{mode:0o700});
        const data=await snapshotOne(join(personalRoot,entry.name,'archive.sqlite'),join(target,'archive.sqlite'));
        workspaces++;personalBlobs+=data.blobs;personalBytes+=data.bytes;personalPhotos+=data.photos;
      }
    }
    return {file,...counts,workspaces,personalBlobs,personalBytes,personalPhotos};
  }catch(error){rmSync(snapshotDir,{recursive:true,force:true});throw error;}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  process.umask(0o077);
  try{
    if(!process.env.DATA_DIR||!process.env.BACKUP_DIR)throw new Error('Configure DATA_DIR and BACKUP_DIR');
    const result=await createBackup(process.env.DATA_DIR,process.env.BACKUP_DIR);
    console.log('Private backup verified: '+result.blobs+' originals, '+result.photos+' links, '+result.bytes+' bytes; '+result.workspaces+' private workspaces, '+result.personalBlobs+' personal originals, '+result.personalBytes+' personal bytes.');
  }catch{console.error('Backup failed. Inspect private storage configuration.');process.exitCode=1;}
}
