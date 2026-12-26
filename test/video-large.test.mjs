import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {MAX_VIDEO_BYTES} from '../server/media-limits.mjs';
import {inspectVideo} from '../server/video.mjs';

const MiB=1024*1024;
function largeMp4(t){
  const dir=mkdtempSync(join(tmpdir(),'pu-large-video-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const video=join(dir,'short.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i',
    'color=c=black:s=64x96:r=10','-t','1','-c:v','libx264','-pix_fmt','yuv420p',
    '-movflags','+faststart','-threads','1',video],{timeout:15000});
  const base=readFileSync(video);
  // A syntactically valid MP4 'free' box extends an otherwise tiny, genuine
  // H.264 test video beyond the cloud 20 MiB readback cap. It contains no real
  // media and does not add more frames or exceed one second of content.
  const pad=Buffer.alloc(22*MiB);
  pad.writeUInt32BE(pad.length,0);
  pad.write('free',4,'ascii');
  const bytes=Buffer.concat([base,pad]);
  assert.ok(bytes.length>20*MiB && bytes.length<MAX_VIDEO_BYTES);
  return bytes;
}

test('22 MiB synthetic H.264 MP4: upload, authorized byte ranges and confirmed-size budget',async t=>{
  const bytes=largeMp4(t),sha=createHash('sha256').update(bytes).digest('hex');
  const info=await inspectVideo(bytes);
  assert.equal(info.sha,sha);
  assert.equal(info.mime,'video/mp4');
  assert.equal(info.durationMs,1000);
  const f=await makeFixture({canonicalUploadMaxBytes:100*MiB});
  t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie,r=(await f.login(READER)).cookie;
  const limits=await (await f.request('/api/storage',{cookie:a})).json();
  assert.equal(limits.maxVideoUploadBytes,MAX_VIDEO_BYTES);
  assert.equal(limits.maxImageUploadBytes,16*MiB);
  const phone=f.store.createPhone('Synthetic'),
    album=f.store.createAlbum(phone,'MP4',false);
  const route='/api/albums/'+album+'/photos';
  const uploaded=await f.request(route,{method:'POST',cookie:a,bytes});
  assert.equal(uploaded.status,201);
  const id=(await uploaded.json()).id;
  const url=route+'/'+id+'/original';
  const first=await f.request(url,{cookie:r,headers:{Range:'bytes=0-63'}});
  assert.equal(first.status,206);
  assert.equal(first.headers.get('content-range'),'bytes 0-63/'+bytes.length);
  assert.deepEqual(Buffer.from(await first.arrayBuffer()),bytes.subarray(0,64));
  const tail=await f.request(url,{cookie:r,headers:{Range:'bytes=-128'}});
  assert.equal(tail.status,206);
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()),bytes.subarray(-128));
  assert.equal((await f.request(url,{headers:{Range:'bytes=0-10'}})).status,401);
  assert.equal((await f.request(url,{cookie:r,headers:{Range:'bytes=0-2,4-5'}})).status,416);
  const full=await f.request(url,{cookie:a});
  assert.equal(full.status,200);
  assert.equal(createHash('sha256').update(Buffer.from(await full.arrayBuffer())).digest('hex'),sha);
});

test('cloud 20 MiB bound rejects oversized new originals BEFORE a photo is saved',async t=>{
  const f=await makeFixture({canonicalUploadMaxBytes:20*MiB});
  t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie;
  const caps=await (await f.request('/api/storage',{cookie:a})).json();
  assert.equal(caps.maxVideoUploadBytes,20*MiB-512);
  assert.equal(caps.maxImageUploadBytes,16*MiB);
  const phone=f.store.createPhone('No local fallback'),
    album=f.store.createAlbum(phone,'Empty',false);
  const over=Buffer.alloc(21*MiB);
  // This is intentionally NOT an MP4; 413 proves the active transport cap is
  // checked before invoking video parsing or persisting original bytes.
  const r=await f.request('/api/albums/'+album+'/photos',{method:'POST',cookie:a,bytes:over});
  assert.equal(r.status,413);
  assert.equal((await (await f.request('/api/albums/'+album+'/photos',{cookie:a})).json()).items.length,0);
  const image=await f.request('/api/albums/'+album+'/photos',{method:'POST',cookie:a,bytes:f.image});
  assert.equal(image.status,201);
});


test('legacy local storage defaults to its former 16 MiB upload cap',async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  const a=(await f.login(AUTHOR)).cookie;
  const caps=await (await f.request('/api/storage',{cookie:a})).json();
  assert.equal(caps.maxVideoUploadBytes,16*MiB);
  assert.equal(caps.maxImageUploadBytes,16*MiB);
});
