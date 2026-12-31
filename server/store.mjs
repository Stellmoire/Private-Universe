import {normalizeWallpaperSelection} from './wallpaper-pair-selection.mjs';
import {sourceFieldHashes,sourceRevision,translatedDossier,translationMatches} from './dossier-translation.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync, statfsSync, readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {installTextApps,createTextApps} from './text-apps.mjs';
import {installStill,createStill,stillVisible,stillVisibilityArgs} from './still.mjs';
import {installStorageOutbox,createStorageOutboxWorker} from './storage-outbox.mjs';

export const MAX_IMAGE = 16 * 1024 * 1024;
export const messageReactions=Object.freeze(['❤️','👍','😂','🔥','😮','😢']);
const MIME = {jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif'};
export class InvalidImage extends Error {}
export class StorageFull extends Error {}
export const GiB = 1024 ** 3;
export const validTheme=value=>['graphite','champagne','velvet','gunmetal','walnut'].includes(value);
export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value;
}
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
export function openStore(dir,{quotaBytes=10*GiB,reserveBytes=0,personal=false,freeBytes=()=>{const v=statfsSync(dir,{bigint:true});return v.bavail*v.bsize;}}={}) {
  if(!Number.isSafeInteger(quotaBytes)||quotaBytes<1||!Number.isSafeInteger(reserveBytes)||reserveBytes<0) throw new Error('Invalid storage limits');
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
    CREATE TABLE IF NOT EXISTS photo_views(user_id TEXT NOT NULL,photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,PRIMARY KEY(user_id,photo_id));
    CREATE INDEX IF NOT EXISTS photo_views_photo ON photo_views(photo_id);
    CREATE INDEX IF NOT EXISTS photos_album_id ON photos(album_id,id);
    CREATE INDEX IF NOT EXISTS photos_sha ON photos(sha);
    CREATE INDEX IF NOT EXISTS albums_phone_id ON albums(phone_id,id);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    const cols=new Set(db.prepare('PRAGMA table_info(photos)').all().map(row=>row.name));
    if(!cols.has('story_date'))db.exec('ALTER TABLE photos ADD COLUMN story_date TEXT');
    if(!cols.has('source_date'))db.exec('ALTER TABLE photos ADD COLUMN source_date TEXT');
    if(!cols.has('favorite'))db.exec('ALTER TABLE photos ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN(0,1))');
    if(!cols.has('trashed_at'))db.exec('ALTER TABLE photos ADD COLUMN trashed_at TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS photos_trash ON photos(album_id,trashed_at,id)');
    const blobCols=new Set(db.prepare('PRAGMA table_info(blobs)').all().map(row=>row.name));
    if(!blobCols.has('duration_ms'))db.exec('ALTER TABLE blobs ADD COLUMN duration_ms INTEGER');
    // Preserve the original blob table and all foreign keys during migration.
    // Empty original bytes are a sentinel ONLY for explicitly remote rows.
    if(!blobCols.has('original_size')){
      db.exec('ALTER TABLE blobs ADD COLUMN original_size INTEGER NOT NULL DEFAULT 0; UPDATE blobs SET original_size=length(original);');
    }
    if(!blobCols.has('original_location'))db.exec("ALTER TABLE blobs ADD COLUMN original_location TEXT NOT NULL DEFAULT 'local' CHECK(original_location IN('local','remote'))");
    db.exec(`CREATE TRIGGER IF NOT EXISTS blob_original_insert BEFORE INSERT ON blobs
      WHEN NOT (new.original_size>0 AND new.original_location='local' AND length(new.original)=new.original_size)
      BEGIN SELECT RAISE(ABORT,'Invalid original state'); END;
      CREATE TRIGGER IF NOT EXISTS blob_original_update BEFORE UPDATE OF original,original_size,original_location ON blobs
      WHEN NOT (new.original_size=old.original_size AND new.original_size>0 AND
        ((new.original_location='local' AND length(new.original)=new.original_size) OR
         (new.original_location='remote' AND length(new.original)=0)))
      BEGIN SELECT RAISE(ABORT,'Invalid original state'); END;`);
    if(db.prepare("SELECT 1 FROM blobs WHERE original_size<=0 OR (original_location='local' AND length(original)<>original_size) OR (original_location='remote' AND length(original)<>0) LIMIT 1").get())
      throw new Error('Invalid original storage state');
    if(personal&&db.prepare("SELECT 1 FROM blobs WHERE original_location='remote' LIMIT 1").get())
      throw new Error('Personal originals must remain local');
    const albumCols=new Set(db.prepare('PRAGMA table_info(albums)').all().map(row=>row.name));
    if(!albumCols.has('cover_id'))db.exec('ALTER TABLE albums ADD COLUMN cover_id INTEGER REFERENCES photos(id) ON DELETE SET NULL');
    if(!albumCols.has('sort_order'))db.exec('ALTER TABLE albums ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0; UPDATE albums SET sort_order=id');
    db.exec(`CREATE TABLE IF NOT EXISTS album_id_sequence(id INTEGER PRIMARY KEY CHECK(id=1),last_id INTEGER NOT NULL);
      INSERT OR IGNORE INTO album_id_sequence SELECT 1,COALESCE(MAX(id),0) FROM albums;
      UPDATE album_id_sequence SET last_id=MAX(last_id,(SELECT COALESCE(MAX(id),0) FROM albums)) WHERE id=1;
      CREATE TRIGGER IF NOT EXISTS album_id_track AFTER INSERT ON albums BEGIN
        UPDATE album_id_sequence SET last_id=MAX(last_id,new.id) WHERE id=1;
      END;`);
    const phoneCols=new Set(db.prepare('PRAGMA table_info(phones)').all().map(row=>row.name));
    for(const field of ['wallpaper_id','lockscreen_id','avatar_id'])if(!phoneCols.has(field))db.exec('ALTER TABLE phones ADD COLUMN '+field+' INTEGER REFERENCES photos(id) ON DELETE SET NULL');
    if(!phoneCols.has('theme'))db.exec("ALTER TABLE phones ADD COLUMN theme TEXT NOT NULL DEFAULT 'graphite'");
    if(!phoneCols.has('base_theme'))db.exec("ALTER TABLE phones ADD COLUMN base_theme TEXT");
    if(personal){
      if(!phoneCols.has('device_kind'))db.exec("ALTER TABLE phones ADD COLUMN device_kind TEXT NOT NULL DEFAULT 'character' CHECK(device_kind IN('self','character'))");
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS personal_one_self ON phones(device_kind) WHERE device_kind='self'");
      db.exec(`CREATE TABLE IF NOT EXISTS personal_canon_contacts(
        canonical_id INTEGER PRIMARY KEY,
        phone_id INTEGER NOT NULL UNIQUE REFERENCES phones(id) ON DELETE CASCADE
      );`);
    }
    const oldThemeSchema=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='phone_theme_versions'").get()?.sql;
    const migrateThemes=oldThemeSchema&&!oldThemeSchema.includes("'walnut'");
    if(migrateThemes)db.exec('ALTER TABLE phone_theme_versions RENAME TO phone_theme_versions_legacy');
    db.exec(`
      CREATE TABLE IF NOT EXISTS character_dossiers(
        phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
        effective_date TEXT NOT NULL DEFAULT '',
        fields TEXT NOT NULL,
        published INTEGER NOT NULL DEFAULT 0 CHECK(published IN(0,1)),
        PRIMARY KEY(phone_id,effective_date)
      );
      CREATE TABLE IF NOT EXISTS dossier_translations(
        phone_id INTEGER NOT NULL,
        effective_date TEXT NOT NULL,
        fields TEXT NOT NULL,
        source_hashes TEXT NOT NULL,
        PRIMARY KEY(phone_id,effective_date),
        FOREIGN KEY(phone_id,effective_date) REFERENCES character_dossiers(phone_id,effective_date) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS phone_theme_versions(
        phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
        effective_date TEXT NOT NULL,
        theme TEXT NOT NULL CHECK(theme IN('graphite','champagne','velvet','gunmetal','walnut')),
        PRIMARY KEY(phone_id,effective_date)
      );
      CREATE TABLE IF NOT EXISTS phone_appearance_versions(
        phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN('wallpaper','lockscreen','avatar')),
        effective_date TEXT NOT NULL,
        photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
        PRIMARY KEY(phone_id,kind,effective_date)
      );
      CREATE TABLE IF NOT EXISTS conversations(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK(kind IN('direct','group')),
        title TEXT,
        direct_key TEXT UNIQUE,
        restricted INTEGER NOT NULL DEFAULT 1 CHECK(restricted IN(0,1)),
        CHECK((kind='direct' AND direct_key IS NOT NULL AND title IS NULL) OR (kind='group' AND title IS NOT NULL AND direct_key IS NULL))
      );
      CREATE TABLE IF NOT EXISTS conversation_members(
        conversation_id INTEGER NOT NULL REFERENCES conversations(id),
        phone_id INTEGER NOT NULL REFERENCES phones(id),
        PRIMARY KEY(conversation_id,phone_id)
      );
      CREATE TABLE IF NOT EXISTS messages(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id INTEGER NOT NULL,
        sender_id INTEGER NOT NULL,
        body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
        story_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(conversation_id,sender_id) REFERENCES conversation_members(conversation_id,phone_id)
      );
      CREATE INDEX IF NOT EXISTS conversation_members_phone ON conversation_members(phone_id,conversation_id);
      CREATE TABLE IF NOT EXISTS message_views(
        user_id TEXT NOT NULL,
        phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        PRIMARY KEY(user_id,phone_id,message_id)
      );
      CREATE INDEX IF NOT EXISTS message_views_message ON message_views(message_id);
      CREATE TABLE IF NOT EXISTS message_details(
        message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
        edited_at TEXT
      );
      CREATE TABLE IF NOT EXISTS message_reactions(
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
        reaction TEXT NOT NULL CHECK(reaction IN('❤️','👍','😂','🔥','😮','😢')),
        PRIMARY KEY(message_id,phone_id)
      );
      CREATE TABLE IF NOT EXISTS conversation_preferences(
        conversation_id INTEGER NOT NULL,
        phone_id INTEGER NOT NULL,
        alias TEXT CHECK(alias IS NULL OR length(alias) BETWEEN 1 AND 100),
        pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN(0,1)),
        archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
        PRIMARY KEY(conversation_id,phone_id),
        FOREIGN KEY(conversation_id,phone_id) REFERENCES conversation_members(conversation_id,phone_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS messages_timeline ON messages(conversation_id,story_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS photos_album_story_date ON photos(album_id,story_date,id);
      CREATE TABLE IF NOT EXISTS photo_id_sequence(id INTEGER PRIMARY KEY CHECK(id=1),last_id INTEGER NOT NULL);
      INSERT OR IGNORE INTO photo_id_sequence SELECT 1,COALESCE(MAX(id),0) FROM photos;
      UPDATE photo_id_sequence SET last_id=MAX(last_id,(SELECT COALESCE(MAX(id),0) FROM photos)) WHERE id=1;
      CREATE TRIGGER IF NOT EXISTS photo_id_track AFTER INSERT ON photos BEGIN
        UPDATE photo_id_sequence SET last_id=MAX(last_id,new.id) WHERE id=1;
      END;
      CREATE TABLE IF NOT EXISTS storage_usage(id INTEGER PRIMARY KEY CHECK(id=1),bytes INTEGER NOT NULL CHECK(bytes>=0));
      INSERT OR IGNORE INTO storage_usage SELECT 1,COALESCE(SUM(length(original)+length(thumb)),0) FROM blobs;
      CREATE TRIGGER IF NOT EXISTS storage_blob_insert AFTER INSERT ON blobs BEGIN
        UPDATE storage_usage SET bytes=bytes+length(new.original)+length(new.thumb) WHERE id=1;
      END;
      CREATE TRIGGER IF NOT EXISTS storage_blob_delete AFTER DELETE ON blobs BEGIN
        UPDATE storage_usage SET bytes=bytes-length(old.original)-length(old.thumb) WHERE id=1;
      END;
      CREATE TRIGGER IF NOT EXISTS storage_blob_update AFTER UPDATE OF original,thumb ON blobs BEGIN
        UPDATE storage_usage SET bytes=bytes-length(old.original)-length(old.thumb)+length(new.original)+length(new.thumb) WHERE id=1;
      END;
    `);
    // Legacy SQLite rowids could be reused after deletion. Upgrade only the
    // isolated Tact FK graph in the existing startup transaction.
    const tactTables=['conversations','conversation_members','messages','message_details','message_views','message_reactions','conversation_preferences'];
    const definitions=tactTables.map(name=>db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name).sql);
    if([0,2].some(i=>!definitions[i].includes('AUTOINCREMENT'))){
      const indexes=db.prepare("SELECT tbl_name,sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").all().filter(x=>tactTables.includes(x.tbl_name));
      for(const name of tactTables)db.exec('CREATE TEMP TABLE tact_upgrade_'+name+' AS SELECT * FROM '+name);
      for(const name of [...tactTables].reverse())db.exec('DROP TABLE '+name);
      for(let i=0;i<tactTables.length;i++){
        const definition=[0,2].includes(i)?definitions[i].replace(/INTEGER PRIMARY KEY(?! AUTOINCREMENT)/,'INTEGER PRIMARY KEY AUTOINCREMENT'):definitions[i];
        db.exec(definition);
        const name=tactTables[i];db.exec('INSERT INTO '+name+' SELECT * FROM tact_upgrade_'+name+'; DROP TABLE tact_upgrade_'+name);
      }
      for(const index of indexes)db.exec(index.sql);
      if(db.prepare('PRAGMA foreign_key_check').get())throw Error('Tact identity upgrade failed foreign key check');
    }
    if(migrateThemes)db.exec('INSERT INTO phone_theme_versions SELECT phone_id,effective_date,theme FROM phone_theme_versions_legacy; DROP TABLE phone_theme_versions_legacy;');
    if(!personal){
      db.exec('CREATE TABLE IF NOT EXISTS phone_wallpaper_pairs(phone_id INTEGER PRIMARY KEY REFERENCES phones(id) ON DELETE CASCADE, selection TEXT NOT NULL CHECK(length(selection)<=1024 AND json_valid(selection)))');
      installStorageOutbox(db);
    }
    installStill(db);
    installTextApps(db);
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');db.close();throw error;}
  const q=(sql,...args)=>db.prepare(sql).all(...args);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const allowed=(album,role)=>album && (role==='author'||album.restricted===0);
  const ref=(phone,id,role,imageOnly=false)=>id?get("SELECT p.id,p.album_id FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha WHERE p.id=? AND a.phone_id=? AND p.trashed_at IS NULL AND (?='author' OR a.restricted=0) AND (?=0 OR b.mime LIKE 'image/%')",id,phone,role,Number(imageOnly))||null:null;
  const resolveSQLitePair=(phone,selection,role)=>{
    const pair={style:selection.style};
    for(const mode of ['before','after']){
      pair[mode]={};
      for(const kind of ['lockscreen','wallpaper']){
        const photo=ref(phone,selection[mode][kind],role,true);
        if(!photo)return null;
        pair[mode][kind]=photo;
      }
    }
    return pair;
  };
  const appearanceRef=(phone,id,role,kind,current=true)=>{
    const visible=ref(phone,id,role,true);
    if(visible||personal||role!=='reader'||!current)return visible;
    const assigned=ref(phone,id,'author',true);
    return assigned?{id:assigned.id,appearancePhone:phone,appearanceKind:kind}:null;
  };
  // A selected date never falls back to undated/current appearance. A null
  // version (including a deleted photo) is an intentional blank, not a fallback.
  const appearance=(p,role,date=null)=>{
    const value=kind=>date===null?p[kind+'_id']:get('SELECT photo_id FROM phone_appearance_versions WHERE phone_id=? AND kind=? AND effective_date<=? ORDER BY effective_date DESC LIMIT 1',p.id,kind,date)?.photo_id;
    const theme=date===null?p.theme:get('SELECT theme FROM phone_theme_versions WHERE phone_id=? AND effective_date<=? ORDER BY effective_date DESC LIMIT 1',p.id,date)?.theme;
    return {id:p.id,name:p.name,...(personal?{kind:p.device_kind}:{}),theme:validTheme(theme)?theme:validTheme(p.base_theme)?p.base_theme:'graphite',baseTheme:validTheme(p.base_theme)?p.base_theme:null,wallpaper:appearanceRef(p.id,value('wallpaper'),role,'wallpaper',date===null),lockscreen:appearanceRef(p.id,value('lockscreen'),role,'lockscreen',date===null),avatar:appearanceRef(p.id,value('avatar'),role,'avatar',date===null)};
  };
  const columns='p.id,p.album_id,b.width,b.height,b.mime,b.duration_ms,p.created_at,p.story_date,p.source_date,p.favorite';
  const guest=id=>personal?get('SELECT canonical_id FROM personal_canon_contacts WHERE phone_id=?',id):null;
  const members=id=>q('SELECT h.id,h.name,h.avatar_id FROM conversation_members m JOIN phones h ON h.id=m.phone_id WHERE m.conversation_id=? ORDER BY h.id',id);
  const chatView=(c,phone,role,scopedPhone=null)=>{
    const people=members(c.id).map(h=>({id:h.id,name:h.name,...(guest(h.id)?{canonGuest:true}:{}),avatar:appearanceRef(h.id,h.avatar_id,scopedPhone!==null&&h.id!==scopedPhone?'reader':role,'avatar')}));
    const other=people.find(h=>h.id!==phone);
    const pref=get('SELECT alias,pinned,archived FROM conversation_preferences WHERE conversation_id=? AND phone_id=?',c.id,phone);
    const originalTitle=c.kind==='direct'?other?.name:c.title;
    return {id:c.id,kind:c.kind,title:pref?.alias??originalTitle,originalTitle,alias:pref?.alias??null,pinned:Boolean(pref?.pinned),archived:Boolean(pref?.archived),restricted:Boolean(c.restricted),participants:people,...(people.some(x=>x.canonGuest)?{nonCanon:true}:{}),avatar:c.kind==='direct'?other?.avatar??null:null};
  };
  const chat=(phone,id,role)=>get("SELECT c.* FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=? AND m.phone_id=? AND (?='author' OR c.restricted=0)",id,phone,role);
  // A workspace never shares the canonical database, IDs, blobs, or outbox.
  // Cache is bounded; directories survive restart and are covered by backup.
  const spaces=new Map();
  function personalFor(user){
    if(personal||typeof user!=='string'||!/^\d{1,20}$/.test(user))throw new Error('Invalid workspace identity');
    const key=createHash('sha256').update('velour-personal-v1:'+user).digest('hex');
    if(spaces.has(key))return {key,store:spaces.get(key)};
    const parent=join(dir,'personal');mkdirSync(parent,{recursive:true,mode:0o700});
    if(!lstatSync(parent).isDirectory())throw new Error('Invalid workspace root');
    const entries=readdirSync(parent,{withFileTypes:true});
    const path=join(parent,key),existing=entries.find(x=>x.name===key);
    if(existing&&!existing.isDirectory())throw new Error('Invalid workspace directory');
    if(!existing&&entries.length>=32)return null;
    const space=openStore(path,{quotaBytes:512*1024*1024,reserveBytes,personal:true});
    spaces.set(key,space);return {key,store:space};
  }
  return {
    personalFor,
    isCanonGuest:id=>Boolean(guest(id)),
    ensureCanonChat(phone,canonical){
      if(!personal||!canonical||!Number.isSafeInteger(canonical.id)||!get('SELECT 1 FROM phones WHERE id=?',phone)||guest(phone))return null;
      db.exec('BEGIN IMMEDIATE');
      try{
        let contact=get('SELECT phone_id FROM personal_canon_contacts WHERE canonical_id=?',canonical.id)?.phone_id;
        if(!contact){
          if(get('SELECT count(*) AS n FROM personal_canon_contacts').n>=100){db.exec('ROLLBACK');return null;}
          contact=Number(run("INSERT INTO phones(name,device_kind) VALUES(?,'character')",canonical.name).lastInsertRowid);
          run('INSERT INTO personal_canon_contacts VALUES(?,?)',canonical.id,contact);
        }else run('UPDATE phones SET name=? WHERE id=?',canonical.name,contact);
        const key=[phone,contact].sort((a,b)=>a-b).join(':');
        const prior=get('SELECT id FROM conversations WHERE direct_key=?',key);
        if(prior){db.exec('COMMIT');return {id:prior.id,existing:true};}
        const id=Number(run("INSERT INTO conversations(kind,title,direct_key,restricted) VALUES('direct',NULL,?,1)",key).lastInsertRowid);
        run('INSERT INTO conversation_members VALUES(?,?)',id,phone);run('INSERT INTO conversation_members VALUES(?,?)',id,contact);
        db.exec('COMMIT');return {id,existing:false};
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    renamePersonal(id,name){return personal&&run('UPDATE phones SET name=? WHERE id=?',name,id).changes===1;},
    still:createStill(db),
    textApps:createTextApps(db),
    unseenPhotos(user,role,phone=null){
      return q("SELECT a.phone_id,a.id AS album_id,count(*) AS count,coalesce(sum(p.favorite),0) AS favorites FROM photos p JOIN albums a ON a.id=p.album_id WHERE p.trashed_at IS NULL AND (?='author' OR a.restricted=0) AND (? IS NULL OR a.phone_id=?) AND NOT EXISTS(SELECT 1 FROM photo_views v WHERE v.user_id=? AND v.photo_id=p.id) GROUP BY a.phone_id,a.id",role,phone,phone,user);
    },
    viewedPhotoIds(user,ids){
      if(!ids.length)return new Set();
      return new Set(q('SELECT photo_id FROM photo_views WHERE user_id=? AND photo_id IN ('+ids.map(()=>'?').join(',')+')',user,...ids).map(r=>r.photo_id));
    },
    markPhotoViewed(user,role,album,photo){
      // Validate and insert atomically, including the album visibility boundary.
      return run("INSERT INTO photo_views(user_id,photo_id) SELECT ?,p.id FROM photos p JOIN albums a ON a.id=p.album_id WHERE p.id=? AND a.id=? AND p.trashed_at IS NULL AND (?='author' OR a.restricted=0) ON CONFLICT(user_id,photo_id) DO UPDATE SET photo_id=excluded.photo_id",user,photo,album,role).changes===1;
    },
    unseenMessages(user,role,phone=null){
      return q("SELECT cm.phone_id,c.id AS conversation_id,count(*) AS count FROM conversation_members cm JOIN conversations c ON c.id=cm.conversation_id JOIN messages m ON m.conversation_id=c.id WHERE (?='author' OR c.restricted=0) AND (? IS NULL OR cm.phone_id=?) AND NOT EXISTS(SELECT 1 FROM message_views v WHERE v.user_id=? AND v.phone_id=cm.phone_id AND v.message_id=m.id) GROUP BY cm.phone_id,c.id",role,phone,phone,user);
    },
    viewedMessageIds(user,phone,ids){
      if(!ids.length)return new Set();
      return new Set(q('SELECT message_id FROM message_views WHERE user_id=? AND phone_id=? AND message_id IN ('+ids.map(()=>'?').join(',')+')',user,phone,...ids).map(r=>r.message_id));
    },
    markMessagesViewed(user,role,phone,conversation,ids){
      db.exec('BEGIN IMMEDIATE');
      try{
        if(!chat(phone,conversation,role)||ids.some(id=>!get('SELECT 1 FROM messages WHERE id=? AND conversation_id=?',id,conversation))){db.exec('ROLLBACK');return false;}
        for(const id of ids)run('INSERT OR IGNORE INTO message_views(user_id,phone_id,message_id) VALUES(?,?,?)',user,phone,id);
        db.exec('COMMIT');return true;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    chronicle(phone,role,{date=null,type='all',offset=0,exact=false,month=null}={}){
      const start=exact?date:month?month+'-01':null;
      const end=month?month+'-31':null;
      const sql=`WITH events AS (
        SELECT 'tact' AS type,substr(m.story_at,1,10) AS day,m.conversation_id AS target,
          COUNT(*) AS count,SUM(m.sender_id=?) AS sent,MAX(m.story_at) AS latest,0 AS videos,NULL AS preview_id
        FROM messages m JOIN conversations c ON c.id=m.conversation_id
        JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.phone_id=?
        WHERE (?='author' OR c.restricted=0) AND (? IS NULL OR substr(m.story_at,1,10)<=?)
          AND (? IS NULL OR substr(m.story_at,1,10)>=?) AND (? IS NULL OR substr(m.story_at,1,10)<=?)
        GROUP BY m.conversation_id,substr(m.story_at,1,10)
        UNION ALL
        SELECT 'frames',p.story_date,a.id,COUNT(*),0,NULL,SUM(b.mime='video/mp4'),MIN(CASE WHEN b.mime LIKE 'image/%' THEN p.id END)
        FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha
        WHERE a.phone_id=? AND p.trashed_at IS NULL AND (?='author' OR a.restricted=0)
          AND (? IS NULL OR (p.story_date IS NOT NULL AND p.story_date<=?))
          AND (? IS NULL OR p.story_date>=?) AND (? IS NULL OR p.story_date<=?)
        GROUP BY a.id,p.story_date
        UNION ALL
        SELECT 'still',substr(p.story_at,1,10),p.id,1,0,p.story_at,0,NULL
        FROM still_posts p JOIN still_profiles h ON h.phone_id=p.phone_id
        WHERE p.phone_id=? AND ${stillVisible}
          AND (? IS NULL OR substr(p.story_at,1,10)<=?)
          AND (? IS NULL OR substr(p.story_at,1,10)>=?) AND (? IS NULL OR substr(p.story_at,1,10)<=?)
        UNION ALL
        SELECT 'text',substr(r.story_at,1,10),r.id,1,0,r.story_at,0,NULL FROM text_records r
        WHERE r.phone_id=? AND (?='author' OR r.restricted=0)
          AND (? IS NULL OR substr(r.story_at,1,10)<=?)
          AND (? IS NULL OR substr(r.story_at,1,10)>=?) AND (? IS NULL OR substr(r.story_at,1,10)<=?)
      )`;
      const params=[phone,phone,role,date,date,start,start,end,end,phone,role,date,date,start,start,end,end,phone,...stillVisibilityArgs(role,phone),date,date,start,start,end,end,phone,role,date,date,start,start,end,end,type,type];
      if(month)return {days:q(sql+" SELECT day,COUNT(*) AS groups,SUM(CASE WHEN type='tact' THEN count ELSE 0 END) AS messages,SUM(CASE WHEN type='frames' THEN count ELSE 0 END) AS media,SUM(CASE WHEN type='still' THEN count ELSE 0 END) AS posts,SUM(CASE WHEN type='text' THEN count ELSE 0 END) AS records FROM events WHERE day IS NOT NULL AND (?='all' OR type=?) GROUP BY day ORDER BY day",...params).map(({records,...day})=>records?{...day,records}:day)};
      const rows=q(sql+" SELECT * FROM events WHERE (?='all' OR type=?) ORDER BY day DESC,type,target DESC LIMIT 41 OFFSET ?",...params,offset);
      const items=rows.slice(0,40).map(e=>{
        const target=e.type==='tact'?chatView(chat(phone,e.target,role),phone,role):e.type==='still'?get("SELECT '@'||h.handle AS title,p.restricted FROM still_posts p JOIN still_profiles h ON h.phone_id=p.phone_id WHERE p.id=?",e.target):e.type==='text'?get('SELECT title,restricted,app FROM text_records WHERE id=? AND phone_id=?',e.target,phone):get('SELECT name AS title,restricted FROM albums WHERE id=?',e.target);
        const {preview_id,...event}=e;return {...event,title:target.title,restricted:Boolean(target.restricted),...(e.type==='text'?{app:target.app}:{}),...(e.type==='frames'&&Number.isSafeInteger(preview_id)?{previewId:preview_id}:{})};
      });
      return {items,next:rows.length>40?offset+40:null};
    },
    dossier(id,role,date=null,locale=null){
      const p=get('SELECT * FROM phones WHERE id=?',id);
      if(!p)return null;
      const row=date===null
        ?get("SELECT * FROM character_dossiers WHERE phone_id=? AND effective_date=''",id)
        :get("SELECT * FROM character_dossiers WHERE phone_id=? AND effective_date<>'' AND effective_date<=? ORDER BY effective_date DESC LIMIT 1",id,date);
      const translation=locale&&row?get('SELECT fields,source_hashes FROM dossier_translations WHERE phone_id=? AND effective_date=?',id,row.effective_date):null;
      return {phone:appearance(p,role,date),...translatedDossier(row,translation,role,locale)};
    },
    saveDossier(id,date,fields,published,paired=null){
      db.exec('BEGIN IMMEDIATE');
      try{
        if(!get('SELECT 1 FROM phones WHERE id=?',id)){db.exec('ROLLBACK');return false;}
        if(paired){
          const current=get('SELECT * FROM character_dossiers WHERE phone_id=? AND effective_date=?',id,date||'');
          if(sourceRevision(current)!==paired.expectedSource){db.exec('ROLLBACK');return 'conflict';}
          if(!translationMatches(fields,paired.fields)){db.exec('ROLLBACK');return 'invalid-translation';}
        }
        run('INSERT INTO character_dossiers(phone_id,effective_date,fields,published) VALUES(?,?,?,?) ON CONFLICT(phone_id,effective_date) DO UPDATE SET fields=excluded.fields,published=excluded.published',id,date||'',JSON.stringify(fields),Number(published));
        if(paired)run('INSERT INTO dossier_translations(phone_id,effective_date,fields,source_hashes) VALUES(?,?,?,?) ON CONFLICT(phone_id,effective_date) DO UPDATE SET fields=excluded.fields,source_hashes=excluded.source_hashes',id,date||'',JSON.stringify(paired.fields),JSON.stringify(sourceFieldHashes(fields)));
        db.exec('COMMIT');return true;
      }catch(e){db.exec('ROLLBACK');throw e;}
    },
    close:()=>{for(const space of spaces.values())space.close();spaces.clear();db.close();},
    storageWorker:transport=>{if(personal)throw new Error('Personal storage is local only');return createStorageOutboxWorker({db,transport});},
    conversation(phone,id,role,scopedPhone=null){const c=chat(phone,id,role);return c?chatView(c,phone,role,scopedPhone):null;},
    conversations(phone,role,scopedPhone=null){
      return q("SELECT c.*,m.body AS last_body,m.story_at AS last_at,m.sender_id AS last_sender FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id LEFT JOIN messages m ON m.id=(SELECT id FROM messages WHERE conversation_id=c.id ORDER BY story_at DESC,id DESC LIMIT 1) WHERE cm.phone_id=? AND (?='author' OR c.restricted=0) ORDER BY m.story_at DESC,c.id DESC",phone,role).map(c=>({...chatView(c,phone,role,scopedPhone),last:c.last_at?{body:c.last_body,story_at:c.last_at,sender_id:c.last_sender}:null}));
    },
    setConversationPreferences(phone,id,patch){
      if(!chat(phone,id,'author'))return false;
      const prev=get('SELECT alias,pinned,archived FROM conversation_preferences WHERE conversation_id=? AND phone_id=?',id,phone)||{alias:null,pinned:0,archived:0};
      const next={...prev,...patch};
      run('INSERT INTO conversation_preferences(conversation_id,phone_id,alias,pinned,archived) VALUES(?,?,?,?,?) ON CONFLICT(conversation_id,phone_id) DO UPDATE SET alias=excluded.alias,pinned=excluded.pinned,archived=excluded.archived',id,phone,next.alias,Number(next.pinned),Number(next.archived));
      return true;
    },
    createConversation(ids,kind,title,restricted){
      db.exec('BEGIN IMMEDIATE');
      try{
        if(ids.some(id=>guest(id)||!get('SELECT 1 FROM phones WHERE id=?',id))){db.exec('COMMIT');return null;}
        const key=kind==='direct'?[...ids].sort((a,b)=>a-b).join(':'):null;
        const existing=key?get('SELECT id FROM conversations WHERE direct_key=?',key):null;
        if(existing){db.exec('COMMIT');return {id:existing.id,existing:true};}
        const id=Number(run('INSERT INTO conversations(kind,title,direct_key,restricted) VALUES(?,?,?,?)',kind,title,key,restricted?1:0).lastInsertRowid);
        for(const member of ids)run('INSERT INTO conversation_members VALUES(?,?)',id,member);
        db.exec('COMMIT');return {id,existing:false};
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    messages(phone,id,role,before,day=null){
      if(!chat(phone,id,role))return null;
      const cursor=before?get('SELECT story_at,id FROM messages WHERE conversation_id=? AND id=? AND (? IS NULL OR substr(story_at,1,10)=?)',id,before,day,day):null;
      if(before&&!cursor)return null;
      const sql='SELECT id,sender_id,body,story_at,created_at FROM messages WHERE conversation_id=? AND (? IS NULL OR substr(story_at,1,10)=?)';
      const rows=cursor?q(sql+' AND (story_at,id)<(?,?) ORDER BY story_at DESC,id DESC LIMIT 61',id,day,day,cursor.story_at,cursor.id):q(sql+' ORDER BY story_at DESC,id DESC LIMIT 61',id,day,day);
      const items=rows.slice(0,60).reverse().map(m=>{
        const details=get('SELECT reply_to_id,edited_at FROM message_details WHERE message_id=?',m.id);
        const reply=details?.reply_to_id?get('SELECT id,sender_id,body FROM messages WHERE id=? AND conversation_id=?',details.reply_to_id,id):null;
        const reactions=q('SELECT phone_id,reaction FROM message_reactions WHERE message_id=? ORDER BY phone_id',m.id);
        return {...m,reply:reply?{...reply,body:reply.body.slice(0,200)}:null,edited_at:details?.edited_at??null,reactions};
      });
      return {items,next:rows.length>60?rows[59].id:null};
    },
    addMessage(phone,id,sender,body,storyAt,replyTo=null){
      db.exec('BEGIN IMMEDIATE');
      try{
        if(!chat(phone,id,'author')||!get('SELECT 1 FROM conversation_members WHERE conversation_id=? AND phone_id=?',id,sender)||
          (replyTo!==null&&!get('SELECT 1 FROM messages WHERE id=? AND conversation_id=? AND story_at<=?',replyTo,id,storyAt))){db.exec('ROLLBACK');return null;}
        const message=Number(run('INSERT INTO messages(conversation_id,sender_id,body,story_at) VALUES(?,?,?,?)',id,sender,body,storyAt).lastInsertRowid);
        if(replyTo!==null)run('INSERT INTO message_details(message_id,reply_to_id) VALUES(?,?)',message,replyTo);
        db.exec('COMMIT');return message;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    deleteConversation(phone,id,scopedPhone=null){
      if(scopedPhone!==null)return false;
      db.exec('BEGIN IMMEDIATE');
      try{
        if(!chat(phone,id,'author')){db.exec('ROLLBACK');return false;}
        run('DELETE FROM messages WHERE conversation_id=?',id);
        run('DELETE FROM conversation_members WHERE conversation_id=?',id);
        const removed=run('DELETE FROM conversations WHERE id=?',id).changes===1;
        db.exec('COMMIT');return removed;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    deleteMessage(phone,id,message,scopedPhone=null){
      if(scopedPhone!==null&&scopedPhone!==phone)return false;
      db.exec('BEGIN IMMEDIATE');
      try{
        if(!chat(phone,id,'author')){db.exec('ROLLBACK');return false;}
        const removed=run('DELETE FROM messages WHERE id=? AND conversation_id=? AND (? IS NULL OR sender_id=?)',message,id,scopedPhone,scopedPhone).changes===1;
        db.exec('COMMIT');return removed;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    editMessage(phone,id,message,body,scopedPhone=null){
      db.exec('BEGIN IMMEDIATE');
      try{
        if(!chat(phone,id,'author')||!get('SELECT 1 FROM messages WHERE id=? AND conversation_id=? AND (? IS NULL OR sender_id=?)',message,id,scopedPhone,scopedPhone)){db.exec('ROLLBACK');return false;}
        run('UPDATE messages SET body=? WHERE id=? AND conversation_id=?',body,message,id);
        run('INSERT INTO message_details(message_id,edited_at) VALUES(?,CURRENT_TIMESTAMP) ON CONFLICT(message_id) DO UPDATE SET edited_at=excluded.edited_at',message);
        db.exec('COMMIT');return true;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    reactMessage(phone,id,message,actor,reaction){
      if(!chat(phone,id,'author')||!get('SELECT 1 FROM messages WHERE id=? AND conversation_id=?',message,id)||!get('SELECT 1 FROM conversation_members WHERE conversation_id=? AND phone_id=?',id,actor))return false;
      if(reaction===null)run('DELETE FROM message_reactions WHERE message_id=? AND phone_id=?',message,actor);
      else if(messageReactions.includes(reaction))run('INSERT INTO message_reactions(message_id,phone_id,reaction) VALUES(?,?,?) ON CONFLICT(message_id,phone_id) DO UPDATE SET reaction=excluded.reaction',message,actor,reaction);
      else return false;
      return true;
    },
    createSession(hash,id,expires,now) {run('DELETE FROM sessions WHERE expires<=?',now);run('INSERT INTO sessions VALUES(?,?,?)',hash,id,expires);},
    session(hash,now){return get('SELECT user_id FROM sessions WHERE hash=? AND expires>?',hash,now)?.user_id;},
    revoke(hash){run('DELETE FROM sessions WHERE hash=?',hash);},
    phones:(role='author',date=null)=>q('SELECT * FROM phones ORDER BY id').filter(p=>!guest(p.id)).map(p=>appearance(p,role,date)),
    phoneAppearance:(id,role,date=null)=>{const p=get('SELECT * FROM phones WHERE id=?',id);return p?appearance(p,role,date):null;},
    wallpaperPairSelection(id,role){
      if(personal)return null;
      const row=get('SELECT selection FROM phone_wallpaper_pairs WHERE phone_id=?',id);
      if(!row)return null;
      const selection=normalizeWallpaperSelection(JSON.parse(row.selection));
      const pair=selection===null?null:resolveSQLitePair(id,selection,role);
      return {selection:role==='author'?selection:undefined,pair};
    },
    setWallpaperPairSelection(id,value){
      if(personal)return false;
      const selection=normalizeWallpaperSelection(value);
      db.exec('BEGIN IMMEDIATE');
      try{
        if(!get('SELECT 1 FROM phones WHERE id=?',id)||(selection!==null&&!resolveSQLitePair(id,selection,'author'))){db.exec('COMMIT');return false;}
        const ok=run('INSERT INTO phone_wallpaper_pairs(phone_id,selection) VALUES(?,?) ON CONFLICT(phone_id) DO UPDATE SET selection=excluded.selection',id,JSON.stringify(selection)).changes===1;
        db.exec('COMMIT');return ok;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    setAppearance(id,kind,photo,date=null){
      if(!['wallpaper','lockscreen','avatar'].includes(kind)||(photo!==null&&!ref(id,photo,'author',true))||!get('SELECT 1 FROM phones WHERE id=?',id)||(date!==null&&!validDate(date)))return false;
      if(date===null)return run('UPDATE phones SET '+kind+'_id=? WHERE id=?',photo,id).changes===1;
      return run('INSERT INTO phone_appearance_versions(phone_id,kind,effective_date,photo_id) VALUES(?,?,?,?) ON CONFLICT(phone_id,kind,effective_date) DO UPDATE SET photo_id=excluded.photo_id',id,kind,date,photo).changes===1;
    },
    setTheme(id,theme,date=null){
      if(!validTheme(theme)||!get('SELECT 1 FROM phones WHERE id=?',id)||(date!==null&&!validDate(date)))return false;
      if(date===null)return run('UPDATE phones SET theme=? WHERE id=?',theme,id).changes===1;
      return run('INSERT INTO phone_theme_versions(phone_id,effective_date,theme) VALUES(?,?,?) ON CONFLICT(phone_id,effective_date) DO UPDATE SET theme=excluded.theme',id,date,theme).changes===1;
    },
    setBaseTheme(id,theme){
      if(!validTheme(theme))return false;
      return run('UPDATE phones SET base_theme=?,theme=? WHERE id=?',theme,theme,id).changes===1;
    },
    createPhone(name,kind='character'){
      if(!personal)return Number(run('INSERT INTO phones(name) VALUES(?)',name).lastInsertRowid);
      if(!['self','character'].includes(kind))return null;
      if(get('SELECT count(*) AS n FROM phones WHERE device_kind=? AND id NOT IN(SELECT phone_id FROM personal_canon_contacts)',kind).n>=(kind==='self'?1:20))return null;
      return Number(run('INSERT INTO phones(name,device_kind) VALUES(?,?)',name,kind).lastInsertRowid);
    },
    phone:id=>get('SELECT id,name FROM phones WHERE id=?',id),
    albums:(id,role)=>q("SELECT a.id,a.phone_id,a.name,a.restricted,(SELECT count(*) FROM photos p WHERE p.album_id=a.id AND p.trashed_at IS NULL) AS count,CASE WHEN ?='author' THEN (SELECT count(*) FROM photos p WHERE p.album_id=a.id AND p.trashed_at IS NOT NULL) ELSE 0 END AS trash_count,COALESCE((SELECT id FROM photos p WHERE p.album_id=a.id AND p.id=a.cover_id AND p.trashed_at IS NULL),(SELECT max(id) FROM photos p WHERE p.album_id=a.id AND p.trashed_at IS NULL)) AS cover_id,CASE WHEN EXISTS(SELECT 1 FROM photos p WHERE p.id=a.cover_id AND p.trashed_at IS NULL) THEN a.cover_id ELSE NULL END AS manual_cover_id FROM albums a WHERE a.phone_id=? AND (?='author' OR restricted=0) ORDER BY sort_order,id",role,id,role),
    gallerySummary(id,role){
      return get("SELECT count(*) AS count,coalesce(sum(p.favorite),0) AS favorites,max(p.id) AS cover_id,max(CASE WHEN p.favorite=1 THEN p.id END) AS favorite_id FROM photos p JOIN albums a ON a.id=p.album_id WHERE a.phone_id=? AND p.trashed_at IS NULL AND (?='author' OR a.restricted=0)",id,role);
    },
    phonePhotos(id,role,before,date,mode){
      const sql="SELECT "+columns+" FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha WHERE a.phone_id=? AND p.trashed_at IS NULL AND (?='author' OR a.restricted=0) AND p.id<?"+(mode==='favorites'?' AND p.favorite=1':mode==='dated'?' AND p.story_date IS NOT NULL':mode==='undated'?' AND p.story_date IS NULL':mode==='videos'?" AND b.mime='video/mp4'":mode==='images'?" AND b.mime LIKE 'image/%'":'');
      return date==='unknown'?q(sql+' AND p.story_date IS NULL ORDER BY p.id DESC LIMIT 61',id,role,before):date?q(sql+' AND p.story_date=? ORDER BY p.id DESC LIMIT 61',id,role,before,date):q(sql+' ORDER BY p.id DESC LIMIT 61',id,role,before);
    },
    setFavorite(id,photo,value){return run('UPDATE photos SET favorite=? WHERE album_id=? AND id=? AND trashed_at IS NULL',value?1:0,id,photo).changes===1;},
    photoRef:(phone,id,role)=>ref(phone,id,role),
    createAlbum(id,name,restricted){
      db.exec('BEGIN IMMEDIATE');
      try{
        const next=get('UPDATE album_id_sequence SET last_id=last_id+1 WHERE id=1 RETURNING last_id').last_id;
        run('INSERT INTO albums(id,phone_id,name,restricted,sort_order) VALUES(?,?,?,?,?)',next,id,name,restricted?1:0,next);
        db.exec('COMMIT');return next;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    updateAlbum(id,patch){
      db.exec('BEGIN IMMEDIATE');
      try{
        const a=get('SELECT * FROM albums WHERE id=?',id);
        let result='missing';
        if(a){
          if(a.restricted&&patch.restricted===false&&patch.confirmOpen!==true)result='confirm';
          else if(patch.coverId!=null&&!get('SELECT 1 FROM photos WHERE id=? AND album_id=? AND trashed_at IS NULL',patch.coverId,id))result='invalid-cover';
          else{
            run('UPDATE albums SET name=?,restricted=?,cover_id=? WHERE id=?',patch.name??a.name,patch.restricted===undefined?a.restricted:Number(patch.restricted),Object.hasOwn(patch,'coverId')?patch.coverId:a.cover_id,id);
            result='ok';
          }
        }
        db.exec('COMMIT');return result;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    reorderAlbum(id,direction){
      db.exec('BEGIN IMMEDIATE');
      try{
        const a=get('SELECT phone_id FROM albums WHERE id=?',id);
        if(!a){db.exec('COMMIT');return false;}
        const rows=q('SELECT id FROM albums WHERE phone_id=? ORDER BY sort_order,id',a.phone_id);
        const i=rows.findIndex(row=>row.id===id),j=i+direction;
        if(j>=0&&j<rows.length){[rows[i],rows[j]]=[rows[j],rows[i]];rows.forEach((row,n)=>run('UPDATE albums SET sort_order=? WHERE id=?',n+1,row.id));}
        db.exec('COMMIT');return true;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    deleteEmptyAlbum(id){
      db.exec('BEGIN IMMEDIATE');
      try{
        const exists=get('SELECT 1 FROM albums WHERE id=?',id);
        const result=!exists?'missing':get('SELECT 1 FROM photos WHERE album_id=? LIMIT 1',id)?'not-empty':'ok';
        if(result==='ok')run('DELETE FROM albums WHERE id=?',id);
        db.exec('COMMIT');return result;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    transferAlbumPhotos(id,targetId,mode,photoId=null){
      db.exec('BEGIN IMMEDIATE');
      try{
        const source=get('SELECT * FROM albums WHERE id=?',id),target=get('SELECT * FROM albums WHERE id=?',targetId);
        let result;
        if(!source||!target||source.phone_id!==target.phone_id||id===targetId)result={status:'missing'};
        else if(source.restricted&&!target.restricted)result={status:'restricted'};
        else{
          const rows=photoId===null?q('SELECT * FROM photos WHERE album_id=? AND trashed_at IS NULL ORDER BY id',id):Array.isArray(photoId)?photoId.map(photo=>get('SELECT * FROM photos WHERE album_id=? AND id=? AND trashed_at IS NULL',id,photo)).filter(Boolean):q('SELECT * FROM photos WHERE album_id=? AND id=? AND trashed_at IS NULL',id,photoId);
          if(photoId!==null&&rows.length!==(Array.isArray(photoId)?photoId.length:1))result={status:'missing'};
          else if(rows.some(row=>get('SELECT 1 FROM photos WHERE album_id=? AND sha=?',targetId,row.sha)))result={status:'duplicate'};
          else{
            if(mode==='move'){
              for(const row of rows)run('UPDATE photos SET album_id=? WHERE album_id=? AND id=?',targetId,id,row.id);
              run('UPDATE albums SET cover_id=NULL WHERE id=? AND cover_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM photos WHERE album_id=? AND id=albums.cover_id)',id,id);
            }else{
              for(const row of rows){
                const next=get('UPDATE photo_id_sequence SET last_id=last_id+1 WHERE id=1 RETURNING last_id').last_id;
                run('INSERT INTO photos(id,album_id,sha,created_at,story_date,source_date,favorite) VALUES(?,?,?,?,?,?,?)',next,targetId,row.sha,row.created_at,row.story_date,row.source_date,row.favorite);
              }
            }
            result={status:'ok',count:rows.length};
          }
        }
        db.exec('COMMIT');return result;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    album(id,role){const a=get('SELECT id,phone_id,name,restricted FROM albums WHERE id=?',id);return allowed(a,role)?a:null;},
    usage(){
      const totals=get("SELECT COALESCE(SUM(original_size),0) AS archiveOriginalBytes,COALESCE(SUM(CASE WHEN original_location='remote' THEN original_size ELSE 0 END),0) AS remoteOnlyBytes FROM blobs");
      return {usedBytes:get('SELECT bytes FROM storage_usage WHERE id=1').bytes,quotaBytes,...totals};
    },
    hasRemoteOnlyOriginals(){return Boolean(get("SELECT 1 FROM blobs WHERE original_location='remote' LIMIT 1"));},
    photos(id,before,date=null){
      const sql='SELECT '+columns+' FROM photos p JOIN blobs b ON b.sha=p.sha WHERE p.album_id=? AND p.trashed_at IS NULL AND p.id<?';
      return date==='unknown'?q(sql+' AND p.story_date IS NULL ORDER BY p.id DESC LIMIT 61',id,before):date?q(sql+' AND p.story_date=? ORDER BY p.id DESC LIMIT 61',id,before,date):q(sql+' ORDER BY p.id DESC LIMIT 61',id,before);
    },
    deletePhoto(id,photo){
      db.exec('BEGIN IMMEDIATE');
      try{
        const entry=get('SELECT sha FROM photos WHERE album_id=? AND id=? AND trashed_at IS NULL',id,photo);
        if(!entry){db.exec('COMMIT');return false;}
        run('DELETE FROM photos WHERE album_id=? AND id=?',id,photo);
        run('DELETE FROM blobs WHERE sha=? AND NOT EXISTS(SELECT 1 FROM photos WHERE sha=?)',entry.sha,entry.sha);
        db.exec('COMMIT');return true;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    setPhotoDates(id,photo,storyDate,sourceDate){
      return run('UPDATE photos SET story_date=?,source_date=? WHERE album_id=? AND id=? AND trashed_at IS NULL',storyDate,sourceDate,id,photo).changes===1;
    },
    media(id,photo,kind){return kind==='thumbnail'?get("SELECT b.thumb AS bytes,'image/webp' AS mime FROM photos p JOIN blobs b ON b.sha=p.sha WHERE p.album_id=? AND p.id=? AND p.trashed_at IS NULL",id,photo):get("SELECT b.original AS bytes,b.mime FROM photos p JOIN blobs b ON b.sha=p.sha WHERE p.album_id=? AND p.id=? AND p.trashed_at IS NULL AND b.original_location='local'",id,photo);},
    mediaRef(scope,photo,role,trash=false){
      if(trash&&role!=='author')return null;
      const predicate=trash?'a.phone_id=? AND p.trashed_at IS NOT NULL':'a.id=? AND p.trashed_at IS NULL';
      return get("SELECT b.sha,b.mime,b.original_size AS size,b.original_location AS location FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha WHERE "+predicate+" AND p.id=? AND (?='author' OR a.restricted=0)",scope,photo,role);
    },
    videoInfo(scope,photo,role,trash=false){
      const predicate=trash?'a.phone_id=? AND p.trashed_at IS NOT NULL':'a.id=? AND p.trashed_at IS NULL';
      return get("SELECT b.original_size AS size FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha WHERE "+predicate+" AND p.id=? AND b.mime='video/mp4' AND (?='author' OR a.restricted=0)",scope,photo,role);
    },
    videoSlice(scope,photo,role,trash,start,length){
      const predicate=trash?'a.phone_id=? AND p.trashed_at IS NOT NULL':'a.id=? AND p.trashed_at IS NULL';
      return get("SELECT substr(b.original,?,?) AS bytes FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha WHERE "+predicate+" AND p.id=? AND b.mime='video/mp4' AND b.original_location='local' AND (?='author' OR a.restricted=0)",start+1,length,scope,photo,role);
    },
    trashPhotos(phone,before){
      return q('SELECT '+columns+',p.trashed_at,a.name AS album_name FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha WHERE a.phone_id=? AND p.trashed_at IS NOT NULL AND p.id<? ORDER BY p.id DESC LIMIT 61',phone,before);
    },
    trashMedia(phone,photo,kind){
      const selection=kind==='thumbnail'?"b.thumb AS bytes,'image/webp' AS mime":"b.original AS bytes,b.mime";
      return get('SELECT '+selection+" FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha WHERE a.phone_id=? AND p.id=? AND p.trashed_at IS NOT NULL"+(kind==='thumbnail'?'':" AND b.original_location='local'"),phone,photo);
    },
    batchPhotos(phone,ids,operation){
      db.exec('BEGIN IMMEDIATE');
      try{
        const trash=['restore','purge'].includes(operation);
        const rows=ids.map(id=>get('SELECT p.id,p.sha FROM photos p JOIN albums a ON a.id=p.album_id WHERE a.phone_id=? AND p.id=? AND p.trashed_at IS '+(trash?'NOT NULL':'NULL'),phone,id));
        if(rows.some(row=>!row)){db.exec('COMMIT');return false;}
        for(const row of rows){
          if(operation==='trash')run('UPDATE photos SET trashed_at=CURRENT_TIMESTAMP WHERE id=?',row.id);
          else if(operation==='restore')run('UPDATE photos SET trashed_at=NULL WHERE id=?',row.id);
          else if(operation==='purge'){
            run('DELETE FROM photos WHERE id=?',row.id);
            run('DELETE FROM blobs WHERE sha=? AND NOT EXISTS(SELECT 1 FROM photos WHERE sha=?)',row.sha,row.sha);
          }else run('UPDATE photos SET favorite=? WHERE id=?',operation==='favorite'?1:0,row.id);
        }
        db.exec('COMMIT');return true;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    savePhoto(id,bytes,info,{storyDate=null,sourceDate=null,confirmedSha=null,scopedPhone=null}={}) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if(scopedPhone!==null&&get('SELECT phone_id FROM albums WHERE id=?',id)?.phone_id!==scopedPhone)throw Error('Missing album');
        const exists=get('SELECT 1 FROM blobs WHERE sha=?',info.sha);
        const size=exists?0:bytes.length+info.thumb.length;
        const used=get('SELECT bytes FROM storage_usage WHERE id=1').bytes;
        const link=get('SELECT id FROM photos WHERE album_id=? AND sha=?',id,info.sha);
        if(exists&&(link||confirmedSha!==info.sha)){
          const locations=q('SELECT p.id,p.album_id,a.name AS album_name,a.phone_id,h.name AS phone_name,p.trashed_at FROM photos p JOIN albums a ON a.id=p.album_id JOIN phones h ON h.id=a.phone_id WHERE p.sha=? AND (? IS NULL OR a.phone_id=?) ORDER BY (a.id=?) DESC,h.id,a.id LIMIT 100',info.sha,scopedPhone,scopedPhone,id);
          const count=get('SELECT COUNT(*) AS n FROM photos p JOIN albums a ON a.id=p.album_id WHERE p.sha=? AND (? IS NULL OR a.phone_id=?)',info.sha,scopedPhone,scopedPhone).n;
          if(count||scopedPhone===null){db.exec('COMMIT');return {duplicate:true,sha:info.sha,sameAlbum:Boolean(link),id:link?.id??null,locations,count};}
        }
        // Logical media quota plus conservative free-space guard for SQLite/WAL overhead.
        if(used+size>quotaBytes || BigInt(freeBytes()) < BigInt(reserveBytes)+BigInt(size)*3n+1048576n)throw new StorageFull('Storage budget exhausted');
        run('INSERT OR IGNORE INTO blobs(sha,mime,width,height,original,thumb,duration_ms,original_size) VALUES(?,?,?,?,?,?,?,?)',info.sha,info.mime,info.width,info.height,bytes,info.thumb,info.durationMs??null,bytes.length);
        const next=get('UPDATE photo_id_sequence SET last_id=last_id+1 WHERE id=1 RETURNING last_id').last_id;
        const result=run('INSERT INTO photos(id,album_id,sha,story_date,source_date) VALUES(?,?,?,?,?)',next,id,info.sha,storyDate,sourceDate);
        const photo=get('SELECT id FROM photos WHERE album_id=? AND sha=?',id,info.sha);
        db.exec('COMMIT');
        return {id:photo.id,duplicate:result.changes===0};
      }catch(e){db.exec('ROLLBACK');throw e;}
    }
  };
}
