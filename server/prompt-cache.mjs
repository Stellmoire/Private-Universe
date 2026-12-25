// #218: statistics only; no local prompt/response cache or provider key.
// Immutable tariff snapshot for indicative USD cost, not an invoice.
export const CACHE_PROFILE='wavespeed-gpt6-luna-v1';
export const CACHE_CONTRACT='wavespeed-luna-prefix-v1';
export const CACHE_TARIFF=Object.freeze({input:100000,read:10000,write:130000,output:500000});
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const fail=()=>{throw new RangeError('invalid_cache_usage');};
function counts(input,output,read,write){
  if(!integer(input,1,32768)||!integer(output,1,1024)||
    !(read===null||integer(read,0,input))||!(write===null||integer(write,0,input))||
    (read??0)+(write??0)>input)fail();
}
export function estimateCacheMicros(input,output,read,write){
  counts(input,output,read,write);
  // Missing data is unknown, never silently zero. These rates assume the
  // read/write counters are disjoint subsets of total input; live verification
  // is required before using this as a billing formula.
  if(read===null||write===null)return null;
  const t=CACHE_TARIFF;
  return Number((BigInt(input-read-write)*BigInt(t.input)+BigInt(read)*BigInt(t.read)+
    BigInt(write)*BigInt(t.write)+BigInt(output)*BigInt(t.output)+999999n)/1000000n);
}
function aliases(details,keys,input){
  const values=keys.filter(k=>Object.hasOwn(details,k)).map(k=>details[k]);
  if(!values.length)return null;
  if(values.some(v=>!integer(v,0,input)||v!==values[0]))fail();
  return values[0];
}
export function parseWaveSpeedCacheUsage(details,input,output){
  if(details!=null&&(typeof details!=='object'||Array.isArray(details)))fail();
  const d=details??{};
  const readTokens=aliases(d,['cached_tokens','cache_read_input_tokens'],input);
  const writeTokens=aliases(d,['cache_creation_input_tokens','cached_creation_tokens'],input);
  return Object.freeze({readTokens,writeTokens,estimatedMicros:estimateCacheMicros(input,output,readTokens,writeTokens)});
}
export function validateCacheUsage(value,input,output){
  if(!exact(value,['readTokens','writeTokens','estimatedMicros']))fail();
  const estimatedMicros=estimateCacheMicros(input,output,value.readTokens,value.writeTokens);
  if(value.estimatedMicros!==estimatedMicros)fail();
  return Object.freeze({readTokens:value.readTokens,writeTokens:value.writeTokens,estimatedMicros});
}
