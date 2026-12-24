// Fictional social data. All writes are called only from the author API.
// Album access remains an independent, stricter boundary than fictional follows.
export function installStill(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS still_profiles(
      phone_id INTEGER PRIMARY KEY REFERENCES phones(id) ON DELETE CASCADE,
      handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
      bio TEXT NOT NULL DEFAULT '',
      private INTEGER NOT NULL DEFAULT 0 CHECK(private IN(0,1))
    );
    CREATE TABLE IF NOT EXISTS still_follows(
      follower INTEGER NOT NULL REFERENCES still_profiles(phone_id) ON DELETE CASCADE,
      followed INTEGER NOT NULL REFERENCES still_profiles(phone_id) ON DELETE CASCADE,
      PRIMARY KEY(follower,followed),CHECK(follower<>followed)
    );
    CREATE TABLE IF NOT EXISTS still_posts(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone_id INTEGER NOT NULL REFERENCES still_profiles(phone_id) ON DELETE CASCADE,
      caption TEXT NOT NULL DEFAULT '',location TEXT NOT NULL DEFAULT '',
      story_at TEXT NOT NULL,
      restricted INTEGER NOT NULL DEFAULT 1 CHECK(restricted IN(0,1))
    );
    CREATE TABLE IF NOT EXISTS still_media(
      post_id INTEGER NOT NULL REFERENCES still_posts(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
      PRIMARY KEY(post_id,position),UNIQUE(post_id,photo_id)
    );
    CREATE TABLE IF NOT EXISTS still_likes(
      post_id INTEGER NOT NULL REFERENCES still_posts(id) ON DELETE CASCADE,
      phone_id INTEGER NOT NULL REFERENCES still_profiles(phone_id) ON DELETE CASCADE,
      story_at TEXT NOT NULL,PRIMARY KEY(post_id,phone_id)
    );
    CREATE TABLE IF NOT EXISTS still_comments(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL REFERENCES still_posts(id) ON DELETE CASCADE,
      phone_id INTEGER NOT NULL REFERENCES still_profiles(phone_id) ON DELETE CASCADE,
      body TEXT NOT NULL,story_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS still_posts_timeline ON still_posts(phone_id,story_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS still_comments_post ON still_comments(post_id,story_at,id);
  `);
}
// p is the post alias, h its profile. Missing/purged media invalidates a
// publication, rather than exposing its caption or interaction counts.
export const stillVisible=`(?='author' OR (p.restricted=0 AND
  (h.private=0 OR p.phone_id=? OR EXISTS(SELECT 1 FROM still_follows f WHERE f.follower=? AND f.followed=p.phone_id))))
  AND NOT EXISTS(SELECT 1 FROM still_media sm LEFT JOIN photos ph ON ph.id=sm.photo_id
    LEFT JOIN albums a ON a.id=ph.album_id WHERE sm.post_id=p.id AND
    (ph.id IS NULL OR ph.trashed_at IS NOT NULL OR a.phone_id<>p.phone_id OR
     (ph.story_date IS NOT NULL AND ph.story_date>substr(p.story_at,1,10)) OR (?<>'author' AND a.restricted<>0)))`;
export const stillVisibilityArgs=(role,viewer)=>[role,viewer,viewer,role];
const scopedStillVisible='((p.phone_id=? AND '+stillVisible+') OR (p.phone_id<>? AND '+stillVisible+'))';
const visibility=(role,viewer,scope)=>scope===null?{sql:stillVisible,args:stillVisibilityArgs(role,viewer)}:{sql:scopedStillVisible,args:[scope,...stillVisibilityArgs(role,viewer),scope,...stillVisibilityArgs('reader',viewer)]};
export function createStill(db){
  const q=(sql,...args)=>db.prepare(sql).all(...args),get=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
  const profile=id=>get(`SELECT h.phone_id AS id,h.handle,h.bio,h.private,p.name,
    (SELECT count(*) FROM still_follows WHERE followed=h.phone_id) AS followers,
    (SELECT count(*) FROM still_follows WHERE follower=h.phone_id) AS following
    FROM still_profiles h JOIN phones p ON p.id=h.phone_id WHERE h.phone_id=?`,id);
  const directory=(viewer)=>q(`SELECT h.phone_id AS id,h.handle,h.bio,h.private,p.name,
    EXISTS(SELECT 1 FROM still_follows f WHERE f.follower=? AND f.followed=h.phone_id) AS followed,
    (SELECT count(*) FROM still_follows WHERE followed=h.phone_id) AS followers,
    (SELECT count(*) FROM still_follows WHERE follower=h.phone_id) AS following
    FROM still_profiles h JOIN phones p ON p.id=h.phone_id ORDER BY h.handle,h.phone_id LIMIT 200`,viewer);
  const visible=(id,viewer,role,date,scopedPhone=null)=>{const v=visibility(role,viewer,scopedPhone);return get(`SELECT p.*,h.handle,h.private FROM still_posts p JOIN still_profiles h ON h.phone_id=p.phone_id
    WHERE p.id=? AND ${v.sql} AND (? IS NULL OR substr(p.story_at,1,10)<=?)`,id,...v.args,date,date);};
  function details(post,viewer,date){
    const media=q(`SELECT ph.id,ph.album_id,b.mime FROM still_media sm JOIN photos ph ON ph.id=sm.photo_id JOIN blobs b ON b.sha=ph.sha WHERE sm.post_id=? ORDER BY sm.position`,post.id);
    const likes=get(`SELECT count(*) AS count,coalesce(max(phone_id=?),0) AS liked FROM still_likes WHERE post_id=? AND (? IS NULL OR substr(story_at,1,10)<=?)`,viewer,post.id,date,date);
    const comments=q(`SELECT c.id,c.body,c.story_at,h.handle,c.phone_id FROM still_comments c JOIN still_profiles h ON h.phone_id=c.phone_id WHERE c.post_id=? AND (? IS NULL OR substr(c.story_at,1,10)<=?) ORDER BY c.story_at DESC,c.id DESC LIMIT 50`,post.id,date,date).reverse();
    return {...post,media,likes:likes.count,liked:Boolean(likes.liked),comments};
  }
  return {
    profile,directory,
    saveProfile(phone,handle,bio,priv){
      if(!get('SELECT 1 FROM phones WHERE id=?',phone))return 'missing';
      if(get('SELECT 1 FROM still_profiles WHERE handle=? COLLATE NOCASE AND phone_id<>?',handle,phone))return 'conflict';
      run('INSERT INTO still_profiles VALUES(?,?,?,?) ON CONFLICT(phone_id) DO UPDATE SET handle=excluded.handle,bio=excluded.bio,private=excluded.private',phone,handle,bio,Number(priv));return 'ok';
    },
    follow(viewer,target,value){
      if(viewer===target||!profile(viewer)||!profile(target))return false;
      if(value)run('INSERT OR IGNORE INTO still_follows VALUES(?,?)',viewer,target);
      else run('DELETE FROM still_follows WHERE follower=? AND followed=?',viewer,target);return true;
    },
    posts(viewer,role,{owner=null,date=null,offset=0,scopedPhone=null}={}){
      const v=visibility(role,viewer,scopedPhone);
      const rows=q(`SELECT p.*,h.handle,h.private FROM still_posts p JOIN still_profiles h ON h.phone_id=p.phone_id
      WHERE ${v.sql} AND (? IS NULL OR substr(p.story_at,1,10)<=?)
      AND ((? IS NOT NULL AND p.phone_id=?) OR (? IS NULL AND (p.phone_id=? OR EXISTS(SELECT 1 FROM still_follows f WHERE f.follower=? AND f.followed=p.phone_id))))
      ORDER BY p.story_at DESC,p.id DESC LIMIT 21 OFFSET ?`,...v.args,date,date,owner,owner,owner,viewer,viewer,offset);
      return {items:rows.slice(0,20).map(p=>details(p,viewer,date)),next:rows.length>20?offset+20:null};
    },
    post(viewer,id,role,date=null,scopedPhone=null){const p=visible(id,viewer,role,date,scopedPhone);return p?details(p,viewer,date):null;},
    createPost(phone,{caption,location,at,restricted,photoIds}){
      if(!profile(phone))return null;
      db.exec('BEGIN IMMEDIATE');
      try{
        for(const id of photoIds){
          const ph=get(`SELECT a.restricted,ph.story_date FROM photos ph JOIN albums a ON a.id=ph.album_id WHERE ph.id=? AND a.phone_id=? AND ph.trashed_at IS NULL`,id,phone);
          if(!ph||(!restricted&&ph.restricted)||(ph.story_date&&ph.story_date>at.slice(0,10))){db.exec('ROLLBACK');return null;}
        }
        const id=Number(run('INSERT INTO still_posts(phone_id,caption,location,story_at,restricted) VALUES(?,?,?,?,?)',phone,caption,location,at,Number(restricted)).lastInsertRowid);
        photoIds.forEach((photo,i)=>run('INSERT INTO still_media VALUES(?,?,?)',id,i,photo));
        db.exec('COMMIT');return id;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    deletePost(phone,id){return run('DELETE FROM still_posts WHERE id=? AND phone_id=?',id,phone).changes===1;},
    like(phone,id,value,at){
      const p=visible(id,phone,'author',null);
      if(!profile(phone)||!p||at<p.story_at||(!visible(id,phone,'reader',null)&&p.phone_id!==phone))return false;
      if(value)run('INSERT INTO still_likes VALUES(?,?,?) ON CONFLICT(post_id,phone_id) DO UPDATE SET story_at=excluded.story_at',id,phone,at);
      else run('DELETE FROM still_likes WHERE post_id=? AND phone_id=?',id,phone);return true;
    },
    comment(phone,id,body,at){
      const p=visible(id,phone,'author',null);
      if(!profile(phone)||!p||at<p.story_at||(!visible(id,phone,'reader',null)&&p.phone_id!==phone))return false;
      return Number(run('INSERT INTO still_comments(post_id,phone_id,body,story_at) VALUES(?,?,?,?)',id,phone,body,at).lastInsertRowid);
    }
  };
}
