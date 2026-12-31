import test from 'node:test';
import assert from 'node:assert/strict';
import {migrationCatalog,verifyMigrationCatalog,planVersionedMigrations} from '../server/postgres-migration-catalog.mjs';
const [base,pair,policy,journal]=migrationCatalog;
const evidence='f'.repeat(64),date='2026-01-01T00:00:00.000Z';
const attestation=m=>({schemaContractSha256:m.after,evidenceSha256:evidence});
const row=(m,origin='reconciled')=>({id:m.id,checksum:m.checksum,schemaContractSha256:m.after,origin,evidenceSha256:evidence,recordedAt:date});
const plan=(ledger,m,targetId)=>planVersionedMigrations({ledger,attestation:attestation(m),targetId});
function held(result,reason){
  assert.equal(result.decision,'hold');assert.equal(result.reason,reason);
  assert.deepEqual(result.pending,[]);assert.deepEqual(result.reconciliation,[]);
  assert.equal(result.writeAuthorized,false);assert.equal(result.deployAuthorized,false);
}
test('frozen catalog matches exact source schema and original additive SQL',()=>{
  assert.equal(verifyMigrationCatalog(),migrationCatalog);
  assert.equal(base.kind,'baseline');assert.deepEqual(base.statements,[]);
  assert.equal(pair.requires,base.id);assert.equal(pair.before,base.after);
  assert.equal(pair.scope,'canonical');assert.equal(pair.statements.length,2);
  assert.equal(policy.requires,pair.id);assert.equal(policy.before,pair.after);
  assert.equal(policy.scope,'canonical');assert.equal(policy.statements.length,1);
  assert.ok(Object.isFrozen(migrationCatalog)&&Object.isFrozen(pair)&&Object.isFrozen(pair.statements));
  assert.throws(()=>pair.statements.push('fixture'),TypeError);
});
test('unversioned exact known layout requires explicit reconciliation, not historical replay',()=>{
  for(const [m,count] of [[base,1],[pair,2],[policy,3]]){
    const p=plan(null,m);assert.equal(p.decision,'reconciliation-required');
    assert.equal(p.reconciliation.length,count);assert.deepEqual(p.pending,[]);
    assert.equal(p.writeAuthorized,false);assert.equal(p.deployAuthorized,false);
    assert.ok(p.reconciliation.every(x=>!('recordedAt' in x)&&!('statements' in x)));
  }
  held(plan(null,journal),'shared-turn-history-required');
  held(plan([],base),'invalid-ledger');held(plan(undefined,base),'invalid-ledger');
});
test('exact ledger prefix yields only pending additive version or true no-op',()=>{
  const p=plan([row(base)],base);
  assert.equal(p.decision,'pending');assert.deepEqual(p.pending.map(x=>x.id),[pair.id,policy.id,journal.id]);
  assert.ok(!('statements' in p.pending[0]));assert.equal(p.writeAuthorized,false);
  for(const origin of ['applied','reconciled']){
    const prior=plan([row(base),row(pair,origin)],pair);
    assert.equal(prior.decision,'pending');assert.deepEqual(prior.pending.map(x=>x.id),[policy.id,journal.id]);
    const priorJournal=plan([row(base),row(pair,origin),row(policy,origin)],policy);
    assert.equal(priorJournal.decision,'pending');assert.deepEqual(priorJournal.pending.map(x=>x.id),[journal.id]);
    const p=plan([row(base),row(pair,origin),row(policy,origin),row(journal,origin)],journal);
    assert.equal(p.decision,'no-op');assert.deepEqual(p.pending,[]);
    assert.equal(p.writeAuthorized,false);
  }
  assert.equal(plan([row(base)],base,base.id).decision,'no-op');
});
test('unknown, unverified, or downgrade schema holds',()=>{
  held(planVersionedMigrations({ledger:null}),'schema-attestation-required');
  for(const a of [{schemaContractSha256:base.after},{...attestation(base),extra:true},
    {...attestation(base),evidenceSha256:'not-a-digest'}])
    held(planVersionedMigrations({ledger:null,attestation:a}),'schema-attestation-required');
  held(planVersionedMigrations({ledger:null,attestation:{schemaContractSha256:'0'.repeat(64),evidenceSha256:evidence}}),'unknown-schema-contract');
  held(plan([row(base),row(pair,'applied')],pair,base.id),'unknown-or-downgrade-target');
  held(plan([row(base)],base,'9999-unknown'),'unknown-or-downgrade-target');
});
test('missing, duplicate, reordered, changed and fabricated ledger history holds',()=>{
  const b=row(base),p=row(pair,'applied');
  for(const ledger of [[p],[b,b],[p,b],[{...b,checksum:'0'.repeat(64)}],
    [{...b,schemaContractSha256:pair.after}],[{...b,origin:'applied'}],
    [{...b,evidenceSha256:'x'}],[{...b,recordedAt:'2026-02-31T00:00:00.000Z'}],
    [{...b,extra:true}],[b,{...p,recordedAt:'2025-12-31T00:00:00.000Z'}]])
    held(plan(ledger,base),'ledger-history-drift');
  held(plan([b,p,b,b,b],pair),'invalid-ledger');
  held(plan([b,p,b],pair),'ledger-history-drift');
  held(plan([b],pair),'ledger-schema-disagreement');
  held(plan([b,p],base),'ledger-schema-disagreement');
});
