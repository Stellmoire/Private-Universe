import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// A bounded static guard for literal localization call sites. It does not claim
// that dynamic labels or authored content are exhaustively translated.
test('explicit localized Russian copy has an English dictionary entry',()=>{
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  const dictionaries=[...source.matchAll(/const (\w+English)=(\{[^\n]*\});/g)];
  assert.ok(dictionaries.length>=8);
  const missing=[];
  for(const [,name,json] of dictionaries){
    const labels=JSON.parse(json);
    const fn=name==='errorEnglish'?'localizedError':name.slice(0,-7)+'Label';
    const calls=new RegExp(fn+"\\('([^'\\n]*[А-Яа-яЁё][^'\\n]*)'\\)",'g');
    for(const [,copy] of source.matchAll(calls)){
      if(!Object.hasOwn(labels,copy)||typeof labels[copy]!=='string'||!labels[copy].trim())missing.push(fn+': '+copy);
    }
  }
  assert.deepEqual([...new Set(missing)],[]);
});

test('static viewer zoom labels localize visible copy as well as accessible names',()=>{
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const rows=JSON.parse(source.match(/const staticLocaleLabels=(\[.*?\]);/)[1]);
  for(const [id,aria,ru,en] of [['zoomOut','Уменьшить','Мельче','Zoom out'],['zoomIn','Увеличить','Крупнее','Zoom in']]){
    assert.ok(html.includes('id="'+id+'" aria-label="'+aria+'"'));
    assert.ok(html.includes('<span class="viewer-tool-label">'+ru+'</span>'));
    assert.deepEqual(rows.filter(([selector,attribute])=>selector==='#'+id+' .viewer-tool-label'&&attribute==='text'),
      [['#'+id+' .viewer-tool-label','text',ru,en]]);
  }
});
