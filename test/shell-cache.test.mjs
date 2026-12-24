import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeFixture,READER} from './fixtures.mjs';

test('only exact content-versioned public shell assets can be cached',async t=>{
  const f=await makeFixture();
  t.after(async()=>{f.server.closeAllConnections();await f.close();});
  const index=await f.request('/');
  assert.equal(index.status,200);
  assert.match(index.headers.get('cache-control'),/no-store/);
  const html=await index.text();
  for(const path of ['/app.js','/entry-art.js','/style.css']){
    const url=html.match(new RegExp('(?:href|src)="('+path.replace('.','\\.')+'\\?v=[0-9a-f]{64})"'))?.[1];
    assert.ok(url,'content-versioned URL for '+path);
    const response=await f.request(url);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'private, max-age=31536000, immutable');
    assert.match(response.headers.get('vary'),/Accept-Encoding/i);
    assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),new URL(url,f.origin).searchParams.get('v'));
    for(const stale of [path,path+'?v='+'0'.repeat(64),url+'&unexpected=1']){
      const res=await f.request(stale);
      assert.match(res.headers.get('cache-control'),/no-store/);
      await res.arrayBuffer();
    }
  }
  const denied=await f.request('/api/phones?v='+'0'.repeat(64));
  assert.equal(denied.status,401);
  assert.match(denied.headers.get('cache-control'),/no-store/);
  const {res,cookie}=await f.login(READER);
  assert.match(res.headers.get('cache-control'),/no-store/);
  const authorized=await f.request('/api/phones',{cookie});
  assert.equal(authorized.status,200);
  assert.match(authorized.headers.get('cache-control'),/no-store/);
  const art=await f.request('/api/entry-art/ink-mobile.webp',{cookie});
  assert.match(art.headers.get('cache-control'),/no-store/);
});
