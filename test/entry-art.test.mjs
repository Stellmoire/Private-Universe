import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadEntryArt} from '../server/entry-art.mjs';

test('Missing, incomplete and unrecognised entry art cannot enable the bundle',t=>{
  const dir=mkdtempSync(join(tmpdir(),'entry-art-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const location=pathToFileURL(dir+'/');
  assert.equal(loadEntryArt(location),null);
  for(const file of ['ink-mobile.mp4','ink-mobile.webp','ink.mp4','ink.webp']){
    writeFileSync(join(dir,file),'not approved artwork');
    assert.equal(loadEntryArt(location),null);
  }
});
