// Private immutable object storage. Only call reads after server-side ACL
// checks. Files are never mapped to a static route or returned as host paths.
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,fsyncSync,writeFileSync,readSync,fstatSync,
  lstatSync,realpathSync,mkdirSync,mkdtempSync,linkSync,rmSync,unlinkSync} from 'node:fs';
import {join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

const shaPattern=/^[a-f0-9]{64}$/;
const checkout=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
export const MAX_PRIVATE_OBJECT_BYTES=100*1024*1024;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(!r.startsWith('../')&&!isAbsolute(r));};

export function validatePrivateMediaRoot(root){
  assert(typeof root==='string'&&isAbsolute(root)&&realpathSync(root)===root,
    'Canonical private media root required');
  assert(!inside(checkout,root)&&!inside(root,checkout),'Media root must be outside checkout');
  checkDirectory(root);
}
function checkDirectory(path){
  const st=lstatSync(path);
  assert(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o077)===0&&realpathSync(path)===path,
    'Private operator-owned directory required');
}
function syncDirectory(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{fsyncSync(fd);}finally{closeSync(fd);}
}
function subdir(parent,name){
  checkDirectory(parent);
  const path=join(parent,name);
  try{mkdirSync(path,{mode:0o700});syncDirectory(parent);}
  catch(error){if(error.code!=='EEXIST')throw error;}
  checkDirectory(path);
  return path;
}
function checkedSize(value,max){
  if(typeof value==='string'){
    assert(/^[1-9][0-9]*$/.test(value)&&value.length<=16,'Invalid object size');
    value=Number(value);
  }
  assert(Number.isSafeInteger(value)&&value>0&&value<=max,'Invalid object size');
  return value;
}
function checkedSha(value){
  assert(typeof value==='string'&&shaPattern.test(value),'Invalid object hash');
  return value;
}
function readVerified(path,digest,size,max){
  checkedSha(digest);size=checkedSize(size,max);
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const st=fstatSync(fd);
    assert(st.isFile()&&st.uid===process.getuid()&&(st.mode&0o077)===0&&st.size===size,
      'Invalid private object');
    const data=Buffer.alloc(size);
    let offset=0;
    while(offset<size){
      const n=readSync(fd,data,offset,size-offset,null);
      assert(n>0,'Truncated private object');offset+=n;
    }
    assert(readSync(fd,Buffer.alloc(1),0,1,null)===0&&hash(data)===digest,'Private object integrity mismatch');
    return data;
  }finally{closeSync(fd);}
}
function publish(directory,name,bytes,digest,max){
  checkDirectory(directory);
  checkedSha(digest);checkedSize(bytes.length,max);
  assert(hash(bytes)===digest,'Private object input hash mismatch');
  const path=join(directory,name);
  try{readVerified(path,digest,bytes.length,max);syncDirectory(directory);return;}
  catch(error){if(error.code!=='ENOENT')throw error;}
  // The final hard link is atomic and never replaces an existing object.
  // Concurrent writers of identical bytes converge on the same verified file.
  const temp=mkdtempSync(join(directory,'.publish-'));
  try{
    const source=join(temp,'object');
    const fd=openSync(source,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
    try{linkSync(source,path);}catch(error){if(error.code!=='EEXIST')throw error;}
    readVerified(path,digest,bytes.length,max);
    syncDirectory(directory);
  }finally{rmSync(temp,{recursive:true,force:true});}
}

export function openPrivateMediaFiles({root,workspaceKey=null,maxObjectBytes=MAX_PRIVATE_OBJECT_BYTES}){
  validatePrivateMediaRoot(root);
  assert(Number.isSafeInteger(maxObjectBytes)&&maxObjectBytes>0&&maxObjectBytes<=MAX_PRIVATE_OBJECT_BYTES,
    'Invalid media bound');
  if(workspaceKey!==null)checkedSha(workspaceKey);
  const scope=workspaceKey===null?subdir(root,'canonical'):subdir(subdir(root,'personal'),workspaceKey);
  const directory=subdir(scope,'media');
  function descriptor(value,kind){
    assert(value&&typeof value==='object','Object descriptor required');
    const sha=checkedSha(value.sha);
    if(kind==='original')return {name:sha+'.original',digest:sha,size:checkedSize(value.original_size,maxObjectBytes)};
    assert(kind==='thumbnail','Invalid object kind');
    return {name:sha+'.thumb',digest:checkedSha(value.thumb_sha),size:checkedSize(value.thumb_size,maxObjectBytes)};
  }
  function read(value,kind){
    checkDirectory(directory);
    const d=descriptor(value,kind);
    return readVerified(join(directory,d.name),d.digest,d.size,maxObjectBytes);
  }
  return Object.freeze({
    put({sha,original,thumb}){
      checkedSha(sha);
      assert(Buffer.isBuffer(original)&&Buffer.isBuffer(thumb),'Media buffers required');
      checkedSize(original.length,maxObjectBytes);checkedSize(thumb.length,maxObjectBytes);
      assert(hash(original)===sha,'Original hash mismatch');
      // These synchronous calls own their input until publication completes.
      const thumbSha=hash(thumb);
      publish(directory,sha+'.original',original,sha,maxObjectBytes);
      publish(directory,sha+'.thumb',thumb,thumbSha,maxObjectBytes);
      return {sha,original_size:original.length,thumb_sha:thumbSha,thumb_size:thumb.length};
    },
    read,
    // Use only after the canonical repository has committed a confirmed remote
    // location; this method never changes database metadata or thumbnails.
    removeVerifiedOriginal(value){
      checkDirectory(directory);
      const d=descriptor(value,'original');
      const path=join(directory,d.name);
      try{readVerified(path,d.digest,d.size,maxObjectBytes);}
      catch(error){if(error.code==='ENOENT')return false;throw error;}
      unlinkSync(path);
      syncDirectory(directory);
      return true;
    },
    readRange(value,start,length){
      const d=descriptor(value,'original');
      assert(Number.isSafeInteger(start)&&Number.isSafeInteger(length)&&start>=0&&length>0&&
        start<d.size&&length<=d.size-start,'Invalid media range');
      // Verify the whole bounded original before releasing a range.
      return read(value,'original').subarray(start,start+length);
    }
  });
}
