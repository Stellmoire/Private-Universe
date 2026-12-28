import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';

test('browser shards cover every E2E file exactly once',()=>{
  const scripts=JSON.parse(readFileSync(new URL('../package.json',import.meta.url))).scripts;
  assert.equal(scripts['test:browser'],'npm run test:browser:core && npm run test:browser:extended');
  const core=scripts['test:browser:core'];
  const extended=scripts['test:browser:extended'];
  assert.equal(typeof core,'string');
  assert.equal(typeof extended,'string');
  assert.match(core,/^node --test /);
  assert.match(extended,/^node --test /);
  const files=(core+' '+extended).match(/test\/[\w-]+\.e2e\.mjs/g)??[];
  assert.deepEqual(files.sort(),readdirSync(new URL('./',import.meta.url)).filter(f=>f.endsWith('.e2e.mjs')).map(f=>'test/'+f).sort());
  // Keep the entire responsive invocation, including the Chromium-only
  // filter, on the shorter lane. Do not let the filter affect other files.
  const responsive=' && node --test --test-name-pattern=Cross-device.*chromium test/responsive.e2e.mjs';
  assert.ok(core.endsWith(responsive));
  assert.equal(core.slice(0,-responsive.length).includes('--test-name-pattern'),false);
  assert.equal(extended.includes('responsive.e2e.mjs'),false);
  assert.equal(extended.includes('--test-name-pattern'),false);
});
