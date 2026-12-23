import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicAdmission} from '../server/public-admission.mjs';
import {makeFixture,OUTSIDER,AUTHOR} from './fixtures.mjs';

test('global API budget bounds concurrent work and refills monotonically',()=>{
  let now=0;const g=createPublicAdmission({clock:()=>now});
  const held=Array.from({length:48},()=>g.api());
  assert.ok(held.every(Boolean));assert.equal(g.api(),null);
  for(const release of held){release();release();}
  for(let i=48;i<600;i++){const release=g.api();assert.ok(release);release();}
  assert.equal(g.api(),null);
  now=50;const release=g.api();assert.ok(release);release();
});
test('signed identity budget is bounded, isolated, and cannot evict live entries',()=>{
  let now=0;const g=createPublicAdmission({clock:()=>now,maxIdentities:2});
  const held=g.signedLogin('111111');assert.ok(held);
  const two=g.signedLogin('111111');assert.ok(two);
  assert.equal(g.signedLogin('111111'),null);two();
  for(let i=2;i<6;i++){const release=g.signedLogin('111111');assert.ok(release);release();}
  assert.equal(g.signedLogin('111111'),null);
  const other=g.signedLogin('222222');assert.ok(other);other();
  assert.equal(g.signedLogin('333333'),null);
  now=30000;const refill=g.signedLogin('111111');assert.ok(refill);refill();
  now=660000;const newcomer=g.signedLogin('333333');assert.ok(newcomer);newcomer();
  held();
});
test('per-user API concurrency cannot consume another verified identity budget',()=>{
  const g=createPublicAdmission({clock:()=>0});
  const held=Array.from({length:12},()=>g.user('111111'));
  assert.ok(held.every(Boolean));assert.equal(g.user('111111'),null);
  const other=g.user('222222');assert.ok(other);other();
  for(const release of held)release();
  const next=g.user('111111');assert.ok(next);next();
});
test('public signed session rate limit returns 429 without granting or revoking roles',async t=>{
  const f=await makeFixture({publicReaders:true});t.after(()=>f.close());
  let cookie;
  for(let i=0;i<6;i++){const r=await f.login(OUTSIDER);assert.equal(r.res.status,200);cookie=r.cookie;}
  const blocked=await f.login(OUTSIDER);assert.equal(blocked.res.status,429);assert.equal(blocked.res.headers.get('retry-after'),'30');assert.equal(blocked.cookie,undefined);
  assert.equal((await (await f.request('/api/me',{cookie})).json()).role,'reader');
  const owner=await f.login(AUTHOR);assert.equal(owner.res.status,200);
  assert.equal((await (await f.request('/api/me',{cookie:owner.cookie})).json()).role,'author');
  assert.equal((await f.request('/api/phones')).status,401);
  assert.equal((await f.request('/api/phones',{method:'POST',cookie,value:{name:'Forbidden'}})).status,403);
});
