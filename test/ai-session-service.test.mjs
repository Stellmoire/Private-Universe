import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {normalizeCharacterDefinition} from '../server/character-core.mjs';
import {encodeAIPolicy} from '../server/ai-access-policy.mjs';
import {createPostgresAISessions} from '../server/postgres-ai-sessions.mjs';

const user='111111',other='222222';
const scope=id=>createHash('sha256').update('velour-personal-v1:'+id).digest('hex');
const a=scope(user),b=scope(other);
const definition=normalizeCharacterDefinition({identity:{name:'Synthetic fixture',adultStatus:'adult'}});
const sha=createHash('sha256').update(JSON.stringify(definition)).digest('hex');
const shared={kind:'canonical',workspaceKey:null,phoneId:7,version:1,definitionSha256:sha};
const own={...shared,kind:'personal',workspaceKey:a};
const grant=(workspaceKey,target)=>({workspaceKey,target,profileId:'fixture',enabled:true});
const policy={users:[{workspaceKey:a,enabled:true,mode:'paid',limitMicros:800},{workspaceKey:b,enabled:true,mode:'free',limitMicros:100}],
 tariffs:[{profileId:'fixture',enabled:true,priceVL:3}],grants:[grant(a,shared),grant(a,own),grant(b,shared)]};
const selection=x=>Object.fromEntries(['kind','phoneId','version','definitionSha256','profileId','policyRevision'].map(k=>[k,x[k]]));
const forbidden=e=>e.code==='forbidden'||e.message==='ai_target_forbidden';

