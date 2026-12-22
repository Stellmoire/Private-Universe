import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

export const MAX_VIDEO=16*1024*1024;
export const MAX_VIDEO_SECONDS=60;
export class InvalidVideo extends Error {}
export class VideoBusy extends Error {}
const execute=promisify(execFile);
const allowedBrands=new Set(['isom','iso2','iso4','iso5','iso6','mp41','mp42','avc1','M4V ']);
let active=false;

// Validate the complete top-level ISO BMFF framing before passing input
// to the external decoder. Reject fragmented/live containers in v1.
export function validateMp4Boxes(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<24||bytes.length>MAX_VIDEO)throw new InvalidVideo('Invalid video size');
  let offset=0,boxes=0,moov=0,mdat=0,ftyp=0;
  while(offset<bytes.length){
    if(++boxes>4096||bytes.length-offset<8)throw new InvalidVideo('Invalid MP4 framing');
    const size32=bytes.readUInt32BE(offset),type=bytes.toString('ascii',offset+4,offset+8);
    let header=8,size=size32;
    if(size32===1){
      if(bytes.length-offset<16)throw new InvalidVideo('Invalid MP4 extended box');
      const big=bytes.readBigUInt64BE(offset+8);
      if(big>BigInt(bytes.length-offset))throw new InvalidVideo('Invalid MP4 box length');
      size=Number(big);header=16;
    }else if(size32===0)size=bytes.length-offset;
    if(size<header||size>bytes.length-offset)throw new InvalidVideo('Invalid MP4 box length');
    if(type==='ftyp'){
      if(++ftyp!==1||offset!==0||size-header<8||(size-header)%4!==0||size-header>256)throw new InvalidVideo('Invalid MP4 type');
      const start=offset+header,brands=[bytes.toString('ascii',start,start+4)];
      for(let i=start+8;i<offset+size;i+=4)brands.push(bytes.toString('ascii',i,i+4));
      if(!brands.some(brand=>allowedBrands.has(brand)))throw new InvalidVideo('Unsupported MP4 brand');
    }
    if(type==='moov')moov++;
    if(type==='mdat'){if(size<=header)throw new InvalidVideo('Empty MP4 data');mdat++;}
    if(type==='moof'||type==='mfra')throw new InvalidVideo('Fragmented video unsupported');
    offset+=size;
  }
  if(ftyp!==1||moov!==1||!mdat)throw new InvalidVideo('Incomplete MP4');
}
const rate=value=>{
  if(typeof value!=='string'||!/^\d{1,10}\/\d{1,10}$/.test(value))return NaN;
  const [n,d]=value.split('/').map(Number);return d?n/d:NaN;
};
const bounded=(value,lo,hi)=>Number.isFinite(value)&&value>=lo&&value<=hi;
export function validateVideoMetadata(meta){
  const streams=meta?.streams;
  if(!Array.isArray(streams)||streams.length<1||streams.length>2)throw new InvalidVideo('Unsupported streams');
  const video=streams.filter(s=>s.codec_type==='video'),audio=streams.filter(s=>s.codec_type==='audio');
  if(video.length!==1||video.length+audio.length!==streams.length||audio.length>1)throw new InvalidVideo('Unsupported streams');
  const v=video[0],duration=Number(meta.format?.duration),fps=rate(v.avg_frame_rate),videoDuration=Number(v.duration);
  if(v.codec_name!=='h264'||v.pix_fmt!=='yuv420p'||v.disposition?.attached_pic||
    !Number.isInteger(v.width)||!Number.isInteger(v.height)||Math.min(v.width,v.height)<16||Math.min(v.width,v.height)>1080||Math.max(v.width,v.height)>1920||
    !bounded(duration,0.1,MAX_VIDEO_SECONDS)||!bounded(videoDuration,0.1,MAX_VIDEO_SECONDS)||
    !bounded(fps,1,60)||v.width*v.height*fps*duration>1.5e9)throw new InvalidVideo('Unsupported video limits');
  if(audio.some(a=>a.codec_name!=='aac'||!bounded(Number(a.sample_rate),8000,48000)||!Number.isInteger(a.channels)||a.channels<1||a.channels>2))throw new InvalidVideo('Unsupported audio track');
  return {width:v.width,height:v.height,durationMs:Math.round(duration*1000),videoDuration,fps};
}

