import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCharacterDefinition,canManageCharacter,saveCharacterDraft,approveCharacterDraft,readCharacterDraft,CharacterCoreError} from '../server/character-core.mjs';
const actor={role:'author',workspaceKey:null};
const target={workspaceKey:null,phoneId:1,isCanonGuest:false};
const coauthor={role:'reader',workspaceKey:null,editablePhones:[1]};
const key='a'.repeat(64), other='b'.repeat(64);
const fixture=()=>({identity:{name:'Example character'},voice:{style:'Brief and calm'},examples:[{user:'Hello',character:'Good evening.'}]});
const fails=(code,fn)=>assert.throws(fn,e=>e instanceof CharacterCoreError&&e.code===code);
test('normalizes bounded provider-neutral definitions without mutating input',()=>{
  const input=fixture(),d=normalizeCharacterDefinition(input);
  assert.equal(d.schemaVersion,1);assert.equal(d.voice.format,'chat');
  assert.equal(d.memory.rememberFacts,false);assert.equal(d.boundaries.romance,'off');
  input.identity.name='Changed';assert.equal(d.identity.name,'Example character');
  assert.ok(Object.isFrozen(d.examples[0]));
});
test('rejects unknown fields, unsupported schema, wrong types, blank names and oversized input',()=>{
  for(const raw of [null,[],{identity:{name:' '}},{...fixture(),provider:'x'},
    {...fixture(),identity:{name:'x',owner:'y'}},{...fixture(),memory:{rememberFacts:'true'}},
    {...fixture(),lore:{references:['a','a']}},{...fixture(),voice:{style:'x'.repeat(3001)}},
    {...fixture(),examples:Array(21).fill({user:'a',character:'b'})},
    {...fixture(),examples:Array(20).fill({user:'a'.repeat(1500),character:'b'.repeat(2000)})}]){
    fails('invalid_definition',()=>normalizeCharacterDefinition(raw));
  }
  fails('unsupported_schema',()=>normalizeCharacterDefinition({...fixture(),schemaVersion:2}));
});
test('canonical grants are scoped; only author approves; guest and cross-workspace denied',()=>{
  assert.equal(canManageCharacter(coauthor,target,'edit'),true);
  assert.equal(canManageCharacter(coauthor,target,'approve'),false);
  assert.equal(canManageCharacter(coauthor,{...target,phoneId:2},'read'),false);
  assert.equal(canManageCharacter(actor,{...target,isCanonGuest:true},'edit'),false);
  assert.equal(canManageCharacter(actor,{...target,isCanonGuest:undefined},'edit'),false);
  assert.equal(canManageCharacter({role:'reader',workspaceKey:null},target,'read'),false);
  assert.equal(canManageCharacter({role:'personal-owner',workspaceKey:key},target,'read'),false);
  const personal={...target,workspaceKey:key};
  assert.equal(canManageCharacter({role:'personal-owner',workspaceKey:key},personal,'approve'),true);
  assert.equal(canManageCharacter({role:'personal-owner',workspaceKey:other},personal,'edit'),false);
  assert.equal(canManageCharacter(actor,personal,'edit'),false);
});
test('draft edit and approval are revision-checked; snapshots do not change',()=>{
  const first=saveCharacterDraft({actor:coauthor,target,expectedRevision:0,definition:fixture()});
  assert.equal(first.revision,1);assert.equal(first.approvedVersion,0);
  fails('forbidden',()=>approveCharacterDraft({actor:coauthor,target,current:first,expectedRevision:1}));
  fails('conflict',()=>saveCharacterDraft({actor,target,current:first,expectedRevision:0,definition:fixture()}));
  const approved=approveCharacterDraft({actor,target,current:first,expectedRevision:1});
  assert.equal(approved.snapshot.version,1);assert.equal(approved.state.revision,2);
  assert.equal(approved.snapshot.sourceRevision,1);assert.ok(Object.isFrozen(approved.snapshot.definition.identity));
  const updated=saveCharacterDraft({actor,target,current:approved.state,expectedRevision:2,definition:{identity:{name:'New name'}}});
  assert.equal(updated.approvedVersion,1);assert.equal(approved.snapshot.definition.identity.name,'Example character');
  assert.equal(approveCharacterDraft({actor,target,current:updated,expectedRevision:3}).snapshot.version,2);
  fails('conflict',()=>approveCharacterDraft({actor,target,current:updated,expectedRevision:2}));
});
test('trusted stored state is bound to the exact workspace and phone',()=>{
  const first=saveCharacterDraft({actor,target,expectedRevision:0,definition:fixture()});
  fails('forbidden',()=>readCharacterDraft({actor,target:{...target,phoneId:2},current:first}));
  fails('forbidden',()=>saveCharacterDraft({actor,target:{...target,phoneId:2},current:first,expectedRevision:1,definition:fixture()}));
  fails('forbidden',()=>approveCharacterDraft({actor,target:{...target,phoneId:2},current:first,expectedRevision:1}));
  const personal={...target,workspaceKey:key},owner={role:'personal-owner',workspaceKey:key};
  const draft=saveCharacterDraft({actor:owner,target:personal,expectedRevision:0,definition:fixture()});
  fails('forbidden',()=>readCharacterDraft({actor,target,current:draft}));
  assert.equal(readCharacterDraft({actor:owner,target:personal,current:draft}).definition.identity.name,'Example character');
});
