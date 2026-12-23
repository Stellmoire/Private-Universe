import {messageReactions} from './store.mjs';
const utc="to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')";
export function createPostgresTact({read,write,personal,guest,phone,ref,validRole}){
  const chat=(q,device,id,role)=>q.one("SELECT c.* FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=$1 AND m.phone_id=$2 AND ($3='author' OR c.restricted=0)",id,device,role);
  async function chatView(q,c,device,role){
    const members=await q.all('SELECT h.id,h.name,h.avatar_id FROM conversation_members m JOIN phones h ON h.id=m.phone_id WHERE m.conversation_id=$1 ORDER BY h.id',c.id);
    const people=[];
    for(const h of members)people.push({id:h.id,name:h.name,...(await guest(q,h.id)?{canonGuest:true}:{}),avatar:await ref(q,h.id,h.avatar_id,role,true)});
    const other=people.find(h=>h.id!==device);
    const pref=await q.one('SELECT alias,pinned,archived FROM conversation_preferences WHERE conversation_id=$1 AND phone_id=$2',c.id,device);
    const originalTitle=c.kind==='direct'?other?.name:c.title;
    return {id:c.id,kind:c.kind,title:pref?.alias??originalTitle,originalTitle,alias:pref?.alias??null,pinned:Boolean(pref?.pinned),archived:Boolean(pref?.archived),restricted:Boolean(c.restricted),participants:people,...(people.some(x=>x.canonGuest)?{nonCanon:true}:{}),avatar:c.kind==='direct'?other?.avatar??null:null};
  }
  async function create(q,ids,kind,title,restricted){
    const key=kind==='direct'?[...ids].sort((a,b)=>a-b).join(':'):null;
    const existing=key?await q.one('SELECT id FROM conversations WHERE direct_key=$1',key):null;
    if(existing)return {id:existing.id,existing:true};
    const {id}=await q.one('INSERT INTO conversations(kind,title,direct_key,restricted) VALUES($1,$2,$3,$4) RETURNING id',kind,title,key,Number(restricted));
    for(const member of ids)await q.run('INSERT INTO conversation_members(conversation_id,phone_id) VALUES($1,$2)',id,member);
    return {id,existing:false};
  }
  const member=(q,id,actor)=>q.one('SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND phone_id=$2',id,actor);
  const message=(q,id,m)=>q.one('SELECT 1 FROM messages WHERE id=$1 AND conversation_id=$2',m,id);
  async function agentContext(q,device,id){
    if(!personal||(await q.one('SELECT device_kind FROM phones WHERE id=$1',device))?.device_kind!=='self'||await guest(q,device))return null;
    const c=await chat(q,device,id,'author');if(!c||c.kind!=='direct')return null;
    const other=await q.one('SELECT phone_id FROM conversation_members WHERE conversation_id=$1 AND phone_id<>$2',id,device);
    const canonical=other&&await guest(q,other.phone_id);
    if(!canonical)return null;
    const rows=await q.all('SELECT id,sender_id,body,story_at FROM messages WHERE conversation_id=$1 ORDER BY story_at DESC,id DESC LIMIT 500',id);
    return {canonicalId:canonical.canonical_id,characterId:other.phone_id,rows,notes:(await q.one('SELECT notes FROM character_agent_memory WHERE conversation_id=$1',id))?.notes||''};
  }
  return {
    async agentContext(device,id){return personal?read(q=>agentContext(q,device,id)):null;},
    async saveAgentNotes(device,id,notes){
      if(!personal)return false;
      return write(async q=>{
        if(!await agentContext(q,device,id))return false;
        await q.run('INSERT INTO character_agent_memory(conversation_id,notes) VALUES($1,$2) ON CONFLICT(conversation_id) DO UPDATE SET notes=excluded.notes',id,notes);return true;
      });
    },
    async addAgentReply(device,id,expected,body){
      if(!personal)return null;
      return write(async q=>{
        const ctx=await agentContext(q,device,id),last=ctx?.rows[0];
        if(!last||last.sender_id!==device||JSON.stringify(ctx)!==JSON.stringify(expected))return null;
        const row=await q.one('INSERT INTO messages(conversation_id,sender_id,body,story_at) VALUES($1,$2,$3,$4) RETURNING id',id,ctx.characterId,body,last.story_at);
        await q.run('INSERT INTO message_details(message_id,reply_to_id) VALUES($1,$2)',row.id,last.id);
        return row.id;
      });
    },
    async ensureCanonChat(device,canonical){
      if(!personal||!canonical||!Number.isSafeInteger(canonical.id)||canonical.id<1||typeof canonical.name!=='string')return null;
      return write(async q=>{
        if(!await phone(q,device)||await guest(q,device))return null;
        let contact=(await q.one('SELECT phone_id FROM personal_canon_contacts WHERE canonical_id=$1',canonical.id))?.phone_id;
        if(!contact){
          if((await q.one('SELECT count(*) AS n FROM personal_canon_contacts')).n>=100)return null;
          contact=(await q.one("INSERT INTO phones(name,device_kind) VALUES($1,'character') RETURNING id",canonical.name)).id;
          await q.run('INSERT INTO personal_canon_contacts(canonical_id,phone_id) VALUES($1,$2)',canonical.id,contact);
        }else await q.run('UPDATE phones SET name=$1 WHERE id=$2',canonical.name,contact);
        return create(q,[device,contact],'direct',null,true);
      });
    },
    async unseenMessages(user,role,device=null){
      validRole(role);
      return read(q=>q.all("SELECT cm.phone_id,c.id AS conversation_id,count(*) AS count FROM conversation_members cm JOIN conversations c ON c.id=cm.conversation_id JOIN messages m ON m.conversation_id=c.id WHERE ($1='author' OR c.restricted=0) AND ($2::bigint IS NULL OR cm.phone_id=$2) AND NOT EXISTS(SELECT 1 FROM message_views v WHERE v.user_id=$3 AND v.phone_id=cm.phone_id AND v.message_id=m.id) GROUP BY cm.phone_id,c.id",role,device,user));
    },
    async viewedMessageIds(user,device,ids){
      if(!ids.length)return new Set();
      return read(async q=>new Set((await q.all('SELECT message_id FROM message_views WHERE user_id=$1 AND phone_id=$2 AND message_id=ANY($3::bigint[])',user,device,ids)).map(r=>r.message_id)));
    },
    async markMessagesViewed(user,role,device,conversation,ids){
      validRole(role);
      return write(async q=>{
        if(!await chat(q,device,conversation,role))return false;
        const {n}=await q.one('SELECT count(*) AS n FROM messages WHERE conversation_id=$1 AND id=ANY($2::bigint[])',conversation,ids);
        if(n!==ids.length)return false;
        await q.run('INSERT INTO message_views(user_id,phone_id,message_id) SELECT $1,$2,id FROM messages WHERE conversation_id=$3 AND id=ANY($4::bigint[]) ON CONFLICT DO NOTHING',user,device,conversation,ids);
        return true;
      });
    },
    async conversation(device,id,role){
      validRole(role);
      return read(async q=>{const c=await chat(q,device,id,role);return c?chatView(q,c,device,role):null;});
    },
    async conversations(device,role){
      validRole(role);
      return read(async q=>{
        const rows=await q.all("SELECT c.*,m.body AS last_body,m.story_at AS last_at,m.sender_id AS last_sender FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id LEFT JOIN messages m ON m.id=(SELECT id FROM messages WHERE conversation_id=c.id ORDER BY story_at DESC,id DESC LIMIT 1) WHERE cm.phone_id=$1 AND ($2='author' OR c.restricted=0) ORDER BY m.story_at DESC NULLS LAST,c.id DESC",device,role);
        const items=[];
        for(const c of rows)items.push({...await chatView(q,c,device,role),last:c.last_at?{body:c.last_body,story_at:c.last_at,sender_id:c.last_sender}:null});
        return items;
      });
    },
    async setConversationPreferences(device,id,patch){
      return write(async q=>{
        if(!await chat(q,device,id,'author'))return false;
        const prev=await q.one('SELECT alias,pinned,archived FROM conversation_preferences WHERE conversation_id=$1 AND phone_id=$2',id,device)||{alias:null,pinned:0,archived:0};
        const next={...prev,...patch};
        await q.run('INSERT INTO conversation_preferences(conversation_id,phone_id,alias,pinned,archived) VALUES($1,$2,$3,$4,$5) ON CONFLICT(conversation_id,phone_id) DO UPDATE SET alias=excluded.alias,pinned=excluded.pinned,archived=excluded.archived',id,device,next.alias,Number(next.pinned),Number(next.archived));
        return true;
      });
    },
    async createConversation(ids,kind,title,restricted){
      if(!Array.isArray(ids)||ids.length<2||ids.length>30||new Set(ids).size!==ids.length||!['direct','group'].includes(kind)||(kind==='direct'&&(ids.length!==2||title!==null))||(kind==='group'&&!title))return null;
      return write(async q=>{
        for(const id of ids)if(await guest(q,id)||!await phone(q,id))return null;
        return create(q,ids,kind,title,restricted);
      });
    },
    async messages(device,id,role,before,day=null){
      validRole(role);
      return read(async q=>{
        if(!await chat(q,device,id,role))return null;
        const cursor=before?await q.one('SELECT story_at,id FROM messages WHERE conversation_id=$1 AND id=$2 AND ($3::text IS NULL OR substr(story_at,1,10)=$3)',id,before,day):null;
        if(before&&!cursor)return null;
        const sql='SELECT id,sender_id,body,story_at,created_at FROM messages WHERE conversation_id=$1 AND ($2::text IS NULL OR substr(story_at,1,10)=$2)';
        const rows=cursor?await q.all(sql+' AND (story_at,id)<($3,$4) ORDER BY story_at DESC,id DESC LIMIT 61',id,day,cursor.story_at,cursor.id):await q.all(sql+' ORDER BY story_at DESC,id DESC LIMIT 61',id,day);
        const items=[];
        for(const m of rows.slice(0,60).reverse()){
          const details=await q.one('SELECT reply_to_id,edited_at FROM message_details WHERE message_id=$1',m.id);
          const reply=details?.reply_to_id?await q.one('SELECT id,sender_id,body FROM messages WHERE id=$1 AND conversation_id=$2',details.reply_to_id,id):null;
          const reactions=await q.all('SELECT phone_id,reaction FROM message_reactions WHERE message_id=$1 ORDER BY phone_id',m.id);
          items.push({...m,reply:reply?{...reply,body:reply.body.slice(0,200)}:null,edited_at:details?.edited_at??null,reactions});
        }
        return {items,next:rows.length>60?rows[59].id:null};
      });
    },
    async addMessage(device,id,sender,body,storyAt,replyTo=null){
      return write(async q=>{
        if(!await chat(q,device,id,'author')||!await member(q,id,sender)||(replyTo!==null&&!await q.one('SELECT 1 FROM messages WHERE id=$1 AND conversation_id=$2 AND story_at<=$3',replyTo,id,storyAt)))return null;
        const row=await q.one('INSERT INTO messages(conversation_id,sender_id,body,story_at) VALUES($1,$2,$3,$4) RETURNING id',id,sender,body,storyAt);
        if(replyTo!==null)await q.run('INSERT INTO message_details(message_id,reply_to_id) VALUES($1,$2)',row.id,replyTo);
        return row.id;
      });
    },
    async editMessage(device,id,m,body){
      return write(async q=>{
        if(!await chat(q,device,id,'author')||!await message(q,id,m))return false;
        await q.run('UPDATE messages SET body=$1 WHERE id=$2 AND conversation_id=$3',body,m,id);
        await q.run('INSERT INTO message_details(message_id,edited_at) VALUES($1,'+utc+') ON CONFLICT(message_id) DO UPDATE SET edited_at=excluded.edited_at',m);
        return true;
      });
    },
    async reactMessage(device,id,m,actor,reaction){
      return write(async q=>{
        if(!await chat(q,device,id,'author')||!await message(q,id,m)||!await member(q,id,actor))return false;
        if(reaction===null)await q.run('DELETE FROM message_reactions WHERE message_id=$1 AND phone_id=$2',m,actor);
        else if(messageReactions.includes(reaction))await q.run('INSERT INTO message_reactions(message_id,phone_id,reaction) VALUES($1,$2,$3) ON CONFLICT(message_id,phone_id) DO UPDATE SET reaction=excluded.reaction',m,actor,reaction);
        else return false;
        return true;
      });
    }
  };
}
