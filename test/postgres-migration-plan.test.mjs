import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {migrationCatalog} from '../server/postgres-migration-catalog.mjs';
import {advanceOfflineMigration,formatOfflineMigrationPlan} from '../server/postgres-migration-plan.mjs';

const sha='a'.repeat(64);
const fixture={operation:'check',applied:0,reconciled:0,deployAuthorized:false,
  expectedStateSha256:sha,attestation:{schemaContractSha256:migrationCatalog.at(-1).after,evidenceSha256:sha},
  plan:{decision:'no-op',pending:[],reconciliation:[],writeAuthorized:false,deployAuthorized:false}};

test('offline migration report exposes only plan and digest fields, never write authority or ledger',()=>{
  const report=formatOfflineMigrationPlan({...fixture,ledger:[{sensitive:'not in output'}]});
  assert.equal(report.decision,'no-op');
  assert.equal(report.expectedStateSha256,sha);
  assert.equal(report.writeAuthorized,false);
  assert.equal(report.deployAuthorized,false);
  assert.equal('ledger' in report,false);
  assert.equal('attestation' in report,false);
});

test('offline report rejects write results, malformed decisions and unknown migrations',()=>{
  for(const value of [
    {...fixture,operation:'apply'}, {...fixture,applied:1}, {...fixture,deployAuthorized:true},
    {...fixture,expectedStateSha256:'not-a-digest'},
    {...fixture,plan:{...fixture.plan,decision:'unknown'}},
    {...fixture,plan:{...fixture.plan,decision:'pending',pending:[{id:'unknown'}]}},
    {...fixture,plan:{...fixture.plan,decision:'no-op',reconciliation:[{id:'unknown'}]}},
  ])assert.throws(()=>formatOfflineMigrationPlan(value));
});

test('offline CLI refuses write arguments before connecting and exposes only fixed failure code',()=>{
  const result=spawnSync(process.execPath,['server/postgres-migration-plan-cli.mjs','--apply'],{
    cwd:new URL('../',import.meta.url),encoding:'utf8',env:{PATH:process.env.PATH??'/usr/bin:/bin'},timeout:5000
  });
  assert.ifError(result.error);
  assert.equal(result.status,2);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr.trim(),'MIGRATION_PLAN_HOLD');
});

test('internal advance rejects missing explicit confirmation before database access',async()=>{
  let called=0;
  const pool={async connect(){called++;throw Error('must not connect');}};
  await assert.rejects(advanceOfflineMigration({pool,expectedPlan:{}}),/Invalid offline/);
  for(const counts of [undefined,[],[1,-1],[1,1.5],[1,1,1],[65,0],['1',0]]){
    await assert.rejects(advanceOfflineMigration({pool,confirm:'velour-offline-maintenance',
      expectedPlan:{},expectedCounts:counts}),/Invalid offline/);
  }
  assert.equal(called,0);
});
