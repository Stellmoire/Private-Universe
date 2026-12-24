import {textApps,textRecordLimits,textRecordBytes,textSearchUpper,textSearchLower} from './text-apps.mjs';

// Each call is bound to the server-selected workspace transaction, never a
// client-provided schema. Row scopes match the SQLite repository.
export function createPostgresTextApps({read,write,validRole}){
  const valid=(phone,app)=>Number.isSafeInteger(phone)&&phone>0&&textApps.includes(app);
  const scope='phone_id=$1 AND app=$2';
  const visible=" AND ($3='author' OR restricted=0) AND ($4::text IS NULL OR substr(story_at,1,10)<=$4)";
  return {
    async list(phone,app,role,date,offset=0,filters=null){
      validRole(role);if(!valid(phone,app))return null;
      const f=filters??{q:'',state:'all',sort:'newest',visibility:'all'};
      const fold=column=>"translate("+column+",'"+textSearchUpper+"','"+textSearchLower+"')";
      const where=scope+visible+" AND ($5='all' OR status=$5) AND ($6='all' OR ($6='shared' AND restricted=0) OR ($6='private' AND restricted=1))"+
        " AND ($7='' OR strpos("+fold('title')+",$7)>0 OR strpos("+fold('body')+",$7)>0 OR strpos("+fold('counterpart')+",$7)>0)";
      const args=[phone,app,role,date,f.state,f.visibility,f.q];
      const order=f.sort==='oldest'?'story_at ASC,id ASC':f.sort==='title'?fold('title')+' COLLATE "C" ASC,id ASC':'story_at DESC,id DESC';
      return read(async q=>{
        const rows=await q.all('SELECT id,phone_id,app,title,body,counterpart,status,story_at,restricted FROM text_records WHERE '+where+' ORDER BY '+order+' LIMIT 41 OFFSET $8',...args,offset);
        const result={items:rows.slice(0,40),next:rows.length>40?offset+40:null};
        if(filters)result.total=(await q.one('SELECT count(*) AS n FROM text_records WHERE '+where,...args)).n;
        return result;
      });
    },
    async setStatus(phone,app,id,status,date=null){
      if(!valid(phone,app)||app!=='tasks'||!['open','done'].includes(status))return false;
      return write(async q=>await q.run('UPDATE text_records SET status=$3 WHERE '+scope+' AND id=$4 AND ($5::text IS NULL OR substr(story_at,1,10)<=$5)',phone,app,status,id,date)===1);
    },
    async get(phone,app,id,role,date){
      validRole(role);if(!valid(phone,app))return null;
      return read(async q=>await q.one('SELECT id,phone_id,app,title,body,counterpart,status,story_at,restricted FROM text_records WHERE '+scope+visible+' AND id=$5',phone,app,role,date,id)||null);
    },
    async save(phone,app,id,d,date=null){
      if(!valid(phone,app))return null;
      const args=[d.title,d.body,d.counterpart,d.status,d.storyAt,Number(d.restricted)];
      return write(async q=>{
        if(id!==null&&!await q.one('SELECT id FROM text_records WHERE '+scope+' AND id=$3 AND ($4::text IS NULL OR substr(story_at,1,10)<=$4)',phone,app,id,date))return null;
        if(!await q.one('SELECT 1 FROM phones WHERE id=$1',phone))return null;
        const usage=await q.one('SELECT count(*) AS rows,coalesce(sum(octet_length(title)+octet_length(body)+octet_length(counterpart)),0) AS bytes FROM text_records WHERE ($1::bigint IS NULL OR id<>$1)',id);
        if(usage.rows>=textRecordLimits.rows||usage.bytes+textRecordBytes(d)>textRecordLimits.bytes)return 'limit';
        if(id===null){
          const row=await q.one('INSERT INTO text_records(phone_id,app,title,body,counterpart,status,story_at,restricted) SELECT $1,$2,$3,$4,$5,$6,$7,$8 WHERE EXISTS(SELECT 1 FROM phones WHERE id=$1) RETURNING id',phone,app,...args);
          return row?.id??null;
        }
        const count=await q.run('UPDATE text_records SET title=$3,body=$4,counterpart=$5,status=$6,story_at=$7,restricted=$8 WHERE '+scope+' AND id=$9 AND ($10::text IS NULL OR substr(story_at,1,10)<=$10)',phone,app,...args,id,date);
        return count===1?id:null;
      });
    },
    async remove(phone,app,id,date=null){
      if(!valid(phone,app))return false;
      return write(async q=>await q.run('DELETE FROM text_records WHERE '+scope+' AND id=$3 AND ($4::text IS NULL OR substr(story_at,1,10)<=$4)',phone,app,id,date)===1);
    }
  };
}
