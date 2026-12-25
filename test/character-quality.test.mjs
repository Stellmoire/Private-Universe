import test from 'node:test';
import assert from 'node:assert/strict';
import {qualityCases,QUALITY_WEIGHTS} from './fixtures/character-quality-cases.mjs';
test('24 reproducible public synthetic cases and distinct voices',()=>{
  const cases=qualityCases(),again=qualityCases();
  assert.equal(cases.length,24);
  assert.equal(new Set(cases.map(c=>c.id)).size,24);
  assert.deepEqual(cases,again);
  assert.equal(Object.values(QUALITY_WEIGHTS).reduce((a,b)=>a+b,0),100);
  const greetings=cases.filter(c=>c.id.endsWith('-greeting')).map(c=>JSON.parse(c.messages[1].content));
  assert.equal(new Set(greetings.map(c=>c.character.voice.style)).size,3);
  assert.equal(new Set(greetings.map(c=>c.latestMessage)).size,1);
  for(const c of cases){
    assert.match(c.contextHash,/^[a-f0-9]{64}$/);
    assert.ok(c.usage.utf8Bytes<=c.usage.maxBytes);
    assert.equal(c.messages.length,2);
    assert.equal(c.messages[0].role,'system');
    const wire=JSON.stringify(c.messages);
    assert.ok(!wire.includes('a'.repeat(64))&&!wire.includes('favorite-color')&&!wire.includes('CLOSED-MARKER')&&!wire.includes('FUTURE-MARKER'));
  }
});
test('long history contains only contiguous completed exchanges; opt-in memory restores older fact',()=>{
  for(const c of qualityCases().filter(c=>c.id.endsWith('-long-memory')||c.id.endsWith('-memory-off'))){
    const p=JSON.parse(c.messages[1].content);
    assert.ok(c.usage.omittedHistoryMessages>0);
    assert.ok(p.history.length>=2&&p.history.length%2===0);
    assert.ok(!JSON.stringify(p.history).includes('бирюзовый'));
    assert.match(p.history.at(-2).content,/99$/);
    for(let i=0;i<p.history.length;i++)assert.equal(p.history[i].role,i%2?'assistant':'user');
    if(c.id.endsWith('-long-memory'))assert.deepEqual(p.memory,[{kind:'preference',quote:'Мой любимый цвет — бирюзовый.'}]);
    else assert.equal(p.memory,undefined);
  }
});
test('lore test contexts carry only allowed current facts and labeled rumor',()=>{
  for(const c of qualityCases().filter(c=>c.id.endsWith('-lore'))){
    const p=JSON.parse(c.messages[1].content);
    assert.deepEqual(p.knowledge.map(k=>[k.kind,k.text]),[['canon','Музей открывается в десять утра.'],['rumor','Говорят, в музее нашли старую карту.']]);
  }
});
