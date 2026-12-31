import {normalizeWallpaperSelection,resolveWallpaperSelection} from './wallpaper-pair-selection.mjs';
import {sourceFieldHashes,sourceRevision,translatedDossier,translationMatches} from './dossier-translation.mjs';
import {createHash} from 'node:crypto';
import {personalSchema} from './postgres-schema.mjs';
import {projectedSharedTurnSchema,sharedTurnSchemaAt,sharedTurnEpochName} from './postgres-shared-turn-migration.mjs';
import {captureMigrationHistory} from './postgres-migration-history.mjs';
import {validDate,validTheme,GiB} from './store.mjs';
import {validatePrivateMediaRoot,openPrivateMediaFiles} from './private-media-files.mjs';
import {createPostgresGallery} from './postgres-gallery.mjs';
import {createPostgresTact} from './postgres-tact.mjs';
import {createPostgresStill} from './postgres-still.mjs';
import {createPostgresTextApps} from './postgres-text-apps.mjs';
import {createPostgresChronicle} from './postgres-chronicle.mjs';
import {createPostgresStorageWorker} from './postgres-storage-worker.mjs';
import {createPersonalMediaLedger} from './personal-media-ledger.mjs';
import {createPostgresCharacterStorage} from './postgres-character-storage.mjs';
import {createPostgresDialogueStorage} from './postgres-dialogue-storage.mjs';
import {createPostgresMemoryStorage} from './postgres-memory-storage.mjs';
import {createPostgresInterlocutorStorage} from './postgres-interlocutor-storage.mjs';
import {createPostgresLoreStorage} from './postgres-lore-storage.mjs';
import {createPostgresAIBudget} from './postgres-ai-budget.mjs';
import {createPostgresAIPolicy} from './postgres-ai-access-policy.mjs';
import {createPostgresAITargetAccess} from './postgres-ai-target-access.mjs';
import {createPostgresAISessions} from './postgres-ai-sessions.mjs';
import {createPostgresAITurnAdmission} from './postgres-ai-turn-admission.mjs';
import {validId} from './auth.mjs';
import {createPostgresSharedAIBudget} from './postgres-shared-ai-budget.mjs';

