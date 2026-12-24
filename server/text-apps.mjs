// Fictional device records only. No external actions or network integrations.
export const textApps=Object.freeze(['mail','contacts','notes','news','tasks','files','security','reports','diary','documents','routes','collection']);
export function installTextApps(db){
  db.exec(`CREATE TABLE IF NOT EXISTS text_records(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
    app TEXT NOT NULL CHECK(app IN ('mail','contacts','notes','news','tasks','files','security','reports','diary','documents','routes','collection')),
    title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
    body TEXT NOT NULL CHECK(length(body)<=8000),
    counterpart TEXT NOT NULL DEFAULT '' CHECK(length(counterpart)<=160),
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done')),
    story_at TEXT NOT NULL,
    restricted INTEGER NOT NULL DEFAULT 1 CHECK(restricted IN(0,1))
  );
  CREATE INDEX IF NOT EXISTS text_records_timeline ON text_records(phone_id,app,story_at DESC,id DESC);`);
}
export function normalizeTextRecord(d,validDate){
  if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).some(k=>!['title','body','counterpart','status','storyAt','restricted'].includes(k)))return null;
  if(typeof d.title!=='string'||!d.title.trim()||d.title.length>160||typeof d.body!=='string'||d.body.length>8000||
    typeof d.counterpart!=='string'||d.counterpart.length>160||!['open','done'].includes(d.status)||typeof d.restricted!=='boolean'||
    typeof d.storyAt!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(d.storyAt)||!validDate(d.storyAt.slice(0,10)))return null;
  if([d.title,d.body,d.counterpart].some(v=>!v.isWellFormed()||v.includes('\0')))return null;
  return {...d,title:d.title.trim(),counterpart:d.counterpart.trim()};
}
export const textRecordLimits=Object.freeze({rows:5000,bytes:8*1024*1024});
export const textRecordBytes=d=>Buffer.byteLength(d.title)+Buffer.byteLength(d.body)+Buffer.byteLength(d.counterpart);
export function createTextApps(db){
  const valid=(phone,app)=>Number.isSafeInteger(phone)&&phone>0&&textApps.includes(app);
  const scope='phone_id=? AND app=?';
  return {
    list(phone,app,role,date,offset=0){
      if(!valid(phone,app)||!['author','reader'].includes(role))return null;
      const rows=db.prepare("SELECT * FROM text_records WHERE "+scope+" AND (?='author' OR restricted=0) AND (? IS NULL OR substr(story_at,1,10)<=?) ORDER BY story_at DESC,id DESC LIMIT 41 OFFSET ?").all(phone,app,role,date,date,offset);
      return {items:rows.slice(0,40),next:rows.length>40?offset+40:null};
    },
    get(phone,app,id,role,date){
      if(!valid(phone,app)||!['author','reader'].includes(role))return null;
      return db.prepare("SELECT * FROM text_records WHERE "+scope+" AND id=? AND (?='author' OR restricted=0) AND (? IS NULL OR substr(story_at,1,10)<=?)").get(phone,app,id,role,date,date)||null;
    },
    save(phone,app,id,d,date=null){
      if(!valid(phone,app))return null;
      const args=[d.title,d.body,d.counterpart,d.status,d.storyAt,Number(d.restricted)];
      db.exec('BEGIN IMMEDIATE');
      try{
        const existing=id===null?null:db.prepare('SELECT id FROM text_records WHERE '+scope+' AND id=? AND (? IS NULL OR substr(story_at,1,10)<=?)').get(phone,app,id,date,date);
        if(id!==null&&!existing){db.exec('COMMIT');return null;}
        if(!db.prepare('SELECT 1 FROM phones WHERE id=?').get(phone)){db.exec('COMMIT');return null;}
        const usage=db.prepare('SELECT count(*) AS rows,coalesce(sum(length(CAST(title AS BLOB))+length(CAST(body AS BLOB))+length(CAST(counterpart AS BLOB))),0) AS bytes FROM text_records WHERE (? IS NULL OR id<>?)').get(id,id);
        if(usage.rows>=textRecordLimits.rows||usage.bytes+textRecordBytes(d)>textRecordLimits.bytes){db.exec('COMMIT');return 'limit';}
        const saved=id===null?Number(db.prepare('INSERT INTO text_records(phone_id,app,title,body,counterpart,status,story_at,restricted) VALUES(?,?,?,?,?,?,?,?)').run(phone,app,...args).lastInsertRowid):
          (db.prepare('UPDATE text_records SET title=?,body=?,counterpart=?,status=?,story_at=?,restricted=? WHERE '+scope+' AND id=?').run(...args,phone,app,id).changes===1?id:null);
        db.exec('COMMIT');return saved;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    remove(phone,app,id,date=null){return valid(phone,app)&&db.prepare('DELETE FROM text_records WHERE '+scope+' AND id=? AND (? IS NULL OR substr(story_at,1,10)<=?)').run(phone,app,id,date,date).changes===1;}
  };
}
