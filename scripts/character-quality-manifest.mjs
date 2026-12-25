// Offline, reproducible public fixture exporter. No network or provider runner.
import {qualityCases,QUALITY_WEIGHTS} from '../test/fixtures/character-quality-cases.mjs';
const cases=qualityCases();
if(process.argv.length>3||process.argv[2]!==undefined&&process.argv[2]!=='--include-context')throw Error('Usage: node scripts/character-quality-manifest.mjs [--include-context]');
const include=process.argv[2]==='--include-context';
console.log(JSON.stringify({schemaVersion:1,syntheticOnly:true,weights:QUALITY_WEIGHTS,cases:cases.map(({messages,...metadata})=>include?{...metadata,messages}:metadata)},null,2));
