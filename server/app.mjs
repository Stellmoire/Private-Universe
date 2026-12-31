import {textApps,normalizeTextRecord,parseTextFilters} from './text-apps.mjs';
import {sourceRevision,translationMatches} from './dossier-translation.mjs';
import {editorialMedia,redactEditorialMedia} from './dossier-editorial.mjs';
import {scopedRoute} from './phone-access.mjs';
import {withWallpaperPair} from './wallpaper-pairs.mjs';
import {normalizeWallpaperSelection} from './wallpaper-pair-selection.mjs';
import {parseStudioRoute,studioErrorStatus,studioModeValid,studioAccessAllowed,dispatchStudio} from './character-studio-api.mjs';
import {parseInterlocutorRoute,interlocutorModeValid,interlocutorErrorStatus,dispatchInterlocutor} from './interlocutor-api.mjs';
import {parseSharedAISessionRoute,sharedAISessionErrorStatus,dispatchSharedAISessions} from './shared-ai-session-api.mjs';
import {parsePrivateAIRoute,privateAIRuntimeValid,privateAIErrorStatus,dispatchPrivateAI} from './private-ai-api.mjs';
import {gzipSync} from 'node:zlib';
import {loadEntryArt} from './entry-art.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {MediaUnavailable,DEFAULT_MEDIA_LIMIT} from './media-storage.mjs';
import sharp from 'sharp';
import { verifyInitData,newSession,sessionHash,readSessionCookie } from './auth.mjs';
import {clearBrowserFlowCookie} from './browser-login.mjs';
import {createPublicAdmission} from './public-admission.mjs';
import { MAX_IMAGE,inspectImage,InvalidImage,StorageFull,validDate,validTheme,messageReactions } from './store.mjs';

import {inspectVideo,looksLikeMp4,InvalidVideo,VideoUnavailable} from './video.mjs';
import {MAX_VIDEO_BYTES} from './media-limits.mjs';

// Version-local source catalogue: ID | title | HTTPS URL | provenance / locator.
function validDossierSources(fields){
  const ids=new Set();
  for(const line of (fields.sources||'').split(/\r?\n/).filter(s=>s.trim())){
    const parts=line.split('|').map(s=>s.trim());
    if(parts.length!==4)return false;
    const [id,title,raw,note]=parts;
    if(!/^[1-9]\d?$/.test(id)||ids.has(id)||ids.size>=32||!title||title.length>160||!note||note.length>300||!raw||raw.length>1000||/[\s\x00-\x1f\x7f]/.test(raw))return false;
    try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||!u.hostname)return false;}catch{return false;}
    ids.add(id);
  }
  for(const [key,value] of Object.entries(fields)){
    if(key==='sources'||key==='relationshipLinks')continue;
    for(const m of value.matchAll(/\[\^([^\]\r\n]*)\]/g))if(!ids.has(m[1]))return false;
    if(value.replace(/\[\^[1-9]\d?\]/g,'').includes('[^'))return false;
  }
  return true;
}

