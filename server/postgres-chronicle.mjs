import {stillVisibility} from './postgres-still.mjs';
export function createPostgresChronicle({read,validRole}){
  return async function chronicle(phone,role,{date=null,type='all',offset=0,exact=false,month=null}={}){
    validRole(role);
    const start=exact?date:month?month+'-01':null,end=month?month+'-31':null;
    const sql=`WITH events AS (
      SELECT 'tact' AS type,substr(m.story_at,1,10) AS day,m.conversation_id AS target,
        count(*) AS count,count(*) FILTER(WHERE m.sender_id=$1) AS sent,max(m.story_at) AS latest,0::bigint AS videos,NULL::bigint AS preview_id
      FROM messages m JOIN conversations c ON c.id=m.conversation_id
      JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.phone_id=$1
      WHERE ($2='author' OR c.restricted=0) AND ($3::text IS NULL OR substr(m.story_at,1,10)<=$3)
        AND ($4::text IS NULL OR substr(m.story_at,1,10)>=$4) AND ($5::text IS NULL OR substr(m.story_at,1,10)<=$5)
      GROUP BY m.conversation_id,substr(m.story_at,1,10)
      UNION ALL
      SELECT 'frames',p.story_date,a.id,count(*),0,NULL,count(*) FILTER(WHERE b.mime='video/mp4'),min(p.id) FILTER(WHERE b.mime LIKE 'image/%')
      FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha
      WHERE a.phone_id=$1 AND p.trashed_at IS NULL AND ($2='author' OR a.restricted=0)
        AND ($3 IS NULL OR (p.story_date IS NOT NULL AND p.story_date<=$3))
        AND ($4 IS NULL OR p.story_date>=$4) AND ($5 IS NULL OR p.story_date<=$5)
      GROUP BY a.id,p.story_date
      UNION ALL
      SELECT 'still',substr(p.story_at,1,10),p.id,1,0,p.story_at,0,NULL
      FROM still_posts p JOIN still_profiles h ON h.phone_id=p.phone_id
      WHERE p.phone_id=$1 AND ${stillVisibility('$2','$1')}
        AND ($3 IS NULL OR substr(p.story_at,1,10)<=$3)
        AND ($4 IS NULL OR substr(p.story_at,1,10)>=$4) AND ($5 IS NULL OR substr(p.story_at,1,10)<=$5)
      UNION ALL
      SELECT 'text',substr(r.story_at,1,10),r.id,1,0,r.story_at,0,NULL FROM text_records r
      WHERE r.phone_id=$1 AND ($2='author' OR r.restricted=0)
        AND ($3 IS NULL OR substr(r.story_at,1,10)<=$3)
        AND ($4 IS NULL OR substr(r.story_at,1,10)>=$4) AND ($5 IS NULL OR substr(r.story_at,1,10)<=$5)
    )`;
    const params=[phone,role,date,start,end,type];
    return read(async q=>{
      if(month)return {days:await q.all(sql+" SELECT day,count(*) AS groups,sum(CASE WHEN type='tact' THEN count ELSE 0 END) AS messages,sum(CASE WHEN type='frames' THEN count ELSE 0 END) AS media,sum(CASE WHEN type='still' THEN count ELSE 0 END) AS posts,sum(CASE WHEN type='text' THEN count ELSE 0 END) AS records FROM events WHERE day IS NOT NULL AND ($6='all' OR type=$6) GROUP BY day ORDER BY day",...params).then(days=>days.map(({records,...day})=>records?{...day,records}:day))};
      const rows=await q.all(sql+" SELECT * FROM events WHERE ($6='all' OR type=$6) ORDER BY day DESC NULLS LAST,type,target DESC LIMIT 41 OFFSET $7",...params,offset);
      const items=[];
      for(const e of rows.slice(0,40)){
        const target=e.type==='tact'?await q.one(`SELECT coalesce(cp.alias,CASE WHEN c.kind='direct' THEN
          (SELECT h.name FROM conversation_members cm JOIN phones h ON h.id=cm.phone_id
           WHERE cm.conversation_id=c.id AND cm.phone_id<>$2 ORDER BY h.id LIMIT 1) ELSE c.title END) AS title,c.restricted
          FROM conversations c LEFT JOIN conversation_preferences cp ON cp.conversation_id=c.id AND cp.phone_id=$2 WHERE c.id=$1`,e.target,phone)
          :e.type==='still'?await q.one("SELECT '@'||h.handle AS title,p.restricted FROM still_posts p JOIN still_profiles h ON h.phone_id=p.phone_id WHERE p.id=$1",e.target)
          :e.type==='text'?await q.one('SELECT title,restricted,app FROM text_records WHERE id=$1 AND phone_id=$2',e.target,phone):await q.one('SELECT name AS title,restricted FROM albums WHERE id=$1',e.target);
        const {preview_id,...event}=e;items.push({...event,title:target.title,restricted:Boolean(target.restricted),...(e.type==='text'?{app:target.app}:{}),...(e.type==='frames'&&Number.isSafeInteger(preview_id)?{previewId:preview_id}:{})});
      }
      return {items,next:rows.length>40?offset+40:null};
    });
  };
}
