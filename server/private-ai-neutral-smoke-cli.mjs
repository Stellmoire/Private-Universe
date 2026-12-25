// One explicit authorized smoke request, no HTTP service or automatic retry.
import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {isAbsolute} from 'node:path';
import {selectRuntimeBackend,openPostgresRuntime} from './postgres-runtime.mjs';
import {openPrivateAIForServer} from './private-ai-startup.mjs';
import {createNeutralSmoke,runNeutralSmoke,NEUTRAL_SMOKE_DEFINITION,NEUTRAL_SMOKE_DEFINITION_SHA256} from './private-ai-neutral-smoke.mjs';
let store=null;
try{
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--fixture'){
    // Public neutral definition only; no private config read.
    console.log(JSON.stringify({definition:NEUTRAL_SMOKE_DEFINITION,definitionSha256:NEUTRAL_SMOKE_DEFINITION_SHA256}));
  }else{
    if(args.length!==1||!['cold','warm'].includes(args[0])||
      process.env.VELOUR_NEUTRAL_SMOKE_CONFIRM!=='operator-approved-single-paid-smoke'||
      process.env.VELOUR_AI_MODE!=='pilot'||process.env.VELOUR_STUDIO_MODE!=='personal'||
      selectRuntimeBackend(process.env)!=='postgresql'||!isAbsolute(process.env.DATA_DIR??''))throw Error('Explicit neutral smoke approval required');
    const dataDir=realpathSync(process.env.DATA_DIR),sourceRoot=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
    if(dataDir===sourceRoot)throw Error('Dedicated data root required');
    const smoke=createNeutralSmoke(args[0]);
    store=await openPostgresRuntime({dataDir});
    const runtime=await openPrivateAIForServer({backend:'postgresql',studioMode:'personal',store,author:process.env.AUTHOR_ID,sourceRoot,dataDir,dependencies:smoke.dependencies});
    const result=await runNeutralSmoke({runtime,smoke});
    console.log(JSON.stringify({case:args[0],...result}));
    if(!result.markerMatched)process.exitCode=1;
  }
}catch{
  // No raw provider error, request ID, key, fingerprint or prompt output.
  console.error('Neutral smoke failed closed; check private approval and durable accounting before any subsequent request.');
  process.exitCode=1;
}finally{if(store)await store.close();}