// Optional version-local bindings use an exact authored heading, never a name
// guessed by the server. Null explicitly suppresses automatic name matching.
function dossierRelationshipBindings(fields){
  if(!fields.relationshipLinks)return [];
  try{
    const links=JSON.parse(fields.relationshipLinks);
    if(!Array.isArray(links)||links.length>32)return null;
    const headings=(fields.relationships||'').split(/\r?\n[ \t]*\r?\n+/).map(block=>block.split(/\r?\n/,1)[0]);
    const seen=new Set();
    for(const entry of links){
      if(!Array.isArray(entry)||entry.length!==2)return null;
      const [heading,target]=entry;
      if(typeof heading!=='string'||heading.length>350||heading.startsWith('## ')||!/^.+ [—–] .+$/u.test(heading)||/\[\^|\[\[/.test(heading)||seen.has(heading)||headings.filter(x=>x===heading).length!==1)return null;
      if(target!==null&&(!Number.isSafeInteger(target)||target<1))return null;
      seen.add(heading);
    }
    return links;
  }catch{return null;}
}

const entryArt=loadEntryArt();
const STATIC = new Map([
  ['/',['index.html','text/html; charset=utf-8']],
  ['/app.js',['app.js','text/javascript; charset=utf-8']],
  ['/entry-art.js',['entry-art.js','text/javascript; charset=utf-8']],
  ['/style.css',['style.css','text/css; charset=utf-8']]
].map(([path,[name,mime]])=>[path,{bytes:readFileSync(new URL('../public/'+name,import.meta.url)),mime}]));
if(entryArt){
  const index=STATIC.get('/');
  index.bytes=Buffer.from(index.bytes.toString().replace('<body>','<body data-entry-art>'));
}
// Content-address the public shell only. The HTML, API and all private media
// remain non-cacheable; a new release always supplies its own asset URLs.
for(const [path,asset] of STATIC)if(path!=='/')asset.version=createHash('sha256').update(asset.bytes).digest('hex');
const indexAsset=STATIC.get('/');
indexAsset.bytes=Buffer.from(indexAsset.bytes.toString().replace(/(href|src)="(\/(?:style\.css|app\.js|entry-art\.js))"/g,(_match,attribute,path)=>attribute+'="'+path+'?v='+STATIC.get(path).version+'"'));
const SESSION_TTL=12*60*60;
const idOf=s=>/^[1-9][0-9]{0,14}$/.test(s)?Number(s):null;
const photoIdsOf=ids=>Array.isArray(ids)&&ids.length>0&&ids.length<=100&&ids.every(id=>Number.isSafeInteger(id)&&id>0)&&new Set(ids).size===ids.length;
const textOf=value=>typeof value==='string' && value.trim().length>0 && value.trim().length<=100?value.trim():null;
class HttpError extends Error {constructor(status){super('Request failed');this.status=status;}}
// Compress only the fixed application shell, never authenticated responses.
for(const asset of STATIC.values())asset.gzip=gzipSync(asset.bytes,{level:9});
function serveStatic(req,res,url){
  const path=url.pathname,asset=STATIC.get(path);
  if(path==='/')res.setHeader('Permissions-Policy','camera=(self), microphone=(), geolocation=()');
  else if(asset.version&&url.search==='?v='+asset.version)res.setHeader('Cache-Control','private, max-age=31536000, immutable');
  res.setHeader('Vary','Accept-Encoding');
  const acceptsGzip=(req.headers['accept-encoding']||'').split(',').some(item=>{
    const match=/^gzip(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(item.trim());
    return match && (match[1]===undefined || Number(match[1])>0);
  });
  if(acceptsGzip)res.setHeader('Content-Encoding','gzip');
  return respond(res,200,acceptsGzip?asset.gzip:asset.bytes,asset.mime);
}
function baseHeaders(res){
  res.setHeader('Cache-Control','no-store, private');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' https://web.telegram.org");
}
function respond(res,status,value,mime='application/json; charset=utf-8'){
  const bytes=Buffer.isBuffer(value)?value:JSON.stringify(value);
  res.writeHead(status,{'Content-Type':mime,'Content-Length':Buffer.byteLength(bytes)});
  res.end(bytes);
}
// Cache only authorized derived images. Every reuse must reach the server;
// the caller checks the current session, album and media identity first.
function respondCachedImage(req,res,bytes,mime){
  const etag='"'+createHash('sha256').update(mime).update(bytes).digest('hex')+'"';
  res.setHeader('Cache-Control','private, no-cache, must-revalidate');
  res.setHeader('Vary','Cookie');
  res.setHeader('ETag',etag);
  if(req.headers['if-none-match']===etag){res.writeHead(304);return res.end();}
  return respond(res,200,bytes,mime);
}
function videoRange(header,size){
  if(header===undefined)return {start:0,end:size-1,partial:false};
  const match=typeof header==='string'&&header.match(/^bytes=(\d*)-(\d*)$/);
  if(!match||(!match[1]&&!match[2]))return null;
  let start,end;
  if(!match[1]){
    const suffix=Number(match[2]);if(!Number.isSafeInteger(suffix)||suffix<=0)return null;
    start=Math.max(0,size-suffix);end=size-1;
  }else{
    start=Number(match[1]);end=match[2]?Number(match[2]):size-1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||end<start)return null;
    end=Math.min(end,size-1);
  }
  return {start,end,partial:true};
}
async function serveMedia(req,res,store,scope,photo,kind,role,trash,readRemote,currentMediaRef){
  const expected=await currentMediaRef(scope,photo,trash);
  if(kind==='original'){
    const video=(await store.videoInfo(scope,photo,role,trash));
    if(video){
      if(video.size!==expected.size||expected.mime!=='video/mp4')throw new HttpError(404);
      await currentMediaRef(scope,photo,trash,expected);
      const range=videoRange(req.headers.range,video.size);
      res.setHeader('Accept-Ranges','bytes');
      if(!range){res.writeHead(416,{'Content-Range':'bytes */'+video.size,'Content-Length':'0'});res.end();return;}
      const length=range.end-range.start+1;
      const remote=await readRemote(scope,photo,trash);
      const row=remote?{bytes:remote.bytes.subarray(range.start,range.end+1)}:(await store.videoSlice(scope,photo,role,trash,range.start,length));
      if(!row||row.bytes.length!==length)throw new HttpError(404);
      await currentMediaRef(scope,photo,trash,expected);
      if(range.partial)res.setHeader('Content-Range','bytes '+range.start+'-'+range.end+'/'+video.size);
      return respond(res,range.partial?206:200,Buffer.from(row.bytes),'video/mp4');
    }
  }
  const remote=kind==='original'?await readRemote(scope,photo,trash):null;
  const media=remote??(trash?(await store.trashMedia(scope,photo,kind)):(await store.media(scope,photo,kind,role)));
  if(!media||media.mime==='video/mp4')throw new HttpError(404);
  if(kind==='original'&&(media.mime!==expected.mime||media.bytes.length!==expected.size||createHash('sha256').update(media.bytes).digest('hex')!==expected.sha))throw new HttpError(404);
  await currentMediaRef(scope,photo,trash,expected);
  const bytes=Buffer.from(media.bytes);
  if(!trash&&kind==='thumbnail')return respondCachedImage(req,res,bytes,media.mime);
  return respond(res,200,bytes,media.mime);
}
async function body(req,limit){
  const length=req.headers['content-length'];
  if(length!==undefined && (!/^\d+$/.test(length)||Number(length)>limit)) throw new HttpError(413);
  const parts=[];let total=0;
  for await(const part of req){total+=part.length;if(total>limit)throw new HttpError(413);parts.push(part);}
  return Buffer.concat(parts,total);
}
async function json(req,limit=20000){
  if((req.headers['content-type']||'').split(';')[0]!=='application/json') throw new HttpError(415);
  try {const value=JSON.parse((await body(req,limit)).toString('utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw new Error();return value;}
  catch(e){if(e instanceof HttpError)throw e;throw new HttpError(400);}
}

export function createApp({store:archiveStore,botId,roleFor,origin,canonicalPhoneOrder=items=>items,wallpaperPairFor=()=>null,editablePhonesFor=()=>[],remoteOriginals=null,personalRemoteOriginals=null,personalUploadQueue=null,healthCheck=null,publicAdmission=null,studioMode='off',privateAI=null,sharedAISessions=false,sharedAIRuntime=null,interlocutorMode='off',canonicalUploadMaxBytes=null,personalUploadMaxBytes=null,browserLogin=null,verifyData=raw=>verifyInitData(raw,botId),now=()=>Math.floor(Date.now()/1000)}){
  if([canonicalUploadMaxBytes,personalUploadMaxBytes].some(n=>n!==null&&
    (!Number.isSafeInteger(n)||n<=512||n>DEFAULT_MEDIA_LIMIT)))throw new TypeError('Invalid confirmed storage upload bound');
  if(!studioModeValid(studioMode)||(studioMode!=='off'&&!archiveStore.characters))throw Error('Invalid Studio configuration');
  if(!privateAIRuntimeValid(privateAI)||(privateAI!==null&&(!archiveStore.characters||typeof archiveStore.personalFor!=='function')))throw Error('Invalid private AI runtime');
  if(typeof sharedAISessions!=='boolean'||(sharedAISessions&&(privateAI!==null||studioMode!=='personal'||typeof archiveStore.aiSessionsForSession!=='function')))throw Error('Invalid shared AI lifecycle configuration');
  if(sharedAIRuntime!==null&&(!sharedAISessions||typeof sharedAIRuntime.forPrincipal!=='function'||typeof archiveStore.aiPrincipalForSession!=='function'))throw Error('Invalid shared AI turn configuration');
  if(!interlocutorModeValid(interlocutorMode)||(interlocutorMode==='owner'&&(studioMode!=='personal'||typeof archiveStore.personalFor!=='function')))throw Error('Invalid interlocutor configuration');
  // Derived media is ephemeral, bounded and never served before current ACL checks.
  // Source bytes remain untouched; normal gallery thumbnails/originals keep their API.
  const variants=new Map(),pendingVariants=new Map();
  let variantBytes=0;
  function cachedVariant(key){
    const hit=variants.get(key);
    if(hit){variants.delete(key);variants.set(key,hit);}
    return hit;
  }
  async function appearanceVariant(media,kind){
    const original=Buffer.from(media.bytes);
    const key=kind+':'+createHash('sha256').update(original).digest('hex');
    const hit=cachedVariant(key);
    if(hit)return hit;
    if(pendingVariants.has(key))return pendingVariants.get(key);
    if(pendingVariants.size>=3)throw new HttpError(503);
    const task=(async()=>{
      const image=sharp(original,{limitInputPixels:40000000,failOn:'error'}).rotate();
      const bytes=await image.resize(kind==='screen'?1440:768,kind==='screen'?2560:768,{fit:'inside',withoutEnlargement:true}).webp({quality:kind==='screen'?90:88,effort:3}).toBuffer();
      const value={bytes,mime:'image/webp'};
      if(bytes.length<=24*1024*1024){
        variants.set(key,value);variantBytes+=bytes.length;
        while(variants.size>48||variantBytes>24*1024*1024){const oldest=variants.keys().next().value;variantBytes-=variants.get(oldest).bytes.length;variants.delete(oldest);}
      }
      return value;
    })();
    pendingVariants.set(key,task);
    try{return await task;}finally{pendingVariants.delete(key);}
  }
  const capabilities=(id,role)=>{const editablePhones=role==='reader'?editablePhonesFor(id):[];return {role,...(editablePhones.length?{editablePhones}:{}),...(privateAI!==null&&role==='author'?{privateAI:true}:{}),...(sharedAISessions?{sharedAISessions:true}:{}),...(sharedAIRuntime!==null?{sharedAITurns:true}:{}),...(interlocutorMode==='owner'&&role==='author'?{interlocutors:true}:{})};};
  const browserAdmission=browserLogin?(publicAdmission??createPublicAdmission()):null;
  async function issueSession(id,previousHash){
    const token=newSession();
    if(previousHash)await archiveStore.revoke(previousHash);
    await archiveStore.createSession(sessionHash(token),id,now()+SESSION_TTL,now());
    return '__Host-pu='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+SESSION_TTL;
  }
  const server=createServer({requestTimeout:60000,headersTimeout:10000,maxHeaderSize:32768},async(req,res)=>{
    baseHeaders(res);
    const releases=[];
    function admit(take,...args){if(!take)return;const release=take(...args);if(!release)throw new HttpError(429);releases.push(release);}
    try{
      const url=new URL(req.url,'http://localhost');let path=url.pathname,store=archiveStore,personal=false,personalKey=null;
      const method=req.method;
      if(method==='GET' && STATIC.has(path))return serveStatic(req,res,url);
      if(method==='GET' && path==='/healthz'){
        const ok=healthCheck===null||await healthCheck();
        return respond(res,ok?200:503,{ok});
      }
      if(!path.startsWith('/api/'))throw new HttpError(404);
      admit(publicAdmission?.api);
      if(method!=='GET' && req.headers.origin!==(typeof origin==='function'?origin():origin))throw new HttpError(403);
      if(method==='GET'&&path==='/api/browser-login')return respond(res,200,{enabled:browserLogin!==null});
      if(method==='POST'&&path==='/api/browser-login/start'){
        if(!browserLogin||url.search)throw new HttpError(404);
        admit(browserAdmission.login);
        const data=await json(req);
        if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>k!=='personal')||
          (Object.hasOwn(data,'personal')&&typeof data.personal!=='boolean'))throw new HttpError(400);
        const flow=browserLogin.start(req.headers.cookie,{personal:data.personal===true});
        if(!flow)throw new HttpError(429);
        res.setHeader('Set-Cookie',flow.cookie);
        return respond(res,200,{authorizationUrl:flow.authorizationUrl});
      }
      if(method==='GET'&&path==='/api/browser-login/callback'){
        if(!browserLogin)throw new HttpError(404);
        admit(browserAdmission.login);
        // Callback query and provider errors are never copied into the response or logs.
        const result=url.search.length<=8192?await browserLogin.complete(req.headers.cookie,url.searchParams):null;
        const role=result?roleFor(result.id):null;
        if(!result||!role){
          res.setHeader('Set-Cookie',clearBrowserFlowCookie());
          res.writeHead(303,{Location:'/?login=failed'});return res.end();
        }
        admit(browserAdmission.signedLogin,result.id);
        const cookie=await issueSession(result.id,result.previousSessionHash);
        res.setHeader('Set-Cookie',[clearBrowserFlowCookie(),cookie]);
        res.writeHead(303,{Location:result.returnTo});return res.end();
      }
      if(method==='POST' && path==='/api/session'){
        admit(publicAdmission?.login);
        const data=await json(req);
        const id=verifyData(data.initData);
        const role=roleFor(id);
        if(!id||!role)throw new HttpError(403);
        admit(publicAdmission?.signedLogin,id);
        const previous=readSessionCookie(req.headers.cookie);
        res.setHeader('Set-Cookie',await issueSession(id,previous?sessionHash(previous):null));
        return respond(res,200,capabilities(id,role));
      }
      const token=readSessionCookie(req.headers.cookie);
      const user=token?(await store.session(sessionHash(token),now())):null;
      let role=roleFor(user);
      if(!role)throw new HttpError(401);
      const authenticatedRole=role;
      let scopedPhone=null;
      admit(publicAdmission?.user,user);
      // Awaited repositories may yield while an operator revokes access.
      // Keep canonical identity separate from personal author capability.
      const assertCurrentSession=async()=>{
        const currentUser=await archiveStore.session(sessionHash(token),now());
        if(currentUser!==user||roleFor(currentUser)!==authenticatedRole)throw new HttpError(401);
        if(scopedPhone!==null){
          if(!editablePhonesFor(currentUser).includes(scopedPhone))throw new HttpError(403);
        }
      };
      const respondAuthorized=async(status,value,mime)=>{
        await assertCurrentSession();
        return respond(res,status,value,mime);
      };
      const readAuthorizedJson=async(limit)=>{
        const data=await json(req,limit);
        await assertCurrentSession();
        return data;
      };
      const art=entryArt?.get(path);
      if(art && (method==='GET'||method==='HEAD')){
        await assertCurrentSession();
        const {bytes,mime}=art;
        const range=videoRange(req.headers.range,bytes.length);
        res.setHeader('Accept-Ranges','bytes');
        if(!range){
          res.writeHead(416,{'Content-Range':'bytes */'+bytes.length,'Content-Length':0});
          return res.end();
        }
        const {start,end,partial}=range;
        if(partial)res.setHeader('Content-Range',`bytes ${start}-${end}/${bytes.length}`);
        res.writeHead(partial?206:200,{'Content-Type':mime,'Content-Length':end-start+1});
        return res.end(method==='HEAD'?undefined:bytes.subarray(start,end+1));
      }
      if(method==='POST' && path==='/api/logout'){
        await store.revoke(sessionHash(token));res.setHeader('Set-Cookie','__Host-pu=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');return respond(res,200,{ok:true});
      }
      // Profile editing is independently gated, even before provider startup.
      if(path==='/api/personal/interlocutors'||path.startsWith('/api/personal/interlocutors/')){
        const route=parseInterlocutorRoute(path);
        if(!route||interlocutorMode!=='owner'||authenticatedRole!=='author')throw new HttpError(404);
        if(url.search)throw new HttpError(400);
        await assertCurrentSession();
        const workspace=await archiveStore.personalFor(user);
        if(!workspace)throw new HttpError(507);
        try{
          const reply=await dispatchInterlocutor({route,method,workspace,mode:interlocutorMode,guard:assertCurrentSession,readJson:readAuthorizedJson});
          return await respondAuthorized(reply.status,reply.body);
        }catch(error){
          const status=interlocutorErrorStatus(error);
          if(status)throw new HttpError(status);
          throw error;
        }
      }
      // Separate default-off shared chat lifecycle. No provider or wallet route.
      if(path==='/api/personal/ai/shared'||path.startsWith('/api/personal/ai/shared/')){
        const route=parseSharedAISessionRoute(path);
        if(!route||!sharedAISessions)throw new HttpError(404);
        if(url.search)throw new HttpError(400);
        await assertCurrentSession();
        const turnRoute=['quote','send'].includes(route.resource);
        if(turnRoute&&sharedAIRuntime===null)throw new HttpError(404);
        const binding={userId:user,sessionDigest:sessionHash(token),now,roleAllowed:id=>id===user&&roleFor(id)===authenticatedRole};
        const sessions=archiveStore.aiSessionsForSession(binding);
        const controller=new AbortController();
        const abort=()=>{if(!res.writableEnded)controller.abort();};
        req.on('aborted',abort);res.on('close',abort);
        try{
          const turns=turnRoute?sharedAIRuntime.forPrincipal(archiveStore.aiPrincipalForSession(binding)):null;
          const reply=await dispatchSharedAISessions({route,method,sessions,turns,guard:assertCurrentSession,readJson:readAuthorizedJson,signal:controller.signal});
          return await respondAuthorized(reply.status,reply.body);
        }catch(error){const status=sharedAISessionErrorStatus(error);if(status)throw new HttpError(status);throw error;}
        finally{req.off('aborted',abort);res.off('close',abort);}
      }
      // Owner-only private AI pilot. No route can promote a reader/coauthor.
      if(path.startsWith('/api/personal/ai/')){
        const route=parsePrivateAIRoute(path);
        if(!route||privateAI===null||authenticatedRole!=='author')throw new HttpError(404);
        if(url.search)throw new HttpError(400);
        await assertCurrentSession();
        const workspace=await archiveStore.personalFor(user);
        if(!workspace)throw new HttpError(507);
        const controller=new AbortController();
        const abort=()=>{if(!res.writableEnded)controller.abort();};
        req.on('aborted',abort);res.on('close',abort);
        try{
          const reply=await dispatchPrivateAI({route,method,workspace,runtime:privateAI,interlocutorMode,guard:assertCurrentSession,
            readJson:readAuthorizedJson,signal:controller.signal});
          return await respondAuthorized(reply.status,reply.body);
        }catch(error){
          const status=privateAIErrorStatus(error);
          if(status)throw new HttpError(status);
          throw error;
        }finally{req.removeListener('aborted',abort);res.removeListener('close',abort);}
      }
      // Studio uses a separate exact route and never promotes a coauthor to author.
      const studio=parseStudioRoute(path);
      if(studio){
        if(!studioAccessAllowed({mode:studioMode,personal:studio.personal,authenticatedRole}))throw new HttpError(404);
        if(url.search)throw new HttpError(400);
        let actor;
        if(studio.personal){
          await assertCurrentSession();
          const workspace=await archiveStore.personalFor(user);
          if(!workspace)throw new HttpError(507);
          store=workspace.store;
          const studioPhone=await store.phoneAppearance(studio.phoneId,'author');
          if(studioPhone?.kind!=='character'||await store.isCanonGuest(studio.phoneId))throw new HttpError(404);
          actor={role:'personal-owner',workspaceKey:workspace.key};
        }else{
          if(authenticatedRole==='reader'){
            if(!editablePhonesFor(user).includes(studio.phoneId))throw new HttpError(404);
            scopedPhone=studio.phoneId;
          }
          actor={role:authenticatedRole,workspaceKey:null,editablePhones:scopedPhone===null?[]:[scopedPhone]};
        }
        if(!store.characters)throw new HttpError(404);
        const guard=async()=>{await assertCurrentSession();};
        try{
          const reply=await dispatchStudio({route:studio,method,actor,storage:store.characters,guard,
            readJson:async()=>{const data=await json(req,131072);await guard();return data;}});
          return await respondAuthorized(reply.status,reply.body);
        }catch(error){
          const status=studioErrorStatus(error);
          if(status)throw new HttpError(status);
          throw error;
        }
      }
      // Authentication always uses the canonical session store. Personal author
      // rights are scoped to a separate database derived only from that identity.
      if(path.startsWith('/api/personal/')){
        if(!/^\/api\/personal\/(?:context|canon-directory|phones(?:\/.*)?|albums(?:\/.*)?|storage)$/.test(path))throw new HttpError(404);
        const workspace=(await archiveStore.personalFor(user));if(!workspace)throw new HttpError(507);
        if(path==='/api/personal/context'&&method==='GET')return await respondAuthorized(200,{scope:workspace.key});
        store=workspace.store;personal=true;personalKey=workspace.key;role='author';
        path='/api/'+path.slice('/api/personal/'.length);
        if(path==='/api/canon-directory'&&method==='GET'){
          // Only names and IDs already available in the ordinary phone chooser.
          return await respondAuthorized(200,{items:(await archiveStore.phones('reader')).slice(0,100).map(p=>({id:p.id,name:p.name}))});
        }
        const ownPhone=path.match(/^\/api\/phones\/(\d+)(?:\/|$)/);
        if(ownPhone&&(await store.isCanonGuest(idOf(ownPhone[1]))))throw new HttpError(404);

      }
      if(!personal&&authenticatedRole==='reader'&&editablePhonesFor(user).length){
        const route=scopedRoute(path);
        const target=route?.album?(await archiveStore.album(route.album,'author'))?.phone_id:route?.phone;
        if(target&&editablePhonesFor(user).includes(target)){
          scopedPhone=target;role='author';await assertCurrentSession();
        }
      }
      // A receipt/cache key is never an authorization grant. Resolve the exact
      // requested gallery reference on both sides of any asynchronous read.
      const currentMediaRef=async(scope,photo,trash=false,expected=null)=>{
        const currentUser=(await archiveStore.session(sessionHash(token),now()));
        const actualRole=roleFor(currentUser);
        if(!actualRole||currentUser!==user)throw new HttpError(401);
        const ref=(await store.mediaRef(scope,photo,personal||scopedPhone!==null?'author':actualRole,trash));
        await assertCurrentSession();
        if(!ref||(expected&&(ref.sha!==expected.sha||ref.size!==expected.size||ref.mime!==expected.mime)))throw new HttpError(404);
        return ref;
      };
      const readRemote=async(scope,photo,trash=false,authorize=currentMediaRef)=>{
        const ref=(await authorize(scope,photo,trash));
        if(personal){
          if(ref.location!=='remote')return null;
          // This resolver is injected by trusted server composition only.
          // It may return a ledger for the *already authenticated* workspace,
          // never for a client-provided path, key or Telegram receipt.
          const source=typeof personalRemoteOriginals==='function'
            ?personalRemoteOriginals(personalKey,store):null;
          if(!source||source.workspace!==personalKey||typeof source.restoreConfirmed!=='function')throw new HttpError(503);
          let decrypted;
          try{decrypted=await source.restoreConfirmed(ref.sha);}
          catch{throw new HttpError(503);}
          if(!Buffer.isBuffer(decrypted)||decrypted.length!==ref.size||
            createHash('sha256').update(decrypted).digest('hex')!==ref.sha)
            throw new HttpError(503);
          await authorize(scope,photo,trash,ref);
          return {bytes:decrypted,mime:ref.mime};
        }
        if(!(await remoteOriginals?.hasConfirmedOriginal(ref))){
          if(ref.location==='remote')throw new HttpError(503);
          return null;
        }
        let bytes;
        try{
          bytes=await remoteOriginals.readCachedOriginal(ref.sha);
          if(!Buffer.isBuffer(bytes)||bytes.length!==ref.size||
            createHash('sha256').update(bytes).digest('hex')!==ref.sha)
            throw new MediaUnavailable('Original integrity check failed');
        }catch(error){
          if(!(error instanceof MediaUnavailable))throw error;
          // Mirror mode retains local originals. Only fall back after rechecking
          // authorization and identity; never serve a stale or unrelated blob.
          const latest=(await authorize(scope,photo,trash,ref));
          if(latest.location==='remote')throw new HttpError(503);
          return null;
        }
        await authorize(scope,photo,trash,ref);
        return {bytes,mime:ref.mime};
      };
      // Only the current canonical assignment is a separate presentation grant.
      // No personal-space, dated, arbitrary photo, original or gallery endpoint grants.
      const assigned=path.match(/^\/api\/phones\/(\d+)\/appearance-media\/(avatar|wallpaper|lockscreen)\/(\d+)$/);
      if(method==='GET'&&assigned){
        if(personal||url.search)throw new HttpError(404);
        const device=idOf(assigned[1]),slot=assigned[2],photo=idOf(assigned[3]);
        if(!device||!photo)throw new HttpError(404);
        const assignment=async()=>{
          await assertCurrentSession();
          const p=await store.phoneAppearance(device,'author');
          const value=p?.[slot];
          if(!value||value.id!==photo)throw new HttpError(404);
          return value;
        };
        const first=await assignment(),scope=first.album_id;
        const authorize=async(a,b,trash=false,expected=null)=>{
          if(trash||a!==scope||b!==photo)throw new HttpError(404);
          const current=await assignment();
          if(current.album_id!==scope)throw new HttpError(404);
          const ref=await store.mediaRef(scope,photo,'author',false);
          if(!ref||!ref.mime.startsWith('image/')||(expected&&(ref.sha!==expected.sha||ref.size!==expected.size||ref.mime!==expected.mime)))throw new HttpError(404);
          const latest=await assignment();
          if(latest.album_id!==scope)throw new HttpError(404);
          await assertCurrentSession();
          return ref;
        };
        const kind=slot==='avatar'?'portrait':'screen',ref=await authorize(scope,photo);
        let output=cachedVariant(kind+':'+ref.sha);
        if(!output){
          const media=await readRemote(scope,photo,false,authorize)??(await store.media(scope,photo,'original','author'));
          if(!media||media.mime!==ref.mime||media.bytes.length!==ref.size||createHash('sha256').update(media.bytes).digest('hex')!==ref.sha)throw new HttpError(404);
          output=await appearanceVariant(media,kind);
        }
        await authorize(scope,photo,false,ref);
        return respondCachedImage(req,res,Buffer.from(output.bytes),output.mime);
      }
      // This reader mutation only records their own viewing state, never archive content.
      const viewed=path.match(/^\/api\/albums\/(\d+)\/photos\/(\d+)\/viewed$/);
      if(method==='POST'&&viewed){
        const album=idOf(viewed[1]),photo=idOf(viewed[2]);
        await assertCurrentSession();
        if(!album||!photo||!(await store.markPhotoViewed(user,role,album,photo)))throw new HttpError(404);
        return await respondAuthorized(200,{ok:true});
      }
      const messageViewed=path.match(/^\/api\/phones\/(\d+)\/conversations\/(\d+)\/viewed$/);
      if(method==='POST'&&messageViewed){
        const phone=idOf(messageViewed[1]),conversation=idOf(messageViewed[2]);
        const data=await readAuthorizedJson(),ids=data.messageIds;
        if(!Array.isArray(ids)||ids.length<1||ids.length>60||ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length)throw new HttpError(400);
        if(!phone||!conversation||!(await store.markMessagesViewed(user,role,phone,conversation,ids)))throw new HttpError(404);
        return await respondAuthorized(200,{ok:true});
      }
      if(method!=='GET' && role!=='author')throw new HttpError(403);
      const withUnseen=async items=>{
        const seen=(await store.viewedPhotoIds(user,items.map(p=>p.id)));
        return items.map(p=>({...p,unseen:!seen.has(p.id)}));
      };
      const textRoute=path.match(/^\/api\/phones\/(\d+)\/text-apps\/([a-z]+)(?:\/(\d+)(\/status)?)?$/);
      if(textRoute){
        const phone=idOf(textRoute[1]),app=textRoute[2],id=textRoute[3]?idOf(textRoute[3]):null;
        if(!phone||!(await store.phone(phone))||!textApps.includes(app)||(textRoute[3]&&!id))throw new HttpError(404);
        const date=url.searchParams.get('storyDate');
        if(date!==null&&!validDate(date))throw new HttpError(400);
        if(textRoute[4]){
          if(method!=='POST'||app!=='tasks')throw new HttpError(405);
          const data=await readAuthorizedJson();
          if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==1||!['open','done'].includes(data.status))throw new HttpError(400);
          if(!await store.textApps.setStatus(phone,app,id,data.status,date))throw new HttpError(404);
          return await respondAuthorized(200,{ok:true});
        }
        if(method==='GET'&&id===null){
          const raw=url.searchParams.get('offset')??'0',filters=parseTextFilters(url.searchParams,app,role);
          if(!/^\d{1,5}$/.test(raw)||Number(raw)>5000||!filters)throw new HttpError(400);
          const filtered=['q','state','sort','visibility'].some(key=>url.searchParams.has(key));
          return await respondAuthorized(200,await store.textApps.list(phone,app,role,date,Number(raw),filtered?filters:null));
        }
        if(method==='GET'&&id!==null){
          const item=await store.textApps.get(phone,app,id,role,date);
          if(!item)throw new HttpError(404);
          return await respondAuthorized(200,{items:[item],next:null});
        }
        if(method==='POST'){
          const d=normalizeTextRecord(await readAuthorizedJson(),validDate);
          if(!d||(date&&d.storyAt.slice(0,10)>date))throw new HttpError(400);
          const saved=await store.textApps.save(phone,app,id,d,date);
          if(saved===null)throw new HttpError(404);
          if(saved==='limit')throw new HttpError(507);
          return await respondAuthorized(id===null?201:200,{id:saved});
        }
        if(method==='DELETE'&&id!==null){
          await assertCurrentSession();
          if(!(await store.textApps.remove(phone,app,id,date)))throw new HttpError(404);
          return await respondAuthorized(200,{ok:true});
        }
        throw new HttpError(405);
      }
      const dossierRoute=path.match(/^\/api\/phones\/(\d+)\/dossier$/);
      if(dossierRoute){
        const id=idOf(dossierRoute[1]);
        if(!id||!(await store.phone(id)))throw new HttpError(404);
        const date=url.searchParams.get('storyDate');
        if(date!==null&&!validDate(date))throw new HttpError(400);
        const linkTargetVisible=async target=>target!==id&&Boolean(await store.phone(target))&&(!personal||!(await store.isCanonGuest(target)));
        const editorialRef=async(photo,viewerRole)=>{
          const ref=await store.photoRef(id,photo,viewerRole);
          if(!ref)return null;
          const media=await store.mediaRef(ref.album_id,photo,viewerRole,false);
          return media?.mime?.startsWith('image/')?ref:null;
        };
        const readableDossier=async result=>{
          const fields=result?.dossier?.fields;
          if(!fields)return result;
          let safe={...fields};
          if(fields.relationshipLinks){
            const links=dossierRelationshipBindings(fields);
            if(!links)delete safe.relationshipLinks;
            else safe.relationshipLinks=JSON.stringify(await Promise.all(links.map(async ([heading,target])=>[heading,target!==null&&await linkTargetVisible(target)?target:null])));
          }
          const markers=editorialMedia(fields);
          if(markers===null||markers.length){
            const refs=new Map();
            for(const photo of new Set((markers||[]).map(x=>x.id))){
              const ref=await editorialRef(photo,role);
              if(ref)refs.set(photo,ref);
            }
            if(role!=='author')safe=redactEditorialMedia(safe,refs);
            return {...result,dossier:{...result.dossier,fields:safe},dossierMedia:[...refs.values()]};
          }
          return {...result,dossier:{...result.dossier,fields:safe}};
        };
        const locale=url.searchParams.get('locale');
        if(locale!==null&&!['ru','en'].includes(locale))throw new HttpError(400);
        if(method==='GET'){
          const result=await readableDossier(await store.dossier(id,role,date,locale));
          const studioAvailable=Boolean(result&&store.characters&&role==='author'&&
            studioAccessAllowed({mode:studioMode,personal,authenticatedRole,phoneKind:result.phone.kind}));
          return await respondAuthorized(200,studioAvailable?{...result,studio:{canApprove:personal||authenticatedRole==='author'}}:result);
        }
        if(method==='POST'){
          if(locale==='en')throw new HttpError(400);
          const data=await readAuthorizedJson(96000);
          const paired=Object.hasOwn(data,'translation');
          const translationOnly=Object.hasOwn(data,'translationOnly');
          if(translationOnly&&(data.translationOnly!==true||!paired||typeof data.expectedSource!=='string'))throw new HttpError(400);
          if(Object.keys(data).some(k=>!['fields','published','translation','expectedSource','translationOnly'].includes(k))||typeof data.published!=='boolean'||paired!==Object.hasOwn(data,'expectedSource'))throw new HttpError(400);
          if(Buffer.byteLength(JSON.stringify({fields:data.fields,published:data.published}))>32000||paired&&Buffer.byteLength(JSON.stringify(data.translation))>32000)throw new HttpError(413);
          if(paired&&data.expectedSource!==null&&(typeof data.expectedSource!=='string'||! /^[a-f0-9]{64}$/.test(data.expectedSource)))throw new HttpError(400);
          class DossierFieldError extends Error{constructor(error,field){super(error);this.payload={error,...(field!==undefined?{field}:{})};}}
          const normalize=async rawFields=>{
            if(!rawFields||typeof rawFields!=='object'||Array.isArray(rawFields))throw new HttpError(400);
            const limits={"fullName":150,"age":40,"birthDate":80,"zodiac":80,"gender":60,"species":100,"status":100,"orientation":100,"height":40,"weight":40,"bloodType":40,"dominantHand":80,"origin":200,"citizenship":100,"occupation":200,"clan":200,"education":200,"scent":200,"secondForm":300,"appearance":1500,"mbti":60,"enneagram":60,"chronotype":80,"temperament":100,"tactility":200,"sociality":200,"selfEsteem":100,"humor":200,"personality":1500,"traits":1000,"strengths":1000,"weaknesses":1000,"hobbies":1000,"vehicle":200,"cuisine":100,"favoriteFood":200,"coffee":100,"alcohol":100,"smoking":100,"music":300,"literature":200,"cinema":200,"games":200,"animals":200,"style":200,"interests":1000,"languages":1000,"habits":2000,"likes":1000,"dislikes":1000,"fears":1000,"customFacts":1500,"biography":2500,"family":1500,"relationships":2000,"relationshipLinks":4000,"sources":5000};
            const psychologyKeys=["mbti","enneagram","chronotype","temperament","tactility","sociality","selfEsteem","humor"];
            for(const key of psychologyKeys){limits[key+'Explanation']=500;limits[key+'Provenance']=20;}
            const entries=Object.entries(rawFields);
            const invalid=entries.find(([key,value])=>!Object.hasOwn(limits,key)||typeof value!=='string'||value.length>limits[key]);
            if(invalid)throw new DossierFieldError('dossier_field',Object.hasOwn(limits,invalid[0])?invalid[0]:null);
            const fields=Object.fromEntries(entries.map(([k,v])=>[k,v.trim()]).filter(([,v])=>v));
            for(const key of psychologyKeys){
              const explanation=fields[key+'Explanation'],provenance=fields[key+'Provenance'];
              if((explanation||provenance)&&(!fields[key]||!explanation||!['author','interpretation','velour'].includes(provenance)))
                throw new DossierFieldError('dossier_explanation',key+'Explanation');
            }
            if(!validDossierSources(fields))throw new DossierFieldError('dossier_sources');
            const links=dossierRelationshipBindings(fields);
            if(!links)throw new DossierFieldError('dossier_field','relationshipLinks');
            for(const [,target] of links)if(target!==null&&!(await linkTargetVisible(target)))throw new DossierFieldError('dossier_field','relationshipLinks');
            if(links.length)fields.relationshipLinks=JSON.stringify(links);else delete fields.relationshipLinks;
            const markers=editorialMedia(fields);
            if(!markers)throw new DossierFieldError('dossier_field','biography');
            for(const {field,id:photo} of markers)if(!(await editorialRef(photo,'author')))throw new DossierFieldError('dossier_field',field);

            return fields;
          };
          try{
            const fields=await normalize(data.fields);
            const translation=paired?await normalize(data.translation):null;
            // Translation-only edits may not rewrite the original, change publication,
            // or turn an inherited dossier into a new dated version. Redacted source
            // bindings cannot pass this fingerprint check.
            if(translationOnly&&sourceRevision({effective_date:date||'',published:data.published,fields:JSON.stringify(fields)})!==data.expectedSource)
              return await respondAuthorized(409,{error:'dossier_source_changed'});
            if(paired&&!translationMatches(fields,translation))return await respondAuthorized(400,{error:'dossier_translation_mismatch'});
            await assertCurrentSession();
            const saved=await store.saveDossier(id,date,fields,data.published,paired?{expectedSource:data.expectedSource,fields:translation}:null);
            if(saved==='conflict')return await respondAuthorized(409,{error:'dossier_source_changed'});
            if(saved==='invalid-translation')return await respondAuthorized(400,{error:'dossier_translation_mismatch'});
            if(!saved)throw new HttpError(404);
            return await respondAuthorized(200,await readableDossier(await store.dossier(id,role,date,paired?'ru':locale)));
          }catch(e){if(e instanceof DossierFieldError)return await respondAuthorized(400,e.payload);throw e;}
        }
      }
      const stillRoute=path.match(/^\/api\/phones\/(\d+)\/still(?:\/(profile|follow|posts|post)(?:\/(\d+)(?:\/(like|comment|delete))?)?)?$/);
      if(stillRoute){
        const phone=idOf(stillRoute[1]),kind=stillRoute[2],id=stillRoute[3]?idOf(stillRoute[3]):null,op=stillRoute[4];
        if(!phone||!(await store.phone(phone))||(stillRoute[3]&&!id))throw new HttpError(404);
        const date=url.searchParams.get('storyDate');
        if(date!==null&&!validDate(date))throw new HttpError(400);
        const social=store.still;
        const validAt=at=>typeof at==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(at)&&validDate(at.slice(0,10));
        if(method==='GET'&&!kind){
          const decorate=async x=>({...x,avatar:(await store.phoneAppearance(x.id,scopedPhone!==null&&x.id!==phone?'reader':role,date))?.avatar??null});
          const own=(await social.profile(phone));
          return await respondAuthorized(200,{profile:own?await decorate(own):null,directory:await Promise.all((await social.directory(phone)).map(decorate))});
        }
        if(method==='POST'&&kind==='profile'&&!id){
          const d=await readAuthorizedJson();
          if(typeof d.handle!=='string'||!/^[a-zA-Z0-9._]{2,30}$/.test(d.handle)||typeof d.bio!=='string'||d.bio.length>500||typeof d.private!=='boolean')throw new HttpError(400);
          const result=(await social.saveProfile(phone,d.handle,d.bio.trim(),d.private));
          if(result==='conflict')throw new HttpError(409);if(result!=='ok')throw new HttpError(404);
          return await respondAuthorized(200,(await social.profile(phone)));
        }
        if(method==='POST'&&kind==='follow'&&id&&!op){
          const d=await readAuthorizedJson();if(typeof d.follow!=='boolean')throw new HttpError(400);
          if(!(await social.follow(phone,id,d.follow)))throw new HttpError(404);
          return await respondAuthorized(200,{ok:true});
        }
        if(method==='GET'&&kind==='posts'&&!op){
          const raw=url.searchParams.get('offset')??'0';
          if(!/^\d{1,5}$/.test(raw)||Number(raw)>20000)throw new HttpError(400);
          if(id&&!(await social.profile(id)))throw new HttpError(404);
          return await respondAuthorized(200,(await social.posts(phone,role,{owner:id,date,offset:Number(raw),scopedPhone})));
        }
        if(method==='POST'&&kind==='posts'&&!id){
          const d=await readAuthorizedJson();
          if(!validAt(d.storyAt)||!photoIdsOf(d.photoIds)||d.photoIds.length>10||typeof d.caption!=='string'||d.caption.length>2000||typeof d.location!=='string'||d.location.length>150||typeof d.restricted!=='boolean')throw new HttpError(400);
          const created=(await social.createPost(phone,{caption:d.caption.trim(),location:d.location.trim(),at:d.storyAt,restricted:d.restricted,photoIds:d.photoIds}));
          if(!created)throw new HttpError(404);return await respondAuthorized(201,{id:created});
        }
        if(kind==='post'&&id){
          if(method==='GET'&&!op){const p=await social.post(phone,id,role,date,scopedPhone);if(!p)throw new HttpError(404);return await respondAuthorized(200,p);}
          if(method==='POST'&&op==='delete'){await assertCurrentSession();if(!(await social.deletePost(phone,id)))throw new HttpError(404);return await respondAuthorized(200,{ok:true});}
          if(method==='POST'&&['like','comment'].includes(op)){
            const d=await readAuthorizedJson();if(!validAt(d.storyAt)||(op==='like'?typeof d.like!=='boolean':typeof d.body!=='string'||!d.body.trim()||d.body.length>1000))throw new HttpError(400);
            const ok=op==='like'?(await social.like(phone,id,d.like,d.storyAt)):(await social.comment(phone,id,d.body.trim(),d.storyAt));
            if(!ok)throw new HttpError(404);return await respondAuthorized(200,{ok:true});
          }
        }
        throw new HttpError(404);
      }
      const chronicleRoute=path.match(/^\/api\/phones\/(\d+)\/chronicle$/);
      if(method==='GET'&&chronicleRoute){
        const id=idOf(chronicleRoute[1]);if(!id||!(await store.phone(id)))throw new HttpError(404);
        const date=url.searchParams.get('storyDate'),type=url.searchParams.get('type')??'all',raw=url.searchParams.get('offset')??'0',month=url.searchParams.get('month'),exact=url.searchParams.get('exact');
        if((date!==null&&!validDate(date))||!['all','tact','frames','still','text'].includes(type)||!/^\d{1,5}$/.test(raw)||Number(raw)>20000||
          (exact!==null&&(exact!=='1'||date===null||month!==null))||
          (month!==null&&(!/^\d{4}-\d{2}$/.test(month)||!validDate(month+'-01')||Number(raw)!==0)))throw new HttpError(400);
        return await respondAuthorized(200,(await store.chronicle(id,role,{date,type,offset:Number(raw),month,exact:exact==='1'})));
      }
      const activityRoute=path.match(/^\/api\/phones\/(\d+)\/activity$/);
      if(method==='GET'&&activityRoute){
        const phone=idOf(activityRoute[1]);if(!phone||!(await store.phone(phone)))throw new HttpError(404);
        // Add other real content providers here when their apps become available.
        return await respondAuthorized(200,{apps:{
          gallery:(await store.unseenPhotos(user,role,phone)).reduce((n,r)=>n+r.count,0),
          messenger:(await store.unseenMessages(user,role,phone)).reduce((n,r)=>n+r.count,0)
        }});
      }
      if(method==='GET' && path==='/api/me')return await respondAuthorized(200,capabilities(user,authenticatedRole));
      if(method==='GET' && path==='/api/storage' && role==='author'){
        const bound=personal?personalUploadMaxBytes:canonicalUploadMaxBytes;
        const maxUpload=bound===null?MAX_IMAGE:Math.min(MAX_VIDEO_BYTES,bound-512);
        return await respondAuthorized(200,{...(await store.usage()),
          maxImageUploadBytes:Math.min(MAX_IMAGE,maxUpload),maxVideoUploadBytes:maxUpload});
      }
      if(method==='GET' && path==='/api/phones'){
        const date=url.searchParams.get('appearanceDate');if(date!==null&&!validDate(date))throw new HttpError(400);
        const counts=new Map();
        for(const row of (await store.unseenPhotos(user,role)))counts.set(row.phone_id,(counts.get(row.phone_id)||0)+row.count);
        const messages=new Map();
        for(const row of (await store.unseenMessages(user,role)))messages.set(row.phone_id,(messages.get(row.phone_id)||0)+row.count);
        const items=await store.phones(role,date);
        return await respondAuthorized(200,{items:(personal?items:canonicalPhoneOrder(items)).map(p=>({...p,unseenPhotos:counts.get(p.id)||0,unseenMessages:messages.get(p.id)||0}))});
      }
      if(method==='POST' && path==='/api/phones'){
        const data=await readAuthorizedJson(),name=textOf(data.name);if(!name)throw new HttpError(400);
        if(personal&&!['self','character'].includes(data.kind))throw new HttpError(400);
        const id=(await store.createPhone(name,personal?data.kind:undefined));
        if(!id)throw new HttpError(409);
        return await respondAuthorized(201,{id,name,...(personal?{kind:data.kind}:{})});
      }
      const canonChat=path.match(/^\/api\/phones\/(\d+)\/canon-chat$/);
      if(personal&&method==='POST'&&canonChat){
        const id=idOf(canonChat[1]),d=await readAuthorizedJson();
        if(!id||!Number.isSafeInteger(d.canonicalId)||d.canonicalId<1)throw new HttpError(400);
        const canonical=(await archiveStore.phone(d.canonicalId));
        if(!canonical)throw new HttpError(404);
        const result=(await store.ensureCanonChat(id,canonical));
        if(!result)throw new HttpError(404);
        return await respondAuthorized(result.existing?200:201,{...(await store.conversation(id,result.id,'author')),existing:result.existing});
      }
      const personalName=path.match(/^\/api\/phones\/(\d+)\/name$/);
      if(personal&&method==='POST'&&personalName){
        const id=idOf(personalName[1]),name=textOf((await readAuthorizedJson()).name);if(!name)throw new HttpError(400);
        if(!id||!(await store.renamePersonal(id,name)))throw new HttpError(404);
        return await respondAuthorized(200,(await store.phoneAppearance(id,role)));
      }
      const preferenceRoute=path.match(/^\/api\/phones\/(\d+)\/conversations\/(\d+)\/preferences$/);
      if(method==='POST'&&preferenceRoute){
        const phone=idOf(preferenceRoute[1]),chatId=idOf(preferenceRoute[2]),data=await readAuthorizedJson();
        const keys=Object.keys(data);
        if(!keys.length||keys.some(k=>!['alias','pinned','archived'].includes(k))||
          (Object.hasOwn(data,'alias')&&data.alias!==null&&!textOf(data.alias))||
          ['pinned','archived'].some(k=>Object.hasOwn(data,k)&&typeof data[k]!=='boolean'))throw new HttpError(400);
        if(Object.hasOwn(data,'alias')&&data.alias!==null)data.alias=textOf(data.alias);
        if(!phone||!chatId||!(await store.setConversationPreferences(phone,chatId,data)))throw new HttpError(404);
        return await respondAuthorized(200,(await store.conversation(phone,chatId,role,scopedPhone)));
      }
      const messageDelete=path.match(/^\/api\/phones\/(\d+)\/conversations\/(\d+)\/messages\/(\d+)$/);
      if(method==='DELETE'&&messageDelete){
        const phone=idOf(messageDelete[1]),chatId=idOf(messageDelete[2]),message=idOf(messageDelete[3]);
        if(!phone||!chatId||!message)throw new HttpError(404);
        await assertCurrentSession();
        if(!(await store.deleteMessage(phone,chatId,message,scopedPhone)))throw new HttpError(404);
        return await respondAuthorized(200,{ok:true});
      }
      const messageMutation=path.match(/^\/api\/phones\/(\d+)\/conversations\/(\d+)\/messages\/(\d+)\/(edit|reaction)$/);
      if(method==='POST'&&messageMutation){
        const phone=idOf(messageMutation[1]),chatId=idOf(messageMutation[2]),message=idOf(messageMutation[3]),data=await readAuthorizedJson();
        if(!phone||!chatId||!message)throw new HttpError(404);
        if(messageMutation[4]==='edit'){
          const body=typeof data.body==='string'?data.body.trim():'';
          if(!body||body.length>4000)throw new HttpError(400);
          if(!(await store.editMessage(phone,chatId,message,body,scopedPhone)))throw new HttpError(404);
        }else{
          if(!Number.isSafeInteger(data.actorId)||data.actorId<1||(data.reaction!==null&&!messageReactions.includes(data.reaction)))throw new HttpError(400);
          if(scopedPhone!==null&&data.actorId!==scopedPhone)throw new HttpError(403);
          if(!(await store.reactMessage(phone,chatId,message,data.actorId,data.reaction)))throw new HttpError(404);
        }
        return await respondAuthorized(200,{ok:true});
      }
      let match=path.match(/^\/api\/phones\/(\d+)\/conversations(?:\/(\d+)(?:\/(messages))?)?$/);
      if(match){
        const phone=idOf(match[1]),chatId=match[2]?idOf(match[2]):null;
        if(!phone||!(await store.phone(phone))||(match[2]&&!chatId))throw new HttpError(404);
        if(!chatId&&method==='GET'){
          const counts=new Map((await store.unseenMessages(user,role,phone)).map(r=>[r.conversation_id,r.count]));
          return await respondAuthorized(200,{items:(await store.conversations(phone,role,scopedPhone)).map(c=>({...c,unseen:counts.get(c.id)||0}))});
        }
        if(!chatId&&method==='POST'){
          const data=await readAuthorizedJson(),ids=data.participants,kind=data.kind,title=kind==='group'?textOf(data.title):null;
          if(!Array.isArray(ids)||ids.length<2||ids.length>30||ids.some(x=>!Number.isSafeInteger(x)||x<1)||new Set(ids).size!==ids.length||!ids.includes(phone)||!['direct','group'].includes(kind)||(kind==='direct'&&ids.length!==2)||(kind==='group'&&!title)||typeof data.restricted!=='boolean')throw new HttpError(400);
          if(scopedPhone!==null)throw new HttpError(403); // creating a shared thread changes other phones
          const created=(await store.createConversation(ids,kind,title,data.restricted));if(!created)throw new HttpError(404);
          return await respondAuthorized(created.existing?200:201,{...(await store.conversation(phone,created.id,role)),existing:created.existing});
        }
        if(chatId&&!(await store.conversation(phone,chatId,role,scopedPhone)))throw new HttpError(404);
        if(chatId&&!match[3]&&method==='DELETE'){
          if(scopedPhone!==null)throw new HttpError(403);
          await assertCurrentSession();
          if(!(await store.deleteConversation(phone,chatId)))throw new HttpError(404);
          return await respondAuthorized(200,{ok:true});
        }
        if(chatId&&!match[3]&&method==='GET')return await respondAuthorized(200,(await store.conversation(phone,chatId,role,scopedPhone)));
        if(chatId&&match[3]&&method==='GET'){
          const before=url.searchParams.has('before')?idOf(url.searchParams.get('before')):null;
          if(url.searchParams.has('before')&&!before)throw new HttpError(400);
          const day=url.searchParams.get('storyDate');if(day!==null&&!validDate(day))throw new HttpError(400);
          const data=(await store.messages(phone,chatId,role,before,day));if(!data)throw new HttpError(404);
          const seen=(await store.viewedMessageIds(user,phone,data.items.map(m=>m.id)));
          return await respondAuthorized(200,{...data,items:data.items.map(m=>({...m,unseen:!seen.has(m.id)}))});
        }
        if(chatId&&match[3]&&method==='POST'){
          const data=await readAuthorizedJson(),at=data.storyAt,body=typeof data.body==='string'?data.body.trim():'';
          if(!Number.isSafeInteger(data.senderId)||data.senderId<1||!body||body.length>4000||typeof at!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(at)||!validDate(at.slice(0,10)))throw new HttpError(400);
          const replyTo=Object.hasOwn(data,'replyTo')?data.replyTo:null;
          if(replyTo!==null&&(!Number.isSafeInteger(replyTo)||replyTo<1))throw new HttpError(400);
          if(scopedPhone!==null&&data.senderId!==scopedPhone)throw new HttpError(403);
          const id=(await store.addMessage(phone,chatId,data.senderId,body,at,replyTo));if(!id)throw new HttpError(404);
          return await respondAuthorized(201,{id});
        }
      }
      match=path.match(/^\/api\/phones\/(\d+)\/(appearance|gallery)$/);
      if(match){
        const id=idOf(match[1]);if(!id||!(await store.phone(id)))throw new HttpError(404);
        if(match[2]==='appearance'){
          const appearance=async date=>{
            const current=await store.phoneAppearance(id,role,date);
            if(personal||!current)return current;
            const mode=store.wallpaperPairMode??'on';
            const stored=mode==='on'&&typeof store.wallpaperPairSelection==='function'?await store.wallpaperPairSelection(id,role):null;
            const result=mode==='off'?current:stored?(stored.pair?{...current,wallpaperPair:stored.pair}:current):await withWallpaperPair(store,current,role,date,wallpaperPairFor);
            if(authenticatedRole!=='author')return result;
            if(mode!=='on')return {...result,wallpaperPairSettingsAvailable:false};
            return stored?{...result,wallpaperPairSettings:stored.selection}:result;
          };
          if(method==='GET'){
            const date=url.searchParams.get('appearanceDate');if(date!==null&&!validDate(date))throw new HttpError(400);
            return await respondAuthorized(200,(await appearance(date)));
          }
          if(method==='POST'){
            const data=await readAuthorizedJson(),date=Object.hasOwn(data,'appearanceDate')?data.appearanceDate:null;
            if(data.kind==='wallpaperPair'){
              if(personal||authenticatedRole!=='author'||scopedPhone!==null||typeof store.setWallpaperPairSelection!=='function')throw new HttpError(403);
              if((store.wallpaperPairMode??'on')!=='on')throw new HttpError(503);
              if(date!==null&&!validDate(date)||Object.keys(data).some(k=>!['kind','selection','appearanceDate'].includes(k)))throw new HttpError(400);
              let selection;try{selection=normalizeWallpaperSelection(data.selection);}catch{throw new HttpError(400);}
              if(!await store.setWallpaperPairSelection(id,selection))throw new HttpError(404);
              return await respondAuthorized(200,await appearance(date));
            }
            if(data.kind==='baseTheme'){
              if(!validTheme(data.theme)||(date!==null&&!validDate(date)))throw new HttpError(400);
              if(!(await store.setBaseTheme(id,data.theme)))throw new HttpError(404);
              return await respondAuthorized(200,(await appearance(date)));
            }
            if(data.kind==='theme'){
              if(!validTheme(data.theme)||(date!==null&&!validDate(date)))throw new HttpError(400);
              if(!(await store.setTheme(id,data.theme,date)))throw new HttpError(404);
              return await respondAuthorized(200,(await appearance(date)));
            }
            if(!['wallpaper','lockscreen','avatar'].includes(data.kind)||(data.photoId!==null&&(!Number.isSafeInteger(data.photoId)||data.photoId<1))||(date!==null&&!validDate(date)))throw new HttpError(400);
            if(!(await store.setAppearance(id,data.kind,data.photoId,date)))throw new HttpError(404);
            return await respondAuthorized(200,(await appearance(date)));
          }
        }
        if(match[2]==='gallery'&&method==='GET'){
          const mode=url.searchParams.get('mode');
          if(!mode){
            const summary=(await store.gallerySummary(id,role));
            const unseen=(await store.unseenPhotos(user,role,id));
            return await respondAuthorized(200,{count:summary.count,favorites:summary.favorites,unseen:unseen.reduce((n,r)=>n+r.count,0),unseenFavorites:unseen.reduce((n,r)=>n+r.favorites,0),cover:(await store.photoRef(id,summary.cover_id,role)),favoriteCover:(await store.photoRef(id,summary.favorite_id,role))});
          }
          if(!['all','favorites','dated','undated','images','videos'].includes(mode))throw new HttpError(400);
          const before=url.searchParams.has('before')?idOf(url.searchParams.get('before')):Number.MAX_SAFE_INTEGER;
          const date=url.searchParams.get('storyDate');
          if(!before||(date!==null&&date!=='unknown'&&!validDate(date)))throw new HttpError(400);
          const rows=(await store.phonePhotos(id,role,before,date,mode)),items=rows.slice(0,60);
          return await respondAuthorized(200,{items:(await withUnseen(items)),next:rows.length>60?items.at(-1).id:null});
        }
      }
      match=path.match(/^\/api\/phones\/(\d+)\/(trash|photo-batch)(?:\/(\d+)\/(original|thumbnail))?$/);
      if(match){
        if(role!=='author')throw new HttpError(404);
        const phone=idOf(match[1]);if(!phone||!(await store.phone(phone)))throw new HttpError(404);
        if(match[2]==='trash'&&method==='GET'){
          if(match[3]){
            const id=idOf(match[3]);if(!id)throw new HttpError(404);
            return await serveMedia(req,res,store,phone,id,match[4],role,true,readRemote,currentMediaRef);
          }
          const before=url.searchParams.has('before')?idOf(url.searchParams.get('before')):Number.MAX_SAFE_INTEGER;
          if(!before)throw new HttpError(400);
          const rows=(await store.trashPhotos(phone,before)),items=rows.slice(0,60);
          return await respondAuthorized(200,{items,next:rows.length>60?items.at(-1).id:null});
        }
        if(match[2]==='photo-batch'&&!match[3]&&method==='POST'){
          const data=await readAuthorizedJson();
          if(!photoIdsOf(data.ids)||!['trash','restore','purge','favorite','unfavorite'].includes(data.operation)||(data.operation==='purge'&&data.confirmPurge!==true))throw new HttpError(400);
          if(!(await store.batchPhotos(phone,data.ids,data.operation)))throw new HttpError(404);
          return await respondAuthorized(200,{ok:true,count:data.ids.length,phone:(await store.phoneAppearance(phone,role))});
        }
      }
      match=path.match(/^\/api\/albums\/(\d+)\/photos\/(\d+)\/favorite$/);
      if(match&&method==='POST'){
        const id=idOf(match[1]),photo=idOf(match[2]);if(!id||!photo||!(await store.album(id,role)))throw new HttpError(404);
        const data=await readAuthorizedJson();if(typeof data.favorite!=='boolean')throw new HttpError(400);
        if(!(await store.setFavorite(id,photo,data.favorite)))throw new HttpError(404);
        return await respondAuthorized(200,{ok:true});
      }
      match=path.match(/^\/api\/phones\/(\d+)\/albums$/);
      if(match){
        const id=idOf(match[1]);if(!id||!(await store.phone(id)))throw new HttpError(404);
        if(method==='GET'){
          const counts=new Map((await store.unseenPhotos(user,role,id)).map(r=>[r.album_id,r.count]));
          return await respondAuthorized(200,{items:(await store.albums(id,role)).map(a=>({...a,unseen:counts.get(a.id)||0}))});
        }
        if(method==='POST'){const data=await readAuthorizedJson(),name=textOf(data.name);if(!name||typeof data.restricted!=='boolean')throw new HttpError(400);return await respondAuthorized(201,{id:(await store.createAlbum(id,name,data.restricted)),name});}
      }
      match=path.match(/^\/api\/phones\/(\d+)\/photo-ref\/(\d+)$/);
      if(match&&method==='GET'){
        const id=idOf(match[1]),photo=idOf(match[2]),ref=id&&photo&&(await store.photoRef(id,photo,role));
        if(!ref)throw new HttpError(404);
        return await respondAuthorized(200,ref);
      }
      match=path.match(/^\/api\/albums\/(\d+)(?:\/(settings|reorder|transfer))?$/);
      if(match){
        const id=idOf(match[1]);if(!id||!(await store.album(id,role)))throw new HttpError(404);
        if(method==='DELETE'&&!match[2]){
          await assertCurrentSession();
          const result=(await store.deleteEmptyAlbum(id));
          if(result==='not-empty')return await respondAuthorized(409,{albumConflict:'not-empty'});
          if(result!=='ok')throw new HttpError(404);
          return await respondAuthorized(200,{ok:true});
        }
        if(method==='POST'&&match[2]){
          const data=await readAuthorizedJson();
          if(match[2]==='settings'){
            const patch={};
            if(Object.hasOwn(data,'name')){patch.name=textOf(data.name);if(!patch.name)throw new HttpError(400);}
            if(Object.hasOwn(data,'restricted')){if(typeof data.restricted!=='boolean')throw new HttpError(400);patch.restricted=data.restricted;}
            if(Object.hasOwn(data,'coverId')){if(data.coverId!==null&&(!Number.isSafeInteger(data.coverId)||data.coverId<1))throw new HttpError(400);patch.coverId=data.coverId;}
            if(!Object.keys(patch).length)throw new HttpError(400);
            patch.confirmOpen=data.confirmOpen===true;
            const result=(await store.updateAlbum(id,patch));
            if(result==='missing')throw new HttpError(404);
            if(result==='invalid-cover')throw new HttpError(400);
            if(result!=='ok')return await respondAuthorized(409,{albumConflict:result});
            return await respondAuthorized(200,{ok:true});
          }
          if(match[2]==='reorder'){
            if(![-1,1].includes(data.direction))throw new HttpError(400);
            if(!(await store.reorderAlbum(id,data.direction)))throw new HttpError(404);
            return await respondAuthorized(200,{ok:true});
          }
          if(Object.hasOwn(data,'photoId')===Object.hasOwn(data,'photoIds'))throw new HttpError(400);
          if(Object.hasOwn(data,'photoIds')&&!photoIdsOf(data.photoIds))throw new HttpError(400);
          if(Object.hasOwn(data,'photoId')&&data.photoId!==null&&(!Number.isSafeInteger(data.photoId)||data.photoId<1))throw new HttpError(400);
          const photoId=data.photoIds??data.photoId;
          if(!Number.isSafeInteger(data.targetId)||data.targetId<1||!['move','copy'].includes(data.mode)||(photoId!==null&&!Array.isArray(photoId)&&(!Number.isSafeInteger(photoId)||photoId<1)))throw new HttpError(400);
          if(scopedPhone!==null&&(await store.album(data.targetId,'author'))?.phone_id!==scopedPhone)throw new HttpError(404);
          await assertCurrentSession();
          const result=(await store.transferAlbumPhotos(id,data.targetId,data.mode,photoId));
          if(result.status==='missing')throw new HttpError(404);
          if(result.status!=='ok')return await respondAuthorized(409,{albumConflict:result.status});
          return await respondAuthorized(200,{ok:true,count:result.count});
        }
      }
      match=path.match(/^\/api\/albums\/(\d+)\/photos\/(\d+)$/);
      if(match&&method==='DELETE'){
        const id=idOf(match[1]),photo=idOf(match[2]);const album=id&&(await store.album(id,role));
        await assertCurrentSession();
        if(!album||!photo||!(await store.deletePhoto(id,photo)))throw new HttpError(404);
        return await respondAuthorized(200,{ok:true,phone:(await store.phoneAppearance(album.phone_id,role))});
      }
      match=path.match(/^\/api\/albums\/(\d+)\/photos\/(\d+)\/dates$/);
      if(match && method==='POST'){
        const id=idOf(match[1]),photo=idOf(match[2]);if(!id||!photo||!(await store.album(id,role)))throw new HttpError(404);
        const data=await readAuthorizedJson();
        if(!Object.hasOwn(data,'storyDate')||!Object.hasOwn(data,'sourceDate')||
          (data.storyDate!==null&&!validDate(data.storyDate))||(data.sourceDate!==null&&!validDate(data.sourceDate)))throw new HttpError(400);
        if(!(await store.setPhotoDates(id,photo,data.storyDate,data.sourceDate)))throw new HttpError(404);
        return await respondAuthorized(200,{ok:true});
      }
      match=path.match(/^\/api\/albums\/(\d+)\/photos(?:\/(\d+)\/(original|thumbnail|screen|portrait))?$/);
      if(match){
        const id=idOf(match[1]);if(!id||!(await store.album(id,role)))throw new HttpError(404);
        if(method==='GET' && match[2]){
          const photo=idOf(match[2]);if(!photo)throw new HttpError(404);
          const kind=match[3],derived=kind==='screen'||kind==='portrait';
          if(!derived)return await serveMedia(req,res,store,id,photo,kind,role,false,readRemote,currentMediaRef);
          const ref=(await currentMediaRef(id,photo));
          if(ref.mime==='video/mp4')throw new HttpError(404);
          // The authorized content identity already points to the exact bytes
          // verified when this bounded, process-local derivative was generated.
          // Reuse it without downloading the original from storage again.
          let output=cachedVariant(kind+':'+ref.sha);
          if(!output){
            const media=await readRemote(id,photo)??(await store.media(id,photo,'original',role));
            if(!media||media.mime!==ref.mime||media.bytes.length!==ref.size||createHash('sha256').update(media.bytes).digest('hex')!==ref.sha)throw new HttpError(404);
            output=await appearanceVariant(media,kind);
          }
          // Recheck the session and album after asynchronous decoding, before bytes leave the server.
          await currentMediaRef(id,photo,false,ref);
          return respondCachedImage(req,res,Buffer.from(output.bytes),output.mime);
        }
        if(method==='GET' && !match[2]){
          const before=url.searchParams.has('before')?idOf(url.searchParams.get('before')):Number.MAX_SAFE_INTEGER;
          if(!before)throw new HttpError(400);
          const date=url.searchParams.get('storyDate');
          if(date!==null&&date!=='unknown'&&!validDate(date))throw new HttpError(400);
          const rows=(await store.photos(id,before,date,role)),items=rows.slice(0,60);
          const result={items:await withUnseen(items),next:rows.length>60?items.at(-1).id:null};
          await assertCurrentSession();
          if(!(await store.album(id,role)))throw new HttpError(404);
          return respond(res,200,result);
        }
        if(method==='POST' && !match[2]){
          if(req.headers['content-type']!=='application/octet-stream')throw new HttpError(415);
          const storyDate=url.searchParams.get('storyDate'),sourceDate=url.searchParams.get('sourceDate');
          if((storyDate!==null&&!validDate(storyDate))||(sourceDate!==null&&!validDate(sourceDate)))throw new HttpError(400);
          // In Telegram-primary mode, never accept an original already known to
          // exceed the active provider's confirmed readback ceiling. Reject it
          // before local staging, without weakening outage recovery for files
          // which were accepted and are still awaiting Telegram confirmation.
          const relayBound=personal?personalUploadMaxBytes:canonicalUploadMaxBytes;
          const maxUpload=relayBound===null?MAX_IMAGE:Math.min(MAX_VIDEO_BYTES,relayBound-512);
          const bytes=await body(req,maxUpload);
          const info=looksLikeMp4(bytes)?await inspectVideo(bytes):await inspectImage(bytes);
          await assertCurrentSession();
          if(!personal&&authenticatedRole!=='author'&&scopedPhone===null)throw new HttpError(403);
          if(!(await store.album(id,'author')))throw new HttpError(404);
          const confirmedSha=req.headers['x-confirm-duplicate-sha']??null;
          if(confirmedSha!==null&&!/^[a-f0-9]{64}$/.test(confirmedSha))throw new HttpError(400);
          await assertCurrentSession();
          const result=(await store.savePhoto(id,bytes,info,{storyDate,sourceDate,confirmedSha,scopedPhone}));
          let storageState;
          if(personal&&!result.duplicate&&personalUploadQueue){
            try{
              const queued=await personalUploadQueue.enqueue({
                workspaceKey:personalKey,store,bytes,mime:info.mime,originalSha:info.sha
              });
              storageState=queued?.state==='pending'?'queued':queued?.state??'local-pending';
            }catch{
              // The local original remains available and startup recovery will
              // discover it. Never return an ambiguous failed upload after an
              // irreversible successful photo insert.
              storageState='local-pending';
            }
          }
          return await respondAuthorized(result.duplicate?409:201,
            storageState?{...result,storageState}:result);
        }
      }
      throw new HttpError(404);
    }catch(error){
      if(res.headersSent||res.destroyed){res.destroy();return;}
      const status=error instanceof HttpError?error.status:error instanceof InvalidImage||error instanceof InvalidVideo?422:error instanceof VideoUnavailable?503:error instanceof StorageFull?507:500;
      if(status===500)console.error('Internal request failure'); // never log headers, paths, request bodies or identity
      if(status===413||status===429)res.setHeader('Connection','close');
      if(status===429)res.setHeader('Retry-After','30');
      respond(res,status,{error:status===500?'Internal error':'Request rejected'});
    }finally{for(const release of releases.reverse())release();}
  });
  server.maxRequestsPerSocket=1000;
  return server;
}
