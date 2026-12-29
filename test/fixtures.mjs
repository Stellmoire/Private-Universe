import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createServer as createHttpsServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import sharp from 'sharp';
import {openStore} from '../server/store.mjs';
import {verifyInitData,rolePolicy} from '../server/auth.mjs';
import {createApp} from '../server/app.mjs';
import {createPublicAdmission} from '../server/public-admission.mjs';

export const BOT='12345678',AUTHOR=111111,READER=222222,OUTSIDER=333333,READER2=444444;
// Simulate actual asynchronous repository I/O while retaining the original
// synchronous fixture for synthetic data setup and direct assertions.
function promiseStore(store,beforeReturn){
  return new Proxy(store,{get(target,key){
    const value=Reflect.get(target,key);
    if(key==='still')return promiseStore(value,beforeReturn);
    if(typeof value!=='function')return value;
    return async(...args)=>{
      await new Promise(resolve=>setImmediate(resolve));
      const result=await value.apply(target,args);
      if(beforeReturn)await beforeReturn(key,args,result);
      return key==='personalFor'&&result?{...result,store:promiseStore(result.store,beforeReturn)}:result;
    };
  }});
}
export async function makeFixture({remoteOriginals=null,asyncStore=process.env.VELOUR_ASYNC_FIXTURE!=='0',beforeStoreReturn=null,publicReaders=false,editablePhonesFor=()=>[],canonicalPhoneOrder=items=>items,wallpaperPairFor=()=>null,https=false,canonicalUploadMaxBytes=null,personalUploadMaxBytes=null,browserLogin=null}={}){
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  let now=1800000000;
  let readerEnabled=true;
  const dir=mkdtempSync(join(tmpdir(),'pu-fixture-'));
  const store=openStore(dir);
  const roleFor=id=>rolePolicy(String(AUTHOR),readerEnabled?[String(READER),String(READER2)]:[String(READER2)],{publicReaders})(id);
  let origin;
  // Only fixture code injects a key and a dynamic test origin.
  let instance=createApp({store:asyncStore?promiseStore(store,beforeStoreReturn):store,botId:BOT,roleFor,editablePhonesFor,canonicalPhoneOrder,wallpaperPairFor,remoteOriginals,canonicalUploadMaxBytes,personalUploadMaxBytes,browserLogin,publicAdmission:publicReaders?createPublicAdmission():null,origin:()=>origin,verifyData:raw=>verifyInitData(raw,BOT,{key:publicKey,now}),now:()=>now});
  let tlsCert;
  if(https){
    // Generate a disposable test-only loopback certificate; never disable
    // the application's Secure cookie or change the production HTTP server.
    const key=join(dir,'fixture.key'),cert=join(dir,'fixture.pem');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
    tlsCert=readFileSync(cert);
    const original=instance;
    instance=createHttpsServer({key:readFileSync(key),cert:tlsCert,requestTimeout:60000,headersTimeout:10000,maxHeaderSize:32768},original.listeners('request')[0]);
    instance.maxRequestsPerSocket=original.maxRequestsPerSocket;
  }
  instance.listen(0,'127.0.0.1');await once(instance,'listening');origin=(https?'https':'http')+'://127.0.0.1:'+instance.address().port;
  const raw=(id=AUTHOR)=>{
    const data={auth_date:String(now),query_id:'fixture-query',user:JSON.stringify({id,first_name:'Synthetic'})};
    const msg=BOT+':WebAppData\n'+Object.keys(data).sort().map(k=>k+'='+data[k]).join('\n');
    return new URLSearchParams({...data,signature:sign(null,Buffer.from(msg),privateKey).toString('base64url'),hash:'fixture'}).toString();
  };
  const request=(path,{cookie,method='GET',value,bytes,originOverride,headers={},redirect='follow'}={})=>{
    const h={...headers};if(cookie)h.Cookie=cookie;if(method!=='GET')h.Origin=originOverride??origin;
    if(value!==undefined)h['Content-Type']='application/json';if(bytes!==undefined)h['Content-Type']='application/octet-stream';
    if(https)throw new Error('HTTPS fixture requests must use the scoped browser context');
    return fetch(origin+path,{method,headers:h,redirect,body:value!==undefined?JSON.stringify(value):bytes});
  };
  const login=async id=>{const res=await request('/api/session',{method:'POST',value:{initData:raw(id)}});return {res,cookie:res.headers.get('set-cookie')?.split(';')[0]};};
  const image=await sharp({create:{width:24,height:16,channels:3,background:'#8391a7'}}).png().toBuffer();
  const image2=await sharp({create:{width:12,height:16,channels:3,background:'#c5aebd'}}).jpeg().toBuffer();
  return {origin,dir,store,server:instance,request,login,raw,image,image2,revokeReader:()=>readerEnabled=false,advance:seconds=>now+=seconds,async close(){await new Promise(r=>instance.close(r));store.close();rmSync(dir,{recursive:true,force:true});}};
}
