import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {MAX_VIDEO,InvalidVideo,VideoBusy,validateMp4Boxes,validateVideoMetadata,inspectVideo,videoRange} from '../server/video.mjs';

test('MP4 first slice validates framing, decodes full synthetic clip and generates WebP poster', {timeout:60000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'pu-video-test-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  // Generated color bars only, no actual user media.
  const path=join(dir,'fixture.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=320x240:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p','-threads','1','-movflags','+faststart','-y',path],{timeout:10000});
  const bytes=readFileSync(path);
  const pending=inspectVideo(bytes);
  await assert.rejects(inspectVideo(bytes),VideoBusy);
  const info=await pending;
  assert.equal(info.sha,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(info.mime,'video/mp4');
  assert.equal(info.width,320);assert.equal(info.height,240);assert.equal(info.durationMs,1000);
  assert.equal(info.thumb.toString('ascii',0,4),'RIFF');assert.equal(info.thumb.toString('ascii',8,12),'WEBP');
  // Normal non-faststart MP4 (metadata follows the media payload) must work.
  const tail=join(dir,'tail.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',path,'-c','copy','-y',tail],{timeout:10000});
  assert.equal((await inspectVideo(readFileSync(tail))).durationMs,1000);
  await assert.rejects(inspectVideo(bytes.subarray(0,bytes.length-4)),InvalidVideo);
  await assert.rejects(inspectVideo(Buffer.from('not a video')),InvalidVideo);
  const invalid=Buffer.from(bytes);
  invalid.writeUInt32BE(0xffffffff,0);
  await assert.rejects(inspectVideo(invalid),InvalidVideo);
  // A structurally valid but damaged sample must not become an archive entry.
  const damaged=Buffer.from(bytes);
  let offset=0;
  while(offset<damaged.length){const size=damaged.readUInt32BE(offset);if(damaged.toString('ascii',offset+4,offset+8)==='mdat'){damaged.fill(0,offset+8,offset+size);break;}offset+=size;}
  await assert.rejects(inspectVideo(damaged),InvalidVideo);
  const unsupported=join(dir,'unsupported.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',path,'-c:v','mpeg4','-threads','1','-y',unsupported],{timeout:10000});
  await assert.rejects(inspectVideo(readFileSync(unsupported)),InvalidVideo);
});

test('metadata and structural limits reject unsupported or unreasonable inputs',()=>{
  const stream={codec_type:'video',codec_name:'h264',pix_fmt:'yuv420p',width:320,height:240,duration:'1',avg_frame_rate:'24/1',disposition:{attached_pic:0}};
  const valid={format:{duration:'1'},streams:[stream]};
  assert.equal(validateVideoMetadata(valid).durationMs,1000);
  for(const patch of [{width:8000},{height:1},{avg_frame_rate:'1000/1'},{avg_frame_rate:'0/0'},{codec_name:'hevc'},{pix_fmt:'yuv444p'},{disposition:{attached_pic:1}},{duration:'Infinity'}])
    assert.throws(()=>validateVideoMetadata({...valid,streams:[{...stream,...patch}]}),InvalidVideo);
  assert.throws(()=>validateVideoMetadata({...valid,format:{duration:'61'}}),InvalidVideo);
  assert.throws(()=>validateVideoMetadata({...valid,streams:[stream,{codec_type:'subtitle'}]}),InvalidVideo);
  assert.throws(()=>validateVideoMetadata({...valid,streams:[stream,{codec_type:'audio',codec_name:'aac',sample_rate:'48000',channels:8}]}),InvalidVideo);
  assert.throws(()=>validateMp4Boxes(Buffer.alloc(MAX_VIDEO+1)),InvalidVideo);
  assert.throws(()=>validateMp4Boxes(Buffer.alloc(24)),InvalidVideo);
});
test('video range helper supports bounded single ranges and rejects malformed/unsatisfiable ranges',()=>{
  assert.deepEqual(videoRange(null,100),{start:0,end:99,partial:false});
  assert.deepEqual(videoRange('bytes=10-20',100),{start:10,end:20,partial:true});
  assert.deepEqual(videoRange('bytes=10-',100,15),{start:10,end:24,partial:true});
  assert.deepEqual(videoRange('bytes=-40',100,15),{start:85,end:99,partial:true});
  assert.deepEqual(videoRange('bytes=-200',100,200),{start:0,end:99,partial:true});
  assert.deepEqual(videoRange('bytes=95-120',100),{start:95,end:99,partial:true});
  for(const invalid of ['bytes=100-','bytes=30-20','bytes=0-5,10-12','bytes=-0','bytes=-','items=0-2','bytes=9999999999999999-'])
    assert.equal(videoRange(invalid,100),null);
});
