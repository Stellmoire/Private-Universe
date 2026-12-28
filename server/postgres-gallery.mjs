// Native gallery operations; all metadata mutations use the repository's
// per-workspace write lock. Files are immutable, published before SQL commit.
import {statfsSync} from 'node:fs';
import {StorageFull} from './store.mjs';
import {openPrivateMediaFiles} from './private-media-files.mjs';

const columns='p.id,p.album_id,b.width,b.height,b.mime,b.duration_ms,p.created_at,p.story_date,p.source_date,p.favorite';
const joined=' FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha';
const utc="to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')";
export function createPostgresGallery({read,write,personal,key,mediaRoot,quotaBytes,reserveBytes,validRole}){
  const files=()=>openPrivateMediaFiles({root:mediaRoot,workspaceKey:key});
  async function enqueue(q,sha,device){
    if(!personal)await q.run('INSERT INTO storage_media_outbox(sha,device_id) VALUES($1,$2) ON CONFLICT(sha) DO NOTHING',sha,device);
  }
  async function nextId(q){
    return (await q.one('UPDATE photo_id_sequence SET last_id=last_id+1 WHERE id=1 RETURNING last_id')).last_id;
  }
  async function removeUnreferenced(q,sha){
    const row=await q.one('DELETE FROM blobs WHERE sha=$1 AND NOT EXISTS(SELECT 1 FROM photos WHERE sha=$1) RETURNING original_size,thumb_size,original_location',sha);
    if(row)await q.run('UPDATE storage_usage SET bytes=bytes-$1 WHERE id=1',(row.original_location==='local'?row.original_size:0)+row.thumb_size);
    // No filesystem unlink before commit; orphan reconciliation is a separate
    // release gate. A rollback must never lose a referenced original.
  }
  function descriptor(q,scope,photo,role,trash){
    validRole(role);
    if(trash&&role!=='author')return null;
    return q.one('SELECT b.sha,b.mime,b.original_size,b.original_location,b.thumb_sha,b.thumb_size'+joined+
      ' WHERE '+(trash?'a.phone_id=$1 AND p.trashed_at IS NOT NULL':'a.id=$1 AND p.trashed_at IS NULL')+
      " AND p.id=$2 AND ($3='author' OR a.restricted=0)",scope,photo,role);
  }
  async function list(q,base,params,date){
    if(date==='unknown')base+=' AND p.story_date IS NULL';
    else if(date){params.push(date);base+=' AND p.story_date=$'+params.length;}
    return q.all(base+' ORDER BY p.id DESC LIMIT 61',...params);
  }
  return {
    async unseenPhotos(user,role,phone=null){
      validRole(role);
      return read(q=>q.all("SELECT a.phone_id,a.id AS album_id,count(*) AS count,coalesce(sum(p.favorite),0) AS favorites FROM photos p JOIN albums a ON a.id=p.album_id WHERE p.trashed_at IS NULL AND ($1='author' OR a.restricted=0) AND ($2::bigint IS NULL OR a.phone_id=$2) AND NOT EXISTS(SELECT 1 FROM photo_views v WHERE v.user_id=$3 AND v.photo_id=p.id) GROUP BY a.phone_id,a.id",role,phone,user));
    },
    async viewedPhotoIds(user,ids){
      if(!ids.length)return new Set();
      return read(async q=>new Set((await q.all('SELECT photo_id FROM photo_views WHERE user_id=$1 AND photo_id=ANY($2::bigint[])',user,ids)).map(r=>r.photo_id)));
    },
    async markPhotoViewed(user,role,album,photo){
      validRole(role);
      return write(async q=>await q.run("INSERT INTO photo_views(user_id,photo_id) SELECT $1,p.id FROM photos p JOIN albums a ON a.id=p.album_id WHERE p.id=$2 AND a.id=$3 AND p.trashed_at IS NULL AND ($4='author' OR a.restricted=0) ON CONFLICT(user_id,photo_id) DO UPDATE SET photo_id=excluded.photo_id",user,photo,album,role)===1);
    },
    async gallerySummary(id,role){
      validRole(role);
      return read(q=>q.one("SELECT count(*) AS count,coalesce(sum(p.favorite),0) AS favorites,max(p.id) AS cover_id,max(CASE WHEN p.favorite=1 THEN p.id END) AS favorite_id FROM photos p JOIN albums a ON a.id=p.album_id WHERE a.phone_id=$1 AND p.trashed_at IS NULL AND ($2='author' OR a.restricted=0)",id,role));
    },
    async phonePhotos(id,role,before,date,mode){
      validRole(role);
      const filter={all:'',favorites:' AND p.favorite=1',dated:' AND p.story_date IS NOT NULL',undated:' AND p.story_date IS NULL',videos:" AND b.mime='video/mp4'",images:" AND b.mime LIKE 'image/%'"};
      if(!Object.hasOwn(filter,mode))throw Error('Invalid gallery mode');
      return read(q=>list(q,'SELECT '+columns+joined+" WHERE a.phone_id=$1 AND p.trashed_at IS NULL AND ($2='author' OR a.restricted=0) AND p.id<$3"+filter[mode],[id,role,before],date));
    },
    async photos(id,before,date=null,role){
      validRole(role);
      return read(q=>list(q,'SELECT '+columns+joined+" WHERE a.id=$1 AND p.trashed_at IS NULL AND p.id<$2 AND ($3='author' OR a.restricted=0)",[id,before,role],date));
    },
    async setFavorite(id,photo,value){return write(async q=>await q.run('UPDATE photos SET favorite=$1 WHERE album_id=$2 AND id=$3 AND trashed_at IS NULL',Number(value),id,photo)===1);},
    async setPhotoDates(id,photo,storyDate,sourceDate){return write(async q=>await q.run('UPDATE photos SET story_date=$1,source_date=$2 WHERE album_id=$3 AND id=$4 AND trashed_at IS NULL',storyDate,sourceDate,id,photo)===1);},
    async mediaRef(scope,photo,role,trash=false){
      return read(async q=>{const d=await descriptor(q,scope,photo,role,trash);return d?{sha:d.sha,mime:d.mime,size:d.original_size,location:d.original_location}:undefined;});
    },
    async media(id,photo,kind,role){
      return read(async q=>{
        const d=await descriptor(q,id,photo,role,false);
        if(!d||(kind==='original'&&d.original_location!=='local'))return undefined;
        return {bytes:files().read(d,kind),mime:kind==='thumbnail'?'image/webp':d.mime};
      });
    },
    async videoInfo(scope,photo,role,trash=false){
      return read(async q=>{const d=await descriptor(q,scope,photo,role,trash);return d?.mime==='video/mp4'?{size:d.original_size}:undefined;});
    },
    async videoSlice(scope,photo,role,trash,start,length){
      return read(async q=>{const d=await descriptor(q,scope,photo,role,trash);return d?.mime==='video/mp4'&&d.original_location==='local'?{bytes:files().readRange(d,start,length)}:undefined;});
    },
    async trashPhotos(phone,before){
      return read(q=>q.all('SELECT '+columns+',p.trashed_at,a.name AS album_name'+joined+' WHERE a.phone_id=$1 AND p.trashed_at IS NOT NULL AND p.id<$2 ORDER BY p.id DESC LIMIT 61',phone,before));
    },
    async trashMedia(phone,photo,kind){
      return read(async q=>{
        const d=await descriptor(q,phone,photo,'author',true);
        if(!d||(kind==='original'&&d.original_location!=='local'))return undefined;
        return {bytes:files().read(d,kind),mime:kind==='thumbnail'?'image/webp':d.mime};
      });
    },
    async savePhoto(id,bytes,info,{storyDate=null,sourceDate=null,confirmedSha=null,scopedPhone=null}={}){
      return write(async q=>{
        const album=await q.one('SELECT phone_id FROM albums WHERE id=$1',id);
        if(!album||(scopedPhone!==null&&album.phone_id!==scopedPhone))throw Error('Missing album');
        const exists=await q.one('SELECT * FROM blobs WHERE sha=$1',info.sha);
        const link=await q.one('SELECT id FROM photos WHERE album_id=$1 AND sha=$2',id,info.sha);
        if(exists&&(link||confirmedSha!==info.sha)){
          const locations=await q.all('SELECT p.id,p.album_id,a.name AS album_name,a.phone_id,h.name AS phone_name,p.trashed_at FROM photos p JOIN albums a ON a.id=p.album_id JOIN phones h ON h.id=a.phone_id WHERE p.sha=$1 AND ($3::bigint IS NULL OR a.phone_id=$3) ORDER BY (a.id=$2) DESC,h.id,a.id LIMIT 100',info.sha,id,scopedPhone);
          const {n}=await q.one('SELECT count(*) AS n FROM photos p JOIN albums a ON a.id=p.album_id WHERE p.sha=$1 AND ($2::bigint IS NULL OR a.phone_id=$2)',info.sha,scopedPhone);
          if(n||scopedPhone===null)return {duplicate:true,sha:info.sha,sameAlbum:Boolean(link),id:link?.id??null,locations,count:n};
        }
        const size=exists?0:bytes.length+info.thumb.length;
        const {bytes:used}=await q.one('SELECT bytes FROM storage_usage WHERE id=1');
        const free=statfsSync(mediaRoot,{bigint:true});
        if(used+size>quotaBytes||free.bavail*free.bsize<BigInt(reserveBytes)+BigInt(size)*3n+1048576n)throw new StorageFull('Storage budget exhausted');
        if(!exists){
          const d=files().put({sha:info.sha,original:bytes,thumb:info.thumb});
          await q.run('INSERT INTO blobs(sha,mime,width,height,duration_ms,original_size,thumb_sha,thumb_size) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',d.sha,info.mime,info.width,info.height,info.durationMs??null,d.original_size,d.thumb_sha,d.thumb_size);
          await q.run('UPDATE storage_usage SET bytes=bytes+$1 WHERE id=1',size);
        }
        const next=await nextId(q);
        await q.run('INSERT INTO photos(id,album_id,sha,story_date,source_date) VALUES($1,$2,$3,$4,$5)',next,id,info.sha,storyDate,sourceDate);
        await enqueue(q,info.sha,album.phone_id);
        return {id:next,duplicate:false};
      });
    },
    async deletePhoto(id,photo){
      return write(async q=>{
        const entry=await q.one('DELETE FROM photos WHERE album_id=$1 AND id=$2 AND trashed_at IS NULL RETURNING sha',id,photo);
        if(!entry)return false;
        await removeUnreferenced(q,entry.sha);return true;
      });
    },
    async batchPhotos(phone,ids,operation){
      if(!['trash','restore','purge','favorite','unfavorite'].includes(operation))throw Error('Invalid batch operation');
      return write(async q=>{
        const trash=['restore','purge'].includes(operation);
        const rows=await q.all('SELECT p.id,p.sha FROM photos p JOIN albums a ON a.id=p.album_id WHERE a.phone_id=$1 AND p.id=ANY($2::bigint[]) AND p.trashed_at IS '+(trash?'NOT NULL':'NULL'),phone,ids);
        if(rows.length!==ids.length)return false;
        for(const row of rows){
          if(operation==='trash')await q.run('UPDATE photos SET trashed_at='+utc+' WHERE id=$1',row.id);
          else if(operation==='restore')await q.run('UPDATE photos SET trashed_at=NULL WHERE id=$1',row.id);
          else if(operation==='purge'){await q.run('DELETE FROM photos WHERE id=$1',row.id);await removeUnreferenced(q,row.sha);}
          else await q.run('UPDATE photos SET favorite=$1 WHERE id=$2',Number(operation==='favorite'),row.id);
        }
        return true;
      });
    },
    async transferAlbumPhotos(id,targetId,mode,photoId=null){
      if(!['move','copy'].includes(mode))throw Error('Invalid transfer mode');
      return write(async q=>{
        const source=await q.one('SELECT * FROM albums WHERE id=$1',id),target=await q.one('SELECT * FROM albums WHERE id=$1',targetId);
        if(!source||!target||source.phone_id!==target.phone_id||id===targetId)return {status:'missing'};
        if(source.restricted&&!target.restricted)return {status:'restricted'};
        const ids=photoId===null?null:Array.isArray(photoId)?photoId:[photoId];
        const rows=await q.all('SELECT * FROM photos WHERE album_id=$1 AND trashed_at IS NULL AND ($2::bigint[] IS NULL OR id=ANY($2)) ORDER BY id',id,ids);
        if(ids&&rows.length!==ids.length)return {status:'missing'};
        if(rows.length&&await q.one('SELECT 1 FROM photos target JOIN photos source ON source.sha=target.sha WHERE target.album_id=$1 AND source.album_id=$2 AND source.trashed_at IS NULL AND ($3::bigint[] IS NULL OR source.id=ANY($3)) LIMIT 1',targetId,id,ids))return {status:'duplicate'};
        if(mode==='move'){
          await q.run('UPDATE photos SET album_id=$1 WHERE album_id=$2 AND trashed_at IS NULL AND ($3::bigint[] IS NULL OR id=ANY($3))',targetId,id,ids);
        }else for(const row of rows){
          const next=await nextId(q);
          await q.run('INSERT INTO photos(id,album_id,sha,created_at,story_date,source_date,favorite) VALUES($1,$2,$3,$4,$5,$6,$7)',next,targetId,row.sha,row.created_at,row.story_date,row.source_date,row.favorite);
          await enqueue(q,row.sha,target.phone_id);
        }
        if(mode==='move')await q.run('UPDATE albums SET cover_id=NULL WHERE id=$1 AND cover_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM photos WHERE album_id=$1 AND id=albums.cover_id)',id);
        return {status:'ok',count:rows.length};
      });
    }
  };
}
