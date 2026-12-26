import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyRelease,recoveryGate} from '../scripts/release-risk.mjs';
const reviewed={exactDiffReviewed:true,schema:'unchanged',storage:'unchanged',identity:'unchanged',authorizationBoundary:'unchanged',runtimeConfiguration:'unchanged',dependencies:'unchanged',destructiveOperations:'unchanged',rollbackDataCompatibility:'unchanged',presentationOnly:true,compatibleServerBehavior:true};
const classify=(changedPaths,review=reviewed)=>classifyRelease({changedPaths,review});
test('presentation is low only after semantic and exact-diff review',()=>{
  assert.equal(classify(['public/style.css','test/browser.e2e.mjs']),'low');
  assert.equal(classify(['public/app.js'],{...reviewed,presentationOnly:false}),'medium');
  assert.equal(classify(['public/app.js'],{...reviewed,presentationOnly:false,compatibleServerBehavior:false}),'high');
  assert.equal(classify(['public/style.css'],{...reviewed,exactDiffReviewed:false}),'high');
});
test('compatible API changes remain medium only within a reviewed boundary',()=>{
  assert.equal(classify(['server/app.mjs','public/style.css']),'medium');
  for(const field of ['schema','storage','identity','authorizationBoundary','runtimeConfiguration','dependencies','destructiveOperations','rollbackDataCompatibility']){
    assert.equal(classify(['server/app.mjs'],{...reviewed,[field]:'unknown'}),'high',field);
  }
});
test('unknown, infrastructure, migration, authentication and dependency files fail closed',()=>{
  for(const p of ['server/postgres-schema.mjs','server/auth.mjs','server/browser-login.mjs','Dockerfile','package-lock.json','deploy/a.yml','public/unknown.js','docs/../server/app.mjs','scripts/new.mjs']){
    assert.equal(classify([p]),'high',p);
  }
  assert.equal(classify([]),'high');
  assert.equal(classify(['docs/a.md','docs/a.md']),'high');
  assert.equal(classify(['docs/deployment.md','test/release-risk.test.mjs']),'none');
});
const now=1000000,independent={verified:true,capturedAt:now-3600,verifiedAt:now-3000,archive:'a'.repeat(64),tree:'b'.repeat(64),relay:'c'.repeat(64)};
const fresh={verified:true,encrypted:true,capturedUnderExclusiveLock:true,capturedAt:now-60,archive:'d'.repeat(64),tree:'e'.repeat(64),relay:'f'.repeat(64),offsiteQueued:true};
const gate=(risk,recovery)=>recoveryGate({risk,recovery,nowSeconds:now});
test('routine release stops on missing, stale, future or unverified independent restore',()=>{
  assert.equal(gate('low',{independent}),'ready-for-operator');
  for(const r of [undefined,{...independent,verified:false},{...independent,capturedAt:now-86401},{...independent,verifiedAt:now+1},{...independent,archive:'bad'}])assert.equal(gate('low',{independent:r}),'hold');
});
test('medium accepts changed live content only with fresh verified encrypted queued copy',()=>{
  assert.equal(gate('medium',{independent,fresh}),'ready-for-operator');
  for(const f of [undefined,{...fresh,verified:false},{...fresh,encrypted:false},{...fresh,capturedUnderExclusiveLock:false},{...fresh,capturedAt:now-1801},{...fresh,offsiteQueued:false}])assert.equal(gate('medium',{independent,fresh:f}),'hold');
});
test('high keeps exact independent native and relay parity; no risk downgrade on missing input',()=>{
  assert.equal(gate('high',{independent,fresh}),'hold');
  assert.equal(gate('high',{independent,fresh:{...fresh,tree:independent.tree,relay:independent.relay}}),'ready-for-operator');
  assert.equal(gate('unknown',{independent,fresh}),'hold');
});