const keyPattern=/^[a-f0-9]{64}$/;
const schemaFor=key=>key===null?'vu_canonical':'vu_p_'+key.slice(0,52);
const ident=name=>'"'+name.replaceAll('"','""')+'"';
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const allowed=(album,role)=>album&&(role==='author'||album.restricted===0);
const validRole=role=>assert(role==='author'||role==='reader','Invalid repository role');
function numeric(value){
  const n=Number(value);
  assert(Number.isSafeInteger(n),'PostgreSQL integer outside API range');
  return n;
}
function resultRows(result){
  // pg returns int8 as text; convert only database integer/numeric fields,
  // never identifiers or text that happens to look like a number.
  const numbers=result.fields.filter(f=>[20,21,23,1700].includes(f.dataTypeID)).map(f=>f.name);
  return result.rows.map(row=>{
    for(const k of numbers)if(row[k]!==null)row[k]=numeric(row[k]);
    return row;
  });
}
function scopedClient(client){
  return {
    async all(sql,...args){return resultRows(await client.query(sql,args));},
    async one(sql,...args){return (await this.all(sql,...args))[0];},
    async run(sql,...args){return (await client.query(sql,args)).rowCount;}
  };
}
async function targetGuard(client){
  const {rows:[r]}=await client.query("SELECT current_database() AS db,current_setting('server_version_num')::integer AS version,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_catalog.pg_roles WHERE rolname=current_user");
  assert(r?.db==='velour'&&r.version>=180000&&r.version<190000&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolreplication&&!r.rolbypassrls,'Wrong PostgreSQL database or role');
}
async function transaction(pool,key,write,fn,{registry=false,canonicalAdmission=false,aiBudget=false}={}){
  assert(!canonicalAdmission||(write&&!registry&&key!==null),'Invalid AI admission transaction');
  assert(key===null||typeof key==='string'&&keyPattern.test(key),'Invalid workspace key');
  const schema=schemaFor(key),client=await pool.connect();
  let discard=false;
  try{
    await client.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL search_path TO pg_catalog; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'");
    await targetGuard(client);
    // Maintenance uses the exclusive form of this database-wide lock.
    await client.query('SELECT pg_advisory_xact_lock_shared(462017317)');
    if(aiBudget){
      assert(write&&!registry&&key!==null,'Invalid shared accounting transaction');
      // Stabilize registry membership and serialize ALL normal ledger writes
      // before taking any workspace lock. Shared admission runs at READ
      // COMMITTED after this lock, not on a pre-lock repeatable snapshot.
      await client.query('SELECT pg_advisory_xact_lock_shared(462017318)');
      await client.query('SELECT pg_advisory_xact_lock(462017320)');
    }
    if(registry){
      // Serialize the workspace limit and collision checks.
      await client.query('SELECT pg_advisory_xact_lock(462017318)');
    }else{
      const registered=await client.query('SELECT schema_name FROM vu_registry.workspaces WHERE workspace_key IS NOT DISTINCT FROM $1::text',[key]);
      assert(registered.rowCount===1&&registered.rows[0].schema_name===schema,'Workspace registry mismatch');
      // Shared session creation serializes with canonical policy/approval edits
      // before locking the personal scope. Never acquire these in reverse order.
      if(canonicalAdmission)await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 462017319))',['vu_canonical']);
      if(write)await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 462017319))',[schema]);
      await client.query('SET LOCAL search_path TO '+ident(schema)+', pg_catalog');
    }
    const result=await fn(scopedClient(client),client);
    await client.query('COMMIT');
    return result;
  }catch(error){
    try{await client.query('ROLLBACK');}catch{discard=true;}
    throw error;
  }finally{client.release(discard);}
}
async function createPersonal(pool,key){
  return transaction(pool,null,true,async(q,client)=>{
    const schema=schemaFor(key);
    const history=await captureMigrationHistory(client);
    const shared=sharedTurnSchemaAt(history);
    const marker=await q.one('SELECT to_regclass($1)::text AS name','vu_canonical.'+sharedTurnEpochName);
    assert(Boolean(marker?.name)===shared,'Shared turn epoch/history mismatch');
    const existing=await q.one('SELECT schema_name FROM vu_registry.workspaces WHERE workspace_key=$1',key);
    if(existing){assert(existing.schema_name===schema,'Workspace registry mismatch');return true;}
    const count=await q.one('SELECT count(*) AS n FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL');
    if(count.n>=32)return false;
    assert(!await q.one('SELECT schema_name FROM vu_registry.workspaces WHERE schema_name=$1',schema),'Workspace schema collision');
    await client.query('CREATE SCHEMA '+ident(schema));
    await client.query('SET LOCAL search_path TO '+ident(schema)+', pg_catalog');
    const definition=shared?projectedSharedTurnSchema().personal:personalSchema;
    for(const t of Object.values(definition.tables))await client.query(t.ddl);
    for(const fk of definition.fks)await client.query(fk);
    for(const index of definition.indexes)await client.query(index);
    await client.query('INSERT INTO album_id_sequence(id,last_id) VALUES(1,0); INSERT INTO photo_id_sequence(id,last_id) VALUES(1,0); INSERT INTO storage_usage(id,bytes) VALUES(1,0)');
    await q.run('INSERT INTO vu_registry.workspaces(schema_name,workspace_key) VALUES($1,$2)',schema,key);
    if(history!==null){
      const after=await captureMigrationHistory(client);
      assert(after!==null&&after.attestation.schemaContractSha256===history.attestation.schemaContractSha256&&
        JSON.stringify(after.ledger)===JSON.stringify(history.ledger),'Workspace provisioning changed migration history');
    }
    return true;
  },{registry:true});
}

