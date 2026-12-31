// Explicit offline transaction core. No CLI/HTTP/startup wiring. A trusted
// host must independently verify approval, backup/recovery, runtime quiescence
// and exact target before invoking writes. An expected plan is not approval.
import {inspectVersionedSchemaInTransaction} from './postgres-migration-attestation.mjs';
import {migrationCatalog,planVersionedMigrations} from './postgres-migration-catalog.mjs';
import {migrationLedgerDdl} from './postgres-migration-ledger-schema.mjs';
import {readMigrationHistory} from './postgres-migration-history.mjs';
import {createHash} from 'node:crypto';
import {sharedTurnMigrationCandidate} from './postgres-shared-turn-migration.mjs';
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const confirmation='velour-offline-maintenance';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const latest=migrationCatalog.at(-1).id;
const hashPattern=/^[a-f0-9]{64}$/;

async function idle(client){
  const active=await client.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' LIMIT 1");
  assert(active.rowCount===0,'Stop all other Velour database connections first');
}
async function inspect(client){
  const {attestation,ledgerPresent}=await inspectVersionedSchemaInTransaction(client);
  const ledger=ledgerPresent?await readMigrationHistory(client):null;
  const plan=planVersionedMigrations({ledger,attestation,targetId:latest});
  return {attestation,ledger,plan,expectedStateSha256:digest({attestation,ledger,target:latest})};
}
async function record(client,m,origin,evidence){
  const {rows:[r]}=await client.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS now");
  await client.query('INSERT INTO vu_registry.migration_history(id,checksum,schema_contract_sha256,origin,evidence_sha256,recorded_at) VALUES($1,$2,$3,$4,$5,$6)',
    [m.id,m.checksum,m.after,origin,evidence,r.now]);
}

// Exclusive locks serialize this path with existing maintenance and
// cooperating repository operations. Connection inventory is an additional
// guard, not a substitute for actually stopping all production writers.
export async function runVersionedMigration({pool,mode='check',confirm,expectedStateSha256}={}){
  assert(confirm===confirmation,'Explicit offline maintenance confirmation required');
  assert(['check','reconcile','apply','advance'].includes(mode),'Unsupported migration operation');
  assert(mode==='check'?expectedStateSha256===undefined:
    typeof expectedStateSha256==='string'&&hashPattern.test(expectedStateSha256),'Exact expected state required for write');
  const client=await pool.connect();let discard=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED'+(mode==='check'?' READ ONLY':''));
    await client.query("SET LOCAL search_path TO pg_catalog; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'");
    for(const key of [462017317,462017318]){
      const {rows:[r]}=await client.query('SELECT pg_try_advisory_xact_lock($1::bigint) AS locked',[key]);
      assert(r?.locked===true,'Concurrent migration or application operation');
    }
    await idle(client);
    const before=await inspect(client);
    if(mode==='check'){
      await client.query('COMMIT');
      return {...before,operation:'check',applied:0,reconciled:0,deployAuthorized:false};
    }
    assert(before.expectedStateSha256===expectedStateSha256,'Stale migration plan');
    assert(before.plan.decision!=='hold','Migration state HOLD');
    assert(before.ledger!==null||before.attestation.schemaContractSha256!==sharedTurnMigrationCandidate.after,'Unversioned shared turn layout HOLD');
    let applied=0,reconciled=0;
    let current=before;
    // The advance route is deliberately internal. It reconciles only a
    // structurally known unversioned prefix, then applies the remaining
    // catalog entries without a commit boundary between those operations.
    if(mode==='reconcile'||mode==='advance'&&before.plan.decision==='reconciliation-required'){
      assert(before.plan.decision==='reconciliation-required'&&before.ledger===null,'Explicit reconciliation requires absent ledger');
      await client.query(migrationLedgerDdl);
      for(const entry of before.plan.reconciliation){
        const m=migrationCatalog.find(x=>x.id===entry.id);
        await record(client,m,'reconciled',before.attestation.evidenceSha256);reconciled++;
      }
      current=await inspect(client);
      assert(['pending','no-op'].includes(current.plan.decision)&&
        current.attestation.schemaContractSha256===before.attestation.schemaContractSha256&&
        current.ledger.length===reconciled,'Reconciliation postcondition drift');
    }
    if(mode==='apply'||mode==='advance'){
      assert(['pending','no-op'].includes(current.plan.decision),'Reconcile existing schema before applying migrations');
      for(const entry of current.plan.pending){
        const m=migrationCatalog.find(x=>x.id===entry.id);
        assert(m?.kind==='additive'&&(m.scope==='canonical'||m===sharedTurnMigrationCandidate),'Unsupported migration');
        const prior=await inspectVersionedSchemaInTransaction(client);
        assert(prior.ledgerPresent&&prior.attestation.schemaContractSha256===m.before,'Migration precondition drift');
        await client.query('SET LOCAL search_path TO vu_canonical,pg_catalog');
        if(m===sharedTurnMigrationCandidate){
          // The prior exact structural attestation already validates every
          // registry identity; repeat the bounded identifier check at use.
          await client.query(m.statements[0]);
          const {rows:spaces}=await client.query('SELECT schema_name AS name,workspace_key AS key FROM vu_registry.workspaces WHERE workspace_key IS NOT NULL ORDER BY schema_name');
          for(const s of spaces){
            assert(typeof s.key==='string'&&hashPattern.test(s.key)&&s.name==='vu_p_'+s.key.slice(0,52),'Invalid personal workspace');
            await client.query('SET LOCAL search_path TO "'+s.name+'",pg_catalog');
            for(const sql of m.statements.slice(1))await client.query(sql);
          }
        }else for(const sql of m.statements)await client.query(sql);
        const next=await inspectVersionedSchemaInTransaction(client);
        assert(next.ledgerPresent&&next.attestation.schemaContractSha256===m.after,'Migration postcondition drift');
        await record(client,m,'applied',next.attestation.evidenceSha256);applied++;
      }
    }
    const after=await inspect(client);
    assert(after.plan.decision==='no-op'||mode==='reconcile'&&after.plan.decision==='pending','Migration final state HOLD');
    assert(after.ledger.length===(before.ledger?.length??0)+applied+reconciled,'Migration journal length mismatch');
    await idle(client);
    await client.query('COMMIT');
    return {...after,operation:mode,applied,reconciled,deployAuthorized:false};
  }catch(error){try{await client.query('ROLLBACK');}catch{discard=true;}throw error;}
  finally{client.release(discard);}
}
