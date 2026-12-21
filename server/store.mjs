import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

export const MAX_IMAGE = 16 * 1024 * 1024;
const MIME = {jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif'};
export class InvalidImage extends Error {}
export async function inspectImage(bytes) {
  if (!bytes.length || bytes.length > MAX_IMAGE) throw new InvalidImage('Invalid image size');
  const head=bytes.subarray(0,12);
  const known=head.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) || head.subarray(0,3).equals(Buffer.from('ffd8ff','hex')) || ['GIF87a','GIF89a'].includes(head.subarray(0,6).toString('ascii')) || (head.subarray(0,4).toString('ascii')==='RIFF' && head.subarray(8,12).toString('ascii')==='WEBP');
  if(!known) throw new InvalidImage('Unsupported image signature');
  try {
    const image=sharp(bytes,{limitInputPixels:40000000,failOn:'error'});
    const meta=await image.metadata();
    const mime=MIME[meta.format];
    if (!mime || !meta.width || !meta.height || meta.width*meta.height>40000000 ||
        (meta.pages||1)>100 || meta.width*meta.height*(meta.pages||1)>80000000) throw new Error('Unsupported image');
    const thumb=await image.rotate().resize(360,360,{fit:'inside',withoutEnlargement:true}).webp({quality:78}).toBuffer();
    return {sha:createHash('sha256').update(bytes).digest('hex'),mime,width:meta.width,height:meta.height,thumb};
  } catch { throw new InvalidImage('Unsupported or damaged image'); }
}
export function openStore(dir) {
  mkdirSync(dir,{recursive:true,mode:0o700});
  chmodSync(dir,0o700);
  const db=new DatabaseSync(join(dir,'archive.sqlite'));
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS phones(id INTEGER PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS albums(id INTEGER PRIMARY KEY,phone_id INTEGER NOT NULL REFERENCES phones(id),name TEXT NOT NULL,restricted INTEGER NOT NULL DEFAULT 0 CHECK(restricted IN(0,1)));
    CREATE TABLE IF NOT EXISTS blobs(sha TEXT PRIMARY KEY,mime TEXT NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,original BLOB NOT NULL,thumb BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY,album_id INTEGER NOT NULL REFERENCES albums(id),sha TEXT NOT NULL REFERENCES blobs(sha),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(album_id,sha));
    CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS photos_album_id ON photos(album_id,id);
    CREATE INDEX IF NOT EXISTS albums_phone_id ON albums(phone_id,id);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
  `);
  const q=(sql,...args)=>db.prepare(sql).all(...args);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const allowed=(album,role)=>album && (role==='author'||album.restricted===0);
  return {
    close:()=>db.close(),
    createSession(hash,id,expires,now) {run('DELETE FROM sessions WHERE expires<=?',now);run('INSERT INTO sessions VALUES(?,?,?)',hash,id,expires);},
    session(hash,now){return get('SELECT user_id FROM sessions WHERE hash=? AND expires>?',hash,now)?.user_id;},
    revoke(hash){run('DELETE FROM sessions WHERE hash=?',hash);},
    phones:()=>q('SELECT id,name FROM phones ORDER BY id'),
    createPhone:name=>Number(run('INSERT INTO phones(name) VALUES(?)',name).lastInsertRowid),
    phone:id=>get('SELECT id,name FROM phones WHERE id=?',id),
    albums:(id,role)=>q('SELECT id,phone_id,name,restricted FROM albums WHERE phone_id=? AND (?=\'author\' OR restricted=0) ORDER BY id',id,role),
    createAlbum:(id,name,restricted)=>Number(run('INSERT INTO albums(phone_id,name,restricted) VALUES(?,?,?)',id,name,restricted?1:0).lastInsertRowid),
    album(id,role){const a=get('SELECT id,phone_id,name,restricted FROM albums WHERE id=?',id);return allowed(a,role)?a:null;},
    photos(id,before){return q('SELECT p.id,b.width,b.height,b.mime,p.created_at FROM photos p JOIN blobs b ON b.sha=p.sha WHERE p.album_id=? AND p.id<? ORDER BY p.id DESC LIMIT 61',id,before);},
    media(id,photo,kind){return kind==='thumbnail'?get('SELECT b.thumb AS bytes,\'image/webp\' AS mime FROM photos p JOIN blobs b ON b.sha=p.sha WHERE p.album_id=? AND p.id=?',id,photo):get('SELECT b.original AS bytes,b.mime FROM photos p JOIN blobs b ON b.sha=p.sha WHERE p.album_id=? AND p.id=?',id,photo);},
    savePhoto(id,bytes,info) {
      db.exec('BEGIN IMMEDIATE');
      try {
        run('INSERT OR IGNORE INTO blobs(sha,mime,width,height,original,thumb) VALUES(?,?,?,?,?,?)',info.sha,info.mime,info.width,info.height,bytes,info.thumb);
        const result=run('INSERT OR IGNORE INTO photos(album_id,sha) VALUES(?,?)',id,info.sha);
        const photo=get('SELECT id FROM photos WHERE album_id=? AND sha=?',id,info.sha);
        db.exec('COMMIT');
        return {id:photo.id,duplicate:result.changes===0};
      }catch(e){db.exec('ROLLBACK');throw e;}
    }
  };
}
