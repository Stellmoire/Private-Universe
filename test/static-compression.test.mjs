import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture} from './fixtures.mjs';

test('compress only the public shell and respect gzip opt-out',async t=>{
  const f=await makeFixture();
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const get=(path,encoding)=>f.request(path,{headers:{'Accept-Encoding':encoding}});
  for(const path of ['/','/app.js','/entry-art.js','/style.css']){
    const plain=await get(path,'gzip;q=0, identity');
    const compressed=await get(path,'br, gzip');
    assert.equal(plain.headers.get('content-encoding'),null);
    assert.equal(compressed.headers.get('content-encoding'),'gzip');
    assert.equal(compressed.headers.get('vary'),'Accept-Encoding');
    assert.ok(Number(compressed.headers.get('content-length'))<Number(plain.headers.get('content-length')));
    assert.equal(await compressed.text(),await plain.text());
  }
  const denied=await get('/api/entry-art/ink.webp','gzip');
  assert.equal(denied.status,401);
  assert.equal(denied.headers.get('content-encoding'),null);
});
