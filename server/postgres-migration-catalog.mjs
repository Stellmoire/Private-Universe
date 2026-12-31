// Source-owned immutable migration history. This module is deliberately pure:
// no DB connection, DDL execution, ledger writes or deployment authority.
import {createHash} from 'node:crypto';
import {canonicalSchema,personalSchema,identityTables} from './postgres-schema.mjs';
import {wallpaperPairName,wallpaperPairTable,wallpaperPairFK} from './wallpaper-pair-schema.mjs';
import {aiAccessPolicyName,aiAccessPolicyTable} from './postgres-ai-access-policy.mjs';
import {sharedTurnMigrationCandidate,verifySharedTurnMigrationCandidate} from './postgres-shared-turn-migration.mjs';

const HEX=/^[a-f0-9]{64}$/;
const BASE='c2fcc1711c5a2de8801710ac48dff0cc33b612e6a945c31f19f5d6cd60d80032';
const EXPANDED='ba4dde6022e96956900e525d60a75c016f11ce9d7df7d449202985a91c8e6782';
const POLICY='cc82c56284fdf77c464ccf44b45851d7f7bedd00ef347fce1b2fa041f1fe91fd';
const POLICY_ID='0003-canonical-ai-access-policy';
const BASE_ID='0001-pre-wallpaper-baseline';
const PAIR_ID='0002-canonical-wallpaper-pairs';
const hash=value=>createHash('sha256').update(JSON.stringify(value,(_k,x)=>
  x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)).digest('hex');
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const own=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
  JSON.stringify(Object.keys(v).sort())===JSON.stringify([...keys].sort());
const hex=v=>typeof v==='string'&&HEX.test(v);
const freezeEntry=(entry,checksum)=>Object.freeze({...entry,statements:Object.freeze(entry.statements),checksum});

// Do not derive the historical SQL from a mutable future schema descriptor.
const wallpaperStatements=[
  'CREATE TABLE phone_wallpaper_pairs (\n    phone_id BIGINT PRIMARY KEY,\n    selection TEXT NOT NULL CHECK(octet_length(selection)<=1024 AND jsonb_typeof(selection::jsonb) IN (\'object\',\'null\')),\n    migration_rowid BIGINT UNIQUE\n  )',
  'ALTER TABLE phone_wallpaper_pairs ADD CONSTRAINT phone_wallpaper_pair_phone_fk FOREIGN KEY(phone_id) REFERENCES phones(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED'
];
const policyStatements=[`CREATE TABLE ai_access_policy_versions (
    revision BIGINT PRIMARY KEY CHECK(revision BETWEEN 1 AND 512),
    state TEXT NOT NULL CHECK(octet_length(state) BETWEEN 1 AND 65536 AND jsonb_typeof(state::jsonb)='object'),
    state_sha TEXT NOT NULL CHECK(state_sha ~ '^[a-f0-9]{64}$'),
    migration_rowid BIGINT UNIQUE
  )`];
export const migrationCatalog=Object.freeze([
  freezeEntry({id:BASE_ID,kind:'baseline',scope:'database',requires:null,statements:[],before:null,after:BASE},
    '08c0725da4efc6f1645ae3c56d3a1e69a2428e1b8def85a00e25f382a47073e1'),
  freezeEntry({id:PAIR_ID,kind:'additive',scope:'canonical',requires:BASE_ID,statements:wallpaperStatements,before:BASE,after:EXPANDED},
    'b72dfd3ba95b0b4bb1dca45349f2e6a97924c6acee1763984fea6d6b44815da0'),
  freezeEntry({id:POLICY_ID,kind:'additive',scope:'canonical',requires:PAIR_ID,statements:policyStatements,before:EXPANDED,after:POLICY},
    '2986c7f18909bc39a81fbfff32e4d25265b811b8e43e128f5bed7a2dc75cc3a6'),
  sharedTurnMigrationCandidate
]);

