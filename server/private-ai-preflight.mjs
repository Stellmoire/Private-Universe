// #222: read-only operator diagnosis. Never invoke startup, provisioning,
// migrations, inference, or credentials from the target workspace.
import {createHash} from 'node:crypto';
import {validId} from './auth.mjs';
import {canonicalSchema,personalSchema} from './postgres-schema.mjs';
import {captureMigrationHistory} from './postgres-migration-history.mjs';
import {projectedSharedTurnSchema,sharedTurnSchemaAt,sharedTurnEpochName} from './postgres-shared-turn-migration.mjs';
import {interlocutorLayout,legacyInterlocutorExpected} from './interlocutor-storage-schema.mjs';
import {legacyAIPolicyExpected} from './postgres-ai-access-policy.mjs';
import {wallpaperPairName,assertWallpaperPairTable} from './wallpaper-pair-schema.mjs';
import {aiCacheName,AI_BUDGET_MAX_ROWS} from './ai-budget-schema.mjs';
import {budgetSummary,cacheRowsSQL,cacheUsageSummary} from './postgres-ai-budget.mjs';
import {normalizeCharacterDefinition} from './character-core.mjs';
const sha=/^[a-f0-9]{64}$/;
const ident=s=>'"'+s.replaceAll('"','""')+'"';
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const num=v=>{const n=Number(v);assert(Number.isSafeInteger(n)&&n>=0,'Invalid numeric metadata');return n;};
const numericRows=(rows,keys)=>rows.map(r=>({...r,...Object.fromEntries(keys.map(k=>[k,r[k]===null?null:num(r[k])]))}));
export async function inspectPilotReadiness({client,authorId,targetPhoneId=null,expectedUser=null}){
  assert(validId(authorId),'Invalid operator identity');
  assert(targetPhoneId===null||Number.isSafeInteger(targetPhoneId)&&targetPhoneId>0,'Invalid target selection');
  const scope=createHash('sha256').update('velour-personal-v1:'+authorId).digest('hex');
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try{
    await client.query("SET LOCAL search_path TO pg_catalog; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'");
    const {rows:[r]}=await client.query("SELECT current_database() AS db,current_setting('server_version_num')::integer AS version,current_user AS role,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user");
    assert(r?.db==='velour'&&r.version>=180000&&r.version<190000&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolreplication&&!r.rolbypassrls&&(!expectedUser||r.role===expectedUser),'Wrong PostgreSQL database or role');
    await client.query('SELECT pg_advisory_xact_lock_shared(462017317)');
    const {rows:spaces}=await client.query('SELECT schema_name AS name,workspace_key AS key FROM vu_registry.workspaces ORDER BY schema_name');
    assert(spaces.length>=1&&spaces.length<=33&&spaces.filter(s=>s.key===null).length===1,'Invalid workspace registry');
    const history=await captureMigrationHistory(client),shared=sharedTurnSchemaAt(history);
    const {rows:[marker]}=await client.query('SELECT to_regclass($1)::text AS name',['vu_canonical.'+sharedTurnEpochName]);
    assert(Boolean(marker?.name)===shared,'Shared turn epoch/history mismatch');
    const v4=shared?projectedSharedTurnSchema():null;
    const seen=new Set(),personal=spaces.filter(s=>s.key!==null);
    let cachePending=0,interlocutorPending=0;
    for(const s of spaces){
      assert(s.key===null?s.name==='vu_canonical':typeof s.key==='string'&&sha.test(s.key)&&s.name==='vu_p_'+s.key.slice(0,52),'Invalid workspace identity');
      assert(!seen.has(s.name),'Duplicate workspace');seen.add(s.name);
      const {rows:actual}=await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1',[s.name]);
      const names=actual.map(x=>x.tablename);
      const layout=interlocutorLayout(names,s.key!==null);
      if(s.key!==null&&layout==='absent')interlocutorPending++;
      const expected=legacyAIPolicyExpected(legacyInterlocutorExpected(Object.keys((v4?(s.key===null?v4.canonical:v4.personal):(s.key===null?canonicalSchema:personalSchema)).tables),names,s.key!==null),names,s.key!==null).filter(n=>n!==wallpaperPairName||names.includes(n));
      if(s.key===null&&names.includes(wallpaperPairName))await assertWallpaperPairTable(client,s.name);
      if(!same(names,expected)){
        assert(s.key!==null&&same(names,expected.filter(n=>n!==aiCacheName)),'Unexpected workspace table layout');
        cachePending++;
      }
    }
    assert(cachePending===0||cachePending===personal.length,'Mixed cache migration state');
    assert(interlocutorPending===0||interlocutorPending===personal.length,'Mixed interlocutor migration state');
    const {rows:schemas}=await client.query("SELECT nspname FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_%'");
    assert(same(schemas.map(x=>x.nspname),['vu_registry',...seen]),'Unexpected database schema');
    const owner=personal.find(s=>s.key===scope);
    let character={eligiblePhones:0,approvedPhones:0,selection:targetPhoneId===null?'not_selected':'unavailable'};
    let accounting=null;
    if(owner){
      await client.query('SET LOCAL search_path TO '+ident(owner.name)+',pg_catalog');
      const {rows:[c]}=await client.query("SELECT count(*)::int AS eligible,count(d.approved_version)::int AS approved FROM phones p LEFT JOIN character_drafts d ON d.phone_id=p.id WHERE p.device_kind='character' AND NOT EXISTS(SELECT 1 FROM personal_canon_contacts g WHERE g.phone_id=p.id)");
      character={eligiblePhones:num(c.eligible),approvedPhones:num(c.approved),selection:targetPhoneId===null?'not_selected':'unavailable'};
      if(targetPhoneId!==null){
        const {rows:[v]}=await client.query("SELECT v.definition FROM phones p JOIN character_drafts d ON d.phone_id=p.id JOIN character_versions v ON v.phone_id=p.id AND v.version=d.approved_version WHERE p.id=$1 AND p.device_kind='character' AND NOT EXISTS(SELECT 1 FROM personal_canon_contacts g WHERE g.phone_id=p.id)",[targetPhoneId]);
        if(v){
          try{character.selection=normalizeCharacterDefinition(JSON.parse(v.definition)).identity.adultStatus==='adult'?'approved_adult':'adult_status_required';}
          catch{character.selection='invalid_definition';}
        }
      }
      const {rows:budgetRows}=await client.query('SELECT request_id,profile_id,currency,ceiling_micros,status,actual_micros,input_tokens,output_tokens,evidence_sha FROM ai_budget_requests LIMIT '+(AI_BUDGET_MAX_ROWS+1));
      const budget=budgetSummary(numericRows(budgetRows,['ceiling_micros','actual_micros','input_tokens','output_tokens']),'USD');
      let cache=null;
      if(!cachePending){
        const {rows}=await client.query(cacheRowsSQL);
        const summary=cacheUsageSummary(numericRows(rows,['read_tokens','write_tokens','estimated_micros','input_tokens','output_tokens']));
        cache={requests:summary.requests,knownReadRequests:summary.knownReadRequests,knownWriteRequests:summary.knownWriteRequests};
      }
      accounting={requests:budget.requests,spentMicros:budget.spentMicros,heldMicros:budget.heldMicros,outstanding:budget.outstanding,capacityRemaining:AI_BUDGET_MAX_ROWS-budget.requests,cache};
    }
    const report={schemaState:cachePending?'cache_migration_pending':interlocutorPending?'interlocutor_migration_pending':'current_layout',personalWorkspaces:personal.length,cachePending,interlocutorPending,ownerWorkspace:Boolean(owner),character,accounting,
      // Deliberately never report a green live gate from structural checks.
      liveReady:false};
    await client.query('COMMIT');return report;
  }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}
}
