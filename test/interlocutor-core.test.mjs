import test from 'node:test';
import assert from 'node:assert/strict';
import {saveInterlocutorProfile,saveInterlocutorRelationship,setInterlocutorGrant,projectInterlocutorContext} from '../server/interlocutor-core.mjs';
import {compileCharacterContext} from '../server/context-compiler.mjs';
const workspaceKey='a'.repeat(64),actor={role:'personal-owner',workspaceKey};
const target={workspaceKey,phoneId:1,version:1,isCanonGuest:false};
const binding={workspaceKey,characterWorkspaceKey:workspaceKey,phoneId:1,version:1,sessionId:'fixture-session'};
const personaId='fixture-persona';
const definition={mode:'self',displayName:'Sample user',interests:'Piano',description:'Unshared detail',boundaries:'Avoid spoilers'};
const profile=saveInterlocutorProfile({actor,workspaceKey,personaId,expectedRevision:0,definition});
const relationship=saveInterlocutorRelationship({actor,target,profile,expectedRevision:0,definition:{relationship:'Acquaintances',sharedHistory:'Private event',characterKnows:'Met at a bookstore'}});
const makeGrant=(extra={})=>setInterlocutorGrant({actor,binding,target,profile,relationship,expectedRevision:0,enabled:true,profileFields:['displayName','boundaries'],relationshipFields:['relationship','characterKnows'],...extra});
const grant=makeGrant(),context={target,profile,relationship,grant};
const project=extra=>projectInterlocutorContext({binding,context:{...context,...extra}});
const throws=(code,fn)=>assert.throws(fn,e=>e.code===code);
test('minimal profile is optional, bounded and owner-only; persona mode cannot change',()=>{
  const minimal=saveInterlocutorProfile({actor,workspaceKey,personaId:'fictional',expectedRevision:0,definition:{mode:'fictional',displayName:'Alias'}});
  assert.equal(minimal.definition.interests,'');
  assert.equal(minimal.definition.mode,'fictional');
  assert.ok(Object.isFrozen(minimal.definition));
  for(const a of [{role:'author',workspaceKey},{role:'reader',workspaceKey},{role:'personal-owner',workspaceKey:'b'.repeat(64)}]){
    throws('forbidden',()=>saveInterlocutorProfile({actor:a,workspaceKey,personaId,expectedRevision:0,definition}));
  }
  throws('conflict',()=>saveInterlocutorProfile({actor,workspaceKey,personaId,current:profile,expectedRevision:1,definition:{...definition,mode:'fictional'}}));
  throws('invalid_definition',()=>saveInterlocutorProfile({actor,workspaceKey,personaId,expectedRevision:0,definition:{...definition,interests:'я'.repeat(501)}}));
  throws('invalid_definition',()=>saveInterlocutorProfile({actor,workspaceKey,personaId,expectedRevision:0,definition:{...definition,telegramId:'private'}}));
});
test('projection exposes only selected fields and no internal IDs',()=>{
  assert.deepEqual(project(),{mode:'self',profile:{displayName:'Sample user',boundaries:'Avoid spoilers'},
    relationship:{relationship:'Acquaintances',characterKnows:'Met at a bookstore'}});
  const result=JSON.stringify(project());
  for(const secret of ['Unshared detail','Private event','Piano',workspaceKey,personaId,binding.sessionId])assert.equal(result.includes(secret),false);
  assert.equal(project({grant:null}),null);
  throws('invalid_grant',()=>makeGrant({profileFields:['displayName','displayName']}));
});
test('private target, owner and exact session/version bindings prevent cross-character disclosure',()=>{
  throws('forbidden',()=>makeGrant({target:{...target,isCanonGuest:true}}));
  throws('forbidden',()=>makeGrant({actor:{...actor,role:'reader'}}));
  throws('binding_mismatch',()=>projectInterlocutorContext({binding:{...binding,phoneId:2},context}));
  throws('invalid_grant',()=>projectInterlocutorContext({binding:{...binding,sessionId:'another-session'},context}));
  throws('invalid_state',()=>project({relationship:{...relationship,phoneId:2}}));
  throws('invalid_state',()=>project({profile:{...profile,workspaceKey:'b'.repeat(64)}}));
  throws('binding_mismatch',()=>projectInterlocutorContext({binding:{...binding,characterWorkspaceKey:null},context}));
});
test('edits require a fresh grant; revocation never projects old data or permits persona switching',()=>{
  const updated=saveInterlocutorProfile({actor,workspaceKey,personaId,current:profile,expectedRevision:1,definition:{...definition,interests:'Chess'}});
  throws('stale_grant',()=>project({profile:updated}));
  throws('conflict',()=>saveInterlocutorProfile({actor,workspaceKey,personaId,current:profile,expectedRevision:0,definition}));
  const updatedRelationship=saveInterlocutorRelationship({actor,target,profile,current:relationship,expectedRevision:1,definition:{relationship:'Friends'}});
  throws('stale_grant',()=>project({relationship:updatedRelationship}));
  const revoked=makeGrant({current:grant,expectedRevision:1,enabled:false,profileFields:[],relationshipFields:[]});
  assert.equal(project({profile:null,relationship:null,grant:revoked}),null);
  const other=saveInterlocutorProfile({actor,workspaceKey,personaId:'another',expectedRevision:0,definition});
  throws('invalid_grant',()=>makeGrant({current:revoked,expectedRevision:2,profile:other}));
  const refreshed=makeGrant({current:grant,expectedRevision:1,profile:updated});
  assert.equal(project({grant:refreshed,profile:updated}).profile.displayName,'Sample user');
});
test('compiler opt-in preserves legacy context and includes granted profile as untrusted data',()=>{
  const snapshot={workspaceKey,phoneId:1,version:1,definition:{identity:{name:'Synthetic character'}}};
  const transcript=[{workspaceKey,sessionId:binding.sessionId,sequence:1,role:'user',content:'Hello'}];
  const options={binding,snapshot,transcript};
  const legacy=compileCharacterContext(options);
  assert.equal(legacy.compilerVersion,2);
  assert.deepEqual(compileCharacterContext({...options,interlocutorContext:{...context,grant:null}}),legacy);
  const result=compileCharacterContext({...options,interlocutorContext:context});
  const payload=JSON.parse(result.messages[1].content);
  assert.equal(result.compilerVersion,3);
  assert.deepEqual(payload.interlocutor,project());
  assert.equal(payload.latestMessage,'Hello');
  assert.match(result.messages[0].content,/not verified account identity/);
  assert.equal(result.usage.utf8Bytes,Buffer.byteLength(JSON.stringify(result.messages)));
  throws('invalid_interlocutor',()=>compileCharacterContext({...options,interlocutorContext:{...context,grant:{...grant,version:2}}}));
  const long=saveInterlocutorProfile({actor,workspaceKey,personaId,expectedRevision:0,definition:{mode:'self',displayName:'Alias',description:'x'.repeat(1500),interests:'x'.repeat(1000),communication:'x'.repeat(1000),boundaries:'x'.repeat(1500)}});
  const longGrant=makeGrant({profile:long,profileFields:['description','interests','communication','boundaries'],relationshipFields:[]});
  throws('core_exceeds_budget',()=>compileCharacterContext({...options,maxBytes:4096,interlocutorContext:{target,profile:long,relationship:null,grant:longGrant}}));
});
