import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {MAX_VIDEO_BYTES} from './media-limits.mjs';

const execute=promisify(execFile);
export class InvalidVideo extends Error {}
export class VideoUnavailable extends Error {}
export const looksLikeMp4=bytes=>bytes.length>=8&&bytes.toString('ascii',4,8)==='ftyp';
let inspecting=false;

function validateBoxes(bytes){
  if(bytes.length<24||bytes.length>MAX_VIDEO_BYTES||!looksLikeMp4(bytes))throw new InvalidVideo();
  const brands=new Set(['isom','iso2','iso3','iso4','iso5','iso6','mp41','mp42','avc1','M4V ','MSNV']);
  let offset=0,boxes=0,moov=0,mdat=0;
  while(offset<bytes.length){
    if(++boxes>4096||bytes.length-offset<8)throw new InvalidVideo();
    let size=bytes.readUInt32BE(offset),header=8;
    const type=bytes.toString('ascii',offset+4,offset+8);
    if(size===1){
      if(bytes.length-offset<16)throw new InvalidVideo();
      const long=bytes.readBigUInt64BE(offset+8);
      if(long>BigInt(bytes.length-offset))throw new InvalidVideo();
      size=Number(long);header=16;
    }
    if(size<header||size>bytes.length-offset)throw new InvalidVideo();
    if(offset===0&&(type!=='ftyp'||size<header+8||!brands.has(bytes.toString('ascii',offset+header,offset+header+4))))throw new InvalidVideo();
    if(type==='moov')moov++;
    if(type==='mdat'&&size>header)mdat++;
    if(type==='moof')throw new InvalidVideo();
    offset+=size;
  }
  if(moov!==1||!mdat)throw new InvalidVideo();
}
function fpsOf(value){
  const match=typeof value==='string'&&value.match(/^(\d+)\/(\d+)$/);
  return match?Number(match[1])/Number(match[2]):NaN;
}
export async function inspectVideo(bytes){
  validateBoxes(bytes);
  if(inspecting)throw new VideoUnavailable();
  inspecting=true;
  let dir;
  try{
    dir=await mkdtemp(join(tmpdir(),'pu-video-'));
    const input=join(dir,'input.mp4');
    await writeFile(input,bytes,{mode:0o600,flag:'wx'});
    const opts={cwd:dir,env:{PATH:process.env.PATH||'/usr/bin:/bin',LANG:'C'},timeout:12000,killSignal:'SIGKILL',maxBuffer:1024*1024,encoding:'buffer'};
    const inputOptions=['-max_alloc','67108864','-protocol_whitelist','file,pipe','-f','mov','-enable_drefs','0'];
    const probe=await execute('ffprobe',['-v','error',...inputOptions,'-show_entries','format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,duration,pix_fmt:stream_disposition=attached_pic','-of','json',input],opts);
    if(probe.stderr.length)throw new InvalidVideo();
    const meta=JSON.parse(probe.stdout.toString('utf8'));
    const streams=meta.streams||[],videos=streams.filter(s=>s.codec_type==='video'),audio=streams.filter(s=>s.codec_type==='audio');
    if(videos.length!==1||audio.length>1||streams.length!==videos.length+audio.length||audio.some(s=>s.codec_name!=='aac'))throw new InvalidVideo();
    const v=videos[0],duration=Number(meta.format?.duration),fps=fpsOf(v.avg_frame_rate);
    if(v.codec_name!=='h264'||v.pix_fmt!=='yuv420p'||v.disposition?.attached_pic||
       !Number.isInteger(v.width)||!Number.isInteger(v.height)||v.width<2||v.height<2||
       v.width>1920||v.height>1920||v.width*v.height>1920*1080||
       !Number.isFinite(duration)||duration<=0||duration>60||
       !Number.isFinite(fps)||fps<=0||fps>60)throw new InvalidVideo();
    const frame=await execute('ffmpeg',['-nostdin','-hide_banner','-v','error','-xerror',...inputOptions,'-threads','1','-i',input,'-map','0:v:0','-an','-sn','-dn','-frames:v','1','-filter_threads','1','-vf','scale=360:360:force_original_aspect_ratio=decrease','-c:v','png','-threads','1','-f','image2pipe','pipe:1'],opts);
    if(frame.stderr.length||!frame.stdout.length)throw new InvalidVideo();
    const thumb=await sharp(frame.stdout,{limitInputPixels:129600,failOn:'error'}).webp({quality:78}).toBuffer();
    return {sha:createHash('sha256').update(bytes).digest('hex'),mime:'video/mp4',width:v.width,height:v.height,durationMs:Math.round(duration*1000),thumb};
  }catch(error){
    if(error instanceof InvalidVideo||error instanceof VideoUnavailable)throw error;
    if(['ENOENT','EACCES','ENOSPC','EMFILE','ENFILE','EAGAIN'].includes(error?.code))throw new VideoUnavailable();
    throw new InvalidVideo();
  }finally{
    try{if(dir)await rm(dir,{recursive:true,force:true});}finally{inspecting=false;}
  }
}
