// Shared SQL predicate for the social feed and Chronicle. Only static aliases
// and parameter positions are used. Gallery ACL remains stricter than follows.
export function stillVisibility(role,viewer){
  return `(${role}='author' OR (p.restricted=0 AND
    (h.private=0 OR p.phone_id=${viewer} OR EXISTS(SELECT 1 FROM still_follows f WHERE f.follower=${viewer} AND f.followed=p.phone_id))))
    AND NOT EXISTS(SELECT 1 FROM still_media sm LEFT JOIN photos ph ON ph.id=sm.photo_id
      LEFT JOIN albums a ON a.id=ph.album_id WHERE sm.post_id=p.id AND
      (ph.id IS NULL OR ph.trashed_at IS NOT NULL OR a.phone_id<>p.phone_id OR
       (ph.story_date IS NOT NULL AND ph.story_date>substr(p.story_at,1,10)) OR (${role}<>'author' AND a.restricted<>0)))`;
}
const postColumns='p.id,p.phone_id,p.caption,p.location,p.story_at,p.restricted,h.handle,h.private';
export function createPostgresStill({read,write,validRole}){
  const profile=(q,id)=>q.one(`SELECT h.phone_id AS id,h.handle,h.bio,h.private,p.name,
    (SELECT count(*) FROM still_follows WHERE followed=h.phone_id) AS followers,
    (SELECT count(*) FROM still_follows WHERE follower=h.phone_id) AS following
    FROM still_profiles h JOIN phones p ON p.id=h.phone_id WHERE h.phone_id=$1`,id);
  const visible=(q,id,viewer,role,date,scopedPhone=null)=>q.one(`SELECT ${postColumns} FROM still_posts p JOIN still_profiles h ON h.phone_id=p.phone_id
    WHERE p.id=$1 AND ${stillVisibility("(CASE WHEN $5::bigint IS NOT NULL AND p.phone_id<>$5 THEN 'reader' ELSE $2 END)",'$3')} AND ($4::text IS NULL OR substr(p.story_at,1,10)<=$4)`,id,role,viewer,date,scopedPhone);
  async function details(q,post,viewer,date){
    const media=await q.all('SELECT ph.id,ph.album_id,b.mime FROM still_media sm JOIN photos ph ON ph.id=sm.photo_id JOIN blobs b ON b.sha=ph.sha WHERE sm.post_id=$1 ORDER BY sm.position',post.id);
    const likes=await q.one('SELECT count(*) AS count,coalesce(bool_or(phone_id=$1),false) AS liked FROM still_likes WHERE post_id=$2 AND ($3::text IS NULL OR substr(story_at,1,10)<=$3)',viewer,post.id,date);
    const comments=await q.all('SELECT c.id,c.body,c.story_at,h.handle,c.phone_id FROM still_comments c JOIN still_profiles h ON h.phone_id=c.phone_id WHERE c.post_id=$1 AND ($2::text IS NULL OR substr(c.story_at,1,10)<=$2) ORDER BY c.story_at DESC,c.id DESC LIMIT 50',post.id,date);
    return {...post,media,likes:likes.count,liked:likes.liked,comments:comments.reverse()};
  }
  async function canInteract(q,phone,id,at){
    const p=await visible(q,id,phone,'author',null);
    return Boolean(await profile(q,phone)&&p&&at>=p.story_at&&(p.phone_id===phone||await visible(q,id,phone,'reader',null)));
  }
  return Object.freeze({
    async profile(id){return read(q=>profile(q,id));},
    async directory(viewer){
      return read(q=>q.all(`SELECT h.phone_id AS id,h.handle,h.bio,h.private,p.name,
      (EXISTS(SELECT 1 FROM still_follows f WHERE f.follower=$1 AND f.followed=h.phone_id))::integer AS followed,
      (SELECT count(*) FROM still_follows WHERE followed=h.phone_id) AS followers,
      (SELECT count(*) FROM still_follows WHERE follower=h.phone_id) AS following
      FROM still_profiles h JOIN phones p ON p.id=h.phone_id ORDER BY lower(h.handle COLLATE "C"),h.phone_id LIMIT 200`,viewer));
    },
    async saveProfile(phone,handle,bio,priv){
      return write(async q=>{
        if(!await q.one('SELECT 1 FROM phones WHERE id=$1',phone))return 'missing';
        if(await q.one('SELECT 1 FROM still_profiles WHERE lower(handle COLLATE "C")=lower($1::text COLLATE "C") AND phone_id<>$2',handle,phone))return 'conflict';
        await q.run('INSERT INTO still_profiles(phone_id,handle,bio,private) VALUES($1,$2,$3,$4) ON CONFLICT(phone_id) DO UPDATE SET handle=excluded.handle,bio=excluded.bio,private=excluded.private',phone,handle,bio,Number(priv));return 'ok';
      });
    },
    async follow(viewer,target,value){
      return write(async q=>{
        if(viewer===target||!await profile(q,viewer)||!await profile(q,target))return false;
        if(value)await q.run('INSERT INTO still_follows(follower,followed) VALUES($1,$2) ON CONFLICT DO NOTHING',viewer,target);
        else await q.run('DELETE FROM still_follows WHERE follower=$1 AND followed=$2',viewer,target);
        return true;
      });
    },
    async posts(viewer,role,{owner=null,date=null,offset=0,scopedPhone=null}={}){
      validRole(role);
      return read(async q=>{
        const rows=await q.all(`SELECT ${postColumns} FROM still_posts p JOIN still_profiles h ON h.phone_id=p.phone_id
        WHERE ${stillVisibility("(CASE WHEN $6::bigint IS NOT NULL AND p.phone_id<>$6 THEN 'reader' ELSE $1 END)",'$2')} AND ($3::text IS NULL OR substr(p.story_at,1,10)<=$3)
        AND (($4::bigint IS NOT NULL AND p.phone_id=$4) OR ($4 IS NULL AND (p.phone_id=$2 OR EXISTS(SELECT 1 FROM still_follows f WHERE f.follower=$2 AND f.followed=p.phone_id))))
        ORDER BY p.story_at DESC,p.id DESC LIMIT 21 OFFSET $5`,role,viewer,date,owner,offset,scopedPhone);
        const items=[];for(const p of rows.slice(0,20))items.push(await details(q,p,viewer,date));
        return {items,next:rows.length>20?offset+20:null};
      });
    },
    async post(viewer,id,role,date=null,scopedPhone=null){
      validRole(role);
      return read(async q=>{const p=await visible(q,id,viewer,role,date,scopedPhone);return p?details(q,p,viewer,date):null;});
    },
    async createPost(phone,{caption,location,at,restricted,photoIds}){
      if(!Array.isArray(photoIds)||!photoIds.length||photoIds.length>10||new Set(photoIds).size!==photoIds.length)return null;
      return write(async q=>{
        if(!await profile(q,phone))return null;
        for(const id of photoIds){
          const ph=await q.one('SELECT a.restricted,ph.story_date FROM photos ph JOIN albums a ON a.id=ph.album_id WHERE ph.id=$1 AND a.phone_id=$2 AND ph.trashed_at IS NULL',id,phone);
          if(!ph||(!restricted&&ph.restricted)||(ph.story_date&&ph.story_date>at.slice(0,10)))return null;
        }
        const {id}=await q.one('INSERT INTO still_posts(phone_id,caption,location,story_at,restricted) VALUES($1,$2,$3,$4,$5) RETURNING id',phone,caption,location,at,Number(restricted));
        for(let i=0;i<photoIds.length;i++)await q.run('INSERT INTO still_media(post_id,position,photo_id) VALUES($1,$2,$3)',id,i,photoIds[i]);
        return id;
      });
    },
    async deletePost(phone,id){return write(async q=>await q.run('DELETE FROM still_posts WHERE id=$1 AND phone_id=$2',id,phone)===1);},
    async like(phone,id,value,at){
      return write(async q=>{
        if(!await canInteract(q,phone,id,at))return false;
        if(value)await q.run('INSERT INTO still_likes(post_id,phone_id,story_at) VALUES($1,$2,$3) ON CONFLICT(post_id,phone_id) DO UPDATE SET story_at=excluded.story_at',id,phone,at);
        else await q.run('DELETE FROM still_likes WHERE post_id=$1 AND phone_id=$2',id,phone);
        return true;
      });
    },
    async comment(phone,id,body,at){
      return write(async q=>{
        if(!await canInteract(q,phone,id,at))return false;
        return (await q.one('INSERT INTO still_comments(post_id,phone_id,body,story_at) VALUES($1,$2,$3,$4) RETURNING id',id,phone,body,at)).id;
      });
    }
  });
}