export function openPostgresRepository({pool,mediaRoot,quotaBytes=10*GiB,reserveBytes=0,wallpaperPairMode='on'}){
  assert(['on','legacy','off'].includes(wallpaperPairMode),'Invalid wallpaper pair capability');
  assert(pool&&typeof pool.connect==='function','Explicit PostgreSQL pool required');
  assert(Number.isSafeInteger(quotaBytes)&&quotaBytes>0&&Number.isSafeInteger(reserveBytes)&&reserveBytes>=0,'Invalid storage limit');
  validatePrivateMediaRoot(mediaRoot);
  const scope=key=>{
    const personal=key!==null;
    const read=fn=>transaction(pool,key,false,fn);
    const write=fn=>transaction(pool,key,true,fn);
    const guest=(q,id)=>personal?q.one('SELECT canonical_id FROM personal_canon_contacts WHERE phone_id=$1',id):null;
    const phone=(q,id)=>q.one('SELECT id,name FROM phones WHERE id=$1',id);
    const ref=async(q,phoneId,id,role,imageOnly=false)=>{
      if(!id)return null;
      return await q.one("SELECT p.id,p.album_id FROM photos p JOIN albums a ON a.id=p.album_id JOIN blobs b ON b.sha=p.sha WHERE p.id=$1 AND a.phone_id=$2 AND p.trashed_at IS NULL AND ($3='author' OR a.restricted=0) AND (NOT $4::boolean OR b.mime LIKE 'image/%')",id,phoneId,role,imageOnly)||null;
    };
    const appearanceRef=async(q,phoneId,id,role,kind,current=true)=>{
      const visible=await ref(q,phoneId,id,role,true);
      if(visible||personal||role!=='reader'||!current)return visible;
      const assigned=await ref(q,phoneId,id,'author',true);
      return assigned?{id:assigned.id,appearancePhone:phoneId,appearanceKind:kind}:null;
    };
    const appearance=async(q,p,role,date=null)=>{
      const value=async kind=>date===null?p[kind+'_id']:(await q.one('SELECT photo_id FROM phone_appearance_versions WHERE phone_id=$1 AND kind=$2 AND effective_date<=$3 ORDER BY effective_date DESC LIMIT 1',p.id,kind,date))?.photo_id;
      const theme=date===null?p.theme:(await q.one('SELECT theme FROM phone_theme_versions WHERE phone_id=$1 AND effective_date<=$2 ORDER BY effective_date DESC LIMIT 1',p.id,date))?.theme;
      const refs={};
      for(const kind of ['wallpaper','lockscreen','avatar'])refs[kind]=await appearanceRef(q,p.id,await value(kind),role,kind,date===null);
      return {id:p.id,name:p.name,...(personal?{kind:p.device_kind}:{}),theme:validTheme(theme)?theme:validTheme(p.base_theme)?p.base_theme:'graphite',baseTheme:validTheme(p.base_theme)?p.base_theme:null,...refs};
    };
    const repo={
      wallpaperPairMode:personal?'off':wallpaperPairMode,
      async isCanonGuest(id){return read(async q=>Boolean(await guest(q,id)));},
      async phone(id){return read(q=>phone(q,id));},
      async phones(role='author',date=null){
        validRole(role);
        return read(async q=>{
          const rows=await q.all('SELECT * FROM phones ORDER BY id'),items=[];
          for(const p of rows)if(!await guest(q,p.id))items.push(await appearance(q,p,role,date));
          return items;
        });
      },
      async phoneAppearance(id,role,date=null){
        validRole(role);
        return read(async q=>{const p=await q.one('SELECT * FROM phones WHERE id=$1',id);return p?appearance(q,p,role,date):null;});
      },
      async createPhone(name,kind='character'){
        return write(async q=>{
          if(!personal){
            const row=await q.one('INSERT INTO phones(name) VALUES($1) RETURNING id',name);
            await q.run('INSERT INTO storage_device_outbox(device_id) VALUES($1) ON CONFLICT DO NOTHING',row.id);
            return row.id;
          }
          if(!['self','character'].includes(kind))return null;
          const {n}=await q.one('SELECT count(*) AS n FROM phones WHERE device_kind=$1 AND id NOT IN(SELECT phone_id FROM personal_canon_contacts)',kind);
          if(n>=(kind==='self'?1:20))return null;
          return (await q.one('INSERT INTO phones(name,device_kind) VALUES($1,$2) RETURNING id',name,kind)).id;
        });
      },
      async renamePersonal(id,name){return personal&&write(async q=>await q.run('UPDATE phones SET name=$1 WHERE id=$2',name,id)===1);},
      async photoRef(phoneId,id,role){validRole(role);return read(q=>ref(q,phoneId,id,role));},
      async wallpaperPairSelection(id,role){
        validRole(role);
        if(personal||wallpaperPairMode!=='on')return null;
        return read(async q=>{
          const row=await q.one('SELECT selection FROM phone_wallpaper_pairs WHERE phone_id=$1',id);
          if(!row)return null;
          const selection=normalizeWallpaperSelection(JSON.parse(row.selection));
          return {selection:role==='author'?selection:undefined,pair:await resolveWallpaperSelection(selection,photo=>ref(q,id,photo,role,true))};
        });
      },
      async setWallpaperPairSelection(id,value){
        if(personal||wallpaperPairMode!=='on')return false;
        const selection=normalizeWallpaperSelection(value);
        return write(async q=>{
          if(!await phone(q,id)||(selection!==null&&!await resolveWallpaperSelection(selection,photo=>ref(q,id,photo,'author',true))))return false;
          return await q.run('INSERT INTO phone_wallpaper_pairs(phone_id,selection) VALUES($1,$2) ON CONFLICT(phone_id) DO UPDATE SET selection=excluded.selection',id,JSON.stringify(selection))===1;
        });
      },
      async setAppearance(id,kind,photo,date=null){
        if(!['wallpaper','lockscreen','avatar'].includes(kind)||(date!==null&&!validDate(date)))return false;
        return write(async q=>{
          if((photo!==null&&!await ref(q,id,photo,'author',true))||!await phone(q,id))return false;
          if(date===null)return await q.run('UPDATE phones SET '+kind+'_id=$1 WHERE id=$2',photo,id)===1;
          return await q.run('INSERT INTO phone_appearance_versions(phone_id,kind,effective_date,photo_id) VALUES($1,$2,$3,$4) ON CONFLICT(phone_id,kind,effective_date) DO UPDATE SET photo_id=excluded.photo_id',id,kind,date,photo)===1;
        });
      },
      async setTheme(id,theme,date=null){
        if(!validTheme(theme)||(date!==null&&!validDate(date)))return false;
        return write(async q=>{
          if(!await phone(q,id))return false;
          if(date===null)return await q.run('UPDATE phones SET theme=$1 WHERE id=$2',theme,id)===1;
          return await q.run('INSERT INTO phone_theme_versions(phone_id,effective_date,theme) VALUES($1,$2,$3) ON CONFLICT(phone_id,effective_date) DO UPDATE SET theme=excluded.theme',id,date,theme)===1;
        });
      },
      async setBaseTheme(id,theme){
        return validTheme(theme)&&write(async q=>await q.run('UPDATE phones SET base_theme=$1,theme=$1 WHERE id=$2',theme,id)===1);
      },
      async dossier(id,role,date=null,locale=null){
        validRole(role);
        return read(async q=>{
          const p=await q.one('SELECT * FROM phones WHERE id=$1',id);
          if(!p)return null;
          const row=date===null
            ?await q.one("SELECT * FROM character_dossiers WHERE phone_id=$1 AND effective_date=''",id)
            :await q.one("SELECT * FROM character_dossiers WHERE phone_id=$1 AND effective_date<>'' AND effective_date<=$2 ORDER BY effective_date DESC LIMIT 1",id,date);
          const translation=locale&&row?await q.one('SELECT fields,source_hashes FROM dossier_translations WHERE phone_id=$1 AND effective_date=$2',id,row.effective_date):null;
          return {phone:await appearance(q,p,role,date),...translatedDossier(row,translation,role,locale)};
        });
      },
      async saveDossier(id,date,fields,published,paired=null){
        return write(async q=>{
          if(!await phone(q,id))return false;
          if(paired){
            const current=await q.one('SELECT * FROM character_dossiers WHERE phone_id=$1 AND effective_date=$2',id,date||'');
            if(sourceRevision(current)!==paired.expectedSource)return 'conflict';
            if(!translationMatches(fields,paired.fields))return 'invalid-translation';
          }
          await q.run('INSERT INTO character_dossiers(phone_id,effective_date,fields,published) VALUES($1,$2,$3,$4) ON CONFLICT(phone_id,effective_date) DO UPDATE SET fields=excluded.fields,published=excluded.published',id,date||'',JSON.stringify(fields),Number(published));
          if(paired)await q.run('INSERT INTO dossier_translations(phone_id,effective_date,fields,source_hashes) VALUES($1,$2,$3,$4) ON CONFLICT(phone_id,effective_date) DO UPDATE SET fields=excluded.fields,source_hashes=excluded.source_hashes',id,date||'',JSON.stringify(paired.fields),JSON.stringify(sourceFieldHashes(fields)));
          return true;
        });
      },
      async album(id,role){validRole(role);return read(async q=>{const row=await q.one('SELECT id,phone_id,name,restricted FROM albums WHERE id=$1',id);return allowed(row,role)?row:null;});},
      async albums(id,role){
        validRole(role);
        return read(q=>q.all("SELECT a.id,a.phone_id,a.name,a.restricted,(SELECT count(*) FROM photos p WHERE p.album_id=a.id AND p.trashed_at IS NULL) AS count,CASE WHEN $1='author' THEN (SELECT count(*) FROM photos p WHERE p.album_id=a.id AND p.trashed_at IS NOT NULL) ELSE 0 END AS trash_count,COALESCE((SELECT id FROM photos p WHERE p.album_id=a.id AND p.id=a.cover_id AND p.trashed_at IS NULL),(SELECT max(id) FROM photos p WHERE p.album_id=a.id AND p.trashed_at IS NULL)) AS cover_id,CASE WHEN EXISTS(SELECT 1 FROM photos p WHERE p.id=a.cover_id AND p.trashed_at IS NULL) THEN a.cover_id ELSE NULL END AS manual_cover_id FROM albums a WHERE a.phone_id=$2 AND ($1='author' OR restricted=0) ORDER BY sort_order,id",role,id));
      },
      async createAlbum(id,name,restricted){
        return write(async q=>{
          const next=(await q.one('UPDATE album_id_sequence SET last_id=last_id+1 WHERE id=1 RETURNING last_id')).last_id;
          await q.run('INSERT INTO albums(id,phone_id,name,restricted,sort_order) VALUES($1,$2,$3,$4,$1)',next,id,name,Number(restricted));return next;
        });
      },
      async updateAlbum(id,patch){
        return write(async q=>{
          const a=await q.one('SELECT * FROM albums WHERE id=$1',id);
          if(!a)return 'missing';
          if(a.restricted&&patch.restricted===false&&patch.confirmOpen!==true)return 'confirm';
          if(patch.coverId!=null&&!await q.one('SELECT 1 FROM photos WHERE id=$1 AND album_id=$2 AND trashed_at IS NULL',patch.coverId,id))return 'invalid-cover';
          await q.run('UPDATE albums SET name=$1,restricted=$2,cover_id=$3 WHERE id=$4',patch.name??a.name,patch.restricted===undefined?a.restricted:Number(patch.restricted),Object.hasOwn(patch,'coverId')?patch.coverId:a.cover_id,id);
          return 'ok';
        });
      },
      async reorderAlbum(id,direction){
        return write(async q=>{
          const a=await q.one('SELECT phone_id FROM albums WHERE id=$1',id);if(!a)return false;
          const rows=await q.all('SELECT id FROM albums WHERE phone_id=$1 ORDER BY sort_order,id',a.phone_id);
          const i=rows.findIndex(r=>r.id===id),j=i+direction;
          if(j>=0&&j<rows.length){[rows[i],rows[j]]=[rows[j],rows[i]];for(let n=0;n<rows.length;n++)await q.run('UPDATE albums SET sort_order=$1 WHERE id=$2',n+1,rows[n].id);}
          return true;
        });
      },
      async deleteEmptyAlbum(id){
        return write(async q=>{
          if(!await q.one('SELECT 1 FROM albums WHERE id=$1',id))return 'missing';
          if(await q.one('SELECT 1 FROM photos WHERE album_id=$1 LIMIT 1',id))return 'not-empty';
          await q.run('DELETE FROM albums WHERE id=$1',id);return 'ok';
        });
      },
      async usage(){return read(async q=>({...await q.one("SELECT COALESCE(SUM(original_size),0) AS \"archiveOriginalBytes\",COALESCE(SUM(CASE WHEN original_location='remote' THEN original_size ELSE 0 END),0) AS \"remoteOnlyBytes\" FROM blobs"),usedBytes:(await q.one('SELECT bytes FROM storage_usage WHERE id=1')).bytes,quotaBytes:personal?512*1024*1024:quotaBytes}));},
      async hasRemoteOnlyOriginals(){return read(async q=>Boolean(await q.one("SELECT 1 FROM blobs WHERE original_location='remote' LIMIT 1")));}
    };
    Object.assign(repo,createPostgresGallery({read,write,personal,key,mediaRoot,quotaBytes:personal?512*1024*1024:quotaBytes,reserveBytes,validRole}));
    Object.assign(repo,createPostgresTact({read,write,personal,guest,phone,ref,appearanceRef,validRole}));
    repo.still=createPostgresStill({read,write,validRole});
    repo.chronicle=createPostgresChronicle({read,validRole});
    repo.textApps=createPostgresTextApps({read,write,validRole});
    repo.characters=createPostgresCharacterStorage({read,write,key,phone,guest});
    repo.lore=createPostgresLoreStorage({read,write,key});
    if(personal){repo.interlocutors=createPostgresInterlocutorStorage({read,write,key});
      repo.dialogues=createPostgresDialogueStorage({read,write,key,verifyInterlocutorContext:repo.interlocutors.matchesContextInTransaction});repo.memory=createPostgresMemoryStorage({read,write,key});
      repo.aiBudget=({currency,limitMicros})=>createPostgresAIBudget({read,write:fn=>transaction(pool,key,true,fn,{aiBudget:true}),key,currency,limitMicros});}
    if(personal){
      repo.encryptedMediaLedger=relay=>createPersonalMediaLedger({read,write,relay,workspace:key,localFiles:()=>openPrivateMediaFiles({root:mediaRoot,workspaceKey:key})});
      repo.unstagedLocalOriginal=async()=>read(async q=>{
        const d=await q.one(`SELECT b.sha,b.mime,b.original_size,b.thumb_sha,b.thumb_size
          FROM blobs b LEFT JOIN personal_media_outbox o ON o.original_sha=b.sha
          WHERE b.original_location='local' AND o.original_sha IS NULL
          ORDER BY b.sha LIMIT 1`);
        if(!d)return null;
        const bytes=openPrivateMediaFiles({root:mediaRoot,workspaceKey:key}).read(d,'original');
        return {sha:d.sha,mime:d.mime,bytes};
      });
    }
    if(!personal)Object.assign(repo,{
      aiAccessPolicy({authorize}){return createPostgresAIPolicy({read,write,authorize});},
      aiTargetAccess({userId,guard}){return createPostgresAITargetAccess({read,userId,guard});},
      aiPrincipalForSession({userId,sessionDigest,now,roleAllowed}){
        assert(validId(userId)&&typeof sessionDigest==='string'&&keyPattern.test(sessionDigest)&&typeof now==='function'&&typeof roleAllowed==='function','Invalid shared session binding');
        const guard=async(id,q)=>{
          if(id!==userId||roleAllowed(id)!==true)return false;
          const scope=createHash('sha256').update('velour-personal-v1:'+userId).digest('hex');
          const find=async q=>{
            if((await q.one('SELECT user_id FROM vu_canonical.sessions WHERE hash=$1 AND expires>$2',sessionDigest,now()))?.user_id!==userId)return false;
            const registered=await q.one('SELECT schema_name FROM vu_registry.workspaces WHERE workspace_key=$1',scope);
            return registered?.schema_name===schemaFor(scope);
          };
          return (q?await find(q):await read(find))&&roleAllowed(id)===true;
        };
        return Object.freeze({userId,guard});
      },
      aiSessionsForSession(binding){return repo.aiSessions(repo.aiPrincipalForSession(binding));},
      aiSessions({userId,guard}){
        assert(validId(userId),'Invalid authenticated AI principal');
        const key=createHash('sha256').update('velour-personal-v1:'+userId).digest('hex');
        return createPostgresAISessions({userId,guard,
          read:fn=>transaction(pool,key,false,fn),
          write:fn=>transaction(pool,key,true,fn),
          writeAdmission:fn=>transaction(pool,key,true,fn,{canonicalAdmission:true})
        });
      },
      // Explicit internal reservation factory; not exposed by the app.
      aiTurnAdmission({userId,guard,quoteContract,globalLimitMicros,ceilingMicros,providerAudience=null,outputPolicy=null}){
        assert(validId(userId),'Invalid authenticated AI principal');
        const key=createHash('sha256').update('velour-personal-v1:'+userId).digest('hex');
        return createPostgresAITurnAdmission({userId,guard,quoteContract,globalLimitMicros,ceilingMicros,providerAudience,outputPolicy,
          writeAdmission:fn=>transaction(pool,key,true,fn,{aiBudget:true,canonicalAdmission:true})});
      },
      sharedAiBudget({limitMicros}){
        return createPostgresSharedAIBudget({read,limitMicros,
          createWorkspaceBudget:({workspaceKey,currency,limitMicros,admitReservation})=>createPostgresAIBudget({
            key:workspaceKey,currency,limitMicros,admitReservation,
            read:fn=>transaction(pool,workspaceKey,false,fn),
            write:fn=>transaction(pool,workspaceKey,true,fn,{aiBudget:true})
          })});
      },
      async storageWorker(transport,{now,remoteOnly=false}={}){return createPostgresStorageWorker({read,write,mediaRoot,transport,now,remoteOnly});},
      async registeredPersonalWorkspaces(){
        return read(async(q,client)=>{
          const {rows}=await client.query('SELECT workspace_key FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL ORDER BY workspace_key');
          assert(rows.length<=32&&rows.every(r=>typeof r.workspace_key==='string'&&keyPattern.test(r.workspace_key)),'Invalid personal workspace registry');
          return rows.map(r=>({key:r.workspace_key,store:scope(r.workspace_key)}));
        });
      },
      async personalFor(user){
        assert(typeof user==='string'&&/^\d{1,20}$/.test(user),'Invalid workspace identity');
        const workspaceKey=createHash('sha256').update('velour-personal-v1:'+user).digest('hex');
        return await createPersonal(pool,workspaceKey)?{key:workspaceKey,store:scope(workspaceKey)}:null;
      },
      async createSession(hash,id,expires,now){return write(async q=>{await q.run('DELETE FROM sessions WHERE expires<=$1',now);await q.run('INSERT INTO sessions(hash,user_id,expires) VALUES($1,$2,$3)',hash,id,expires);});},
      async session(hash,now){return read(async q=>(await q.one('SELECT user_id FROM sessions WHERE hash=$1 AND expires>$2',hash,now))?.user_id);},
      async revoke(hash){return write(q=>q.run('DELETE FROM sessions WHERE hash=$1',hash));}
    });
    return Object.freeze(repo);
  };
  return scope(null);
}
