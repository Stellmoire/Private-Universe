// Advisory classification only. Operator must independently bind these facts
// to the actual exact reviewed diff and image. No production actions here.
const DOC_OR_TEST=/^(?:docs\/|test\/)[A-Za-z0-9._/-]+$/u;
const PRESENTATION=new Set(['public/style.css','public/index.html','public/app.js','public/entry-art.js']);
const COMPATIBLE=new Set([...PRESENTATION,'server/app.mjs']);
const STABLE=['schema','storage','identity','authorizationBoundary','runtimeConfiguration','dependencies','destructiveOperations','rollbackDataCompatibility'];

export function classifyRelease({changedPaths,review}={}){
  if(!Array.isArray(changedPaths)||!changedPaths.length||new Set(changedPaths).size!==changedPaths.length||
    changedPaths.some(p=>typeof p!=='string'||p.split('/').some(s=>!s||s==='.'||s==='..')||!/^[-A-Za-z0-9._/]+$/u.test(p)))return 'high';
  if(review?.exactDiffReviewed!==true||STABLE.some(k=>review[k]!=='unchanged'))return 'high';
  const runtime=changedPaths.filter(p=>!DOC_OR_TEST.test(p));
  if(!runtime.length)return 'none';
  if(runtime.every(p=>PRESENTATION.has(p))&&review.presentationOnly===true)return 'low';
  if(runtime.every(p=>COMPATIBLE.has(p))&&review.compatibleServerBehavior===true)return 'medium';
  return 'high';
}

export function recoveryGate({risk,recovery,nowSeconds}={}){
  if(!['none','low','medium','high'].includes(risk)||!Number.isSafeInteger(nowSeconds))return 'hold';
  if(risk==='none')return 'no-runtime-release';
  const r=recovery?.independent;
  const goodDigest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v);
  // Inputs are operator-verified evidence, never self-assertions from a PR.
  if(r?.verified!==true||!Number.isSafeInteger(r.capturedAt)||!Number.isSafeInteger(r.verifiedAt)||
    r.capturedAt>r.verifiedAt||r.verifiedAt>nowSeconds||nowSeconds-r.capturedAt>86400||
    !['archive','tree','relay'].every(k=>goodDigest(r[k])))return 'hold';
  if(risk==='low')return 'ready-for-operator';
  const f=recovery?.fresh;
  if(f?.verified!==true||f.encrypted!==true||f.capturedUnderExclusiveLock!==true||
    !Number.isSafeInteger(f.capturedAt)||f.capturedAt<r.capturedAt||f.capturedAt>nowSeconds||
    nowSeconds-f.capturedAt>1800||!['archive','tree','relay'].every(k=>goodDigest(f[k])))return 'hold';
  if(risk==='medium')return f.offsiteQueued===true?'ready-for-operator':'hold';
  return f.tree===r.tree&&f.relay===r.relay?'ready-for-operator':'hold';
}