// The digest represents source DDL, not the live pg_catalog. A separate
// reviewed attestor must establish actual equivalence before it can be used.
export function verifyMigrationCatalog(){
  for(let i=0;i<migrationCatalog.length;i++){
    const {checksum,...entry}=migrationCatalog[i];
    assert(hash(entry)===checksum,'Immutable migration checksum mismatch');
    assert(i===0?entry.kind==='baseline'&&entry.statements.length===0&&entry.requires===null&&entry.before===null:
      entry.kind==='additive'&&entry.requires===migrationCatalog[i-1].id&&entry.before===migrationCatalog[i-1].after&&entry.statements.length>0,
      'Invalid migration ordering');
  }
  const expanded=structuredClone(canonicalSchema);
  delete expanded.tables[aiAccessPolicyName];
  const pre=structuredClone(expanded);
  delete pre.tables[wallpaperPairName];
  pre.fks=pre.fks.filter(f=>f!==wallpaperPairFK);
  assert(hash({canonical:pre,personal:personalSchema,identityTables})===BASE,'Source baseline drift; append reviewed migration');
  assert(hash({canonical:expanded,personal:personalSchema,identityTables})===EXPANDED,'Wallpaper schema history drift');
  assert(hash({canonical:canonicalSchema,personal:personalSchema,identityTables})===POLICY,'Source schema drift; append reviewed migration');
  assert(JSON.stringify([aiAccessPolicyTable.ddl])===JSON.stringify(policyStatements),'AI policy migration SQL drift');
  assert(JSON.stringify([wallpaperPairTable.ddl,wallpaperPairFK])===JSON.stringify(wallpaperStatements),'Wallpaper migration SQL drift');
  assert(verifySharedTurnMigrationCandidate()===migrationCatalog.at(-1),'Shared turn migration contract drift');
  return migrationCatalog;
}

const ledgerKeys=['id','checksum','schemaContractSha256','origin','evidenceSha256','recordedAt'];
const timestamp=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&
  Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const hold=reason=>({decision:'hold',reason,pending:[],reconciliation:[],writeAuthorized:false,deployAuthorized:false});
function publicEntry({id,checksum,kind,scope,before,after}){return {id,checksum,kind,scope,before,after};}

// Input is an already-acquired attestation, NOT proof of its authenticity.
// No caller-controlled catalog, SQL, schema name, or target downgrade.
// An absent ledger differs from a present but empty/corrupt ledger.
export function planVersionedMigrations({ledger,attestation,targetId=sharedTurnMigrationCandidate.id}={}){
  verifyMigrationCatalog();
  if(!own(attestation,['schemaContractSha256','evidenceSha256'])||
      !hex(attestation.schemaContractSha256)||!hex(attestation.evidenceSha256))return hold('schema-attestation-required');
  const observed=migrationCatalog.findIndex(m=>m.after===attestation.schemaContractSha256);
  const target=migrationCatalog.findIndex(m=>m.id===targetId);
  if(observed<0)return hold('unknown-schema-contract');
  if(target<0||target<observed)return hold('unknown-or-downgrade-target');
  const result={pending:[],reconciliation:[],writeAuthorized:false,deployAuthorized:false};
  if(ledger===null&&observed===migrationCatalog.length-1)return hold('shared-turn-history-required');
  if(ledger===null){
    // Describe the observed prefix, never invent historical execution or
    // recordedAt. Explicit reconciliation/restore transaction must record it.
    return {...result,decision:'reconciliation-required',
      reconciliation:migrationCatalog.slice(0,observed+1).map(publicEntry)};
  }
  if(!Array.isArray(ledger)||ledger.length<1||ledger.length>migrationCatalog.length)return hold('invalid-ledger');
  for(let i=0;i<ledger.length;i++){
    const row=ledger[i],expected=migrationCatalog[i];
    if(!own(row,ledgerKeys)||row.id!==expected.id||row.checksum!==expected.checksum||
      row.schemaContractSha256!==expected.after||!hex(row.evidenceSha256)||!timestamp(row.recordedAt)||
      !(i===0?row.origin==='reconciled':row.origin==='reconciled'||row.origin==='applied')||
      (i>0&&row.recordedAt<ledger[i-1].recordedAt))return hold('ledger-history-drift');
  }
  if(ledger.length!==observed+1)return hold('ledger-schema-disagreement');
  const pending=migrationCatalog.slice(ledger.length,target+1).map(publicEntry);
  return {...result,decision:pending.length?'pending':'no-op',pending};
}