// No client filename, shell, inherited credential environment or network
// protocol. External data references in MOV/MP4 explicitly disabled.
// This is a bounded subprocess, not a standalone security sandbox.
export async function inspectVideo(bytes){
  validateMp4Boxes(bytes);
  if(active)throw new VideoBusy('Video inspection busy');
  active=true;let dir;
  try{
    dir=await mkdtemp(join(tmpdir(),'pu-video-'));
    const file=join(dir,'input.mp4');
    await writeFile(file,bytes,{mode:0o600,flag:'wx'});
    const opts={cwd:dir,env:{PATH:'/usr/bin:/bin',LANG:'C',HOME:dir},encoding:'buffer',killSignal:'SIGKILL'};
    const input=['-max_alloc','67108864','-protocol_whitelist','file,pipe','-f','mov','-enable_drefs','0','-use_absolute_path','0','-threads','1'];
    const probe=await execute('ffprobe',['-v','error',...input,'-show_entries','format=duration:stream=index,codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,duration,sample_rate,channels:stream_disposition=attached_pic','-of','json','-i',file],{...opts,timeout:5000,maxBuffer:65536});
    const info=validateVideoMetadata(JSON.parse(probe.stdout.toString('utf8')));
    // Decode the entire bounded clip. Fail closed on damaged packets and
    // ensure a real decoded video stream of plausible length.
    const ff=['-hide_banner','-loglevel','error','-nostdin',...input,'-xerror','-err_detect','explode','-i',file];
    const decoded=await execute('ffmpeg',[...ff,'-map','0:v:0','-map','0:a:0?','-threads','1','-progress','pipe:1','-nostats','-f','null','-'],{...opts,timeout:25000,maxBuffer:131072});
    const progress=decoded.stdout.toString('ascii');
    const frames=[...progress.matchAll(/^frame=(\d+)$/gm)].at(-1)?.[1];
    const end=[...progress.matchAll(/^out_time_us=(\d+)$/gm)].at(-1)?.[1];
    if(!progress.includes('progress=end')||!Number.isSafeInteger(Number(frames))||Number(frames)<1||!Number.isFinite(Number(end))||Number(end)/1e6<info.videoDuration-0.25||Number(end)/1e6>MAX_VIDEO_SECONDS+0.5)throw new InvalidVideo('Incomplete video decode');
    const poster=await execute('ffmpeg',[...ff,'-map','0:v:0','-an','-filter_threads','1','-vf',"scale=w='min(360,iw)':h='min(360,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",'-frames:v','1','-threads','1','-c:v','libwebp','-quality','78','-f','webp','pipe:1'],{...opts,timeout:5000,maxBuffer:1048576});
    const thumb=poster.stdout;
    if(thumb.length<16||thumb.toString('ascii',0,4)!=='RIFF'||thumb.toString('ascii',8,12)!=='WEBP')throw new InvalidVideo('No video poster');
    return {sha:createHash('sha256').update(bytes).digest('hex'),mime:'video/mp4',width:info.width,height:info.height,durationMs:info.durationMs,thumb};
  }catch(error){
    if(error instanceof InvalidVideo)throw error;
    if(error?.code==='ENOENT')throw new Error('Video decoder unavailable');
    throw new InvalidVideo('Unsupported or damaged video');
  }finally{try{if(dir)await rm(dir,{recursive:true,force:true});}finally{active=false;}}
}

// Single range only, with bounded reads. Never return bytes for a bad
// Range. Caller must perform current authorization before calling.
export function videoRange(header,size,maxChunk=2*1024*1024){
  if(!Number.isSafeInteger(size)||size<=0||!Number.isSafeInteger(maxChunk)||maxChunk<=0)throw new Error('Invalid video range size');
  if(header==null)return {start:0,end:size-1,partial:false};
  const match=typeof header==='string'?header.match(/^bytes=(\d{0,15})-(\d{0,15})$/):null;
  if(!match||(!match[1]&&!match[2]))return null;
  let start,end;
  if(!match[1]){
    const suffix=Number(match[2]);if(!suffix)return null;
    start=Math.max(0,size-Math.min(suffix,maxChunk));end=size-1;
  }else{
    start=Number(match[1]);end=match[2]?Math.min(Number(match[2]),size-1):size-1;
    if(start>=size||end<start)return null;
  }
  return {start,end:Math.min(end,start+maxChunk-1),partial:true};
}
