import {editorialStructure} from './dossier-editorial.mjs';
// Canonical source and translation are independently stored. No model invocation.
import {createHash} from 'node:crypto';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sourceFieldHashes=fields=>Object.fromEntries(Object.keys(fields).sort().map(key=>[key,hash(fields[key])]));
export const sourceRevision=row=>row?hash([row.effective_date||'',Boolean(row.published),sourceFieldHashes(JSON.parse(row.fields))]):null;
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const orderedKeys=fields=>Object.keys(fields).sort();
const citationIds=value=>[...value.matchAll(/\[\^([1-9]\d?)\]/g)].map(m=>m[1]).sort();
const sourceBindings=value=>value.split(/\r?\n/).filter(s=>s.trim()).map(line=>{const [id,,url]=line.split('|').map(s=>s.trim());return [id,url];}).sort((a,b)=>a[0].localeCompare(b[0]));
export function translationMatches(source,translated){
  if(!equal(orderedKeys(source),orderedKeys(translated)))return false;
  for(const key of ['biography','family','relationships'])if(!equal(editorialStructure(source,key),editorialStructure(translated,key)))return false;
  for(const key of orderedKeys(source)){
    if(key.endsWith('Provenance')&&source[key]!==translated[key])return false;
    if(key==='sources'){
      if(!equal(sourceBindings(source[key]),sourceBindings(translated[key])))return false;
    }else if(key==='relationshipLinks'){
      try{
        const ids=fields=>{
          const headings=fields.relationships.split(/\r?\n[ \t]*\r?\n+/).map(block=>block.split(/\r?\n/,1)[0]);
          const bindings=new Map(JSON.parse(fields.relationshipLinks));
          return headings.map(heading=>bindings.has(heading)?[true,bindings.get(heading)]:[false,null]);
        };
        if(!equal(ids(source),ids(translated)))return false;
      }catch{return false;}
    }else if(!equal(citationIds(source[key]),citationIds(translated[key])))return false;
  }
  return true;
}
export function translatedDossier(row,translation,role,locale){
  const visible=row&&(role==='author'||Number(row.published)===1);
  if(!visible)return {dossier:null,...(locale==='en'?{translationStatus:'unavailable'}:{}),...(locale==='ru'&&role==='author'?{sourceRevision:null}:{})};
  const source=JSON.parse(row.fields);
  const dossier={fields:source,published:Boolean(row.published),effectiveDate:row.effective_date||null};
  if(locale===undefined||locale===null)return {dossier};
  const meta=role==='author'?{sourceRevision:sourceRevision(row)}:{};
  const hashes=sourceFieldHashes(source);
  const previous=translation?JSON.parse(translation.source_hashes):{};
  const staleFields=[...new Set([...Object.keys(hashes),...Object.keys(previous)])].sort().filter(key=>hashes[key]!==previous[key]);
  const translated=translation?JSON.parse(translation.fields):null;
  const status=!translation?'missing':staleFields.length||!translationMatches(source,translated)?'stale':'current';
  const details=role==='author'?{staleFields}:{};
  if(locale==='ru')return {dossier,...meta,translationStatus:status,...details};
  if(status!=='current')return {dossier:null,...meta,translationStatus:status,...details};
  return {dossier:{...dossier,fields:translated},...meta,translationStatus:'current',...details};
}
