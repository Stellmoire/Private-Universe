import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_POLICY_REVISIONS,emptyAIPolicy,normalizeAIPolicy,encodeAIPolicy,decodeAIPolicyHistory,resolveAIPolicy} from '../server/ai-access-policy.mjs';
import {createPostgresAIPolicy,legacyAIPolicyExpected,aiAccessPolicyName} from '../server/postgres-ai-access-policy.mjs';

const a='a'.repeat(64),b='b'.repeat(64),digest='c'.repeat(64);
const canonical={kind:'canonical',workspaceKey:null,phoneId:7,version:1,definitionSha256:digest};
const personal={...canonical,kind:'personal',workspaceKey:a};
const users=[{workspaceKey:a,enabled:true,mode:'paid',limitMicros:800},{workspaceKey:b,enabled:true,mode:'free',limitMicros:200}];
const tariffs=[{profileId:'fixture',enabled:true,priceVL:3}];
const g=(workspaceKey,target)=>({workspaceKey,target,profileId:'fixture',enabled:true});
const policy={users,tariffs,grants:[g(a,canonical),g(a,personal),g(b,canonical)]};
const snapshot={revision:1,policy:normalizeAIPolicy(policy)};
const binding=(workspaceKey,target=canonical)=>({workspaceKey,target,profileId:'fixture'});
const row=(revision,p=policy)=>{const e=encodeAIPolicy(p);return {revision,state:e.state,state_sha:e.sha256};};
test('empty journal denies shared access; paid/free grants retain separate provider caps',()=>{
 assert.equal(resolveAIPolicy({revision:0,policy:emptyAIPolicy()},binding(a)),null);
 const paid=resolveAIPolicy(snapshot,binding(a)),free=resolveAIPolicy(snapshot,binding(b));
 assert.equal(paid.priceVL,3);assert.equal(paid.limitMicros,800);assert.equal(free.priceVL,0);assert.equal(free.limitMicros,200);
 assert.equal(paid.revision,1);assert.equal(free.tariffPriceVL,3);
 assert.equal(resolveAIPolicy(snapshot,binding(a,personal)).target.kind,'personal');
 assert.equal(resolveAIPolicy(snapshot,binding(b,personal)),null);
});
test('grant requires exact scope, version, digest and profile; deny revocation and zero budget',()=>{
 for(const t of [{...canonical,phoneId:8},{...canonical,version:2},{...canonical,definitionSha256:'d'.repeat(64)},{...canonical,kind:'personal',workspaceKey:b}])
  assert.equal(resolveAIPolicy(snapshot,binding(a,t)),null);
 assert.equal(resolveAIPolicy(snapshot,{...binding(a),profileId:'other'}),null);
 for(const p of [{...policy,users:[{...users[0],enabled:false},users[1]]},{...policy,users:[{...users[0],limitMicros:0},users[1]]},{...policy,tariffs:[{...tariffs[0],enabled:false}]},{...policy,grants:policy.grants.map(x=>({...x,enabled:false}))}])
  assert.equal(resolveAIPolicy({revision:2,policy:p},binding(a)),null);
});
test('invalid grant, cross-private scope, duplicates, unknown user/model and invalid tariff rejected',()=>{
 for(const p of [
  {...policy,grants:[g(b,personal)]},{...policy,grants:[g(a,{...canonical,workspaceKey:a})]},
  {...policy,grants:[g(a,canonical),g(a,canonical)]},{...policy,grants:[g('d'.repeat(64),canonical)]},
  {...policy,grants:[{...g(a,canonical),profileId:'other'}]},
  {...policy,users:[users[0],users[0]]},{...policy,users:[{...users[0],mode:'unknown'},users[1]]},
  {...policy,tariffs:[{...tariffs[0],priceVL:0}]},{...policy,tariffs:[{...tariffs[0],priceVL:0.5}]},
  {...policy,tariffs:[tariffs[0],tariffs[0]]}
 ])assert.throws(()=>normalizeAIPolicy(p),/ai_policy_invalid/);
});
test('policy serialization deterministic and immutable; history rejects invalid digest and internal gaps',()=>{
 const reordered={users:[...users].reverse(),grants:[...policy.grants].reverse(),tariffs};
 assert.deepEqual(encodeAIPolicy(reordered),encodeAIPolicy(policy));
 assert.ok(Object.isFrozen(snapshot.policy.grants[0].target));
 const revoked={...policy,grants:[]};
 const history=decodeAIPolicyHistory([row(1),row(2,revoked)]);
 assert.equal(history.revision,2);assert.equal(resolveAIPolicy(history,binding(a)),null);
 for(const rows of [[row(2)],[row(1),row(3)],[{...row(1),state_sha:'0'.repeat(64)}],[{...row(1),state:row(1).state+' '}],[row(1),row(1)]])
  assert.throws(()=>decodeAIPolicyHistory(rows),/ai_policy_invalid/);
});
test('legacy canonical schema may omit policy but personal table is rejected',()=>{
 const names=['phones',aiAccessPolicyName];
 assert.deepEqual(legacyAIPolicyExpected(names,['phones'],false),['phones']);
 assert.deepEqual(legacyAIPolicyExpected(names,names,false),names);
 assert.throws(()=>legacyAIPolicyExpected(names,names,true),/ai_policy_unavailable/);
});
function fixture(){
 const rows=[];let authorized=true,checks=0,writes=0,denyAfter=Infinity;
 const q={all:async sql=>sql.includes('vu_registry.workspaces')?[{workspace_key:a},{workspace_key:b}]:[...rows],
  run:async(sql,revision,state,state_sha)=>{assert.match(sql,/^INSERT INTO ai_access_policy_versions/);rows.push({revision,state,state_sha});writes++;return 1;}};
 const repo=createPostgresAIPolicy({read:fn=>fn(q),write:fn=>fn(q),authorize:()=>authorized&&++checks<=denyAfter});
 return {repo,rows,writes:()=>writes,allow:v=>{authorized=v;},denyAfter:n=>{checks=0;denyAfter=n;}};
}
test('repository validates operator guard, optimistic revision, registered users and no write on failure',async()=>{
 const f=fixture();
 assert.equal((await f.repo.current()).revision,0);
 f.allow(false);await assert.rejects(f.repo.current(),/ai_policy_forbidden/);
 await assert.rejects(f.repo.replace({expectedRevision:0,policy}),/ai_policy_forbidden/);assert.equal(f.writes(),0);
 f.allow(true);const one=await f.repo.replace({expectedRevision:0,policy});assert.equal(one.revision,1);
 await assert.rejects(f.repo.replace({expectedRevision:0,policy}),/ai_policy_conflict/);
 const foreign={...policy,users:[...users,{workspaceKey:'e'.repeat(64),enabled:true,mode:'paid',limitMicros:1}]};
 await assert.rejects(f.repo.replace({expectedRevision:1,policy:foreign}),/ai_policy_invalid_workspace/);
 f.denyAfter(1);await assert.rejects(f.repo.replace({expectedRevision:1,policy:emptyAIPolicy()}),/ai_policy_forbidden/);
 assert.equal(f.writes(),1);
 f.denyAfter(Infinity);assert.equal((await f.repo.replace({expectedRevision:1,policy:emptyAIPolicy()})).revision,2);
 assert.equal(f.rows.length,2);assert.equal((await f.repo.current()).revision,2);
});

test('last policy revision is reserved for emergency full revocation',async()=>{
 const f=fixture();
 for(let i=1;i<MAX_POLICY_REVISIONS;i++)f.rows.push(row(i));
 assert.ok(resolveAIPolicy(await f.repo.current(),binding(a)));
 await assert.rejects(f.repo.replace({expectedRevision:MAX_POLICY_REVISIONS-1,policy}),/ai_policy_history_exhausted/);
 const revoked=await f.repo.replace({expectedRevision:MAX_POLICY_REVISIONS-1,policy:emptyAIPolicy()});
 assert.equal(revoked.revision,MAX_POLICY_REVISIONS);
 assert.equal(resolveAIPolicy(revoked,binding(a)),null);
 assert.equal(resolveAIPolicy({...snapshot,revision:MAX_POLICY_REVISIONS},binding(a)),null);
 assert.throws(()=>decodeAIPolicyHistory([...f.rows.slice(0,-1),row(MAX_POLICY_REVISIONS)]),/ai_policy_invalid/);
});