function fixture(){
 const state={a:new Map(),b:new Map(),memory:new Map(),grants:new Map()};
 let history=[],calls=[],failGuardAt=Infinity,checks=0,registered=true,counter=0;
 function change(p){const e=encodeAIPolicy(p);history.push({revision:history.length+1,state:e.state,state_sha:e.sha256});}
 change(policy);
 function forUser(id){
  const key=scope(id),db=key===a?state.a:state.b;
  function transaction(mode,fn){
   calls.push({mode,key});
   const before=structuredClone(db),mem=structuredClone(state.memory),grants=structuredClone(state.grants);
   const q={
    async all(sql){
     if(sql.includes('ai_access_policy_versions'))return history;
     if(sql.includes('FROM ai_dialogue_sessions WHERE state IS NOT NULL'))return [...db].filter(([,v])=>v.state!==null).map(([session_id,v])=>({session_id,...v}));
     throw Error('Unexpected read');
    },
    async one(sql,...args){
     if(sql.includes('vu_registry.workspaces'))return registered&&args[0]===key?{schema_name:'vu_p_'+key.slice(0,52)}:null;
     if(sql.includes('to_regclass'))return {name:'vu_canonical.ai_access_policy_versions'};
     if(sql.includes('SELECT revision,state FROM ai_dialogue_sessions'))return db.get(args[0]);
     if(sql.includes('AS ids,count(state) AS active'))return {ids:db.size,active:[...db.values()].filter(v=>v.state!==null).length,bytes:0};
     if(sql.includes('AS phone_id,v.version'))return {phone_id:7,version:1,source_revision:1,definition:JSON.stringify(definition)};
     if(sql.includes('SELECT 1 FROM')&&sql.includes('character_versions')){
      assert.equal(mode,'admission');assert.deepEqual(args,[7,1]);return {one:1};
     }
     throw Error('Unexpected query');
    },
    async run(sql,...args){
     if(sql.startsWith('INSERT INTO ai_dialogue_sessions')){
      assert.equal(mode,'admission');
      if(db.has(args[0]))return 0;
      db.set(args[0],{revision:0,state:args[1]});return 1;
     }
     if(sql.startsWith('UPDATE ai_dialogue_sessions SET revision=revision+1,state=NULL')){
      assert.equal(mode,'write');const old=db.get(args[0]);
      if(!old||old.state===null||old.revision!==args[1])return 0;
      db.set(args[0],{revision:old.revision+1,state:null});return 1;
     }
     if(sql.startsWith('DELETE FROM ai_dialogue_memory')){state.memory.delete(key+args[0]);return 1;}
     if(sql.startsWith('DELETE FROM ai_interlocutor_grants')){state.grants.delete(key+args[0]);return 1;}
     throw Error('Unexpected write');
    }
   };
   return Promise.resolve().then(()=>fn(q)).catch(e=>{
    db.clear();for(const [k,v] of before)db.set(k,v);
    state.memory=mem;state.grants=grants;throw e;
   });
  }
  return createPostgresAISessions({userId:id,guard:v=>v===id&&++checks<failGuardAt,
    read:fn=>transaction('read',fn),write:fn=>transaction('write',fn),
    writeAdmission:fn=>transaction('admission',fn),makeId:()=>`fixture-${++counter}`});
 }
 return {first:forUser(user),second:forUser(other),state,change,calls,
   denyAt:n=>{checks=0;failGuardAt=n;},unregister:()=>{registered=false;}};
}
test('multiple isolated chats, exact target type, no send method',async()=>{
 const f=fixture(),items=await f.first.catalog(),common=selection(items.find(x=>x.kind==='canonical')),personal=selection(items.find(x=>x.kind==='personal'));
 const one=await f.first.create(common),two=await f.first.create(common),three=await f.first.create(personal);
 const second=await f.second.create(common);
 assert.equal(one.kind,'canonical');assert.equal(three.kind,'personal');assert.notEqual(one.sessionId,two.sessionId);
 assert.equal(Object.hasOwn(one,'workspaceKey'),false);assert.equal(Object.hasOwn(one,'definition'),false);
 assert.equal(Object.hasOwn(f.first,'send'),false);
 assert.equal((await f.first.list()).length,3);assert.equal((await f.second.list()).length,1);
 assert.equal((await f.second.read(second.sessionId)).kind,'canonical');
 await assert.rejects(f.second.read(three.sessionId),e=>e.code==='not_found');
 await assert.rejects(f.second.remove({sessionId:one.sessionId,expectedRevision:0}),e=>e.code==='not_found');
 await assert.rejects(f.second.create(personal),forbidden);
 assert.equal(f.calls.filter(v=>v.mode==='admission').length,5);
});
test('revocation blocks stale creation but own history and deletion remain possible',async()=>{
 const f=fixture(),sel=selection((await f.first.catalog())[0]),one=await f.first.create(sel),otherChat=await f.second.create(sel);
 f.state.memory.set(a+one.sessionId,true);f.state.memory.set(b+otherChat.sessionId,true);f.state.grants.set(a+one.sessionId,true);
 f.change({...policy,grants:[]});
 assert.deepEqual(await f.first.catalog(),[]);
 await assert.rejects(f.first.create(sel),forbidden);
 assert.equal((await f.first.read(one.sessionId)).revision,0);
 await assert.rejects(f.first.remove({sessionId:one.sessionId,expectedRevision:1}),e=>e.code==='conflict');
 assert.deepEqual(await f.first.remove({sessionId:one.sessionId,expectedRevision:0}),{deleted:true});
 assert.equal(f.state.a.get(one.sessionId).state,null);
 assert.equal(f.state.memory.has(a+one.sessionId),false);assert.equal(f.state.grants.has(a+one.sessionId),false);
 assert.equal(f.state.memory.has(b+otherChat.sessionId),true);
 await assert.rejects(f.first.read(one.sessionId),e=>e.code==='not_found');
 assert.equal((await f.second.list()).length,1);
});
test('identity guard and exact inputs fail closed including final guard after insertion',async()=>{
 const f=fixture(),sel=selection((await f.first.catalog())[0]);
 await assert.rejects(f.first.create({...sel,priceVL:0}),forbidden);
 await assert.rejects(f.first.read('bad id'),e=>e.code==='invalid_request');
 await assert.rejects(f.first.remove({sessionId:'fixture-1',expectedRevision:0,workspaceKey:b}),e=>e.code==='invalid_request');
 f.denyAt(1);const before=f.calls.length;await assert.rejects(f.first.list(),forbidden);assert.equal(f.calls.length,before);
 f.denyAt(8);await assert.rejects(f.first.create(sel),forbidden);assert.equal(f.state.a.size,0);
 f.denyAt(Infinity);f.unregister();await assert.rejects(f.first.list(),forbidden);
});
