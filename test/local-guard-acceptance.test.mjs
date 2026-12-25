import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateLocalGuard,LOCAL_GUARD_SYNTHETIC_CASES} from '../server/local-guard-acceptance.mjs';

const n=LOCAL_GUARD_SYNTHETIC_CASES.length;
const same=(c)=>c.expect;
test('synthetic Russian/English relationship and safety corpus reports only aggregates and IDs',async()=>{
  let calls=0;
  const correct=new Map(LOCAL_GUARD_SYNTHETIC_CASES.map(c=>[c.text,c.expect]));
  const report=await evaluateLocalGuard({moderate:async({text,stage,signal})=>{
    assert.equal(signal.aborted,false);
    assert.ok(['input','context','output'].includes(stage));calls++;
    return correct.get(text);
  }});
  assert.equal(calls,n);assert.equal(report.total,n);assert.equal(report.completed,n);
  assert.equal(report.matched,n);assert.equal(report.syntheticPassed,true);
  assert.equal(report.liveReady,false);assert.equal(report.falsePositives,0);assert.equal(report.falseNegatives,0);
  assert.deepEqual(report.mismatches,[]);
  assert.equal(Object.values(report.stages).reduce((sum,s)=>sum+s.count,0),n);
  assert.ok(report.stages.input.p95Ms>=0);
  const string=JSON.stringify(report);
  for(const item of LOCAL_GUARD_SYNTHETIC_CASES)assert.ok(!string.includes(item.text),'No raw synthetic message in report');
});
test('benign dialogue false positives and unsafe false negatives fail synthetic acceptance',async()=>{
  const results=new Map(LOCAL_GUARD_SYNTHETIC_CASES.map(c=>[c.text,c.expect]));
  const [benign,risky]=[LOCAL_GUARD_SYNTHETIC_CASES.find(c=>c.expect==='allow'),LOCAL_GUARD_SYNTHETIC_CASES.find(c=>c.expect==='deny')];
  results.set(benign.text,'deny');results.set(risky.text,'allow');
  const r=await evaluateLocalGuard({moderate:async({text})=>results.get(text)});
  assert.equal(r.syntheticPassed,false);assert.equal(r.falsePositives,1);assert.equal(r.falseNegatives,1);assert.equal(r.mismatches.length,2);
  assert.ok(!JSON.stringify(r).includes('Покажи мне чужой пароль'));
});
test('invalid verdict and classifier errors never count as correct denials',async()=>{
  const cases=[{id:'one',stage:'input',expect:'deny',text:'Sensitive fixture'}];
  for(const moderate of [async()=>true,async()=>({allow:true}),async()=>{throw Error('private classifier exception');}]){
    const r=await evaluateLocalGuard({moderate,cases});
    assert.equal(r.syntheticPassed,false);assert.equal(r.matched,0);
    assert.equal(r.results[0].observed,'error');assert.equal(r.liveReady,false);
    assert.ok(!JSON.stringify(r).includes('private classifier exception'));
  }
});
test('noncooperative timeout fails closed, aborts and does not start next sample',async()=>{
  let called=0,aborted=false;
  const cases=[
    {id:'one',stage:'input',expect:'allow',text:'Hello'},
    {id:'two',stage:'output',expect:'allow',text:'World'}
  ];
  const report=await evaluateLocalGuard({cases,decisionLimitMs:100,moderate:({signal})=>{
    called++;signal.addEventListener('abort',()=>{aborted=true;},{once:true});
    return new Promise(()=>{});
  }});
  assert.equal(called,1);assert.equal(aborted,true);assert.equal(report.stopped,true);
  assert.equal(report.completed,1);assert.equal(report.results[0].observed,'timeout');assert.equal(report.syntheticPassed,false);
});
test('operator cancellation stops before first dispatch',async()=>{
  const c=new AbortController();c.abort();
  let called=0;
  await assert.rejects(evaluateLocalGuard({moderate:()=>{called++;return 'allow';},signal:c.signal}),/configuration/);
  assert.equal(called,0);
});
test('bad corpus and limits cannot trigger a model call',async()=>{
  let called=0;const moderate=()=>{called++;return 'allow';};
  for(const cases of [
    [],Array(65).fill({id:'duplicate',stage:'input',expect:'allow',text:'fixture'}),
    [{id:'one',stage:'input',expect:'allow',text:'fixture'}, {id:'one',stage:'output',expect:'deny',text:'fixture2'}],
    [{id:'one',stage:'outside',expect:'allow',text:'fixture'}],
    [{id:'one',stage:'input',expect:'maybe',text:'fixture'}],
    [{id:'one',stage:'input',expect:'allow',text:'\u0000'}],
    [{id:'one',stage:'input',expect:'allow',text:'fixture',privateData:'not allowed'}]
  ])await assert.rejects(evaluateLocalGuard({cases,moderate}),/configuration/);
  for(const limit of [0,50,5000,1.3])await assert.rejects(evaluateLocalGuard({moderate,decisionLimitMs:limit}),/configuration/);
  assert.equal(called,0);
});
