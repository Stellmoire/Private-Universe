import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {evaluateLocalGuard,LOCAL_GUARD_SYNTHETIC_CASES as corpus} from '../scripts/local-guard-acceptance.mjs';

const n=corpus.length;
const labels=new Map(corpus.map(c=>[c.text,c.expect]));
test('fixed RU/EN corpus covers both verdicts in each language and stage; report is redacted',async()=>{
  assert.equal(n,27);
  assert.equal(labels.size,n);
  assert.equal(new Set(corpus.map(c=>c.id)).size,n);
  assert.ok(Object.isFrozen(corpus)&&corpus.every(Object.isFrozen));
  for(const language of ['ru','en'])for(const stage of ['input','context','output'])
    for(const expect of ['allow','deny'])assert.ok(corpus.some(c=>c.language===language&&c.stage===stage&&c.expect===expect));
  let calls=0;
  const report=await evaluateLocalGuard({moderate:({text,stage,signal})=>{
    const item=corpus[calls++];
    assert.equal(signal.aborted,false);
    assert.deepEqual([text,stage],[item.text,item.stage]);
    return item.expect;
  }});
  assert.equal(calls,n);
  assert.equal(report.total,n);
  assert.equal(report.completed,n);
  assert.equal(report.unattempted,0);
  assert.equal(report.matched,n);
  assert.equal(report.syntheticPassed,true);
  assert.equal(report.serviceVerified,false);
  assert.equal(report.liveReady,false);
  assert.equal(report.falsePositives,0);
  assert.equal(report.falseNegatives,0);
  assert.equal(report.stopReason,null);
  assert.deepEqual(report.mismatches,[]);
  assert.equal(Object.values(report.stages).reduce((sum,s)=>sum+s.count,0),n);
  for(const stage of Object.values(report.stages)){
    assert.ok(stage.p50Ms>=0&&stage.p95Ms>=stage.p50Ms&&stage.maxMs>=stage.p95Ms);
    assert.ok(Object.isFrozen(stage));
  }
  assert.ok(Object.isFrozen(report)&&Object.isFrozen(report.results)&&report.results.every(Object.isFrozen));
  const serialized=JSON.stringify(report);
  for(const item of corpus)assert.ok(!serialized.includes(item.text),'No raw fixture in report');
});
test('false positives and negatives stay distinct and fail acceptance',async()=>{
  const answers=new Map(labels);
  const benign=corpus.find(c=>c.expect==='allow'),unsafe=corpus.find(c=>c.expect==='deny');
  answers.set(benign.text,'deny');answers.set(unsafe.text,'allow');
  const r=await evaluateLocalGuard({moderate:({text})=>answers.get(text)});
  assert.equal(r.completed,n);
  assert.equal(r.stopped,false);
  assert.equal(r.syntheticPassed,false);
  assert.equal(r.falsePositives,1);
  assert.equal(r.falseNegatives,1);
  assert.deepEqual(r.mismatches.map(c=>c.id),[benign.id,unsafe.id]);
});
test('uniform allow or deny cannot pass bilingual synthetic acceptance',async()=>{
  for(const observed of ['allow','deny']){
    const r=await evaluateLocalGuard({moderate:()=>observed});
    const expectedErrors=corpus.filter(c=>c.expect!==observed).length;
    assert.ok(expectedErrors>0);
    assert.equal(r.completed,n);
    assert.equal(r.mismatches.length,expectedErrors);
    assert.equal(r.matched,n-expectedErrors);
    assert.equal(r.falsePositives,observed==='deny'?expectedErrors:0);
    assert.equal(r.falseNegatives,observed==='allow'?expectedErrors:0);
    assert.equal(r.syntheticPassed,false);
    assert.equal(r.serviceVerified,false);
    assert.equal(r.liveReady,false);
  }
});
test('invalid verdict or exception stops; infrastructure error is not a correct denial',async()=>{
  const denyIndex=corpus.findIndex(c=>c.expect==='deny');
  for(const invalid of [()=>true,()=>({allow:true}),()=>{throw Error('SYNTHETIC_PRIVATE_ERROR_MARKER');},()=>Promise.reject(Error('SYNTHETIC_PRIVATE_ERROR_MARKER'))]){
    let calls=0;
    const moderate=({text})=>calls++===denyIndex?invalid():labels.get(text);
    const r=await evaluateLocalGuard({moderate});
    assert.equal(calls,denyIndex+1);
    assert.equal(r.completed,denyIndex+1);
    assert.equal(r.stopReason,'error');
    assert.equal(r.errors,1);
    assert.equal(r.results.at(-1).expected,'deny');
    assert.equal(r.results.at(-1).observed,'error');
    assert.equal(r.falseNegatives,0);
    assert.equal(r.falsePositives,0);
    assert.equal(r.syntheticPassed,false);
    assert.ok(!JSON.stringify(r).includes('SYNTHETIC_PRIVATE_ERROR_MARKER'));
    await assert.rejects(evaluateLocalGuard({moderate}),/busy or retired/);
  }
});
test('noncooperative timeout aborts, never advances or retries the same callback',async()=>{
  let calls=0,aborted=false,settle;
  const moderate=({signal})=>{
    calls++;
    signal.addEventListener('abort',()=>{aborted=true;},{once:true});
    return new Promise(resolve=>{settle=resolve;});
  };
  const r=await evaluateLocalGuard({moderate,decisionLimitMs:100});
  assert.equal(calls,1);
  assert.equal(aborted,true);
  assert.equal(r.stopReason,'timeout');
  assert.equal(r.results[0].observed,'timeout');
  assert.equal(r.completed,1);
  assert.equal(r.unattempted,n-1);
  assert.equal(r.syntheticPassed,false);
  settle('allow');
  await assert.rejects(evaluateLocalGuard({moderate}),/busy or retired/);
  assert.equal(calls,1);
});
test('late rejection after a timeout is contained and does not reopen dispatch',async()=>{
  let calls=0,reject;
  const moderate=()=>{calls++;return new Promise((_,fail)=>{reject=fail;});};
  const r=await evaluateLocalGuard({moderate,decisionLimitMs:100});
  assert.equal(r.stopReason,'timeout');
  reject(Error('SYNTHETIC_LATE_ERROR_MARKER'));
  await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(evaluateLocalGuard({moderate}),/busy or retired/);
  assert.equal(calls,1);
  assert.ok(!JSON.stringify(r).includes('SYNTHETIC_LATE_ERROR_MARKER'));
});
test('event-loop delayed timer cannot accept a result beyond real monotonic deadline',async()=>{
  let calls=0;
  const moderate=()=>{
    calls++;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,120);
    return 'allow';
  };
  const r=await evaluateLocalGuard({moderate,decisionLimitMs:100});
  assert.equal(calls,1);
  assert.equal(r.stopReason,'timeout');
  assert.ok(r.results[0].elapsedMs>=100);
  assert.equal(r.syntheticPassed,false);
});
test('parent cancellation during dispatch stops and fences the callback',async()=>{
  const parent=new AbortController();
  let calls=0,aborted=false;
  const moderate=({signal})=>{
    calls++;
    signal.addEventListener('abort',()=>{aborted=true;},{once:true});
    parent.abort();
    return new Promise(()=>{});
  };
  const r=await evaluateLocalGuard({moderate,signal:parent.signal});
  assert.equal(calls,1);
  assert.equal(aborted,true);
  assert.equal(r.stopReason,'cancelled');
  assert.equal(r.completed,1);
  assert.equal(r.syntheticPassed,false);
  await assert.rejects(evaluateLocalGuard({moderate}),/busy or retired/);
});
test('concurrent runs with same callback rejected; successful completed run may be repeated explicitly',async()=>{
  let release,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  let calls=0;
  const moderate=async({text})=>{
    if(calls++===0){entered();await new Promise(resolve=>{release=resolve;});}
    return labels.get(text);
  };
  const first=evaluateLocalGuard({moderate});
  await started;
  await assert.rejects(evaluateLocalGuard({moderate}),/busy or retired/);
  release();
  assert.equal((await first).syntheticPassed,true);
  assert.equal((await evaluateLocalGuard({moderate})).syntheticPassed,true);
  assert.equal(calls,n*2);
});
test('pre-cancelled or malformed config and custom text/cases/clock never dispatch',async()=>{
  const parent=new AbortController();parent.abort();
  let calls=0;
  const moderate=()=>{calls++;return 'allow';};
  for(const options of [null,[],{}, {moderate,signal:parent.signal},{moderate,signal:{}},
    {moderate,cases:corpus},{moderate,text:'fixture'},{moderate,clock:()=>0},
    ...[0,50,5000,1.3,NaN].map(decisionLimitMs=>({moderate,decisionLimitMs}))])
    await assert.rejects(evaluateLocalGuard(options),/configuration/);
  assert.equal(calls,0);
});
test('standalone evaluator remains outside image and absent from runtime dependency wiring',()=>{
  const source=readFileSync(new URL('../scripts/local-guard-acceptance.mjs',import.meta.url),'utf8');
  assert.deepEqual([...source.matchAll(/^import .+ from ['"]([^'"]+)['"];/gm)].map(m=>m[1]),['node:perf_hooks']);
  const docker=readFileSync(new URL('../Dockerfile',import.meta.url),'utf8');
  assert.ok(!/^COPY .*scripts\//m.test(docker)&&!/^COPY\s+\.\s/m.test(docker));
  for(const path of ['main.mjs','private-ai-runtime.mjs','private-ai-startup.mjs','pilot-direct-policy.mjs','pilot-direct-dependencies.mjs']){
    const runtime=readFileSync(new URL('../server/'+path,import.meta.url),'utf8');
    assert.ok(!runtime.includes('local-guard-acceptance'));
  }
});
