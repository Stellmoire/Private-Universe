// #278: personal-only immutable evidence relation installed by migration 0004.
// No raw dialogue, compiled context, signature, credential or dispatch authority.
import {createHash} from 'node:crypto';
import {DialogueError} from './dialogue-engine.mjs';
import {SHARED_AI_CONTEXT_CONSENT} from './shared-ai-turn-context.mjs';
// Freeze v1 historical limits; a later compiler change needs a new reviewed record version.
const JOURNAL_COMPILER_VERSION=2,JOURNAL_CONTEXT_BYTES=24000;
import {AI_BUDGET_MAX_MICROS,AI_BUDGET_MAX_ROWS} from './ai-budget-schema.mjs';
const fail=code=>{throw new DialogueError(code);};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const segment=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(v);
const model=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(v);
const exact=(v,ks)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
const positive=(v,max)=>Number.isSafeInteger(v)&&v>0&&v<=max;
export const sharedTurnJournalName='ai_shared_turn_evidence';
export const sharedTurnJournalTable=Object.freeze({
  columns:Object.freeze([['reservation_id','text'],['record','text'],['record_sha','text']].map(Object.freeze)),
  ddl: `CREATE TABLE ai_shared_turn_evidence (
    reservation_id TEXT PRIMARY KEY CHECK(reservation_id ~ '^[a-f0-9]{64}$'),
    record TEXT NOT NULL CHECK(octet_length(record) BETWEEN 1 AND 8192 AND jsonb_typeof(record::jsonb)='object'
      AND (record::jsonb->>'reservationId') IS NOT DISTINCT FROM reservation_id),
    record_sha TEXT NOT NULL CHECK(record_sha ~ '^[a-f0-9]{64}$'),
    migration_rowid BIGINT UNIQUE
  )`
});
export const sharedTurnJournalFK='ALTER TABLE ai_shared_turn_evidence ADD CONSTRAINT ai_shared_turn_evidence_hold_fk FOREIGN KEY(reservation_id) REFERENCES ai_budget_requests(request_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED';
export function normalizeSharedProviderAudience(v){
  if(!exact(v,['profileId','provider','operation','model'])||!id(v.profileId)||!segment(v.provider)||!segment(v.operation)||!model(v.model))fail('invalid_audience');
  return Object.freeze({profileId:v.profileId,provider:v.provider,operation:v.operation,model:v.model});
}
export function normalizeSharedConsent(v){
  if(!exact(v,['version','audience','evidenceSha256'])||v.version!==SHARED_AI_CONTEXT_CONSENT||!hex(v.evidenceSha256))fail('invalid_consent');
  return Object.freeze({version:v.version,audience:normalizeSharedProviderAudience(v.audience),evidenceSha256:v.evidenceSha256});
}
// Validate both new entries and future restored entries against a closed,
// canonical metadata format. This is integrity, not proof of dispatch.
function normalizeEvidence(e,scope){
  if(!exact(e,['schemaVersion','consentVersion','providerConsent','binding','grantRevision','tariffRevision',
    'mode','priceVL','compilerVersion','contextBytes','contextSha256'])||
    e.schemaVersion!==1||e.consentVersion!==SHARED_AI_CONTEXT_CONSENT||e.providerConsent!==true||
    !positive(e.grantRevision,Number.MAX_SAFE_INTEGER)||e.tariffRevision!==e.grantRevision||
    e.mode!=='free'||e.priceVL!==0||e.compilerVersion!==JOURNAL_COMPILER_VERSION||
    !positive(e.contextBytes,JOURNAL_CONTEXT_BYTES)||!hex(e.contextSha256))fail('invalid_consent');
  const b=e.binding;
  if(!exact(b,['workspaceKey','characterWorkspaceKey','phoneId','characterVersion','definitionSha256',
    'profileId','sessionId','sessionRevision','requestId','payloadSha256'])||
    !hex(scope)||b.workspaceKey!==scope||!(b.characterWorkspaceKey===null||b.characterWorkspaceKey===scope)||
    !positive(b.phoneId,Number.MAX_SAFE_INTEGER)||!positive(b.characterVersion,64)||!hex(b.definitionSha256)||
    !id(b.profileId)||!id(b.sessionId)||!id(b.requestId)||!hex(b.payloadSha256)||
    !Number.isSafeInteger(b.sessionRevision)||b.sessionRevision<0||b.sessionRevision>198||b.sessionRevision%2!==0)fail('invalid_consent');
  return Object.freeze({schemaVersion:1,consentVersion:e.consentVersion,providerConsent:true,
    binding:Object.freeze({workspaceKey:b.workspaceKey,characterWorkspaceKey:b.characterWorkspaceKey,
      phoneId:b.phoneId,characterVersion:b.characterVersion,definitionSha256:b.definitionSha256,
      profileId:b.profileId,sessionId:b.sessionId,sessionRevision:b.sessionRevision,requestId:b.requestId,payloadSha256:b.payloadSha256}),
    grantRevision:e.grantRevision,tariffRevision:e.tariffRevision,mode:e.mode,priceVL:e.priceVL,
    compilerVersion:e.compilerVersion,contextBytes:e.contextBytes,contextSha256:e.contextSha256});
}
function reservationFor(b){return hash(JSON.stringify(['velour-shared-reservation-v1',b.workspaceKey,b.sessionId,b.requestId]));}
export function decodeSharedTurnRecord({encoded,scope,reservationId,recordSha256}={}){
  if(typeof encoded!=='string'||Buffer.byteLength(encoded)>8192||!hex(scope)||!hex(reservationId)||
    !hex(recordSha256)||hash('velour-shared-ai-journal-v1\0'+encoded)!==recordSha256)fail('invalid_consent');
  let r;try{r=JSON.parse(encoded);}catch{fail('invalid_consent');}
  if(!exact(r,['schemaVersion','reservationId','ceilingMicros','audience','evidence','evidenceSha256',
    'quoteSha256','quoteIssuedAt','quoteExpiresAt'])||r.schemaVersion!==1||r.reservationId!==reservationId||
    !positive(r.ceilingMicros,AI_BUDGET_MAX_MICROS)||!hex(r.evidenceSha256)||!hex(r.quoteSha256)||
    !positive(r.quoteIssuedAt,4102444800)||!positive(r.quoteExpiresAt,4102444800)||
    r.quoteExpiresAt<=r.quoteIssuedAt||r.quoteExpiresAt-r.quoteIssuedAt>300)fail('invalid_consent');
  const evidence=normalizeEvidence(r.evidence,scope),audience=normalizeSharedProviderAudience(r.audience);
  if(audience.profileId!==evidence.binding.profileId||reservationFor(evidence.binding)!==reservationId||
    hash('velour-shared-ai-evidence-v1\0'+JSON.stringify(evidence))!==r.evidenceSha256)fail('invalid_consent');
  const canonical=Object.freeze({schemaVersion:1,reservationId,ceilingMicros:r.ceilingMicros,audience,evidence,
    evidenceSha256:r.evidenceSha256,quoteSha256:r.quoteSha256,quoteIssuedAt:r.quoteIssuedAt,quoteExpiresAt:r.quoteExpiresAt});
  if(JSON.stringify(canonical)!==encoded)fail('invalid_consent');
  return canonical;
}
export function createSharedTurnRecord({prepared,consent,audience,quote,signature,reservationId,ceilingMicros}={}){
  const confirmed=normalizeSharedConsent(consent),target=normalizeSharedProviderAudience(audience);
  const e=prepared?.evidence,b=e?.binding;
  if(!e||!b||e.schemaVersion!==1||e.consentVersion!==confirmed.version||e.providerConsent!==true||
    prepared.persisted!==false||prepared.dispatchAllowed!==false||prepared.requiresReservation!==true||
    !hex(prepared.evidenceSha256)||hash('velour-shared-ai-evidence-v1\0'+JSON.stringify(e))!==prepared.evidenceSha256||
    confirmed.evidenceSha256!==prepared.evidenceSha256||
    JSON.stringify(confirmed.audience)!==JSON.stringify(target)||target.profileId!==b.profileId||
    JSON.stringify(b)!==JSON.stringify(prepared.binding)||!hex(e.contextSha256)||
    !quote||quote.schemaVersion!==1||quote.currency!=='VL'||quote.mode!=='free'||quote.priceVL!==0||
    e.mode!==quote.mode||e.priceVL!==quote.priceVL||e.grantRevision!==quote.grantRevision||e.tariffRevision!==quote.tariffRevision||
    JSON.stringify(quote.binding)!==JSON.stringify(b)||!positive(quote.issuedAt,4102444800)||!positive(quote.expiresAt,4102444800)||
    quote.expiresAt<=quote.issuedAt||quote.expiresAt-quote.issuedAt>300||!hex(signature)||
    !hex(reservationId)||reservationId!==reservationFor(b)||
    !positive(ceilingMicros,AI_BUDGET_MAX_MICROS))fail('invalid_consent');
  // Explicit projection prevents caller-added metadata or raw content from
  // entering the record. The original signed offer is not stored/reusable.
  const evidence=normalizeEvidence(e,b.workspaceKey);
  if(JSON.stringify(evidence)!==JSON.stringify(e))fail('invalid_consent');
  const record=Object.freeze({schemaVersion:1,reservationId,ceilingMicros,audience:target,
    evidence,evidenceSha256:prepared.evidenceSha256,
    quoteSha256:hash('velour-shared-ai-verified-quote-v1\0'+JSON.stringify({quote,signature})),
    quoteIssuedAt:quote.issuedAt,quoteExpiresAt:quote.expiresAt});
  const encoded=JSON.stringify(record);
  if(Buffer.byteLength(encoded)>8192)fail('invalid_consent');
  return Object.freeze({record,encoded,recordSha256:hash('velour-shared-ai-journal-v1\0'+encoded)});
}
// All writes must share the caller's existing global/canonical/personal locks
// and transaction. A missing table does not cause DDL or a fallback hold.
export function createSharedTurnJournal({scope,q}={}){
  if(!hex(scope)||!q||typeof q.one!=='function'||typeof q.run!=='function')fail('invalid_configuration');
  const table='"vu_p_'+scope.slice(0,52)+'".'+sharedTurnJournalName;
  return Object.freeze({
    async requireInstalled(){
      if((await q.one('SELECT relkind FROM pg_catalog.pg_class WHERE oid=pg_catalog.to_regclass($1)',table))?.relkind!=='r')fail('journal_unavailable');
    },
    async load(reservationId){
      if(!hex(reservationId))fail('invalid_consent');
      const row=await q.one('SELECT record,record_sha FROM '+table+' WHERE reservation_id=$1',reservationId);
      if(!row)fail('journal_unavailable');
      const record=decodeSharedTurnRecord({scope,reservationId,encoded:row.record,recordSha256:row.record_sha});
      return Object.freeze({record,encoded:row.record,recordSha256:row.record_sha});
    },
    async insert(entry){
      const r=decodeSharedTurnRecord({scope,reservationId:entry?.record?.reservationId,
        encoded:entry?.encoded,recordSha256:entry?.recordSha256});
      if(JSON.stringify(r)!==JSON.stringify(entry.record))fail('invalid_consent');
      if(await q.run('INSERT INTO '+table+'(reservation_id,record,record_sha) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        r.reservationId,entry.encoded,entry.recordSha256)!==1)fail('journal_conflict');
    }
  });
}

// Called only with a reviewed personal schema in the current transaction.
export async function validateSharedTurnJournalSnapshot(client,scope){
  if(!hex(scope))fail('invalid_consent');
  const table='"vu_p_'+scope.slice(0,52)+'".';
  const {rows}=await client.query('SELECT e.reservation_id,e.record,e.record_sha,b.profile_id,b.currency,b.ceiling_micros FROM '+
    table+'ai_shared_turn_evidence e LEFT JOIN '+table+'ai_budget_requests b ON b.request_id=e.reservation_id ORDER BY e.reservation_id LIMIT '+(AI_BUDGET_MAX_ROWS+1));
  if(rows.length>AI_BUDGET_MAX_ROWS)fail('invalid_consent');
  for(const row of rows){
    const r=decodeSharedTurnRecord({scope,reservationId:row.reservation_id,encoded:row.record,recordSha256:row.record_sha});
    if(row.currency!=='USD'||row.profile_id!==r.audience.profileId||String(row.ceiling_micros)!==String(r.ceilingMicros))fail('invalid_consent');
  }
}
