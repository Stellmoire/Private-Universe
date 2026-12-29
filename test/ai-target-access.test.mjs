import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {normalizeCharacterDefinition} from '../server/character-core.mjs';
import {encodeAIPolicy} from '../server/ai-access-policy.mjs';
import {createPostgresAITargetAccess} from '../server/postgres-ai-target-access.mjs';

const user='111111',other='222222';
const scope=id=>createHash('sha256').update('velour-personal-v1:'+id).digest('hex');
const a=scope(user),b=scope(other);
const definition=normalizeCharacterDefinition({identity:{name:'Synthetic character',adultStatus:'adult'},lore:{background:'Private fixture text'}});
const sha=createHash('sha256').update(JSON.stringify(definition)).digest('hex');
const canonical={kind:'canonical',workspaceKey:null,phoneId:7,version:1,definitionSha256:sha};
const personal={...canonical,kind:'personal',workspaceKey:a};
const users=[{workspaceKey:a,enabled:true,mode:'paid',limitMicros:800},{workspaceKey:b,enabled:true,mode:'free',limitMicros:100}];
const tariffs=[{profileId:'fixture',enabled:true,priceVL:3}];
const grant=(workspaceKey,target)=>({workspaceKey,target,profileId:'fixture',enabled:true});
const policy={users,tariffs,grants:[grant(a,canonical),grant(a,personal),grant(b,canonical)]};
const selection=x=>Object.fromEntries(['kind','phoneId','version','definitionSha256','profileId','policyRevision'].map(k=>[k,x[k]]));
function fixture(id=user){
 let guard=true,checks=0,denyAt=Infinity,exists=true,registered=true,reads=0;
 let row={phone_id:7,version:1,source_revision:1,definition:JSON.stringify(definition)};
 let rows=[];const calls=[];
 const change=p=>{const e=encodeAIPolicy(p);rows.push({revision:rows.length+1,state:e.state,state_sha:e.sha256});};
 change(policy);
 const q={
  one:async(sql,...args)=>{
   calls.push({sql,args});
   if(sql.includes('vu_registry.workspaces'))return registered?{schema_name:'vu_p_'+scope(id).slice(0,52)}:null;
   if(sql.includes('to_regclass'))return {name:exists?'vu_canonical.ai_access_policy_versions':null};
   assert.match(sql,/JOIN "vu_(canonical|p_[a-f0-9]{52})"\.character_versions/);
   assert.deepEqual(args,[7,1]);
   if(sql.includes('"vu_p_')){assert.ok(sql.includes('"vu_p_'+scope(id).slice(0,52)+'"'));assert.ok(sql.includes("p.device_kind='character'"));assert.ok(sql.includes('NOT EXISTS'));}
   return row;
  },
  all:async sql=>{assert.match(sql,/FROM vu_canonical.ai_access_policy_versions/);return rows;}
 };
 const access=createPostgresAITargetAccess({read:async fn=>{reads++;return fn(q);},userId:id,guard:async value=>{assert.equal(value,id);return guard&&++checks<denyAt;}});
 return {access,calls,change,reads:()=>reads,setRow:v=>{row=v;},setGuard:v=>{guard=v;},denyAt:n=>{checks=0;denyAt=n;},missing:()=>{exists=false;},unregister:()=>{registered=false;}};
}
test('catalog is scope-bound, grants only exact current public or own targets and reveals no definitions',async()=>{
 const x=fixture(),y=fixture(other);
 const aItems=await x.access.catalog(),bItems=await y.access.catalog();
 assert.equal(aItems.length,2);assert.equal(bItems.length,1);
 assert.equal(bItems[0].kind,'canonical');assert.equal(bItems[0].priceVL,0);
 assert.ok(aItems.every(v=>v.priceVL===3&&v.name==='Synthetic character'));
 for(const item of [...aItems,...bItems]){assert.equal(Object.hasOwn(item,'workspaceKey'),false);assert.equal(Object.hasOwn(item,'definition'),false);assert.equal(Object.hasOwn(item,'limitMicros'),false);}
 const own=aItems.find(v=>v.kind==='personal');
 const resolved=await x.access.resolve(selection(own));
 assert.equal(resolved.workspaceKey,a);assert.equal(resolved.target.characterWorkspaceKey,a);
 assert.equal(resolved.entitlement.limitMicros,800);assert.equal(resolved.snapshot.definition.lore.background,'Private fixture text');
 await assert.rejects(y.access.resolve(selection(own)),/ai_target_forbidden/);
 const shared=await y.access.resolve(selection(bItems[0]));
 assert.equal(shared.workspaceKey,b);assert.equal(shared.target.characterWorkspaceKey,null);assert.equal(shared.entitlement.priceVL,0);
});
test('grant revision, current approval, exact digest and adult status are checked',async()=>{
 const x=fixture(),sel=selection((await x.access.catalog())[0]);
 x.change({...policy,grants:[]});
 assert.deepEqual(await x.access.catalog(),[]);
 await assert.rejects(x.access.resolve(sel),/ai_target_forbidden/);
 for(const row of [null,{phone_id:7,version:2,source_revision:1,definition:JSON.stringify(definition)},
  {phone_id:7,version:1,source_revision:1,definition:JSON.stringify({...definition,identity:{...definition.identity,adultStatus:'minor'}})},
  {phone_id:7,version:1,source_revision:1,definition:JSON.stringify({...definition,identity:{...definition.identity,name:'Changed'}})}]){
  const y=fixture();y.setRow(row);assert.deepEqual(await y.access.catalog(),[]);await assert.rejects(y.access.resolve(sel),/ai_target_forbidden/);
 }
});
test('invalid input or lost authentication cannot read target data; legacy table remains deny-all',async()=>{
 const x=fixture(),sel=selection((await x.access.catalog())[0]);
 const before=x.reads();
 for(const bad of [{...sel,workspaceKey:b},{...sel,role:'author'},{...sel,priceVL:0},{...sel,definitionSha256:'bad'}])await assert.rejects(x.access.resolve(bad),/ai_target_forbidden/);
 assert.equal(x.reads(),before);
 x.setGuard(false);await assert.rejects(x.access.catalog(),/ai_target_forbidden/);assert.equal(x.reads(),before);
 const y=fixture();y.denyAt(3);await assert.rejects(y.access.catalog(),/ai_target_forbidden/);
 const z=fixture();z.missing();assert.deepEqual(await z.access.catalog(),[]);await assert.rejects(z.access.resolve(sel),/ai_target_forbidden/);
 const k=fixture();k.unregister();await assert.rejects(k.access.catalog(),/ai_target_forbidden/);
 assert.throws(()=>createPostgresAITargetAccess({read:()=>{},userId:'bad',guard:()=>true}),/ai_target_forbidden/);
});
