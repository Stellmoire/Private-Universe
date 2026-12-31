// #280: explicit UI copy; never translate authored data or route identifiers.
const localeKey='velour.locale.v1';
const localeCopy={
  ru:{choose:'Выберите язык',account:'Аккаунт',accountMenu:'Меню аккаунта',language:'Язык интерфейса',author:'Автор',reader:'Читатель',personal:'Личное пространство',universe:'Вселенная',shared:'Общая вселенная',space:'Моё пространство',characters:'Персонажи',workspace:'Пространство телефонов',loading:'Проверяем доступ…',adult:'Только для взрослых',adultMessage:'Приложение предназначено строго для лиц, достигших 18 лет. Здесь могут встречаться материалы и темы, не предназначенные для несовершеннолетних.',adultPrompt:'Подтвердите, что вам исполнилось 18 лет.',adultYes:'Мне есть 18 лет',adultNo:'Мне нет 18 лет',denied:'Доступ закрыт',adultDenied:'Приложение доступно только совершеннолетним.',logout:'Выйти',logoutLabel:'Выйти из аккаунта',login:'Войти через Telegram',loginPrompt:'Войдите через Telegram, чтобы открыть Velour.',telegramOnly:'Откройте мини-приложение через Telegram.',loginUnavailable:'Вход временно недоступен.',retry:'Повторить',loginFailed:'Не удалось войти. Повторите вход через Telegram.',profile:'Мой профиль',dossier:'Анкета персонажа',dossierOf:'Анкета: ',unseen:'Непросмотренных обновлений',myPhone:'Мой телефон',myCharacters:'Мои персонажи',noPhones:'Телефоны пока не созданы.',create:'Создать',preview:'Английские экраны телефонов и анкеты пока не готовы.'},
  en:{choose:'Choose your language',account:'Account',accountMenu:'Account menu',language:'Interface language',author:'Author',reader:'Reader',personal:'Personal space',universe:'Universe',shared:'Shared universe',space:'My Space',characters:'Characters',workspace:'Phone spaces',loading:'Checking access…',adult:'Adults only',adultMessage:'This app is strictly for people aged 18 or over. It may contain material and themes unsuitable for minors.',adultPrompt:'Confirm that you are at least 18 years old.',adultYes:'I am 18 or older',adultNo:'I am under 18',denied:'Access denied',adultDenied:'This app is available to adults only.',logout:'Sign out',logoutLabel:'Sign out of account',login:'Sign in with Telegram',loginPrompt:'Sign in with Telegram to open Velour.',telegramOnly:'Open the Mini App in Telegram.',loginUnavailable:'Sign-in is temporarily unavailable.',retry:'Retry',loginFailed:'Sign-in failed. Try signing in with Telegram again.',profile:'My profile',dossier:'Character dossier',dossierOf:'Dossier: ',unseen:'Unseen updates',myPhone:'My phone',myCharacters:'My characters',noPhones:'No phones have been created yet.',create:'Create',preview:'Some apps are not available in English in this preview yet.'}
};
const staticLocaleLabels=[["#viewer","aria-label","Просмотр фотографии","Photo viewer"],["#closeViewer","aria-label","Закрыть","Close"],["#favoritePhoto","aria-label","Избранное","Favorites"],["#viewerOptions summary","aria-label","Действия с фото","Photo actions"],["#zoomOut","aria-label","Уменьшить","Zoom out"],["#zoomIn","aria-label","Увеличить","Zoom in"],["#zoomOut .viewer-tool-label","text","Мельче","Zoom out"],["#zoomIn .viewer-tool-label","text","Крупнее","Zoom in"],["#deletePhoto","aria-label","Удалить фото","Delete photo"],["#toggleViewerChrome","aria-label","Скрыть элементы управления","Hide controls"],["#photo","alt","Фотография","Photo"],["#video","aria-label","Видео","Video"],["#details summary","text","Информация о фото","Photo information"],["#prev","aria-label","Предыдущая","Previous"],["#next","aria-label","Следующая","Next"],["#filmstrip","aria-label","Лента фотографий","Photo strip"],["#deleteTitle","text","Удалить фотографию?","Delete photo?"],["#deleteConfirm p","text","Фотография будет перемещена в корзину. Её можно восстановить в исходный альбом.","The photo will be moved to trash. It can be restored to the original album."],["#cancelDelete","text","Отмена","Cancel"],["#confirmDelete","text","Удалить","Delete"],["#galleryConfirmTitle","text","Подтвердите действие","Confirm action"],["#galleryConfirm button[value=cancel]","text","Отмена","Cancel"],["#galleryConfirmAccept","text","Подтвердить","Confirm"],["#duplicateTitle","text","Фотография уже существует","Photo already exists"],["#duplicatePreview","alt","Найденная фотография","Existing photo"],["#skipDuplicate","text","Пропустить","Skip"],["#reuseDuplicate","text","Добавить в этот альбом","Add to this album"]];
function syncStaticLocale(){for(const [selector,attribute,ru,en] of staticLocaleLabels){const node=document.querySelector(selector);if(!node)continue;const value=interfaceLocale==='en'?en:ru;if(attribute==='text')node.textContent=value;else node.setAttribute(attribute,value);}}
let interfaceLocale=null;
try{const stored=localStorage.getItem(localeKey);if(Object.hasOwn(localeCopy,stored))interfaceLocale=stored;}catch{}
const tr=key=>localeCopy[interfaceLocale||'ru'][key];
function selectLocale(value){
  if(!Object.hasOwn(localeCopy,value))return false;
  interfaceLocale=value;document.documentElement.lang=value;
  document.querySelector('#back')?.setAttribute('aria-label',value==='en'?'Back':'Назад');
  syncStaticLocale();
  try{localStorage.setItem(localeKey,value);}catch{}
  return true;
}
if(interfaceLocale){syncStaticLocale();document.documentElement.lang=interfaceLocale;document.querySelector('#back')?.setAttribute('aria-label',interfaceLocale==='en'?'Back':'Назад');}
const root=document.querySelector('#root'),status=document.querySelector('#status'),back=document.querySelector('#back'),roleLabel=document.querySelector('#role');
const viewer=document.querySelector('#viewer'),stage=document.querySelector('#stage'),photo=document.querySelector('#photo'),video=document.querySelector('#video'),position=document.querySelector('#position');
const telegramHost=window.Telegram?.WebApp;
const telegramPlatform=String(telegramHost?.platform||'').toLowerCase();
// Loading Telegram's SDK in a regular browser does not make it a Mini App.
const webapp=telegramHost&&(telegramHost.initData||['android','android_x','ios','tdesktop','macos','unigram','web','weba','webk'].includes(telegramPlatform))?telegramHost:null;
const browserHost=!webapp;
const desktopHost=browserHost?matchMedia('(hover:hover) and (pointer:fine)').matches:
  ['tdesktop','macos','unigram','web','weba','webk'].includes(telegramPlatform);
const mobileHost=!desktopHost&&(['android','android_x','ios'].includes(String(webapp?.platform||'').toLowerCase())||matchMedia('(hover:none) and (pointer:coarse)').matches);
document.body.classList.toggle('desktop-phone-host',desktopHost);
document.body.classList.toggle('browser-host',browserHost);
document.body.classList.toggle('mobile-phone-host',mobileHost);
const nativeBackAvailable=()=>!desktopHost&&Boolean(webapp?.BackButton)&&Boolean(webapp?.isVersionAtLeast?.('6.1'));
let keyboardNavigation=false;
document.addEventListener('keydown',e=>{if(e.key==='Tab'||e.key==='Escape')keyboardNavigation=true;},true);
document.addEventListener('pointerdown',()=>{keyboardNavigation=false;},true);
// A full document navigation separates in-flight canonical and personal
// requests, media URLs and caches. The server, not this flag, owns authorization.
let personalMode=new URLSearchParams(location.search).get('space')==='personal';
let personalScope='',workspacePending=false,workspaceNeedsReload=false,entryWrites=0;
const scopedPath=(path,personal=personalMode)=>personal&&path.startsWith('/api/')&&!path.startsWith('/api/personal/')&&!['/api/session','/api/me','/api/logout'].includes(path)?'/api/personal/'+path.slice(5):path;
async function switchWorkspace(personal){
  if(workspacePending||entryWrites||view!=='phones'||!role||personalMode===personal)return;
  const next=new URL(location.href);
  if(personal)next.searchParams.set('space','personal');else next.searchParams.delete('space');
  // Deeper routes have asynchronous operations bound to their original document.
  // Keep the existing document boundary after using a phone; fast-path only a clean entry document.
  if(workspaceNeedsReload){
    try{sessionStorage.setItem('velour.workspace.switch',JSON.stringify({target:next.search,at:Date.now()}));}catch{}
    location.assign(next.href);return;
  }
  workspacePending=true;phoneSelectId++;appearanceRefreshId++;
  const epoch=routeEpoch,generation=appearanceGeneration;
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  const intro=document.querySelector('#header>.entry-intro');
  intro?.setAttribute('aria-busy','true');
  const siblings=[...root.children].filter(node=>node!==intro);
  for(const node of siblings)node.inert=true;
  for(const button of intro?.querySelectorAll('button')||[])button.disabled=true;
  const logout=document.querySelector('#header>.browser-session-actions button');
  if(logout)logout.disabled=true;
  try{
    const [context,result]=await Promise.all([
      personal?api('/api/personal/context',{signal:controller.signal}):null,
      api('/api/phones'+appearanceQuery(),{signal:controller.signal},personal)
    ]);
    if(!role||view!=='phones'||epoch!==routeEpoch||generation!==appearanceGeneration||document.hidden||appearanceWasHidden)return;
    if(personal&&(!context||typeof context.scope!=='string'||!context.scope))throw new Error('Не удалось открыть пространство.');
    // Never carry private data or decoded media across scope boundaries.
    wallpaperChoices.clear();clearAppearanceCache();clearViewerImages();calendarSelections.clear();entryReturnY=0;albumReturnY=0;
    history.replaceState(null,'',next.href);
    personalMode=personal;personalScope=personal?context.scope:'';
    syncWorkspaceRole();paintPhones(result.items);archiveScroll().scrollTop=0;
  }catch(error){
    if(error.name==='AbortError')throw new Error('Пространство не загрузилось. Повторите попытку.');
    throw error;
  }finally{
    clearTimeout(timeout);controller.abort();workspacePending=false;
    intro?.removeAttribute('aria-busy');
    for(const node of siblings)node.inert=false;
    for(const button of intro?.querySelectorAll('button')||[])button.disabled=false;
    if(logout)logout.disabled=false;
    if(role&&appearanceWasHidden&&!document.hidden)void resumeAppearance();
  }
}
function syncWorkspaceRole(){
  roleLabel.hidden=personalMode;
  roleLabel.textContent=tr(role==='author'?'author':'reader');
  const account=document.querySelector('#header .browser-account-menu');
  if(account){
    account.querySelector('summary').textContent=browserHost?tr('account'):roleLabel.textContent;
    account.querySelector('summary').setAttribute('aria-label',tr('accountMenu'));
    account.querySelector('.browser-account-role').textContent=personalMode?tr('personal'):roleLabel.textContent;
    account.querySelector('.account-language-label').textContent=tr('language');
    for(const button of account.querySelectorAll('[data-locale]'))button.setAttribute('aria-pressed',String(button.dataset.locale===interfaceLocale));
    const logout=account.querySelector('.account-logout');
    if(logout){logout.textContent=tr('logout');logout.setAttribute('aria-label',tr('logoutLabel'));}
  }
}

let role=null,phones=[],phone=null,album=null,photos=[],cursor=null,view='phones',index=0,zoom=1,panX=0,panY=0,statusTimer,routeEpoch=0,busy=false,storyFilter=null,batch=null,uploadOpen=false;
let appearanceDate=null,appearanceRefreshId=0,phoneSelectId=0;
// Session-local display choice only. Never persist media refs or alter story date.
const wallpaperChoices=new Map();
const viewerImages=new Map(),VIEWER_IMAGE_LIMIT=16*1024*1024,VIEWER_IMAGE_TTL=90000;
// Reuse decoded thumbnails only after a fresh authorized listing. Bound all
// gallery/filmstrip reads below the server's per-user concurrency budget.
const galleryThumbs=new Map(),GALLERY_THUMB_TTL=120000,GALLERY_THUMB_LIMIT=64,GALLERY_THUMB_PIXELS=12*1024*1024;
const galleryThumbJobs=new Set(),galleryThumbQueue=[];
const GALLERY_THUMB_CONCURRENCY=4,GALLERY_THUMB_BYTES=4*1024*1024,GALLERY_THUMB_CACHE_BYTES=16*1024*1024;
let galleryThumbActive=0;
function dropGalleryThumb(key){
  const item=galleryThumbs.get(key);if(!item)return;
  galleryThumbs.delete(key);URL.revokeObjectURL(item.url);
}
function cancelGalleryThumbJobs(matches=()=>true){
  for(const job of galleryThumbJobs){
    if(!matches(job))continue;
    job.cancelled=true;clearTimeout(job.timer);job.controller?.abort();galleryThumbJobs.delete(job);
    if(job.img.dataset.thumbState==='loading')job.img.dataset.thumbState='cancelled';
  }
  for(let i=galleryThumbQueue.length-1;i>=0;i--)if(galleryThumbQueue[i].cancelled)galleryThumbQueue.splice(i,1);
  updateGalleryRetry();
}
function clearGalleryThumbnails({erase=false}={}){
  cancelGalleryThumbJobs();
  for(const key of galleryThumbs.keys())dropGalleryThumb(key);
  if(erase)for(const img of document.querySelectorAll('img[data-gallery-thumb]')){
    img.removeAttribute('src');img.dataset.thumbState='cancelled';
  }
  updateGalleryRetry();
}
function galleryThumbCurrent(job){
  return !job.cancelled&&job.generation===appearanceGeneration&&job.epoch===routeEpoch&&
    Boolean(role)&&!document.hidden&&!appearanceWasHidden&&!nativeInactive&&job.img.isConnected&&
    (!job.img.closest('#viewer')||viewer.open);
}
function updateGalleryRetry(){
  const button=root.querySelector('.gallery-thumb-retry');
  if(button)button.hidden=!root.querySelector('[data-thumb-state=error],[data-thumb-state=cancelled]');
}
function thumbFailure(job,state){
  if(galleryThumbCurrent(job)){
    job.img.removeAttribute('src');job.img.dataset.thumbState=state;
    job.img.closest('button')?.setAttribute('aria-description',state==='denied'?mediaLabel('Миниатюра недоступна'):mediaLabel('Не удалось загрузить миниатюру'));
    updateGalleryRetry();
  }
}
function retryGalleryThumb(job,delay){
  if(!galleryThumbCurrent(job)||job.attempt>=3)return false;
  job.timer=setTimeout(()=>{
    job.timer=null;
    if(galleryThumbCurrent(job)){galleryThumbQueue.push(job);pumpGalleryThumbs();}
    else galleryThumbJobs.delete(job);
  },delay);
  return true;
}
function pumpGalleryThumbs(){
  while(galleryThumbActive<GALLERY_THUMB_CONCURRENCY&&galleryThumbQueue.length){
    const job=galleryThumbQueue.shift();
    if(!galleryThumbCurrent(job)){galleryThumbJobs.delete(job);continue;}
    galleryThumbActive++;job.attempt++;
    void loadGalleryThumb(job).finally(()=>{galleryThumbActive--;pumpGalleryThumbs();});
  }
}
async function loadGalleryThumb(job){
  const {img,path,key}=job,controller=new AbortController();job.controller=controller;
  const timeout=setTimeout(()=>controller.abort(),15000);
  let candidate=null,scheduled=false,delay=job.attempt*400;
  try{
    const response=await fetch(path,{credentials:'same-origin',cache:'no-cache',redirect:'error',signal:controller.signal});
    if(!galleryThumbCurrent(job)){await response.body?.cancel().catch(()=>{});return;}
    if(controller.signal.aborted)throw Error('Thumbnail timeout');
    if(response.status===401){await response.body?.cancel().catch(()=>{});if(galleryThumbCurrent(job))expireArchiveSession();return;}
    if(response.status===403||response.status===404){await response.body?.cancel().catch(()=>{});thumbFailure(job,'denied');return;}
    if(!response.ok){
      const retry=response.headers.get('Retry-After');
      if(response.status===429&&retry!==null){
        const seconds=Number(retry),ms=Number.isFinite(seconds)?seconds*1000:Date.parse(retry)-Date.now();
        if(Number.isFinite(ms))delay=Math.max(250,Math.min(30000,ms));
      }
      await response.body?.cancel().catch(()=>{});
      if([429,500,502,503,504].includes(response.status))scheduled=retryGalleryThumb(job,delay);
      if(!scheduled)thumbFailure(job,'error');return;
    }
    const length=Number(response.headers.get('content-length'));
    if(length>GALLERY_THUMB_BYTES||!response.headers.get('content-type')?.startsWith('image/')){
      await response.body?.cancel().catch(()=>{});thumbFailure(job,'error');return;
    }
    const blob=await response.blob();
    if(!galleryThumbCurrent(job))return;
    if(controller.signal.aborted)throw Error('Thumbnail timeout');
    if(!blob.size||blob.size>GALLERY_THUMB_BYTES||!blob.type.startsWith('image/')){thumbFailure(job,'error');return;}
    candidate=URL.createObjectURL(blob);img.src=candidate;
    try{await img.decode();}catch{thumbFailure(job,'error');return;}
    if(!galleryThumbCurrent(job)){img.removeAttribute('src');return;}
    if(controller.signal.aborted)throw Error('Thumbnail timeout');
    const pixels=img.naturalWidth*img.naturalHeight;
    if(!pixels||pixels>GALLERY_THUMB_PIXELS){thumbFailure(job,'error');return;}
    dropGalleryThumb(key);
    galleryThumbs.set(key,{img,url:candidate,pixels,bytes:blob.size,expires:Date.now()+GALLERY_THUMB_TTL});candidate=null;
    let total=0,bytes=0;
    for(const entry of galleryThumbs.values()){total+=entry.pixels;bytes+=entry.bytes;}
    while(galleryThumbs.size>GALLERY_THUMB_LIMIT||total>GALLERY_THUMB_PIXELS||bytes>GALLERY_THUMB_CACHE_BYTES){
      const oldest=galleryThumbs.keys().next().value,entry=galleryThumbs.get(oldest);
      total-=entry.pixels;bytes-=entry.bytes;dropGalleryThumb(oldest);
    }
    img.dataset.thumbState='ready';updateGalleryRetry();
  }catch{
    if(galleryThumbCurrent(job)){img.removeAttribute('src');scheduled=retryGalleryThumb(job,delay);if(!scheduled)thumbFailure(job,'error');}
  }finally{
    clearTimeout(timeout);job.controller=null;if(candidate)URL.revokeObjectURL(candidate);
    if(!scheduled)galleryThumbJobs.delete(job);
  }
}
function galleryThumbnail(path,slot,alt,priority=false){
  const key=slot+'|'+path,now=Date.now();
  for(const [k,item] of galleryThumbs)if(item.expires<=now)dropGalleryThumb(k);
  const item=galleryThumbs.get(key);
  if(item?.img.complete&&item.img.naturalWidth&&item.img.naturalHeight){
    galleryThumbs.delete(key);galleryThumbs.set(key,item);item.img.alt=alt;return item.img;
  }
  if(item)dropGalleryThumb(key);
  const img=el('img');img.dataset.galleryThumb='';img.dataset.galleryPath=path;img.dataset.thumbState='loading';img.alt=alt;img.decoding='async';
  const job={img,path,key,generation:appearanceGeneration,epoch:routeEpoch,attempt:0,cancelled:false};
  galleryThumbJobs.add(job);
  // Wait for synchronous render to mount the element and open the viewer.
  queueMicrotask(()=>{
    if(!galleryThumbCurrent(job)){galleryThumbJobs.delete(job);return;}
    if(priority)galleryThumbQueue.unshift(job);else galleryThumbQueue.push(job);
    pumpGalleryThumbs();
  });
  return img;
}
// A confirmed move preserves immutable photo IDs and bytes. Re-key only
// decoded tile/film entries, never covers or unconfirmed copies. Rendering
// still requires a new authorized listing; scope/logout invalidation is unchanged.
function reuseMovedThumbnails(source,target,ids){
  const prefix=scopedPath('/api/albums/'+source+'/photos/'),next=scopedPath('/api/albums/'+target+'/photos/');
  for(const [key,item] of [...galleryThumbs]){
    const split=key.indexOf('|'),slot=key.slice(0,split),path=key.slice(split+1);
    if(!path.startsWith(prefix)||!path.endsWith('/thumbnail')||!/^(tile|film):\d+$/.test(slot))continue;
    const id=Number(path.slice(prefix.length,-'/thumbnail'.length));
    if(!Number.isSafeInteger(id)||slot.split(':')[1]!==String(id)||(ids&&!ids.has(id)))continue;
    const newPath=next+id+'/thumbnail',newKey=slot+'|'+newPath;
    dropGalleryThumb(newKey);galleryThumbs.delete(key);item.img.dataset.galleryPath=newPath;galleryThumbs.set(newKey,item);
  }
}
function galleryRetryButton(retry){
  const button=action(mediaLabel('Повторить миниатюры'),retry,'velour-plain gallery-thumb-retry');
  button.hidden=true;return button;
}
let viewerPath=null,viewerLoadId=0;
const clockStyles=['graphite','velvet','champagne','gunmetal','walnut'];
const prefsKey=id=>'velour.display.v1.'+(personalMode?'personal.'+personalScope+'.':'')+id;
function displayPrefs(id){
  try{const p=JSON.parse(localStorage.getItem(prefsKey(id))||'{}');
    return p&&typeof p==='object'&&!Array.isArray(p)?p:{};
  }catch{return {};}
}
function saveDisplayPrefs(id,patch){
  try{localStorage.setItem(prefsKey(id),JSON.stringify({...displayPrefs(id),...patch}));return true;}catch{notice(settingsLabel('Настройки устройства недоступны'));return false;}
}
// Short original interface effects; no external media or music.
const cues={
  walnut:{type:'sine',level:.045,lock:[[440,0,.06],[220,.045,.10]],unlock:[[262,0,.065],[392,.055,.12]],tap:[[440,0,.03]],open:[[330,0,.045],[494,.04,.08]],back:[[392,0,.045],[262,.04,.065]]},
  graphite:{type:'sine',level:.075,lock:[[510,0,.045],[260,.045,.085]],unlock:[[330,0,.065],[495,.06,.10]],tap:[[320,0,.028]],open:[[294,0,.045],[440,.035,.065]],back:[[440,0,.04],[294,.035,.055]]},
  velvet:{type:'sine',level:.065,lock:[[392,0,.10],[196,.055,.17]],unlock:[[220,0,.12],[330,.07,.15],[440,.14,.18]],tap:[[440,0,.05]],open:[[294,0,.07],[392,.05,.12]],back:[[392,0,.07],[247,.05,.12]]},
  champagne:{type:'triangle',level:.04,lock:[[1480,0,.038],[988,.055,.065]],unlock:[[1047,0,.055],[1568,.045,.095]],tap:[[1320,0,.028]],open:[[988,0,.035],[1480,.04,.055]],back:[[1480,0,.035],[1047,.035,.045]]},
  gunmetal:{type:'triangle',level:.065,lock:[[180,0,.055],[95,.035,.045]],unlock:[[240,0,.045],[360,.045,.055]],tap:[[155,0,.024]],open:[[180,0,.025],[270,.035,.045]],back:[[270,0,.025],[135,.035,.035]]}
};
let audioContext=null,lastCueAt=-Infinity,previewCueGeneration=0;
const previewOscillators=new Set();
function stopPreviewCue(){previewCueGeneration++;for(const osc of previewOscillators){try{osc.stop();}catch{} }previewOscillators.clear();}

function playCue(p,kind,{preview=false}={}){
  if(!p)return;
  if(preview)stopPreviewCue();const previewGeneration=previewCueGeneration;
  const prefs=displayPrefs(p.id);
  if(prefs.sound===false||(!preview&&['tap','open','back'].includes(kind)&&prefs.interactionSound===false))return;
  const cue=cues[p.theme]||cues.graphite;
  if(!cue[kind])return;
  const volume=Number.isFinite(prefs.volume)?Math.max(0,Math.min(1,prefs.volume)):0.75;
  if(!volume)return;
  // Avoid machine-gun effects during rapid repetitive taps.
  const now=performance.now();
  if(!preview&&kind==='tap'&&now-lastCueAt<45)return;
  lastCueAt=now;
  try{
    const C=window.AudioContext||window.webkitAudioContext;if(!C)return;
    audioContext??=new C();
    const ctx=audioContext;
    const play=()=>{
      if(ctx.state!=='running'||(preview&&(previewGeneration!==previewCueGeneration||nativeInactive||document.hidden)))return;
      const current=displayPrefs(p.id);
      if(current.sound===false||(!preview&&['tap','open','back'].includes(kind)&&current.interactionSound===false)||current.volume===0)return;
      const at=ctx.currentTime;
      for(const [hz,delay,duration] of cue[kind]){
        const osc=ctx.createOscillator(),gain=ctx.createGain(),start=at+delay;
        osc.type=cue.type;osc.frequency.setValueAtTime(hz,start);
        gain.gain.setValueAtTime(.0001,start);
        gain.gain.exponentialRampToValueAtTime(Math.max(.0002,cue.level*volume*(kind==='tap'?.6:1)),start+.006);
        gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
        osc.connect(gain);gain.connect(ctx.destination);
        if(preview)previewOscillators.add(osc);osc.onended=()=>{previewOscillators.delete(osc);osc.disconnect();gain.disconnect();};
        osc.start(start);osc.stop(start+duration+.01);
      }
    };
    if(ctx.state==='running')play();else Promise.resolve(ctx.resume()).then(play).catch(()=>{});
  }catch{/* Sound is optional; navigation must always work. */}
}
// One sound per deliberate activation. Native back and lock/unlock have their own handlers.
document.addEventListener('click',e=>{
  if(!e.isTrusted||!phone||view==='lock'||view==='phones')return;
  const target=e.target instanceof Element?e.target.closest('button,summary,input[type=checkbox],input[type=radio],select,a[href]'):null;
  if(!target||target.disabled||target.matches(':disabled,[aria-disabled=true],#back,[data-sound=none],.lock-unlock'))return;
  if(!target.closest('#root,#viewer,#deleteConfirm,#duplicateConfirm,#galleryConfirm'))return;
  const kind=target.matches('.app,.photo-widget,.album-card,.chat-row,.item,.tile')?'open':['closeViewer','prev'].includes(target.id)?'back':target.id==='next'?'open':'tap';
  playCue(phone,kind);
},true);
function applyDisplay(p){
  const pref=displayPrefs(p?.id);
  document.body.dataset.clockStyle=clockStyles.includes(pref.clock)?pref.clock:(p?.theme||'graphite');
  document.body.dataset.widgetSize=['compact','large'].includes(pref.widgetSize)?pref.widgetSize:'standard';
}
function cropKey(p,kind){return p.cropPairMode==='before'?kind+'Before':p.cropPairMode==='after'?kind+'After':kind;}
function cropPreference(p,kind){
  const prefs=displayPrefs(p.id),key=cropKey(p,kind),ref=p[kind==='homeCrop'?'wallpaper':'lockscreen'];
  const candidate=prefs[key];
  return key===kind?candidate:(candidate?.photoId===ref?.id?candidate:prefs[kind]);
}
function applyComposition(node,p,kind,decoded=null){
  const pref=cropPreference(p,kind);
  if(!pref||typeof pref!=='object')return;
  const x=Number.isFinite(pref.x)?Math.min(100,Math.max(0,pref.x)):50;
  const y=Number.isFinite(pref.y)?Math.min(100,Math.max(0,pref.y)):(kind==='homeCrop'?0:50);
  node.style.backgroundPosition=x+'% '+y+'%';
  if(pref.fit==='contain')node.style.backgroundSize='contain';
  else if(pref.fit==='zoom'){
    const zoom=Number.isFinite(pref.zoom)?Math.max(1,Math.min(3,pref.zoom)):1.2;
    const ref=p[kind==='homeCrop'?'wallpaper':'lockscreen'];
    if(!ref)return;
    const fit=item=>{
      if(!item||!node.isConnected||!item.width||!item.height||cropPreference(p,kind)?.fit!=='zoom')return;
      const w=node.clientWidth,h=node.clientHeight;
      if(w>0&&h>0){const factor=Math.max(w/item.width,h/item.height)*zoom;
        node.style.backgroundSize=Math.ceil(item.width*factor)+'px '+Math.ceil(item.height*factor)+'px';}
    };
    // Use dimensions of the already decoded screen variant, not another original download.
    if(decoded)requestAnimationFrame(()=>fit(decoded));
    else void appearanceImage(ref,'screen').then(item=>requestAnimationFrame(()=>fit(item)));
  }
}
const appearanceQuery=()=>appearanceDate?'?appearanceDate='+encodeURIComponent(appearanceDate):'';
let editablePhones=new Set(),privateAICapable=false,sharedAICapable=false,sharedAITurnCapable=false,interlocutorCapable=false;
const scopedEditor=()=>!personalMode&&editablePhones.has(phone?.id)&&['dossier','settings','albums','photos','text-app','messenger','chat','still'].includes(view);
const fullAuthor=()=>role==='author'||(personalMode&&Boolean(role));
const author=()=>fullAuthor()||scopedEditor();
let selecting=false,selectedPhotos=new Set();
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
function action(text,fn,cls=''){const b=el('button',cls,text);b.type='button';b.addEventListener('click',()=>Promise.resolve(fn()).catch(fail));return b;}
function notice(text){status.textContent=text;clearTimeout(statusTimer);if(text)statusTimer=setTimeout(()=>status.textContent='',5500);}
const errorEnglish={"Не удалось открыть пространство.":"Could not open workspace.","Пространство не загрузилось. Повторите попытку.":"Workspace did not load. Try again.","Альбом не пуст. Сначала перенесите фотографии.":"Album is not empty. Move the photos first.","Подтвердите открытие закрытого альбома.":"Confirm opening the private album.","В целевом альбоме уже есть такие фотографии. Ничего не изменено.":"The destination album already contains these photos. Nothing changed.","Нельзя переносить закрытые фотографии в открытый альбом.":"Private photos cannot be moved to a public album.","Конфликт операции.":"Operation conflict.","Сессия истекла. Откройте приложение заново.":"Session expired. Reopen the app.","Сессия истекла. Войдите снова.":"Session expired. Sign in again.","Доступ запрещён.":"Access denied.","Файл превышает текущий лимит Telegram или приложения. Ничего не сохранено.":"File exceeds the current Telegram or app limit. Nothing was saved.","Достигнут лимит текстовых записей пространства.":"Workspace text record limit reached.","Лимит хранилища или свободного места достигнут.":"Storage or free space limit reached.","Формат не поддерживается, файл повреждён или видео превышает допустимую длительность/разрешение.":"Unsupported format, damaged file or video exceeds the allowed duration or resolution.","Обработка временно недоступна. Повторите позже.":"Processing temporarily unavailable. Try again later.","Не удалось выполнить запрос (":"Request failed (","Некорректный адрес входа.":"Invalid sign-in address.","Не удалось проверить сессию.":"Could not verify session.","Откройте мини-приложение через Telegram.":"Open the Mini App in Telegram.","Доступ недоступен.":"Access unavailable.","Закрытый архив":"Private archive","Повторить":"Retry","Не удалось выполнить действие":"Could not complete the action."};
function localizedError(message){if(interfaceLocale!=='en')return message||'Не удалось выполнить действие';return message?(errorEnglish[message]??dossierEnglish[message]??aiEnglish[message]??settingsEnglish[message]??mediaEnglish[message]??appEnglish[message]??handsetEnglish[message]??(/[А-Яа-яЁё]/.test(message)?'Could not complete the action.':message)):'Could not complete the action.';}
function fail(error){notice(localizedError(error?.message));}
function header(title,desc){const h=el('div');h.append(el('h1','',title));if(desc)h.append(el('p','muted',desc));return h;}
async function api(path,options={},personal=personalMode){
  const transferContext=options.method==='POST'&&/^\/api\/albums\/\d+\/transfer$/.test(path)?{epoch:routeEpoch,generation:appearanceGeneration,scope:personalScope,role}:null;
  const url=scopedPath(path,personal),init={credentials:'same-origin',cache:'no-store',...options};
  const retryable=(!options.method||options.method==='GET')&&!options.signal;
  let res;
  for(let attempt=0;;attempt++){
    try{res=await fetch(url,init);}
    catch(error){if(!retryable||attempt||!(error instanceof TypeError))throw error;}
    if(res&&(!retryable||attempt||![502,504].includes(res.status)))break;
    // A transient gateway failure may coincide with a container restart.
    // Retry reads once only; never replay a write or an authorization denial.
    await res?.body?.cancel().catch(()=>{});
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  if(res.status===409&&/\/dossier(?:\?|$)/.test(path)){
    const conflict=await res.json().catch(()=>({}));
    if(conflict.error==='dossier_source_changed')throw new Error(dossierLabel('Оригинал изменился. Откройте редактор заново, чтобы сверить перевод.'));
    throw new Error(localizedError('Конфликт операции.'));
  }
  if(res.status===400&&/\/dossier(?:\?|$)/.test(path)){
    const data=await res.json().catch(()=>({}));
    const error=new Error(({dossier_field:'Проверьте длину и формат поля.',dossier_explanation:'Для пояснения нужны заполненный параметр, текст и достоверность.',dossier_sources:'Проверьте каталог источников и номера ссылок.',dossier_translation_mismatch:'Проверьте соответствие полей, источников, достоверности и привязок перевода оригиналу.'})[data.error]||'Проверьте поля и размер анкеты.');
    error.dossierField=typeof data.field==='string'?data.field:null;throw error;
  }
  if(!res.ok&&path.startsWith('/api/personal/ai/')&&res.status!==401){
    const error=new Error(({400:aiLabel('Проверьте поля и размер сообщения.'),403:aiLabel('Нет разрешения на действие или сообщение отклонено.'),404:aiLabel('Диалог с ИИ или утверждённая личность недоступны.'),409:aiLabel('Состояние изменилось или запрос уже обрабатывается. Обновите историю.'),413:aiLabel('Контекст слишком объёмный.'),503:aiLabel('Ответ не получен. Проверьте историю; расход мог сохраниться.'),507:aiLabel('Достигнут лимит хранения.')})[res.status]||aiLabel('Не удалось выполнить AI-запрос (')+res.status+').');
    error.status=res.status;throw error;
  }
  if(!res.ok&&path.startsWith('/api/personal/interlocutors')&&res.status!==401){const error=new Error(({400:aiLabel('Проверьте поля и размер анкеты.'),404:aiLabel('Личность или утверждённый персонаж недоступны.'),409:aiLabel('Анкета или отношения изменились в другом редакторе.'),507:aiLabel('Достигнут лимит хранения.')})[res.status]||aiLabel(localizedError('Не удалось выполнить запрос ('))+res.status+').');error.status=res.status;throw error;}
  if(!res.ok&&path.includes('/studio/')&&res.status!==401){const error=new Error(({400:aiLabel('Проверьте поля и размер личности.'),403:aiLabel('Доступ к студии отозван.'),404:aiLabel('Студия недоступна или версия не найдена.'),409:aiLabel('Черновик изменён в другом редакторе. Загрузите актуальную версию перед сохранением.'),413:aiLabel('Личность слишком объёмная.'),507:aiLabel('Достигнут лимит версий или хранилища.')})[res.status]||aiLabel(localizedError('Не удалось выполнить запрос ('))+res.status+').');error.status=res.status;throw error;}
  if(res.status===409){const data=await res.json();if(data.duplicate&&Array.isArray(data.locations))return data;throw new Error(({ 'not-empty':localizedError('Альбом не пуст. Сначала перенесите фотографии.'),confirm:localizedError('Подтвердите открытие закрытого альбома.'),'duplicate':localizedError('В целевом альбоме уже есть такие фотографии. Ничего не изменено.'),restricted:localizedError('Нельзя переносить закрытые фотографии в открытый альбом.')})[data.albumConflict]||localizedError('Конфликт операции.'));}
  if(!res.ok){
    if(res.status===401){expireArchiveSession();throw new Error(localizedError('Сессия истекла. Откройте приложение заново.'));}
    if(res.status===403){clearAppearanceCache();clearGalleryThumbnails({erase:true});clearViewerImages();if(viewer.open)viewer.close();throw new Error(localizedError('Доступ запрещён.'));}
    if(res.status===413)throw new Error(localizedError('Файл превышает текущий лимит Telegram или приложения. Ничего не сохранено.'));
    if(res.status===507)throw new Error(path.includes('/text-apps/')?localizedError('Достигнут лимит текстовых записей пространства.'):localizedError('Лимит хранилища или свободного места достигнут.'));
    if(res.status===422)throw new Error(localizedError('Формат не поддерживается, файл повреждён или видео превышает допустимую длительность/разрешение.'));
    if(res.status===503)throw new Error(localizedError('Обработка временно недоступна. Повторите позже.'));
    throw new Error(localizedError('Не удалось выполнить запрос (')+res.status+').');
  }
  const mediaDelete=options.method==='DELETE'&&!/\/conversations\/\d+(?:\/messages\/\d+)?$/.test(path);
  const mediaMutation=options.method==='POST'&&(/\/(transfer|photo-batch|settings)$/.test(path));
  if(options.method==='POST'&&(path==='/api/session'||path==='/api/logout'))wallpaperChoices.clear();
  const preserveTransferThumbs=Boolean(transferContext&&transferContext.epoch===routeEpoch&&transferContext.generation===appearanceGeneration&&transferContext.scope===personalScope&&transferContext.role===role&&personal===personalMode&&!document.hidden&&!nativeInactive&&!appearanceWasHidden);
  if(mediaDelete||mediaMutation||options.method==='POST'&&(path.endsWith('/appearance')||path==='/api/logout'||path==='/api/session'))clearAppearanceCache({preserveThumbnails:preserveTransferThumbs});
  if(mediaDelete||options.method==='POST'&&(/\/(transfer|photo-batch)$/.test(path)||path==='/api/logout'||path==='/api/session'||path.endsWith('/settings')&&Object.hasOwn(JSON.parse(options.body||'{}'),'restricted')))clearViewerImages();
  return res.json();
}
const post=(path,value)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
let handsetPicker=null;
let chatReadCleanup=null,dossierResume=null,dossierChromeCleanup=null,textAppLifecycle=null,studioDialog=null,privateAIDialog=null,interlocutorDialog=null;
let calendarMonthRequest=null,calendarDayRequest=null,chroniclePreviewCleanup=null;
function cancelCalendarRequests(){calendarMonthRequest?.abort();calendarDayRequest?.abort();calendarMonthRequest=calendarDayRequest=null;}
function setView(next){
  stopPreviewCue();closeHandsetPicker();chroniclePreviewCleanup?.();chroniclePreviewCleanup=null;
  closeDossierPortraitPreview();
  root.querySelector('.dossier-source-dialog[open]')?.close();
  const accountMenu=document.querySelector('#header .browser-account-menu');if(accountMenu)accountMenu.open=false;
  document.querySelector('#header>.entry-intro')?.remove();
  cancelGalleryThumbJobs();
  dossierChromeCleanup?.();dossierChromeCleanup=null;
  if(next!=='phones')workspaceNeedsReload=true;
  if(!(dossierRelationBack?.kind==='phone'&&dossierRelationBack.scope===personalMode&&dossierRelationBack.targetId===phone?.id&&['lock','phone','hardware','albums','photos','settings','messenger','chat','app-library','home-editor','chronicle','calendar','still','text-app'].includes(next)))dossierRelationBack=null;
  root.querySelector('.crop-editor[open]')?.closeCrop?.();studioDialog?.close(true);privateAIDialog?.close();interlocutorDialog?.close();dossierResume=null;textAppLifecycle=null;closeGalleryConfirmation();cancelCalendarRequests();
  if(view!==next){archiveScroll().scrollTop=0;archiveViewport.scrollTop=0;root.scrollTop=0;}
  if(viewer.open)viewer.close();clearViewerImages();chatReadCleanup?.();chatReadCleanup=null;if(view==='hardware'){stopHardware();hardwareReset=null;}routeEpoch++;view=next;syncNativeSwipes(next);document.body.dataset.screen=next;document.body.classList.toggle('desktop-handset-active',desktopHost&&handsetViews.has(next));document.body.dataset.phoneTheme=next!=='phones'&&Object.hasOwn(profiles,phone?.theme)?phone.theme:'graphite';document.body.classList.toggle('native-lock-navigation',['lock','phone','hardware'].includes(next)&&nativeBackAvailable());applyDisplay(next==='phones'?null:phone);syncNativePalette();back.hidden=next==='phones';if(webapp?.BackButton){if(back.hidden||!nativeBackAvailable())webapp.BackButton.hide();else webapp.BackButton.show();}syncSystemNavigation(next);const epoch=routeEpoch;if(dossierRelationBack?.kind==='phone')dossierRelationBack.epoch=epoch;if(keyboardNavigation)requestAnimationFrame(()=>{if(epoch===routeEpoch&&!root.contains(document.activeElement)&&!document.querySelector('dialog[open]'))root.focus({preventScroll:true});});return routeEpoch;}
function row(label,sub,fn,initial){
  const b=action('',fn,'item');
  const labelNode=el('span','',label);
  if(sub)labelNode.append(el('span','sub',sub));
  b.append(el('span','initial',initial),labelNode,el('span','arrow','›'));return b;
}
function createForm(label,submit,{restricted=false}={}){
  const form=el('form');const input=el('input');input.type='text';input.placeholder=label;input.setAttribute('aria-label',label);input.required=true;input.maxLength=100;
  const save=el('button','primary',mediaLabel('Создать'));save.type='submit';form.append(input);
  let checkbox;
  if(restricted){const l=el('label');checkbox=el('input');checkbox.type='checkbox';l.append(checkbox,document.createTextNode(mediaLabel('Закрытый альбом · только автор')));form.append(l);}
  form.append(save);
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{await submit(input.value,Boolean(checkbox?.checked));}catch(err){fail(err);}finally{save.disabled=false;}};
  return form;
}
function setUnseenBadge(container,count,label=mediaLabel("Непросмотренных фото")){
  const existing=container.querySelector(':scope > .unseen-badge');
  if(count>0){
    if(existing){existing.textContent=count>99?'99+':String(count);existing.setAttribute('aria-label',label+': '+count);existing.title=label+': '+count;}
    else container.append(unseenBadge(count,label));
  }else existing?.remove();
}
function unseenBadge(count,label){
  const badge=el('span','unseen-badge',count>99?'99+':String(count));
  badge.setAttribute('aria-label',label+': '+count);badge.title=label+': '+count;
  return badge;
}
function appearanceSignature(p){
  return JSON.stringify([p.id,p.name,p.theme,p.avatar,p.lockscreen,p.wallpaper]);
}
function entryCreateCard(label,description,glyph,inputLabel,submit){
  const details=el('details','entry-manage entry-create');
  const summary=el('summary','entry-create-summary');
  const graphic=el('span','entry-create-icon');graphic.append(icon(glyph));
  const copy=el('span','entry-create-copy');
  copy.append(el('strong','entry-create-label',label),el('span','entry-create-description',description));
  const chevron=el('span','entry-create-chevron','›');chevron.setAttribute('aria-hidden','true');
  summary.append(graphic,copy,chevron);
  // Keep the catalogue in place underneath the author-only creation sheet.
  summary.setAttribute('aria-haspopup','dialog');details.append(summary);
  details.addEventListener('toggle',()=>{
    if(!details.open){
      if(handsetPicker?.trigger===summary)closeHandsetPicker();
      return;
    }
    if(handsetPicker?.trigger===summary)return;
    const file=el('input');file.type='file';file.accept='image/png,image/jpeg,image/webp,image/gif';file.setAttribute('aria-label',pickerText('Обложка персонажа (необязательно)','Character cover (optional)'));
    const cover=el('div','entry-cover-field');cover.append(el('span','',pickerText('Обложка (необязательно)','Cover (optional)')));
    const control=el('label','entry-cover-control'),art=el('span','entry-cover-art'),image=el('img');
    image.alt='';image.hidden=true;art.append(icon('gallery'),image);
    const copy=el('span','entry-cover-copy'),coverName=el('strong','',pickerText('Выбрать фото','Choose photo'));
    copy.append(coverName,el('small','muted',pickerText('PNG, JPEG, WebP, GIF','PNG, JPEG, WebP, GIF')));
    control.append(art,copy,file);cover.append(control);
    let previewURL=null;
    const clearPreview=()=>{image.removeAttribute('src');image.hidden=true;if(previewURL)URL.revokeObjectURL(previewURL);previewURL=null;};
    const remove=action(pickerText('Убрать фото','Remove photo'),()=>{file.value='';file.onchange();},'velour-plain entry-cover-remove');remove.hidden=true;cover.append(remove);
    file.onchange=()=>{
      clearPreview();const selected=file.files[0];remove.hidden=!selected;
      coverName.textContent=selected?.name||pickerText('Выбрать фото','Choose photo');
      if(selected&&['image/png','image/jpeg','image/webp','image/gif'].includes(selected.type)&&selected.size<=16*1024*1024){
        previewURL=URL.createObjectURL(selected);image.src=previewURL;image.hidden=false;
      }
    };
    image.onerror=clearPreview;
    const form=createForm(inputLabel,async name=>{
      if(workspacePending||entryWrites||view!=='phones'||!details.isConnected||!role)return;
      entryWrites++;
      const scope=personalMode,epoch=routeEpoch,generation=appearanceGeneration,currentRole=role,selected=file.files[0]||null;
      const alive=()=>view==='phones'&&routeEpoch===epoch&&scope===personalMode&&role===currentRole&&generation===appearanceGeneration&&!nativeInactive&&!document.hidden&&form.isConnected;
      file.disabled=remove.disabled=true;
      try{await submit(name,selected,alive,scope);}finally{entryWrites--;file.disabled=remove.disabled=false;}
    });
    const cancel=action(dossierLabel('Отмена'),closeHandsetPicker,'velour-plain');
    form.insertBefore(cover,form.querySelector('button[type=submit]'));
    form.append(el('p','muted entry-cover-note',pickerText('Фото станет аватаром. Оригинал попадёт в закрытый альбом; аватар виден тем, кому доступен телефон.','The photo becomes the avatar. Its original stays in a private album; the avatar is visible to people who can access the phone.')),cancel);
    const opened=openHandsetPicker(summary,label.replace(/^\+\s*/,''),body=>{
      body.append(el('p','muted',description),form);
    },{mount:details,onClose:()=>{clearPreview();details.open=false;},className:'entry-create-dialog'});
    if(!opened){details.open=false;return;}
    form.querySelector('input').focus({preventScroll:true});
  });
  return details;
}
const archiveViewport=document.querySelector('#archive-viewport');
// Desktop-only virtual OS navigation. Keep actual host controls independent.
let systemBar=null,recentDialog=null,recentScope=null,recentApps=[];
const recentRouteKeys={settings:'settings',messenger:'messenger',chat:'messenger',albums:'gallery',photos:'gallery',calendar:'calendar',chronicle:'notes',still:'social'};
const recentLimit=8;
function closeRecentApps(){
  if(recentDialog){const dialog=recentDialog;recentDialog=null;if(dialog.open)dialog.close();dialog.remove();}
}
function clearSystemRecents(){closeRecentApps();recentScope=null;recentApps=[];}
function recentKeyAllowed(key){
  return Boolean(phone&&((inventory[phone.theme]||inventory.graphite).includes(key))&&
    (Object.hasOwn(textAppLabels,key)||['gallery','settings','messenger','calendar','social'].includes(key)));
}
function rememberRecent(key){
  if(!desktopHost||!recentScope||!recentKeyAllowed(key))return;
  recentApps=[key,...recentApps.filter(k=>k!==key)].slice(0,recentLimit);
}
function systemActionAllowed(){
  return desktopHandset()&&Boolean(role&&phone)&&!busy&&!back.disabled&&!backPending&&!document.hidden&&!nativeInactive&&!appearanceWasHidden&&!document.querySelector('dialog[open]');
}
function systemHome(){
  if(!systemActionAllowed())return;
  if(view==='lock'){playCue(phone,'unlock');showPhone(phone,{unlocked:true});}
  else if(view!=='phone')showPhone(phone);
}
const systemEnglish={"Недавние приложения":"Recent apps","Закрыть недавние приложения":"Close recent apps","Телефон заблокирован.":"Phone is locked.","Недавно открытых приложений пока нет.":"No recent apps yet.","Все персонажи":"All characters","Управление телефоном":"Phone controls","Назад":"Back","Домой":"Home"};
const systemLabel=label=>interfaceLocale==='en'?(systemEnglish[label]??label):label;
function systemRecentApps(){
  if(!systemActionAllowed())return;
  const dialog=el('dialog','system-recent-dialog');
  dialog.setAttribute('aria-label',systemLabel('Недавние приложения'));
  const scope=recentScope,p=phone.id,epoch=routeEpoch;
  const valid=()=>recentScope===scope&&phone?.id===p&&routeEpoch===epoch&&role&&!busy&&!back.disabled&&!document.hidden&&!nativeInactive&&!appearanceWasHidden;
  const finish=fn=>{if(!valid()){closeRecentApps();return;}closeRecentApps();Promise.resolve().then(()=>{if(valid())return fn();}).catch(fail);};
  const heading=el('div','system-recent-heading');
  heading.append(el('h2','',systemLabel('Недавние приложения')));
  const close=action('×',closeRecentApps,'velour-plain system-recent-close');close.setAttribute('aria-label',systemLabel('Закрыть недавние приложения'));heading.append(close);
  dialog.append(heading);
  const items=el('div','system-recent-list');
  const keys=view==='lock'?[]:recentApps.filter(recentKeyAllowed);
  for(const key of keys){
    const app=appByKey(key);
    const b=action('',()=>finish(()=>launchHandsetApp(key)),'system-recent-item velour-plain');
    b.append(launcherIcon(key),el('span','',app[1]),el('span','system-recent-arrow','›'));items.append(b);
  }
  if(!keys.length)items.append(el('p','muted',view==='lock'?systemLabel('Телефон заблокирован.'):systemLabel('Недавно открытых приложений пока нет.')));
  dialog.append(items,action(systemLabel('Все персонажи'),()=>finish(showPhones),'system-recent-exit velour-plain'));
  recentDialog=dialog;document.body.append(dialog);
  dialog.addEventListener('close',()=>{if(recentDialog===dialog)recentDialog=null;dialog.remove();if(systemBar?.isConnected&&!systemBar.hidden)systemBar.querySelector('[data-system=recent]')?.focus({preventScroll:true});},{once:true});
  dialog.showModal();
}
function syncSystemNavigation(next){
  closeRecentApps();
  const active=desktopHost&&handsetViews.has(next)&&Boolean(phone&&role);
  const header=document.querySelector('#header');
  if(!active){
    if(systemBar){header.prepend(back);back.textContent='←';systemBar.remove();systemBar=null;}
    clearSystemRecents();document.body.classList.remove('system-navigation-active');return;
  }
  const scope=String(personalMode)+':'+String(personalScope)+':'+phone.id;
  if(recentScope!==scope){clearSystemRecents();recentScope=scope;}
  if(!systemBar){
    systemBar=el('nav','system-navigation');systemBar.setAttribute('aria-label',systemLabel('Управление телефоном'));
    back.textContent='';back.append(el('span','system-back-glyph'));back.title=systemLabel('Назад');
    const home=action('',systemHome,'velour-plain system-home');home.dataset.system='home';home.setAttribute('aria-label',systemLabel('Домой'));home.title=systemLabel('Домой');home.append(el('span','system-home-glyph'));
    const recent=action('',systemRecentApps,'velour-plain system-recent');recent.dataset.system='recent';recent.setAttribute('aria-label',systemLabel('Недавние приложения'));recent.title=systemLabel('Недавние приложения');recent.append(el('span','system-recent-glyph'));
    systemBar.append(back,home,recent);archiveViewport.append(systemBar);
  }
  document.body.classList.add('system-navigation-active');
  rememberRecent(recentRouteKeys[next]);
}
const handsetViews=new Set(['lock','phone','hardware','albums','photos','settings','messenger','chat','app-library','home-editor','chronicle','calendar','still','text-app']);
function desktopHandset(){return desktopHost&&document.body.classList.contains('desktop-handset-active');}
function archiveScroll(){
  if(desktopHandset())return root;
  return document.body.classList.contains('telegram-fullscreen')&&['phones','dossier','albums','photos'].includes(view)?archiveViewport:document.scrollingElement;
}
// A single navigation rail follows the actual reading scrollport. Do not
// remove tab stops or duplicate controls; keyboard focus always reveals it.
const wideDossier=()=>matchMedia('(min-width:1200px) and (min-height:620px)').matches;
function followDossierChrome(tabs,reading){
  const controller=new AbortController(),signal=controller.signal;
  let previous=archiveScroll().scrollTop,direction='down';
  const update=()=>{
    if(!tabs.isConnected||view!=='dossier'){controller.abort();return;}
    const scroller=archiveScroll(),y=Math.max(0,scroller.scrollTop);
    if(Math.abs(y-previous)>=12){direction=y>previous?'down':'up';previous=y;}
    const top=scroller===archiveViewport?archiveViewport.getBoundingClientRect().top:0;
    const pinned=reading.getBoundingClientRect().top<=top+8;
    const next=wideDossier()?'sidebar':!pinned?'inline':direction==='up'?'floating':'hidden';
    if(tabs.dataset.scrollChrome!==next)tabs.dataset.scrollChrome=next;
  };
  tabs.revealAfterRestore=()=>{previous=archiveScroll().scrollTop;direction='up';update();};
  window.addEventListener('scroll',update,{passive:true,signal});
  archiveViewport.addEventListener('scroll',update,{passive:true,signal});
  window.addEventListener('resize',update,{passive:true,signal});
  update();
  return ()=>{controller.abort();delete tabs.revealAfterRestore;};
}
let entryReturnY=0;
function paintPhones(items){
  const returning=view!=='phones',scroll=returning?entryReturnY:archiveScroll().scrollTop;
  const epoch=setView('phones');phone=null;album=null;phones=items;
  reconcileAppearanceCache(items);
  const intro=el('section','entry-intro');
  const heading=el('h1','archive-heading',tr(personalMode?'space':'characters'));
  const spaces=el('nav','velour-segments workspace-segments');spaces.setAttribute('aria-label',tr('workspace'));
  for(const [label,isPersonal] of [[tr('universe'),false],[tr('space'),true]]){
    const b=action(label,()=>switchWorkspace(isPersonal),'velour-plain');
    b.setAttribute('aria-current',personalMode===isPersonal?'page':'false');b.setAttribute('aria-description',tr(isPersonal?'personal':'shared'));spaces.append(b);
  }
  intro.append(spaces);
  if(!document.querySelector('#header>.browser-session-actions')){
    const sessionActions=el('div','browser-session-actions');
    const logout=action('Выйти',async()=>{
      if(workspacePending||entryWrites||view!=='phones'||!role)return;
      logout.disabled=true;entryWrites++;
      try{await post('/api/logout',{});expireArchiveSession();location.replace('/');}
      finally{entryWrites--;logout.disabled=false;}
    },'velour-plain');
    logout.classList.add('account-logout');
    const account=el('details','browser-account-menu'),summary=el('summary');
    const panel=el('div','browser-account-panel');
    const languages=el('div','account-language-options');
    languages.append(el('span','account-language-label',tr('language')));
    for(const [value,label] of [['ru','Русский'],['en','English']]){
      const button=action(label,()=>{
        if(workspacePending||entryWrites||view!=='phones'||!role||interfaceLocale===value)return;
        if(!selectLocale(value))return;
        account.open=false;syncWorkspaceRole();paintPhones(phones);summary.focus({preventScroll:true});
      },'velour-plain account-language-choice');
      button.dataset.locale=value;button.lang=value;languages.append(button);
    }
    panel.append(el('span','browser-account-role'),languages);
    if(browserHost)panel.append(logout);
    account.append(summary,panel);sessionActions.append(account);document.querySelector('#header').append(sessionActions);
    syncWorkspaceRole();
    document.addEventListener('pointerdown',e=>{if(account.open&&!account.contains(e.target))account.open=false;});
    account.addEventListener('keydown',e=>{if(e.key==='Escape'&&account.open){e.preventDefault();e.stopPropagation();account.open=false;summary.focus();}});
  }
  const list=el('div','phone-picker');
  const selfList=personalMode?el('div','phone-picker'):null;
  for(const p of phones){
    const b=action('',async()=>{
      if(Number(b.dataset.opening)===phoneSelectId)return;
      const route=routeEpoch,selection=++phoneSelectId,generation=appearanceGeneration;
      b.dataset.opening=String(selection);b.setAttribute('aria-busy','true');
      try{
        // Use fresh server-authorized references, not the closure of a stale card.
        const current=await api('/api/phones/'+p.id+'/appearance'+appearanceQuery());
        if(selection!==phoneSelectId||route!==routeEpoch||generation!==appearanceGeneration||nativeInactive||document.hidden||view!=='phones'||!role)return;
        appearanceWasHidden=false;reconcilePhoneAppearance(p,current);
        entryReturnY=archiveScroll().scrollTop;showLock(current);
      }finally{
        if(b.dataset.opening===String(selection)){delete b.dataset.opening;b.removeAttribute('aria-busy');}
      }
    },'phone-card');b.dataset.profile=p.theme;b.dataset.phoneId=String(p.id);
    const portrait=el('span','phone-portrait');
    const fallback=el('span','portrait-initial',p.name.trim().slice(0,1).toUpperCase());fallback.setAttribute('aria-hidden','true');portrait.append(fallback);
    if(p.avatar){
      const img=el('img','picker-avatar');img.alt='';img.hidden=true;
      portrait.append(img);bindAppearance(img,p.avatar,'portrait',true);
    }
    const label=el('span','portrait-name');label.append(el('span','portrait-name-text',p.name));label.title=p.name;portrait.append(label);b.append(portrait);
    setUnseenBadge(b,p.unseenPhotos+(p.unseenMessages||0),tr('unseen'));
    const shell=el('div','phone-card-shell');
    const info=action('',()=>showDossier(p,appearanceDate),'phone-dossier-action');const infoGlyph=el('span','symbol');infoGlyph.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>';info.append(infoGlyph);
    info.setAttribute('aria-label',tr(personalMode&&p.kind==='self'?'profile':'dossier'));info.setAttribute('aria-describedby','portrait-name-'+p.id);
    info.title=tr('dossierOf')+p.name;label.id='portrait-name-'+p.id;
    shell.append(b,info);(personalMode&&p.kind==='self'?selfList:list).append(shell);
  }
  document.querySelector('#header').append(intro);
  const nodes=[heading];
  if(personalMode){
    const own=el('section','workspace-section workspace-own');own.append(el('h2','',tr('myPhone')));
    if(selfList.childElementCount)own.append(selfList);
    else own.append(entryCreateCard(dossierLabel('+ Создать свой телефон'),dossierLabel('Личный рабочий стол, галерея и приложения.'),'phone',dossierLabel('Имя владельца телефона'),(name,file,alive,scope)=>createEntryPhone(name,'self',file,alive,scope)));
    const characters=el('section','workspace-section');characters.append(el('h2','',tr('myCharacters')));
    if(list.childElementCount)characters.append(list);
    if(phones.filter(p=>p.kind==='character').length<20)characters.append(entryCreateCard(dossierLabel('+ Создать персонажа'),list.childElementCount?dossierLabel('Добавьте ещё один телефон в свою историю.'):dossierLabel('Начните свою историю с первого персонажа.'),'contacts',dossierLabel('Имя персонажа'),(name,file,alive,scope)=>createEntryPhone(name,'character',file,alive,scope)));
    nodes.push(own,characters);
  }else{
    if(!phones.length)list.append(el('p','muted',tr('noPhones')));
    nodes.push(list);
    if(author())nodes.push(entryCreateCard(dossierLabel('+ Добавить персонажа'),dossierLabel('Новый телефон в общей вселенной.'),'contacts',dossierLabel('Имя персонажа'),(name,file,alive,scope)=>createEntryPhone(name,'character',file,alive,scope)));
  }
  root.replaceChildren(...nodes);
  archiveScroll().scrollTop=scroll;
  // Prioritize portraits; warm lock screens for the first visible characters.
  if(epoch===routeEpoch)for(const p of items.slice(0,2))if(p.lockscreen)void appearanceImage(p.lockscreen,'screen',false);
}
async function createEntryPhone(name,kind,file,alive,scope){
  if(file){
    const limits=await api('/api/storage',{},scope);
    const max=limits.maxImageUploadBytes;
    if(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type)||!Number.isSafeInteger(max)||file.size<1||file.size>max){
      throw new Error(pickerText('Выберите поддерживаемое изображение в пределах лимита хранилища.','Choose a supported image within the storage limit.'));
    }
    if(!alive())return;
  }
  const write=(path,data)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)},scope);
  const created=await write('/api/phones',{name,...(scope?{kind}:{})});
  let coverError=null;
  if(file&&alive()){
    try{
      const a=await write('/api/phones/'+created.id+'/albums',{name:pickerText('Обложка','Cover'),restricted:true});
      if(!alive())throw Error('interrupted');
      const path='/api/albums/'+a.id+'/photos';
      const upload=sha=>api(path,{method:'POST',headers:{'Content-Type':'application/octet-stream',...(sha?{'X-Confirm-Duplicate-Sha':sha}:{})},body:file},scope);
      let result=await upload();
      if(result.duplicate){
        if(!alive()||!await warnDuplicate(result,file.name)||!alive())throw Error('duplicate not confirmed');
        result=await upload(result.sha);
      }
      if(!alive()||result.duplicate||!Number.isSafeInteger(result.id))throw Error('cover not assigned');
      await write('/api/phones/'+created.id+'/appearance',{kind:'avatar',photoId:result.id,appearanceDate:null});
    }catch(error){coverError=error;}
  }else if(file)coverError=Error('interrupted');
  if(view==='phones'&&scope===personalMode&&role&&!nativeInactive&&!document.hidden){
    try{await showPhones();}
    catch{closeHandsetPicker();notice(pickerText('Телефон создан. Не удалось обновить список; откройте его заново. Повторно создавать телефон не нужно.','Phone created. The catalogue could not refresh; reopen it. Do not create the phone again.'));return;}
    if(coverError)notice(pickerText('Персонаж создан. Обложка не назначена; проверьте галерею нового телефона. Повторно создавать персонажа не нужно.','Character created. Cover not assigned; check the new phone gallery. Do not create the character again.'));
  }
}
async function showPhones(){
  if(workspacePending)return;
  const from=routeEpoch,request=++appearanceRefreshId,generation=appearanceGeneration;
  // Do not tear down the current screen before the authorized list is ready.
  const result=await api('/api/phones'+appearanceQuery());
  if(from!==routeEpoch||request!==appearanceRefreshId||generation!==appearanceGeneration||nativeInactive||document.hidden||!role)return;
  appearanceWasHidden=false;paintPhones(result.items);
}
const dossierEnglish={"Личные данные":"Personal information","Полное имя":"Full name","Возраст":"Age","Дата рождения":"Date of birth","Знак зодиака":"Zodiac sign","Пол":"Gender","Раса":"Species","Статус":"Status","Ориентация":"Orientation","Рост":"Height","Вес":"Weight","Группа крови":"Blood type","Ведущая рука":"Dominant hand","Место рождения":"Place of birth","Гражданство":"Citizenship","Род деятельности":"Occupation","Клан / организация":"Clan / organization","Образование":"Education","Природа":"Nature","Индивидуальный аромат":"Personal scent","Вторая форма":"Second form","Внешность":"Appearance","Психология":"Psychology","Тип личности":"Personality type","Эннеаграмма":"Enneagram","Хронотип":"Chronotype","Темперамент":"Temperament","Тактильность":"Physical affection","Социальность":"Sociability","Самооценка":"Self-esteem","Чувство юмора":"Sense of humor","Характер":"Personality","Особенности личности":"Personality traits","Сильные стороны":"Strengths","Слабые стороны":"Weaknesses","Вне работы":"Outside work","Увлечения":"Hobbies","Личный транспорт":"Personal transport","Кухня":"Cuisine","Любимое блюдо":"Favorite food","Кофе":"Coffee","Алкоголь":"Alcohol","Сигареты":"Cigarettes","Музыка":"Music","Литература":"Literature","Кино и сериалы":"Film and television","Игры":"Games","Животные":"Animals","Стиль":"Style","Привычки и интересы":"Habits and interests","Языки":"Languages","Владение языками":"Language proficiency","Личные особенности":"Personal details","Образ жизни и привычки":"Lifestyle and habits","Что любит":"Likes","Что не любит":"Dislikes","Страхи и уязвимости":"Fears and vulnerabilities","Дополнительные сведения":"Additional information","Профиль":"Profile","Биография":"Biography","История персонажа":"Character history","Семья":"Family","Связи":"Relationships","Отношения и связи":"Relationships and connections","Активность":"Activity","Сюжетная версия":"Story version","Без даты":"Undated","Сюжетная дата":"Story date","В этом разделе":"In this section","Разделы анкеты":"Dossier sections","Источники":"Sources","Закрыть":"Close","Содержимое пояснения":"Explanation","Открыть источник":"Open source","Открыть источники":"Open sources","открыть источник":"open source","открыть источники":"open sources","Темы и пояснения":"Topics and notes","Пояснение: ":"Explanation: ","Что означает":"Meaning","Почему подходит персонажу":"Why it fits the character","Достоверность объяснения":"Explanation provenance","Индивидуальное объяснение пока не заполнено.":"No individual explanation has been added yet.","Примечание":"Note","Справочное описание, а не психологический диагноз. Типология не устанавливает канонические факты.":"Reference description, not a psychological diagnosis. Typology does not establish canonical facts.","Авторский канон":"Author canon","Психологическая интерпретация":"Psychological interpretation","Интерпретация Velour":"Velour interpretation","Раздел пока не заполнен.":"This section has not been filled in yet.","Информация пока не опубликована.":"This information has not been published yet.","Аватар: ":"Avatar: ","Посмотреть аватар":"View avatar","Загрузка портрета…":"Loading portrait…","Портрет недоступен":"Portrait unavailable","Анкета: ":"Dossier: ","Телефон: ":"Phone: ","Открыть телефон":"Open phone","Назад":"Back","+ Создать свой телефон":"+ Create your phone","Личный рабочий стол, галерея и приложения.":"Your own home screen, gallery and apps.","Имя владельца телефона":"Phone owner name","+ Создать персонажа":"+ Create character","Добавьте ещё один телефон в свою историю.":"Add another phone to your story.","Начните свою историю с первого персонажа.":"Start your story with the first character.","Имя персонажа":"Character name","+ Добавить персонажа":"+ Add character","Новый телефон в общей вселенной.":"A new phone in the shared universe.","Редактировать":"Edit","Редактировать анкету":"Edit dossier","Привязки персонажей":"Character links","Для каждой строки «Имя — отношение» можно выбрать конкретный телефон, автоматическое совпадение или отсутствие ссылки. Если меняете заголовок записи, выберите привязку заново.":"For each “Name — relationship” line, choose a specific phone, automatic matching or no link. If you change a heading, select the link again.","Загрузка персонажей…":"Loading characters…","Список недоступен. Откройте раздел повторно.":"List unavailable. Reopen this section.","Добавьте отдельные записи с заголовками «Имя — отношение».":"Add separate entries with “Name — relationship” headings.","Привязка: ":"Link: ","Автоматически (точное имя)":"Automatic (exact name)","Без ссылки":"No link","Недоступная привязка":"Unavailable link","Обоснование: ":"Explanation: ","Достоверность: ":"Provenance: ","Не выбрано":"Not selected","Необязательное пояснение до 500 символов. Ссылки [^1] должны быть в каталоге этой версии.":"Optional explanation of up to 500 characters. References [^1] must be in this version’s source catalog.","Чтобы выбрать точную фразу для ссылки, используйте [[фраза]][^1]. Обычные ссылки [^1] тоже поддерживаются. В каталоге каждой ссылке соответствует одна строка: номер | название | HTTPS-ссылка | дата, тип и пояснение.":"Use [[phrase]][^1] to link a specific phrase. Plain [^1] references also work. Each source occupies one line: number | title | HTTPS link | date, type and explanation.","Каталог источников":"Source catalog","Отметить версию как готовую":"Mark version ready","Опубликовать эту версию для читателей":"Publish this version to readers","Сохранить анкету":"Save dossier","Данные хранятся в закрытом архиве. Секреты и спойлеры оставляйте в неопубликованных версиях.":"Data is stored in the private archive. Keep secrets and spoilers in unpublished versions.","Отмена":"Cancel","Превышен лимит ":"Exceeded the limit of "," символов.":" characters.","Для пояснения нужны значение, текст и достоверность.":"An explanation requires a value, text and provenance.","Значение изменилось: обновите или удалите прежнее обоснование.":"The value changed: update or remove the previous explanation.","Анкета слишком объёмная. Сократите текст.":"Dossier too large. Shorten the text.","Проверьте привязки персонажей.":"Check character links.","Редактор анкеты":"Dossier editor","Версия на ":"Version for ","Версия без сюжетной даты":"Version without story date","Проверьте длину и формат поля.":"Check field length and format.","Для пояснения нужны заполненный параметр, текст и достоверность.":"An explanation requires a filled field, text and provenance.","Проверьте каталог источников и номера ссылок.":"Check source catalog and reference numbers.","Проверьте поля и размер анкеты.":"Check dossier fields and size.","Готовая версия":"Ready version","Опубликовано для читателей":"Published to readers","Черновик · только автор":"Draft · author only"," · версия от ":" · version from ","Английский перевод":"English translation","Редактор английского перевода":"English translation editor","Русский оригинал":"Russian original","Перевод на английский":"English translation","Сохранить перевод":"Save translation","Перевод сохраняется отдельно. Оригинал и статус публикации не меняются. Заполните все поля, сохраните номера источников и порядок связей.":"The translation is stored separately. The original and publication status are unchanged. Complete every field and preserve citation numbers and relationship order.","Сначала сохраните оригинал этой точной сюжетной версии.":"Save the original for this exact story version first.","Оригинал изменился. Откройте редактор заново, чтобы сверить перевод.":"The original changed. Reopen the editor to review the translation.","Проверьте соответствие полей, источников, достоверности и привязок перевода оригиналу.":"Check that translated fields, sources, provenance and relationship bindings match the original.","Заполните все поля перевода.":"Complete all translation fields.","Сохраните порядок и заголовки всех связанных записей.":"Preserve the order and headings of all linked entries.","Перевод сохранён.":"Translation saved.","Поля с пометками достоверности сохраняют исходный тип.":"Provenance markers retain their original type."};
const dossierLabel=value=>interfaceLocale==='en'?(dossierEnglish[value]??value):value;
const dossierProfileGroups=[["Личные данные",[["fullName","Полное имя",150],["age","Возраст",40],["birthDate","Дата рождения",80],["zodiac","Знак зодиака",80],["gender","Пол",60],["species","Раса",100],["status","Статус",100],["orientation","Ориентация",100],["height","Рост",40],["weight","Вес",40],["bloodType","Группа крови",40],["dominantHand","Ведущая рука",80],["origin","Место рождения",200],["citizenship","Гражданство",100],["occupation","Род деятельности",200],["clan","Клан / организация",200],["education","Образование",200]]],["Природа",[["scent","Индивидуальный аромат",200],["secondForm","Вторая форма",300],["appearance","Внешность",1500]]],["Психология",[["mbti","Тип личности",60],["enneagram","Эннеаграмма",60],["chronotype","Хронотип",80],["temperament","Темперамент",100],["tactility","Тактильность",200],["sociality","Социальность",200],["selfEsteem","Самооценка",100],["humor","Чувство юмора",200],["personality","Характер",1500],["traits","Особенности личности",1000],["strengths","Сильные стороны",1000],["weaknesses","Слабые стороны",1000]]],["Вне работы",[["hobbies","Увлечения",1000],["vehicle","Личный транспорт",200],["cuisine","Кухня",100],["favoriteFood","Любимое блюдо",200],["coffee","Кофе",100],["alcohol","Алкоголь",100],["smoking","Сигареты",100],["music","Музыка",300],["literature","Литература",200],["cinema","Кино и сериалы",200],["games","Игры",200],["animals","Животные",200],["style","Стиль",200],["interests","Привычки и интересы",1000]]],["Языки",[["languages","Владение языками",1000]]],["Личные особенности",[["habits","Образ жизни и привычки",2000],["likes","Что любит",1000],["dislikes","Что не любит",1000],["fears","Страхи и уязвимости",1000],["customFacts","Дополнительные сведения",1500]]]];
const dossierSections=[
  ['Профиль',dossierProfileGroups.flatMap(([,items])=>items)],
  ['Биография',[['biography','История персонажа',2500],['family','Семья',1500]]],
  ['Связи',[['relationships','Отношения и связи',2000]]]
];
function dossierSources(value){
  const sources=new Map();
  for(const line of (value||'').split(/\r?\n/)){
    const parts=line.split('|').map(s=>s.trim());
    if(parts.length!==4)continue;
    const [id,title,raw,note]=parts;
    if(!/^[1-9]\d?$/.test(id)||sources.has(id)||!title||!note||/[\s\x00-\x1f\x7f]/.test(raw))continue;
    try{const url=new URL(raw);if(url.protocol==='https:'&&!url.username&&!url.password)sources.set(id,{id,title,url:url.href,note});}catch{}
  }
  return sources;
}
// Keep the stored [^N] references, but disclose evidence from the cited prose.
// Qualifiers are explicitly authored metadata, not inferred factual status.
// Parse only recognised boundaries; ordinary parenthetical prose stays intact.
function dossierQualifier(text){
  // English translations retain explicit provenance markers, not inferred facts.
  if(interfaceLocale==='en'){
    const prefix=text.match(/^[ \t]*(fan interpretation|fan speculation|speculation|unconfirmed(?: by (?:the author|canon))?|psychological interpretation|Velour interpretation)(?:[ \t]*\((unconfirmed(?: by (?:the author|canon))?)\))?[ \t]*:[ \t]*/iu);
    const suffix=text.match(/[ \t]*\((fan interpretation|fan speculation|speculation|unconfirmed(?: by (?:the author|canon))?|psychological interpretation|Velour interpretation)\)([ \t]*[.!?…]?[ \t]*(?:\[\^[1-9]\d?\][ \t]*)*)$/iu);
    const mark=prefix||suffix;
    if(mark){
      const raw=mark[1].toLowerCase(),title=raw[0].toUpperCase()+raw.slice(1);
      const note=raw==='fan speculation'?'Fan speculation; canonical confirmation is not indicated.':
        raw==='fan interpretation'?'Fan interpretation, not a confirmed canonical fact.':
        raw==='velour interpretation'?'An interpretation for Velour, not a confirmed fact of the original work.':
        raw==='psychological interpretation'?'A psychological interpretation, not an established fact or diagnosis.':
        raw.startsWith('unconfirmed')?'The dossier explicitly marks this as unconfirmed.':
        'This value is marked as speculation, not an established fact.';
      return {title,note:prefix?.[2]?note+' '+prefix[2][0].toUpperCase()+prefix[2].slice(1)+'.':note,
        position:prefix?'prefix':'suffix',body:prefix?text.slice(prefix[0].length):text.slice(0,suffix.index)+suffix[2]};
    }
  }
  const prefix=text.match(/^[ \t]*(фанатская интерпретация|фанатское предположение|предположение|не подтвержд[её]но(?: автором| каноном)?|психологическая интерпретация|интерпретация Velour)(?:[ \t]*\((не подтвержд[её]но(?: автором| каноном)?)\))?[ \t]*:[ \t]*/iu);
  const suffix=text.match(/[ \t]*\((фанатская интерпретация|фанатское предположение|предположение|не подтвержд[её]но(?: автором| каноном)?|психологическая интерпретация|интерпретация Velour)\)([ \t]*[.!?…]?[ \t]*(?:\[\^[1-9]\d?\][ \t]*)*)$/iu);
  const mark=prefix||suffix;
  if(!mark)return null;
  const raw=mark[1].toLocaleLowerCase('ru-RU').replace(/ё/g,'е');
  const title=raw==='интерпретация velour'?'Интерпретация Velour':raw[0].toLocaleUpperCase('ru-RU')+raw.slice(1);
  const note=raw==='фанатское предположение'?'Это фанатское предположение; каноническое подтверждение не указано.':
    raw==='фанатская интерпретация'?'Фанатская интерпретация, а не подтверждённый канонический факт.':
    raw==='интерпретация velour'?'Интерпретация для Velour, а не подтверждённый факт исходного произведения.':
    raw==='психологическая интерпретация'?'Психологическая интерпретация, а не установленный факт или диагноз.':
    raw.startsWith('не подтверждено')?'В анкете явно отмечено отсутствие подтверждения.':
    'В анкете это значение отмечено как предположение, а не установленный факт.';
  return {title,note:prefix?.[2]?note+' '+prefix[2][0].toLocaleUpperCase('ru-RU')+prefix[2].slice(1)+'.':note,
    position:prefix?'prefix':'suffix',
    body:prefix?text.slice(prefix[0].length):text.slice(0,suffix.index)+suffix[2]};
}
function dossierTypography(value){
  return value.replace(/(\d)[ \t]+(кг|см|мм|м|лет|год(?:а|ов)?)(?=$|[\s.,;:!?…)\]])/gu,'$1\u00a0$2')
    .replace(/[ \t]+[-–][ \t]+/g,' — ');
}
function dossierPresentationText(value){
  return dossierTypography(value.split(/(\r?\n[ \t]*\r?\n+)/).map(part=>(dossierQualifier(part)?.body??part)
    .replace(/\[\[([^\[\]\r\n]+)\]\](?=\[\^[1-9]\d?\])/g,'$1').replace(/\[\^[1-9]\d?\]/g,'')).join('').trim());
}
// The hero is a compact index, not a second copy of the dossier. Keep
// provenance-bearing/long claims in their full, interactive profile fields.
function dossierHeaderDescriptors(fields){
  const firstShort=value=>{
    if(!value||dossierQualifier(value))return '';
    const fragment=value.split(/[·;\r\n]/u,1)[0].trim();
    if(dossierQualifier(fragment))return '';
    const text=dossierPresentationText(fragment);
    return text&&text.length<=36&&!/[\[\]<>:]/u.test(text)?text:'';
  };
  const labels=[firstShort(fields.status),firstShort(fields.species)].filter(Boolean);
  return labels.filter((value,i)=>labels.findIndex(x=>x.toLocaleLowerCase('ru-RU')===value.toLocaleLowerCase('ru-RU'))===i);
}
function dossierValue(tag,cls,value,sources,openSource){
  const node=el(tag,cls);
  const assumption=(label,meta,compact=false)=>{
    const trigger=el('button','dossier-citation dossier-assumption'+(compact?' dossier-provenance-heading':''),dossierTypography(label));
    trigger.type='button';
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.setAttribute('aria-label',label.toLocaleLowerCase('ru-RU')===meta.title.toLocaleLowerCase('ru-RU')?meta.title:label+' — '+meta.title.toLocaleLowerCase('ru-RU'));
    trigger.onclick=()=>openSource([{title:meta.title,note:meta.note}],trigger);
    return trigger;
  };
  const citations=(text,target)=>{
    let offset=0;
    for(const m of text.matchAll(/\[\^[1-9]\d?\](?:[ \t]*\[\^[1-9]\d?\])*/g)){
      const ids=[...m[0].matchAll(/\[\^([1-9]\d?)\]/g)].map(ref=>ref[1]);
      const refs=[...new Set(ids)].map(id=>sources.get(id));
      if(refs.some(source=>!source))continue;
      const fragment=text.slice(offset,m.index);
      const explicit=fragment.match(/\[\[([^\[\]\r\n]+)\]\]$/u);
      const suffix=explicit?'':fragment.match(/[.,;:!?…»”’)\] \t]*$/u)[0];
      const prose=fragment.slice(0,fragment.length-suffix.length);
      // Authored spans have precedence; legacy references link a whole short
      // clause, never an arbitrary tail of a long sentence.
      const clause=prose.match(/[^.!?…;:\n]+$/u)?.[0]?.trimStart()||'';
      const phrase=explicit?explicit[1]:clause.length<=72?clause:'';
      const label=phrase||'↗';
      target.append(document.createTextNode(dossierTypography(explicit?fragment.slice(0,explicit.index):prose.slice(0,prose.length-phrase.length))));
      const ref=el('a','dossier-citation'+(phrase?'':' dossier-citation-marker'),dossierTypography(label));
      ref.href=refs[0].url;ref.target='_blank';ref.rel='noopener noreferrer';
      ref.setAttribute('aria-label',phrase?label+' — '+(refs.length===1?dossierLabel('открыть источник'):dossierLabel('открыть источники')):(refs.length===1?dossierLabel('Открыть источник'):dossierLabel('Открыть источники')));
      ref.setAttribute('aria-haspopup','dialog');
      ref.onclick=event=>{
        if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
        event.preventDefault();openSource(refs,ref);
      };
      target.append(ref,document.createTextNode(dossierTypography(suffix)));offset=m.index+m[0].length;
    }
    target.append(document.createTextNode(dossierTypography(text.slice(offset))));

  };
  const parts=value.split(/(\r?\n[ \t]*\r?\n+)/);
  for(const [index,part] of parts.entries()){
    if(index%2){
      const separator=el('span','dossier-paragraph-separator',part);separator.setAttribute('aria-hidden','true');node.append(separator);continue;
    }
    const target=parts.length>1?el('span','dossier-paragraph'):node;
    if(target!==node)node.append(target);
    const meta=dossierQualifier(part);
    if(!meta){citations(part,target);continue;}
    const plain=meta.body.trim();
    if(meta.position==='suffix'&&plain&&plain.length<=96&&!/[\r\n]|\[\^[1-9]\d?\]/.test(plain)){
      target.append(assumption(plain,meta));continue;
    }
    if(meta.position==='prefix'){
      target.append(assumption(meta.title,meta,true),document.createTextNode('\n'));
      citations(meta.body.replace(/^[а-яё](?=[а-яё])/u,c=>c.toLocaleUpperCase('ru-RU')),target);
    }else{
      citations(meta.body,target);
      target.append(document.createTextNode(' '),assumption(meta.title,meta,true));
    }
  }
  return node;
}
function dossierSourceLink(source){
  const link=el('a','dossier-source-link',dossierLabel('Открыть источник'));link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';return link;
}
function dossierSourceNote(source){
  const note=el('p','dossier-source-note');
  const dated=source.note.match(/^([0-3]\d\.[01]\d\.\d{4})[ \t]*·[ \t]*(.+)$/su);
  if(dated)note.append(el('span','dossier-source-date',dated[1]),document.createTextNode(' '),el('span','dossier-source-description',dated[2]));
  else note.textContent=source.note;
  return note;
}
function dossierMaterialCount(n){
  if(interfaceLocale==='en')return n+' '+(n===1?'source':'sources');
  const tail=n%100,unit=n%10;
  return n+' '+(tail>=11&&tail<=14?'материалов':unit===1?'материал':unit>=2&&unit<=4?'материала':'материалов');
}
function dossierSourceCatalogue(sources){
  const groups=new Map();
  for(const source of [...sources.values()].sort((a,b)=>Number(a.id)-Number(b.id))){
    if(!groups.has(source.url))groups.set(source.url,[]);
    groups.get(source.url).push(source);
  }
  const section=el('details','dossier-source-catalogue');
  section.append(el('summary','',dossierLabel('Источники')+' · '+dossierMaterialCount(groups.size)));
  const list=el('ul','dossier-source-list');
  for(const group of groups.values()){
    const item=el('li','dossier-source-item');
    const prefix=group[0].title.split(' — ')[0];
    const common=group.every(source=>source.title===prefix||source.title.startsWith(prefix+' — '));
    item.append(el('strong','',group.length===1?group[0].title:common?prefix:group[0].title));
    if(group.length===1){
      item.append(dossierSourceNote(group[0]));
    }else{
      const detail=el('details','dossier-source-group');
      detail.append(el('summary','',dossierLabel('Темы и пояснения')+' · '+group.length));
      const topics=el('ul','dossier-source-topics');
      for(const source of group){
        const topic=el('li','dossier-source-topic');
        const title=common?source.title.slice(prefix.length).replace(/^ — /,''):source.title;
        if(title)topic.append(el('span','dossier-source-topic-title',title[0].toLocaleUpperCase('ru-RU')+title.slice(1)));
        topic.append(dossierSourceNote(source));
        topics.append(topic);
      }
      detail.append(topics);item.append(detail);
    }
    item.append(dossierSourceLink(group[0]));list.append(item);
  }
  section.append(list);return section;
}
// Descriptive glossary; no diagnosis or automatic character inference.
const dossierPsychologyKeys=new Set(["mbti","enneagram","chronotype","temperament","tactility","sociality","selfEsteem","humor"]);
const dossierPsychologyProvenance={author:'Авторский канон',interpretation:'Психологическая интерпретация',velour:'Интерпретация Velour'};
function dossierPsychologyDefinition(key,value){
  if(interfaceLocale==='en'){
    const v=dossierPresentationText(value),lower=v.toLowerCase();
    if(key==='mbti'){
      const match=v.toUpperCase().match(/^([IE])([NS])([TF])([JP])(?:-([AT]))?$/);
      if(match){
        const terms={I:'I — introversion (orientation toward the inner world)',E:'E — extraversion (orientation toward the outer world)',N:'N — intuition (connections and possibilities)',S:'S — sensing (concrete facts and experience)',T:'T — thinking (logical decision criteria)',F:'F — feeling (values and impact on people)',J:'J — preference for structure and certainty',P:'P — preference for flexibility and open possibilities'};
        return match.slice(1,5).map(x=>terms[x]).join('. ')+'.'+(match[5]?' '+match[5]+' — separate 16Personalities scale ('+(match[5]==='A'?'assertive':'stress-sensitive')+'), not part of classical MBTI.':'');
      }
    }
    if(key==='enneagram'){
      const types={1:'Principled — order and principles',2:'Helper — care and the need to matter',3:'Achiever — goals and recognition',4:'Individualist — individuality and emotional depth',5:'Investigator — understanding, independence and personal space',6:'Loyalist — reliability, safety and readiness for risk',7:'Enthusiast — freedom, possibilities and experiences',8:'Challenger — independence, influence and control over one’s life',9:'Peacemaker — harmony and inner calm'};
      const m=lower.match(/^([1-9])(?:w([1-9]))?$/);
      if(m){const adjacent=m[2]&&[1,8].includes(Math.abs(Number(m[1])-Number(m[2])));return 'Type '+m[1]+': '+types[m[1]]+'.'+(adjacent?' Wing '+m[2]+': additional traits of the neighboring type — '+types[m[2]]+'.':'');}
    }
    if(key==='temperament'){
      const terms=[['sanguine','Sanguine: lively, sociable, flexible.'],['choleric','Choleric: intense reactions, initiative, decisiveness.'],['phlegmatic','Phlegmatic: steadiness, calm, patience.'],['melancholic','Melancholic: sensitivity, depth of feeling, thoughtfulness.']];
      const hits=terms.filter(([name])=>lower.includes(name)).sort((a,b)=>lower.indexOf(a[0])-lower.indexOf(b[0]));
      if(hits.length)return hits.map(x=>x[1]).join(' ')+' Classical typology, not a medical classification.';
    }
    if(key==='chronotype'){
      if(/night owl|evening/.test(lower))return 'Evening chronotype — preference for later sleep and activity; it does not imply a necessarily nocturnal lifestyle.';
      if(/early bird|morning|lark/.test(lower))return 'Morning chronotype — preference for earlier sleep, waking and activity.';
      if(/flexib|adaptiv/.test(lower))return 'A flexible schedule describes the ability to change routines; it does not establish a biological chronotype.';
    }
    const definitions={
      mbti:'MBTI describes preferences across four pairs: introversion/extraversion, sensing/intuition, thinking/feeling, and judging/perceiving. The A/T suffix is a separate 16Personalities scale.',
      enneagram:'The Enneagram is a descriptive model of nine motivation types. A wing is the influence of a neighboring type.',
      chronotype:'Chronotype describes individual preferences for the timing of sleep and wakefulness.',
      temperament:'Temperament describes the pace, intensity and stability of emotional reactions. Classical types are not medical classifications.',
      tactility:'Physical affection describes touch preferences. High means frequent need for contact, selective depends on trust and context, and initiative means willingness to offer contact first. Consent and personal boundaries still apply.',
      sociality:'Sociability describes social needs and interaction style. Introversion is not shyness; extraversion does not exclude solitude. Social adaptability is the ability to communicate in different situations.',
      selfEsteem:'Self-esteem describes a person’s perception of their own value and abilities. High means confidence, stable means relative independence from external judgment, and vulnerable means sensitivity to particular circumstances.',
      humor:'Humor style: irony contrasts meaning and expression, sarcasm is sharp mockery, self-deprecation jokes about oneself, dark humor addresses grim subjects, and provocation plays with boundaries.'
    };
    return definitions[key]||'';
  }
  const v=dossierPresentationText(value);
  const lower=v.toLocaleLowerCase('ru-RU');
  if(key==='mbti'){
    const match=v.toUpperCase().match(/^([IE])([NS])([TF])([JP])(?:-([AT]))?$/);
    if(match){
      const terms={I:'I — интроверсия (ориентация на внутренний мир)',E:'E — экстраверсия (ориентация на внешний мир)',N:'N — интуиция (связи и возможности)',S:'S — сенсорика (конкретные факты и опыт)',T:'T — мышление (логические критерии решений)',F:'F — чувство (ценности и влияние на людей)',J:'J — предпочтение структуры и определённости',P:'P — предпочтение гибкости и открытых возможностей'};
      return match.slice(1,5).map(x=>terms[x]).join('. ')+'.'+(match[5]?' '+match[5]+' — дополнительная шкала 16Personalities ('+(match[5]==='A'?'уверенный':'чувствительный к стрессу')+'), не часть классического MBTI.':'');
    }
    return 'MBTI — модель предпочтений по четырём парам: интроверсия / экстраверсия, сенсорика / интуиция, мышление / чувство, структура / гибкость.';
  }
  if(key==='enneagram'){
    const types={1:'Принципиальный — порядок и принципы',2:'Помощник — забота и потребность быть значимым',3:'Достигатель — цели и признание',4:'Индивидуалист — самобытность и эмоциональная глубина',5:'Исследователь — понимание, самостоятельность и личное пространство',6:'Лоялист — надёжность, безопасность и готовность к рискам',7:'Энтузиаст — свобода, возможности и впечатления',8:'Защитник — независимость, влияние и контроль над собственной жизнью',9:'Миротворец — согласие и внутреннее спокойствие'};
    const m=lower.match(/^([1-9])(?:w([1-9]))?$/);
    if(m){
      const adjacent=m[2]&&[1,8].includes(Math.abs(Number(m[1])-Number(m[2])));
      return 'Тип '+m[1]+': '+types[m[1]]+'.'+(adjacent?' Крыло '+m[2]+': дополнительные черты соседнего типа — '+types[m[2]]+'.':'');
    }
    return 'Эннеаграмма — описательная модель девяти типов мотивации. Крыло — влияние соседнего типа.';
  }
  if(key==='temperament'){
    const terms=[['сангвиник','Сангвинический: живость, общительность, гибкость.'],['холерик','Холерический: интенсивность реакций, инициативность, решительность.'],['флегматик','Флегматический: устойчивость, спокойствие, терпеливость.'],['меланхолик','Меланхолический: чувствительность, глубина переживаний, вдумчивость.']];
    const hits=terms.filter(([name])=>lower.includes(name)).sort((a,b)=>lower.indexOf(a[0])-lower.indexOf(b[0]));
    return hits.length?hits.map(x=>x[1]).join(' ')+' Классическая типология, не медицинская классификация.':'Темперамент — условное описание темпа, интенсивности и устойчивости эмоциональных реакций.';
  }
  if(key==='chronotype'){
    if(/сова|вечерн/.test(lower))return 'Вечерний хронотип — склонность к более поздним периодам сна и активности; не означает обязательный ночной образ жизни.';
    if(/жаворонок|утренн/.test(lower))return 'Утренний хронотип — предпочтение более раннего сна, подъёма и активности.';
    if(/гибк|адаптив/.test(lower))return 'Гибкий режим описывает способность менять расписание; сам по себе не устанавливает биологический хронотип.';
    return 'Хронотип — индивидуальное предпочтение времени сна и бодрствования.';
  }
  if(key==='tactility')return 'Тактильность — предпочтения физического контакта. Высокая означает частую потребность в контакте, избирательная — зависимость от доверия и ситуации, инициативная — готовность первой стороны предложить контакт. Не отменяет согласия и личных границ.';
  if(key==='sociality')return 'Социальность описывает потребность в общении и способ взаимодействия. Интроверсия не равна застенчивости; экстраверсия не исключает уединения. Социальная адаптированность означает способность общаться в разных ситуациях.';
  if(key==='selfEsteem')return 'Самооценка — представление о собственной ценности и возможностях. Высокая означает уверенность, устойчивая — относительную независимость от внешней оценки, уязвимая — чувствительность к определённым обстоятельствам.';
  if(key==='humor')return 'Стиль юмора: ирония — контраст смысла и высказывания, сарказм — острая насмешка, самоирония — шутки о себе, чёрный юмор — обращение к мрачным темам, провокационный — игра с границами.';
  return '';
}
function dossierPsychologyInfo(key,name,fields,sources,openSource){
  const trigger=el('button','velour-plain dossier-psychology-info','i');
  trigger.type='button';trigger.setAttribute('aria-label',dossierLabel('Пояснение: ')+name);trigger.setAttribute('aria-haspopup','dialog');
  trigger.onclick=()=>{
    const items=[{title:dossierLabel('Что означает'),note:dossierPsychologyDefinition(key,fields[key])}];
    const reason=fields[key+'Explanation'],provenance=fields[key+'Provenance'];
    if(reason&&Object.hasOwn(dossierPsychologyProvenance,provenance)){
      items.push({title:dossierLabel('Почему подходит персонажу'),note:dossierPresentationText(reason)});
      items.push({title:dossierLabel('Достоверность объяснения'),note:dossierLabel(dossierPsychologyProvenance[provenance])});
      const ids=[...new Set([...reason.matchAll(/\[\^([1-9]\d?)\]/g)].map(m=>m[1]))];
      items.push(...ids.map(id=>sources.get(id)).filter(Boolean));
    }else items.push({title:dossierLabel('Почему подходит персонажу'),note:dossierLabel('Индивидуальное объяснение пока не заполнено.')});
    items.push({title:dossierLabel('Примечание'),note:dossierLabel('Справочное описание, а не психологический диагноз. Типология не устанавливает канонические факты.')});
    openSource(items,trigger,name+' · '+dossierPresentationText(fields[key]));
  };
  return trigger;
}
function paintEditorialProfile(content,fields,sources,openSource){
  const blocks=dossierProfileGroups.map(([label,items])=>[label,items.filter(([key])=>fields[key])]).filter(([,items])=>items.length);
  for(const [label,items] of blocks){
    const section=el('section','dossier-editorial-section');
    section.append(el('h2','dossier-editorial-kicker',String(dossierProfileGroups.findIndex(g=>g[0]===label)+1).padStart(2,'0')+' / '+dossierLabel(label)));
    const facts=el('dl','dossier-editorial-facts');
    let unpaired=null;
    const finishRow=()=>{if(unpaired)unpaired.classList.add('dossier-editorial-single');unpaired=null;};
    const flush=()=>{finishRow();if(facts.childNodes.length){const block=el('dl','dossier-editorial-facts');block.append(...facts.childNodes);section.append(block);}};
    for(const [key,name,max] of items){
      const value=fields[key],visible=dossierPresentationText(value);
      const narrative=['personality','traits','strengths','weaknesses'].includes(key);
      if(label==='Личные особенности'||narrative){
        flush();const details=el('details','dossier-editorial-detail');details.append(el('summary','',dossierLabel(name)),dossierValue('p','dossier-editorial-copy',value,sources,openSource));section.append(details);continue;
      }
      if(key==='languages'){
        flush();const list=el('dl','dossier-editorial-languages');
        for(const line of value.split(/\n+/).map(s=>s.trim()).filter(Boolean)){
          const parts=line.match(/^(.+?)\s*[—–:]\s*(.+)$/);
          const row=el('div','dossier-editorial-language');
          if(parts)row.append(dossierValue('dt','',parts[1],sources,openSource),dossierValue('dd','',parts[2],sources,openSource));
          else row.append(dossierValue('dd','dossier-editorial-language-full',line,sources,openSource));
          list.append(row);
        }
        section.append(list);continue;
      }
      const prose=visible.length>100||/[\r\n]/.test(visible);
      const long=max>300||visible.length>28||prose||['secondForm','scent'].includes(key);
      const fact=el('div','dossier-editorial-fact'+(long?' dossier-editorial-long':'')+(prose?' dossier-editorial-prose':'')+(['mbti','enneagram','chronotype'].includes(key)?' dossier-editorial-emphasis':'')+(['strengths','weaknesses'].includes(key)?' dossier-editorial-'+key:''));
      if(long)finishRow();else unpaired=unpaired?null:fact;
      const term=el('dt','',dossierLabel(name));
      if(dossierPsychologyKeys.has(key)){term.classList.add('dossier-psychology-term');term.append(dossierPsychologyInfo(key,dossierLabel(name),fields,sources,openSource));}
      fact.append(term,dossierValue('dd','',value,sources,openSource));facts.append(fact);
    }
    flush();content.append(section);
  }
}
function closeDossierPortraitPreview(){
  const dialog=root.querySelector('.dossier-avatar-dialog');
  if(dialog){if(dialog.open)dialog.close();dialog.remove();}
}
function bindPortraitZoom(dialog,img){
  const pointers=new Map();
  let zoom=1,x=0,y=0,last=null,tap=null,moved=false,wasPinch=false;
  const ready=()=>img.dataset.appearanceState==='ready'&&!img.hidden&&img.naturalWidth>0;
  const clamp=(v,n)=>Math.max(-n,Math.min(n,v));
  function paint(){
    const w=dialog.clientWidth,h=dialog.clientHeight,fit=Math.min(w/img.naturalWidth,h/img.naturalHeight);
    const bx=ready()?Math.max(0,(img.naturalWidth*fit*zoom-w)/2):0;
    const by=ready()?Math.max(0,(img.naturalHeight*fit*zoom-h)/2):0;
    x=clamp(x,bx);y=clamp(y,by);
    img.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';
    dialog.dataset.zoom=String(zoom);
  }
  function change(value){
    if(!ready())return;
    zoom=Math.max(1,Math.min(4,value));if(zoom===1)x=y=0;paint();
  }
  const metrics=()=>{
    const [a,b]=pointers.values();
    return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}:a?{...a,d:0}:null;
  };
  img.draggable=false;dialog.dataset.zoom='1';
  img.addEventListener('wheel',e=>{if(!ready()||!e.deltaY)return;e.preventDefault();change(zoom*(e.deltaY<0?1.18:1/1.18));},{passive:false});
  img.addEventListener('dblclick',e=>{e.preventDefault();if(!e.sourceCapabilities?.firesTouchEvents)change(zoom>1?1:2);});
  img.addEventListener('pointerdown',e=>{
    if(!ready()||e.button!==0||pointers.size>=2)return;
    if(!pointers.size){moved=false;wasPinch=false;}
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size===2)wasPinch=true;
    last=metrics();img.setPointerCapture?.(e.pointerId);
  });
  img.addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId))return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const next=metrics();
    if(last&&next){
      const dx=next.x-last.x,dy=next.y-last.y;
      if(Math.hypot(dx,dy)>3)moved=true;
      if(next.d&&last.d){x+=dx;y+=dy;change(zoom*next.d/last.d);}
      else if(zoom>1){x+=dx;y+=dy;paint();}
    }
    last=next;
  });
  const end=e=>{
    if(!pointers.has(e.pointerId))return;
    pointers.delete(e.pointerId);last=metrics();
    if(pointers.size||wasPinch||moved||e.type!=='pointerup'||e.pointerType!=='touch'){tap=null;return;}
    const now=performance.now();
    if(tap&&now-tap.at<320&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<36){change(zoom>1?1:2);tap=null;}
    else tap={at:now,x:e.clientX,y:e.clientY};
  };
  for(const name of ['pointerup','pointercancel','lostpointercapture'])img.addEventListener(name,end);
  dialog.addEventListener('keydown',e=>{
    if(!ready()||e.altKey||e.ctrlKey||e.metaKey)return;
    if(['+','=','-','0'].includes(e.key)){e.preventDefault();change(e.key==='0'?1:zoom*(e.key==='-'?1/1.25:1.25));}
    else if(zoom>1&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();x+=e.key==='ArrowLeft'?40:e.key==='ArrowRight'?-40:0;y+=e.key==='ArrowUp'?40:e.key==='ArrowDown'?-40:0;paint();
    }
  });
  const resize=new ResizeObserver(paint);resize.observe(dialog);
  dialog.addEventListener('close',()=>resize.disconnect(),{once:true});
}
function openDossierPortraitPreview(p,trigger){
  if(!p.avatar||!role||document.hidden||nativeInactive||appearanceWasHidden||view!=='dossier'||!trigger.isConnected||trigger.parentElement?.querySelector('img')?.dataset.appearanceState!=='ready')return;
  closeDossierPortraitPreview();
  const dialog=el('dialog','dossier-avatar-dialog');
  dialog.setAttribute('aria-label',dossierLabel('Аватар: ')+p.name);
  const close=action('×',()=>dialog.close(),'velour-plain dossier-avatar-close');
  close.setAttribute('aria-label',dossierLabel('Закрыть'));
  const img=el('img');img.alt=dossierLabel('Аватар: ')+p.name;img.hidden=true;
  const fallback=el('p','portrait-initial',dossierLabel('Загрузка портрета…'));
  dialog.append(fallback,img,close);root.append(dialog);
  dialog.addEventListener('close',()=>{dialog.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});},{once:true});
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  dialog.showModal();
  bindPortraitZoom(dialog,img);
  bindAppearance(img,p.avatar,'portrait',2);
  const settled=()=>{if(!dialog.isConnected){document.removeEventListener('velour:appearance-settled',settled);return;}if(img.dataset.appearanceState==='fallback')fallback.textContent=dossierLabel('Портрет недоступен');};
  document.addEventListener('velour:appearance-settled',settled);
  dialog.addEventListener('close',()=>document.removeEventListener('velour:appearance-settled',settled),{once:true});
}
function paintDossierPortrait(portrait,p,{preview=false}={}){

  portrait.replaceChildren(el('span','portrait-initial',p.name.trim().slice(0,1).toUpperCase()));
  if(p.avatar){const img=el('img');img.alt='';img.hidden=true;portrait.append(img);bindAppearance(img,p.avatar,'portrait',2);
    if(preview){const trigger=action('',()=>openDossierPortraitPreview(p,trigger),'velour-plain dossier-avatar-open');trigger.setAttribute('aria-label',dossierLabel('Посмотреть аватар'));trigger.setAttribute('aria-haspopup','dialog');trigger.title=dossierLabel('Посмотреть аватар');portrait.append(trigger);}
  }
}
let dossierRelationBack=null;
function relationshipTarget(name,directory,sourceId){
  // Exact, unique visible name only; no fuzzy matching or guessed IDs.
  const matches=directory.filter(item=>item.name===name);
  return matches.length===1&&matches[0].id!==sourceId?matches[0]:null;
}
function relationshipParts(value){
  return (value||'').split(/\r?\n[ \t]*\r?\n+/).map(block=>{
    const match=block.match(/^([^\r\n]+?) [—–] ([^\r\n]+)(?:\r?\n([\s\S]*))?$/u);
    const valid=match&&!block.startsWith('## ')&&!/\[\^|\[\[/.test(match[1])&&!/\[\^|\[\[/.test(match[2])&&!dossierQualifier(match[1])&&!dossierQualifier(match[2]);
    return {block,match:valid?match:null,heading:block.split(/\r?\n/,1)[0]};
  });
}
function relationshipBindings(fields){
  try{
    const links=JSON.parse(fields.relationshipLinks||'[]');
    return new Map(Array.isArray(links)?links.filter(x=>Array.isArray(x)&&x.length===2&&typeof x[0]==='string'&&(x[1]===null||Number.isSafeInteger(x[1]))):[]);
  }catch{return new Map();}
}
function uniqueRelationshipHeadings(value){
  const parts=relationshipParts(value);
  return parts.filter(p=>p.match&&p.heading.length<=350&&parts.filter(x=>x.heading===p.heading).length===1);
}
const dossierPhotoMarker=/^\[\[(photo|portrait):([1-9]\d{0,15})\]\]$/;
const dossierHeading=/^## ([^\r\n]+)$/;
const dossierEvent=/^(\d{4}-\d{2}-\d{2}) [—–] (.+)$/;
function dossierMediaMap(data){return new Map((data.dossierMedia||[]).filter(r=>Number.isSafeInteger(r.id)&&Number.isSafeInteger(r.album_id)).map(r=>[r.id,r]));}
function dossierFigure(ref,caption,sources,openSource){
  const figure=el('figure','dossier-illustration'),image=el('img');
  image.alt=pickerText('Иллюстрация биографии','Biography illustration');image.hidden=true;
  const frame=el('div','dossier-illustration-frame');frame.append(icon('gallery'),image);figure.append(frame);
  bindAppearance(image,ref,'thumbnail',false);
  if(caption)figure.append(dossierValue('figcaption','',caption,sources,openSource));
  return figure;
}
function chooseDossierPhoto(trigger,p,onChoose){
  const epoch=routeEpoch,scope=personalMode,generation=appearanceGeneration;
  openHandsetPicker(trigger,pickerText('Выберите фотографию','Choose photo'),body=>{
    const grid=el('div','dossier-media-picker-grid'),status=el('p','muted'),more=action(pickerText('Ещё фотографии','More photos'),()=>load(),'velour-plain');
    let next=null,started=false,loading=false;
    const alive=()=>body.isConnected&&epoch===routeEpoch&&scope===personalMode&&generation===appearanceGeneration&&Boolean(role)&&!document.hidden&&!nativeInactive;
    async function load(){
      if(loading||!alive()||(started&&!next))return;
      loading=true;more.disabled=true;status.textContent=pickerText('Загрузка…','Loading…');
      try{
        const page=await api('/api/phones/'+p.id+'/gallery?mode=images'+(next?'&before='+encodeURIComponent(next):''),{},scope);
        if(!alive())return;
        started=true;next=page.next;
        for(const ref of page.items){
          if(!Number.isSafeInteger(ref.id)||!Number.isSafeInteger(ref.album_id)||!ref.mime?.startsWith('image/'))continue;
          const choose=action('',()=>{if(!alive())return;closeHandsetPicker();onChoose(ref);},'dossier-media-choice');
          choose.setAttribute('aria-label',pickerText('Выбрать фото ','Select photo ')+ref.id);
          const img=el('img');img.alt='';img.hidden=true;choose.append(img);grid.append(choose);bindAppearance(img,ref,'thumbnail',false);
        }
        status.textContent=grid.childElementCount?'':pickerText('Нет доступных фотографий','No available photos');more.hidden=!next;
      }catch{if(alive()){status.textContent=pickerText('Не удалось загрузить фотографии','Could not load photos');more.hidden=false;}}
      finally{loading=false;more.disabled=false;}
    }
    body.append(el('p','muted',pickerText('Закрытые изображения не станут доступными читателям после публикации анкеты.','Private images remain unavailable to readers after dossier publication.')),status,grid,more);
    queueMicrotask(()=>void load());
  });
}
function dossierEditorialTools(input,key,p){
  const tools=el('div','dossier-editorial-tools'),relationships=key==='relationships';
  const insert=text=>{const start=input.selectionStart,end=input.selectionEnd;const before=input.value.slice(0,start),after=input.value.slice(end);
    const prefix=before&&!/\n\n$/.test(before)?'\n\n':'',suffix=after&&!/^\n\n/.test(after)?'\n\n':'';
    const value=before+prefix+text+suffix+after;
    if(value.length>input.maxLength){notice(pickerText('Превышен лимит поля.','Field limit exceeded.'));return;}
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();input.setSelectionRange(start+prefix.length+text.length,start+prefix.length+text.length);
  };
  const headingLabel=relationships?pickerText('Добавить группу','Add group'):pickerText('Добавить раздел','Add section');
  const heading=action(headingLabel,()=>openHandsetPicker(heading,headingLabel,body=>{
    const title=el('input');title.type='text';title.maxLength=100;title.setAttribute('aria-label',pickerText('Название','Title'));title.placeholder=pickerText('Название','Title');
    const apply=action(pickerText('Вставить','Insert'),()=>{const value=title.value.trim();if(!value)return;closeHandsetPicker();insert('## '+value);},'primary');apply.disabled=true;
    title.oninput=()=>{apply.disabled=!title.value.trim();};body.append(title,apply);
  }),'velour-plain');tools.append(heading);
  if(!relationships){
    const event=action(pickerText('Добавить событие','Add event'),()=>{editor.hidden=!editor.hidden;event.setAttribute('aria-expanded',String(!editor.hidden));},'velour-plain');
    const picture=action(pickerText('Добавить иллюстрацию','Add illustration'),()=>chooseDossierPhoto(picture,p,ref=>insert('[[photo:'+ref.id+']]')),'velour-plain');
    const editor=el('div','dossier-event-editor');editor.hidden=true;event.setAttribute('aria-expanded','false');
    const at=el('input');at.type='date';at.setAttribute('aria-label',pickerText('Дата события','Event date'));
    const title=el('input');title.type='text';title.maxLength=160;title.placeholder=pickerText('Название события','Event title');title.setAttribute('aria-label',title.placeholder);
    const add=action(pickerText('Вставить событие','Insert event'),()=>{if(!at.value||!at.validity.valid||!title.value.trim())return;insert(at.value+' — '+title.value.trim());editor.hidden=true;event.setAttribute('aria-expanded','false');at.value='';at.syncChoice?.();title.value='';sync();},'primary');
    const sync=()=>{add.disabled=!at.value||!at.validity.valid||!title.value.trim();};
    at.addEventListener('change',sync);title.addEventListener('input',sync);sync();
    editor.append(themedDate(at),title,add);tools.append(event,picture,editor);
  }
  tools.append(el('p','muted',relationships?pickerText('Группы — отдельные строки «## Название». Порядок задаётся автором. Портрет выбирается в привязках ниже.','Groups are separate “## Title” blocks. Author controls order. Choose portraits in links below.'):pickerText('Разделы, даты и фото — отдельные абзацы. Подпись к фото можно добавить следующей строкой. Порядок задаётся автором.','Sections, dates and photos are separate paragraphs. Add a photo caption on the next line. Author controls order.')));
  return tools;
}
function paintBiography(container,value,sources,openSource,media){
  const blocks=value.split(/\r?\n[ \t]*\r?\n+/);
  if(!blocks.some(block=>{const lines=block.split(/\r?\n/);return (lines.length===1&&dossierHeading.test(lines[0]))||dossierEvent.test(lines[0])||dossierPhotoMarker.test(lines[0]);})){
    container.append(dossierValue('div','',value,sources,openSource));return;
  }
  const flow=el('div','dossier-biography-flow');
  for(const block of blocks){
    const [first,...rest]=block.split(/\r?\n/),title=first.match(dossierHeading),event=first.match(dossierEvent),marker=first.match(dossierPhotoMarker);
    if(title&&!rest.length){flow.append(el('h3','dossier-biography-heading',title[1]));continue;}
    if(event){
      const item=el('section','dossier-timeline-event'),date=el('time','',event[1]);date.dateTime=event[1];
      item.append(date,dossierValue('h4','',event[2],sources,openSource));if(rest.length)item.append(dossierValue('div','',rest.join('\n'),sources,openSource));flow.append(item);continue;
    }
    if(marker?.[1]==='photo'){
      const ref=media.get(Number(marker[2]));
      if(ref)flow.append(dossierFigure(ref,rest.join('\n'),sources,openSource));
      else if(rest.length)flow.append(dossierValue('div','',rest.join('\n'),sources,openSource));
      continue;
    }
    flow.append(dossierValue('div','',block,sources,openSource));
  }
  container.append(flow);
}
function paintDossierRelationships(container,value,directory,sourceId,sources,openSource,openTarget,bindings,media){
  const list=el('div','dossier-relations');
  for(const {block,match,heading} of relationshipParts(value)){
    const group=block.match(dossierHeading);
    if(group){list.append(el('h3','dossier-relation-group',group[1]));continue;}
    const entry=el('article','dossier-relation');
    // Keep unfamiliar legacy formats and annotated headings in the original renderer.
    if(!match){
      entry.append(dossierValue('div','dossier-relation-copy',block,sources,openSource));list.append(entry);continue;
    }
    const [,name,relation,description]=match;
    const lines=(description||'').split(/\r?\n/),portraitLine=lines.find(line=>line.match(dossierPhotoMarker)?.[1]==='portrait');
    const custom=portraitLine?media.get(Number(portraitLine.match(dossierPhotoMarker)[2])):null;
    const prose=lines.filter(line=>line!==portraitLine).join('\n').trim();
    const target=bindings.has(heading)?directory.find(p=>p.id===bindings.get(heading)&&p.id!==sourceId):relationshipTarget(name,directory,sourceId);
    const header=el('div','dossier-relation-header'),portrait=el('span','dossier-relation-avatar');
    portrait.setAttribute('aria-hidden','true');
    if(custom){
      portrait.append(el('span','portrait-initial',name.trim().slice(0,1).toUpperCase()));
      const img=el('img');img.alt='';img.hidden=true;portrait.append(img);bindAppearance(img,custom,'portrait',1);
    }else if(target)paintDossierPortrait(portrait,target);
    else portrait.append(el('span','portrait-initial',name.trim().slice(0,1).toUpperCase()));
    const identity=el('div','dossier-relation-identity');
    identity.append(el('strong','dossier-relation-name',name),el('span','dossier-relation-status',relation));
    if(target){
      const profile=action('',()=>openTarget(target,'profile'),'velour-plain dossier-relation-profile');
      profile.setAttribute('aria-label',dossierLabel('Анкета: ')+name);
      profile.append(portrait,identity);header.append(profile);
      const device=action('',()=>openTarget(target,'phone'),'velour-plain dossier-relation-phone');
      device.setAttribute('aria-label',dossierLabel('Телефон: ')+name);
      device.append(icon('phone'));header.append(device);
    }else{
      const plain=el('div','dossier-relation-profile');plain.append(portrait,identity);header.append(plain);
    }
    entry.append(header);
    if(prose)entry.append(dossierValue('div','dossier-relation-copy',prose,sources,openSource));
    list.append(entry);
  }
  container.append(list);
}
async function showDossier(p,date=null,{restoredData=null,readingState=null,relationReturn=null}={}){
  if(!relationReturn&&view==='dossier'&&phone?.id===p.id&&dossierRelationBack?.kind==='profile'&&dossierRelationBack.epoch===routeEpoch)relationReturn=dossierRelationBack.returnTo;
  const selection=++phoneSelectId,from=routeEpoch,generation=appearanceGeneration;
  // Keep the previous surface until the authorised dossier is ready.
  const canonicalPath='/api/phones/'+p.id+'/dossier'+(date?'?storyDate='+encodeURIComponent(date):'');
  const path=canonicalPath+(interfaceLocale==='en'?(date?'&':'?')+'locale=en':'');
  const data=restoredData??await api(path);
  if(from!==routeEpoch||selection!==phoneSelectId||generation!==appearanceGeneration||nativeInactive||document.hidden||!role)return;
  appearanceWasHidden=false;
  if(view==='phones')entryReturnY=archiveScroll().scrollTop;
  const epoch=setView('dossier');
  if(relationReturn)dossierRelationBack={epoch,kind:'profile',returnTo:relationReturn};
  phone=data.phone;document.body.dataset.phoneTheme=phone.theme;applyDisplay(phone);
  const fields=data.dossier?.fields||{},sources=dossierSources(fields.sources);
  const hero=el('section','dossier-hero'),portrait=el('div','dossier-portrait');
  paintDossierPortrait(portrait,phone,{preview:true});
  const identity=el('div','dossier-identity');identity.append(el('h1','',phone.name));
  const subtitle=dossierHeaderDescriptors(fields);
  if(subtitle.length)identity.append(el('p','dossier-status',subtitle.join(' · ')));
  hero.append(portrait,identity);
  const versions=el('details','dossier-versions'),versionSummary=el('summary','dossier-version-row');
  const versionLabel=el('span','dossier-version-label');versionLabel.append(icon('calendar'),el('span','',dossierLabel('Сюжетная версия')));
  const versionValue=el('span','dossier-version-value');versionValue.append(el('span','',date?date.split('-').reverse().join('.'):dossierLabel('Без даты')),el('span','dossier-chevron','›'));
  versionSummary.append(versionLabel,versionValue);versions.append(versionSummary);
  const controls=el('div','dossier-controls'),dateField=el('label','dossier-date',dossierLabel('Сюжетная дата')),dateInput=el('input');dateInput.type='date';dateInput.value=date||'';dateInput.setAttribute('aria-label',dossierLabel('Сюжетная дата'));
  dateInput.addEventListener('change',()=>showDossier(phone,dateInput.value||null).catch(fail));
  dateField.append(themedDate(dateInput));controls.append(dateField,action(dossierLabel('Без даты'),()=>showDossier(phone,null),'velour-plain dossier-reset'));versions.append(controls);
  const tabs=el('nav','dossier-tabs velour-segments'),content=el('section','dossier-content');
  const outline=el('nav','dossier-outline');outline.setAttribute('aria-label',dossierLabel('В этом разделе'));outline.hidden=true;
  const rail=el('aside','dossier-navigation');rail.append(tabs,outline);
  const reading=el('div','dossier-reading');reading.append(rail,content);
  const updateOutline=()=>{
    outline.replaceChildren();outline.hidden=true;
    const sections=[...content.querySelectorAll('.dossier-editorial-section')];
    if(!sections.length)return;
    outline.append(el('p','dossier-outline-heading',dossierLabel('В этом разделе')));
    for(const section of sections){
      const heading=section.querySelector('h2');if(!heading)continue;
      const button=action(heading.textContent.replace(/^\d+\s*\/\s*/,''),()=>{section.scrollIntoView({block:'start'});heading.tabIndex=-1;heading.focus({preventScroll:true});},'velour-plain dossier-outline-link');
      outline.append(button);
    }
    outline.hidden=false;
  };
  tabs.setAttribute('aria-label',dossierLabel('Разделы анкеты'));
  const openSource=(refs,trigger,customHeading=null)=>{
    const dialog=el('dialog','dossier-source-dialog');
    const heading=el('h2','',customHeading||(refs.length===1?refs[0].title:dossierLabel('Источники')));
    heading.id='dossier-source-heading';dialog.setAttribute('aria-labelledby',heading.id);
    const header=el('div','dossier-source-dialog-header');
    const close=el('button','velour-plain dossier-source-close','×');close.type='button';close.setAttribute('aria-label',dossierLabel('Закрыть'));close.onclick=()=>dialog.close();
    const body=el('div','dossier-source-dialog-body');
    body.tabIndex=0;body.setAttribute('role','region');body.setAttribute('aria-label',dossierLabel('Содержимое пояснения'));
    header.append(heading,close);dialog.append(header,body);
    for(const source of refs){
      const item=el('section','dossier-source-dialog-item');
      if(refs.length>1)item.append(el('h3','',source.title));
      item.append(dossierSourceNote(source));
      if(source.url)item.append(dossierSourceLink(source));
      body.append(item);
    }
    content.append(dialog);
    const viewport=window.visualViewport;
    const fit=()=>{
      const top=Math.max(0,viewport?.offsetTop||0),height=viewport?.height||innerHeight;
      dialog.style.setProperty('--source-visible-top',Math.round(top)+'px');
      dialog.style.setProperty('--source-visible-bottom',Math.max(0,Math.round(innerHeight-top-height))+'px');
    };
    const controller=new AbortController(),signal=controller.signal;
    viewport?.addEventListener('resize',fit,{passive:true,signal});
    viewport?.addEventListener('scroll',fit,{passive:true,signal});
    window.addEventListener('resize',fit,{passive:true,signal});
    fit();
    const cleanup=()=>controller.abort();
    dialog.addEventListener('close',()=>{cleanup();dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});},{once:true});
    // A route change may remove the dialog without a close event.
    signal.addEventListener('abort',()=>{if(dialog.open)dialog.close();},{once:true});
    const routeObserver=new MutationObserver(()=>{if(!dialog.isConnected){routeObserver.disconnect();cleanup();}});
    routeObserver.observe(content,{childList:true});
    dialog.addEventListener('close',()=>routeObserver.disconnect(),{once:true});
    dialog.addEventListener('click',event=>{
      if(event.target!==dialog)return;
      const r=dialog.getBoundingClientRect();
      if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();
    });
    dialog.showModal();
  };
  const appendSources=()=>{if(sources.size)content.append(dossierSourceCatalogue(sources));};

  let relationshipRequest=0,captureAtOpen=null;
  const tabStates=new Map(readingState?.tabs||[]);
  const currentTab=()=>[...tabs.children].findIndex(b=>b.getAttribute('aria-pressed')==='true');
  const captureTab=()=>({open:[...content.querySelectorAll('.dossier-editorial-detail[open] summary')].map(n=>n.textContent),scroll:archiveScroll().scrollTop,filter:content.querySelector('.chronicle-filters button[aria-pressed=true]')?.dataset.eventFilter||'all'});
  const captureReading=()=>{const tab=Math.max(0,currentTab()),state=captureTab();tabStates.set(tab,state);return {tab,versionsOpen:versions.open,...state,tabs:[...tabStates]};};

  const openRelation=async(target,kind)=>{
    const source= data.phone, state=captureReading(),scope=personalMode;
    const restore=()=>showDossier(source,date,{readingState:state,relationReturn});
    if(epoch!==routeEpoch||!role||document.hidden||nativeInactive)return;
    if(kind==='profile')return showDossier(target,date,{relationReturn:restore});
    const request=++phoneSelectId,gen=appearanceGeneration;
    const current=await api('/api/phones/'+target.id+'/appearance'+appearanceQuery());
    if(epoch!==routeEpoch||request!==phoneSelectId||gen!==appearanceGeneration||scope!==personalMode||!role||document.hidden||nativeInactive)return;
    showLock(current);dossierRelationBack={epoch:routeEpoch,kind:'phone',targetId:current.id,scope,returnTo:restore};
  };
  const selectTab=(index,{anchor=true}={})=>{
    if(anchor&&tabs.children[index]?.getAttribute('aria-pressed')==='true')return;
    const request=++relationshipRequest,scroller=archiveScroll();
    const scrollportTop=scroller===archiveViewport?archiveViewport.getBoundingClientRect().top:0;
    const offset=reading.getBoundingClientRect().top-scrollportTop;
    const y=scroller.scrollTop;
    const previous=currentTab();if(anchor&&previous>=0)tabStates.set(previous,captureTab());
    const remembered=tabStates.get(index);
    const target=remembered?.scroll??(anchor&&tabs.isConnected&&offset<8?Math.max(0,y+offset-8):y);
    let initialScroll=null;
    const restoreAsync=()=>{if(remembered&&epoch===routeEpoch&&request===relationshipRequest&&content.isConnected&&initialScroll!==null&&Math.abs(scroller.scrollTop-initialScroll)<=2){scroller.scrollTop=target;tabs.revealAfterRestore?.();}};

    try{
      for(const [i,b] of [...tabs.children].entries())b.setAttribute('aria-pressed',String(i===index));
      chroniclePreviewCleanup?.();chroniclePreviewCleanup=null;content.replaceChildren();outline.replaceChildren();outline.hidden=true;
      if(interfaceLocale==='en'&&data.translationStatus!=='current'){
        const messages={missing:'An English translation has not been prepared yet.',stale:'The English translation needs updating.',unavailable:'This dossier is not available.'};
        content.append(el('p','muted dossier-empty',messages[data.translationStatus]||messages.unavailable));return;
      }
      if(index===3){paintChronicle(content,phone,date,epoch,{initialType:remembered?.filter,onLoaded:restoreAsync,returnTo:()=>showDossier(data.phone,date,{readingState:captureAtOpen,relationReturn}),beforeOpen:()=>{captureAtOpen=captureReading();}});return;}
      const entries=dossierSections[index][1].filter(([key])=>fields[key]);
      if(!entries.length){const empty=el('div','dossier-empty');empty.append(el('p','muted',author()?dossierLabel('Раздел пока не заполнен.'):dossierLabel('Информация пока не опубликована.')));content.append(empty);return;}
      if(index===0){paintEditorialProfile(content,fields,sources,openSource);appendSources();updateOutline();return;}
      if(index===2){
        const section=el('section','dossier-relationship-section');
        section.append(el('h2','dossier-relationship-label',dossierLabel('Отношения и связи')));
        const directory=el('div');section.append(directory);content.append(section);appendSources();
        const paint=items=>{directory.replaceChildren();paintDossierRelationships(directory,fields.relationships,items,data.phone.id,sources,openSource,openRelation,relationshipBindings(fields),dossierMediaMap(data));};
        paint([]);
        const generation=appearanceGeneration,scope=personalMode;
        // Re-read the scoped directory; a failed refresh leaves readable, noninteractive prose.
        api('/api/phones'+appearanceQuery()).then(result=>{
          if(epoch===routeEpoch&&request===relationshipRequest&&generation===appearanceGeneration&&scope===personalMode&&role&&!document.hidden&&!nativeInactive&&directory.isConnected){
            const y=archiveScroll().scrollTop;paint(result.items||[]);
            archiveScroll().scrollTop=y;restoreAsync();
          }
        }).catch(()=>{});
        return;
      }
      const dl=el('dl','dossier-data dossier-biography');
      for(const [key,label,max] of entries){
        const fact=el('div',max>300?'dossier-fact dossier-fact-long':'dossier-fact');
        const body=el('dd');paintBiography(body,fields[key],sources,openSource,dossierMediaMap(data));fact.append(el('dt','',dossierLabel(label)),body);dl.append(fact);
      }
      content.append(dl);appendSources();
    }finally{
      if(tabs.isConnected&&epoch===routeEpoch){
        if(remembered)for(const detail of content.querySelectorAll('.dossier-editorial-detail'))detail.open=remembered.open.includes(detail.querySelector('summary').textContent);
        if(anchor||remembered){scroller.scrollTop=target;tabs.revealAfterRestore?.();if(!wideDossier()&&offset<8)tabs.dataset.scrollChrome='floating';}
        initialScroll=scroller.scrollTop;
      }
    }
  };
  [...dossierSections.map(s=>s[0]),dossierLabel('Активность')].forEach((label,i)=>tabs.append(action(dossierLabel(label),()=>selectTab(i),'velour-plain')));
  const actions=el('div','dossier-actions');const nodes=[hero,actions,versions,tabs,content];
  if(author()){
    const visibility=el('p','dossier-visibility muted',data.dossier?.published?(personalMode?dossierLabel('Готовая версия'):dossierLabel('Опубликовано для читателей')):dossierLabel('Черновик · только автор'));
    if(date&&data.dossier?.effectiveDate&&data.dossier.effectiveDate!==date)visibility.textContent+=dossierLabel(' · версия от ')+data.dossier.effectiveDate;
    const edit=action(dossierLabel('Редактировать'),async()=>{
      if(edit.disabled)return;edit.disabled=true;
      const editGeneration=appearanceGeneration,editSelection=phoneSelectId;
      try{
        const canonical=interfaceLocale==='en'?await api(canonicalPath):data;
        if(epoch===routeEpoch&&editSelection===phoneSelectId&&editGeneration===appearanceGeneration&&role&&author()&&phone?.id===p.id&&!document.hidden&&!nativeInactive&&edit.isConnected)
          renderEditor(canonical);
      }finally{edit.disabled=false;}
    },'primary dossier-edit');edit.setAttribute('aria-label',dossierLabel('Редактировать анкету'));
    actions.append(edit);if(interfaceLocale==='ru'&&data.studio)actions.append(action('Настроить личность ИИ',()=>openCharacterStudio(phone,fields,data.studio),'velour-plain studio-entry'));nodes.push(visibility);
    const translate=action(dossierLabel('Английский перевод'),async()=>{
      if(translate.disabled)return;translate.disabled=true;
      const editGeneration=appearanceGeneration,editSelection=phoneSelectId;
      try{
        const suffix=date?'&':'?',original=await api(canonicalPath+suffix+'locale=ru');
        if(epoch!==routeEpoch||editSelection!==phoneSelectId||editGeneration!==appearanceGeneration||!role||!author()||phone?.id!==p.id||document.hidden||nativeInactive||!translate.isConnected)return;
        if(!original.dossier||original.dossier.effectiveDate!==date||!original.sourceRevision){notice(dossierLabel('Сначала сохраните оригинал этой точной сюжетной версии.'));return;}
        const english=original.translationStatus==='current'?await api(canonicalPath+suffix+'locale=en'):null;
        if(epoch!==routeEpoch||editSelection!==phoneSelectId||editGeneration!==appearanceGeneration||!role||!author()||phone?.id!==p.id||document.hidden||nativeInactive||!translate.isConnected)return;
        if(english&&english.sourceRevision!==original.sourceRevision){notice(dossierLabel('Оригинал изменился. Откройте редактор заново, чтобы сверить перевод.'));return;}
        renderTranslation(original,english?.dossier?.fields||{});
      }finally{translate.disabled=false;}
    },'velour-plain dossier-translation-edit');
    actions.append(translate);
    function renderTranslation(original,previous){
      const source=original.dossier.fields,inputs=new Map(),fixed={};
      const labels=new Map([...dossierProfileGroups,...dossierSections.slice(1)].flatMap(([,items])=>items.map(([key,label,max])=>[key,{label,max}])));
      labels.set('sources',{label:'Каталог источников',max:5000});
      const heading=el('section','dossier-editor-heading');
      heading.append(el('h2','',dossierLabel('Редактор английского перевода')),el('p','muted',dossierLabel('Перевод сохраняется отдельно. Оригинал и статус публикации не меняются. Заполните все поля, сохраните номера источников и порядок связей.')));
      const form=el('form','dossier-editor dossier-translation-editor');
      if(['biography','family','relationships'].some(key=>source[key]?.split(/\r?\n/).some(line=>line.startsWith('## ')||dossierEvent.test(line)||dossierPhotoMarker.test(line))))form.append(el('p','muted',pickerText('Сохраните порядок абзацев, сюжетные даты и маркеры фото без изменений. Названия разделов и подписи переводите.','Keep paragraph order, story dates and photo markers unchanged. Translate headings and captions.')));
      for(const [key,value] of Object.entries(source)){
        if(key==='relationshipLinks')continue;
        if(key.endsWith('Provenance')){fixed[key]=value;continue;}
        const base=key.endsWith('Explanation')?key.slice(0,-11):key;
        const descriptor=labels.get(base)||{label:base,max:500};
        const name=(key.endsWith('Explanation')?dossierLabel('Пояснение: '):'')+dossierLabel(descriptor.label);
        const row=el('section','translation-field');
        row.append(el('h3','',name));
        const sourceText=el('div','translation-original');sourceText.lang='ru';
        sourceText.append(el('p','muted',dossierLabel('Русский оригинал')),el('p','translation-source-value',value));
        const label=el('label','dossier-field',dossierLabel('Перевод на английский')),input=el('textarea');
        input.lang='en';input.rows=descriptor.max>300?4:2;input.required=true;
        input.maxLength=key.endsWith('Explanation')?500:descriptor.max;
        input.value=previous[key]||'';input.setAttribute('aria-label',dossierLabel('Перевод на английский')+' · '+name);
        label.append(input);row.append(sourceText,label);form.append(row);inputs.set(key,input);
      }
      const save=el('button','primary',dossierLabel('Сохранить перевод'));save.type='submit';
      form.append(save,action(dossierLabel('Отмена'),()=>showDossier(phone,date),'velour-plain'));
      form.onsubmit=async e=>{
        e.preventDefault();
        if(save.disabled||epoch!==routeEpoch||!form.isConnected||!author()||phone?.id!==p.id||document.hidden||nativeInactive)return;
        save.disabled=true;
        try{
          const translation={...fixed,...Object.fromEntries([...inputs].map(([key,input])=>[key,input.value.trim()]))};
          if([...inputs].some(([key,input])=>!translation[key]||translation[key].length>input.maxLength))throw new Error(dossierLabel('Заполните все поля перевода.'));
          if(source.relationshipLinks){
            const bindings=relationshipBindings(source);
            const before=source.relationships.split(/\r?\n[ \t]*\r?\n+/).map(block=>block.split(/\r?\n/,1)[0]);
            const after=(translation.relationships||'').split(/\r?\n[ \t]*\r?\n+/).map(block=>block.split(/\r?\n/,1)[0]);
            const valid=new Set(uniqueRelationshipHeadings(translation.relationships||'').map(x=>x.heading));
            if(before.length!==after.length||[...bindings.keys()].some(key=>!before.includes(key)||!valid.has(after[before.indexOf(key)])))throw new Error(dossierLabel('Сохраните порядок и заголовки всех связанных записей.'));
            translation.relationshipLinks=JSON.stringify(before.flatMap((key,i)=>bindings.has(key)?[[after[i],bindings.get(key)]]:[]));
          }
          await post(canonicalPath,{fields:source,published:original.dossier.published,translation,expectedSource:original.sourceRevision,translationOnly:true});
          if(epoch===routeEpoch&&form.isConnected){notice(dossierLabel('Перевод сохранён.'));await showDossier(phone,date);}
        }catch(error){if(form.isConnected)fail(error);}finally{save.disabled=false;}
      };
      dossierChromeCleanup?.();dossierChromeCleanup=null;root.replaceChildren(hero,heading,form);archiveScroll().scrollTop=0;
    }
    function renderEditor(data){
      const fields=data.dossier?.fields||{};
      const form=el('form','dossier-editor'),inputs=new Map();
      const bindings=relationshipBindings(fields);
      let relationEditor=null;
      function relationLinkEditor(input){
        const details=el('details','dossier-psychology-editor dossier-link-editor');
        details.append(el('summary','',dossierLabel('Привязки персонажей')));
        details.append(el('p','muted',dossierLabel('Для каждой строки «Имя — отношение» можно выбрать конкретный телефон, автоматическое совпадение или отсутствие ссылки. Если меняете заголовок записи, выберите привязку заново.')));
        const rows=el('div','dossier-link-rows');details.append(rows);
        let directory=null,loading=false;
        const render=()=>{
          rows.replaceChildren();
          if(!directory){rows.append(el('p','muted',loading?dossierLabel('Загрузка персонажей…'):dossierLabel('Список недоступен. Откройте раздел повторно.')));return;}
          const headings=uniqueRelationshipHeadings(input.value);
          if(!headings.length){rows.append(el('p','muted',dossierLabel('Добавьте отдельные записи с заголовками «Имя — отношение».')));return;}
          for(const {heading,match} of headings){
            const name=match[1],label=el('label','dossier-field',heading),select=el('select');
            select.setAttribute('aria-label',dossierLabel('Привязка: ')+name);
            const option=(value,title)=>{const item=el('option','',title);item.value=value;select.append(item);};
            option('',dossierLabel('Автоматически (точное имя)'));option('none',dossierLabel('Без ссылки'));
            for(const p of directory.filter(p=>p.id!==data.phone.id)){
              const duplicate=directory.filter(x=>x.name===p.name).length>1;
              option(String(p.id),p.name+(duplicate?' · #'+p.id:''));
            }
            const value=bindings.get(heading);
            select.value=bindings.has(heading)?value===null?'none':String(value):'';
            if(select.selectedIndex<0){option(String(value),dossierLabel('Недоступная привязка'));select.value=String(value);}
            select.onchange=()=>{if(select.value==='')bindings.delete(heading);else bindings.set(heading,select.value==='none'?null:Number(select.value));};
            label.append(themedSelect(select));rows.append(label);
            const portrait=el('div','dossier-portrait-tools');
            const changePhoto=ref=>{
              const parts=relationshipParts(input.value),part=parts.find(x=>x.heading===heading&&x.match);
              if(!part)return;
              const lines=part.block.split(/\r?\n/).filter(line=>line.match(dossierPhotoMarker)?.[1]!=='portrait');
              if(ref)lines.splice(1,0,'[[portrait:'+ref.id+']]');
              const text=parts.map(x=>x===part?lines.join('\n'):x.block).join('\n\n');
              if(text.length>input.maxLength){notice(pickerText('Превышен лимит поля.','Field limit exceeded.'));return;}
              input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));
            };
            const pick=action(pickerText('Выбрать портрет','Choose portrait'),()=>chooseDossierPhoto(pick,data.phone,changePhoto),'velour-plain');
            pick.setAttribute('aria-label',pickerText('Портрет: ','Portrait: ')+name);
            portrait.append(pick);
            if(match[3]?.split(/\r?\n/).some(line=>line.match(dossierPhotoMarker)?.[1]==='portrait'))portrait.append(action(pickerText('Убрать портрет','Remove portrait'),()=>changePhoto(null),'velour-plain'));
            rows.append(portrait);
          }
        };
        const load=async()=>{
          if(directory||loading||!details.open)return;
          loading=true;render();
          try{
            const result=await api('/api/phones'+appearanceQuery());
            if(epoch!==routeEpoch||!details.isConnected||!role)return;
            directory=result.items||[];
          }catch{}finally{loading=false;if(details.isConnected)render();}
        };
        details.addEventListener('toggle',load);
        input.addEventListener('input',()=>{if(details.open&&directory)render();});
        relationEditor=details;return details;
      }
      for(const [section,items] of [...dossierProfileGroups,...dossierSections.slice(1)]){
        form.append(el('h2','',dossierLabel(section)));
        for(const [key,rawLabel,max] of items){
          const label=dossierLabel(rawLabel);
          const l=el('label','dossier-field',label),input=el(max>300?'textarea':'input');
          if(max<=300)input.type='text';else input.rows=4;
          input.maxLength=max;input.value=fields[key]||'';input.setAttribute('aria-label',label);
          l.append(input);form.append(l);inputs.set(key,input);
          if(['biography','family','relationships'].includes(key))form.append(dossierEditorialTools(input,key,data.phone));
          if(key==='relationships')form.append(relationLinkEditor(input));
          if(dossierPsychologyKeys.has(key)){
            const details=el('details','dossier-psychology-editor');
            details.append(el('summary','',dossierLabel('Пояснение: ')+label));
            const explanationLabel=el('label','dossier-field',dossierLabel('Почему подходит персонажу')),explanation=el('textarea');
            explanation.maxLength=500;explanation.rows=3;explanation.value=fields[key+'Explanation']||'';
            explanation.setAttribute('aria-label',dossierLabel('Обоснование: ')+label);explanationLabel.append(explanation);
            const provenanceLabel=el('label','dossier-field',dossierLabel('Достоверность объяснения')),provenance=el('select');
            provenance.setAttribute('aria-label',dossierLabel('Достоверность: ')+label);
            for(const [code,title] of [['',dossierLabel('Не выбрано')],...Object.entries(dossierPsychologyProvenance)]){
              const option=el('option','',dossierLabel(title));option.value=code;provenance.append(option);
            }
            provenance.value=fields[key+'Provenance']||'';provenanceLabel.append(themedSelect(provenance));
            details.append(el('p','muted',dossierLabel('Необязательное пояснение до 500 символов. Ссылки [^1] должны быть в каталоге этой версии.')),explanationLabel,provenanceLabel);
            form.append(details);inputs.set(key+'Explanation',explanation);inputs.set(key+'Provenance',provenance);
          }
        }
      }
      form.append(el('h2','',dossierLabel('Источники')),el('p','muted',dossierLabel('Чтобы выбрать точную фразу для ссылки, используйте [[фраза]][^1]. Обычные ссылки [^1] тоже поддерживаются. В каталоге каждой ссылке соответствует одна строка: номер | название | HTTPS-ссылка | дата, тип и пояснение.')));
      const sourceLabel=el('label','dossier-field',dossierLabel('Каталог источников')),sourceInput=el('textarea');
      sourceInput.rows=6;sourceInput.maxLength=5000;sourceInput.value=fields.sources||'';sourceInput.setAttribute('aria-label',dossierLabel('Каталог источников'));sourceLabel.append(sourceInput);form.append(sourceLabel);inputs.set('sources',sourceInput);
      const visibilityLabel=el('label','dossier-publish'),published=el('input');published.type='checkbox';
      published.checked=Boolean(data.dossier?.published&&data.dossier?.effectiveDate===date);
      visibilityLabel.append(published,document.createTextNode(personalMode?dossierLabel('Отметить версию как готовую'):dossierLabel('Опубликовать эту версию для читателей')));
      const save=el('button','primary',dossierLabel('Сохранить анкету'));save.type='submit';
      form.append(visibilityLabel,el('p','muted',dossierLabel('Данные хранятся в закрытом архиве. Секреты и спойлеры оставляйте в неопубликованных версиях.')),save,action(dossierLabel('Отмена'),()=>showDossier(phone,date)));
      form.onsubmit=async e=>{
        e.preventDefault();save.disabled=true;
        const payload={fields:Object.fromEntries([...inputs].map(([key,input])=>[key,input.value])),published:published.checked};
        const headings=new Set(uniqueRelationshipHeadings(payload.fields.relationships.trim()).map(x=>x.heading));
        const retained=[...bindings].filter(([heading])=>headings.has(heading));
        if(retained.length)payload.fields.relationshipLinks=JSON.stringify(retained);
        try{
          for(const [key,input] of inputs){
            if(input.maxLength>=0&&input.value.length>input.maxLength){
              const error=new Error(dossierLabel('Превышен лимит ')+input.maxLength+dossierLabel(' символов.'));error.dossierField=key;throw error;
            }
          }
          for(const key of dossierPsychologyKeys){
            const value=payload.fields[key].trim(),reason=payload.fields[key+'Explanation'].trim(),provenance=payload.fields[key+'Provenance'];
            if((reason||provenance)&&(!value||!reason||!provenance)){
              const error=new Error(dossierLabel('Для пояснения нужны значение, текст и достоверность.'));error.dossierField=key+'Explanation';throw error;
            }
            if(reason&&value!==(fields[key]||'').trim()&&reason===(fields[key+'Explanation']||'').trim()){
              const error=new Error(dossierLabel('Значение изменилось: обновите или удалите прежнее обоснование.'));error.dossierField=key+'Explanation';throw error;
            }
          }
          if(new TextEncoder().encode(JSON.stringify(payload)).length>31000)throw new Error(dossierLabel('Анкета слишком объёмная. Сократите текст.'));
          await post(canonicalPath,payload);if(epoch===routeEpoch)await showDossier(phone,date);
        }catch(error){
          if(error.dossierField==='relationshipLinks'&&relationEditor){relationEditor.open=true;relationEditor.querySelector('summary').focus();notice(dossierLabel('Проверьте привязки персонажей.'));return;}
          const input=inputs.get(error.dossierField);
          if(input){const detail=input.closest('details');if(detail)detail.open=true;input.focus();notice(input.getAttribute('aria-label')+': '+dossierLabel(error.message));}
          else fail(error);
        }finally{save.disabled=false;}
      };
      const heading=el('section','dossier-editor-heading');heading.append(el('h2','',dossierLabel('Редактор анкеты')),el('p','muted',date?dossierLabel('Версия на ')+date:dossierLabel('Версия без сюжетной даты')));
      if(interfaceLocale==='en')heading.append(el('p','muted','Editing the Russian original. Saving changes makes an existing English translation outdated until it is updated.'));
      dossierChromeCleanup?.();dossierChromeCleanup=null;
      root.replaceChildren(hero,heading,form);
    }
  }
  const openPhoneAction=action(dossierLabel('Открыть телефон'),async()=>{
    const current=await api('/api/phones/'+p.id+'/appearance'+appearanceQuery());
    if(epoch===routeEpoch&&role)showLock(current);
  },'velour-plain dossier-open-phone');openPhoneAction.setAttribute('aria-label',dossierLabel('Открыть телефон'));actions.insertBefore(openPhoneAction,actions.querySelector('.dossier-edit')?.nextSibling||null);
  if(interfaceLocale==='en'&&author()&&data.studio){
    actions.append(action(aiLabel('Настроить личность ИИ'),async()=>{
      const canonical=await api(canonicalPath);
      if(epoch===routeEpoch&&role&&phone?.id===p.id&&canonical.studio&&!nativeInactive&&!document.hidden)
        return openCharacterStudio(phone,canonical.dossier?.fields||{},canonical.studio);
    },'velour-plain studio-entry'));
  }
  const sidebar=el('aside','dossier-sidebar');sidebar.append(hero,actions,versions);if(author()&&(interfaceLocale==='ru'||data.dossier))sidebar.append(nodes[nodes.length-1]);

  const layout=el('div','dossier-editorial-layout');layout.append(sidebar,reading);
  root.replaceChildren(layout);selectTab(readingState?.tab??0,{anchor:false});
  if(readingState){
    versions.open=readingState.versionsOpen;
    for(const detail of content.querySelectorAll('.dossier-editorial-detail'))detail.open=readingState.open.includes(detail.querySelector('summary').textContent);
  }
  archiveScroll().scrollTop=readingState?.scroll??0;
  dossierChromeCleanup=followDossierChrome(tabs,reading);
  // The dossier date is independent of the launcher appearance date. Revalidate
  // the exact visible dossier on activation; keep the existing DOM/editor draft
  // when its authorized reading data has not changed.
  dossierResume=async generation=>{
    const fresh=await api(path);
    if(generation!==appearanceGeneration||epoch!==routeEpoch||selection!==phoneSelectId||document.hidden||appearanceWasHidden||!role)return;
    if(!portrait.isConnected)return;
    const editing=Boolean(root.querySelector('.dossier-editor'));
    if(!editing&&(JSON.stringify(fresh.studio)!==JSON.stringify(data.studio)||JSON.stringify(fresh.dossier)!==JSON.stringify(data.dossier)||JSON.stringify(fresh.dossierMedia)!==JSON.stringify(data.dossierMedia)||fresh.translationStatus!==data.translationStatus||fresh.phone.name!==data.phone.name||fresh.phone.theme!==data.phone.theme)){
      const state=captureReading();
      return showDossier(fresh.phone,date,{restoredData:fresh,readingState:state,relationReturn});
    }
    reconcilePhoneAppearance(phone,fresh.phone);phone=fresh.phone;
    paintDossierPortrait(portrait,phone,{preview:true});
    if(!editing&&[1,2,3].includes(currentTab())){const tab=currentTab();tabStates.set(tab,captureTab());selectTab(tab,{anchor:false});}
  };
}

// Studio edits a private Character Core definition, never the public dossier.
const studioFields=[
  ['identity','Анкета',[['name','Имя',150],['ageLabel','Возраст (описание)',80],['adultStatus','Возрастная категория',[['unknown','Не указана'],['adult','Взрослый'],['minor','Несовершеннолетний']]],['occupation','Род деятельности',200],['language','Язык',35],['biography','Биография',6000]]],
  ['personality','Личность',[['description','Характер',4000],['motivations','Мотивация и цели',2000],['values','Ценности',2000],['weaknesses','Слабости и противоречия',2000],['habits','Привычки',2000]]],
  ['voice','Речь',[['style','Манера речи',3000],['greeting','Первая реплика',2000],['avoid','Чего избегает в речи',2000],['format','Формат общения',[['chat','Естественная переписка'],['literary','Литературный'],['adaptive','Адаптивный']]]]],
  ['behavior','Реакции',[['description','Правила поведения',4000]]],
  ['lore','Лор',[['background','Личная история и знания',6000]]],
  ['relationships','Связи',[['initial','Начальные отношения',1000],['guidance','Динамика отношений',3000]]],
  ['memory','Память',[['rememberFacts','Запоминать факты',true],['rememberEvents','Запоминать события',true],['rememberPreferences','Запоминать предпочтения',true],['trackRelationships','Отслеживать отношения',true]]],
  ['boundaries','Границы',[['description','Личные границы',3000],['romance','Романтический формат',[['off','Выключен'],['non_explicit','Неоткровенное общение']]]]],
  ['examples','Примеры',[]],
  ['versions','Версии',[]]
];
function studioDefinition(name,source){
  const value={schemaVersion:1};
  for(const [section,,fields] of studioFields){
    if(['examples','versions'].includes(section))continue;
    value[section]=Object.fromEntries(fields.map(([key,,spec])=>[key,spec===true?false:Array.isArray(spec)?spec[0][0]:'']));
  }
  value.identity.name=name;value.behavior.reactions=[];value.lore.references=[];value.examples=[];
  if(!source)return value;
  // Server normalizes the entire versioned contract. Do not copy unknown keys.
  for(const [section,,fields] of studioFields){
    if(['examples','versions'].includes(section))continue;
    for(const [key] of fields)if(Object.hasOwn(source[section]||{},key))value[section][key]=source[section][key];
  }
  value.behavior.reactions=structuredClone(source.behavior?.reactions||[]);
  value.lore.references=structuredClone(source.lore?.references||[]);
  value.examples=structuredClone(source.examples||[]);
  return value;
}
async function openCharacterStudio(p,dossier,capability){
  if(studioDialog||!capability||!role||view!=='dossier'||phone?.id!==p.id)return;
  const epoch=routeEpoch,scope=personalMode,path='/api/phones/'+p.id+'/studio/';
  const dialog=el('dialog','studio-dialog'),title=el('h2','',aiLabel('Студия Velour'));
  title.id='studio-heading';dialog.setAttribute('aria-labelledby',title.id);
  const close=action(aiLabel('Закрыть'),()=>requestClose(),'velour-plain studio-close');
  const top=el('header','studio-top');top.append(el('div','studio-title'),close);
  top.firstChild.append(el('span','studio-kicker',aiLabel('ЛИЧНОСТЬ ПЕРСОНАЖА')),title,el('p','muted',p.name));
  const summary=el('p','studio-summary muted',aiLabel('Загружаем личность…'));summary.setAttribute('role','status');
  const feedback=el('p','studio-feedback');feedback.setAttribute('role','status');
  const prompt=el('div','studio-confirm');prompt.hidden=true;
  const tabs=el('nav','studio-tabs');tabs.setAttribute('aria-label',aiLabel('Разделы личности'));
  const content=el('section','studio-content'),footer=el('footer','studio-footer');
  const save=action(aiLabel('Сохранить черновик'),()=>persist(),'primary');
  const approve=action(aiLabel('Утвердить версию'),()=>approveDraft(),'velour-plain');
  const reload=action(aiLabel('Загрузить с сервера'),()=>confirmReplace(aiLabel('Загрузить актуальный черновик? Несохранённые правки будут потеряны.'),load),'velour-plain');
  footer.append(save,approve,reload);
  dialog.append(top,summary,tabs,content,feedback,prompt,footer);
  let value=null,baseline='',revision=0,approved=0,canApprove=Boolean(capability.canApprove),active='identity',pending=true,conflict=false,versionRequest=0;
  let errorState=false;const readingPositions=new Map();let renderedSection=null;
  const cleanupViewport=bindDialogViewport(dialog);
  const emptyLab=()=>({user:'',candidate:'',verdict:'unreviewed',reason:'none',corrected:''});
  let lab=emptyLab(),labOpen=false;
  function resetLab(){lab=emptyLab();labOpen=false;}
  const live=()=>dialog.isConnected&&studioDialog?.node===dialog&&epoch===routeEpoch&&Boolean(role)&&!document.hidden&&!nativeInactive;
  const dirty=()=>value!==null&&JSON.stringify(value)!==baseline;
  const call=(resource,data)=>api(path+resource,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)},scope);
  function resetPrompt(){prompt.replaceChildren();prompt.hidden=true;}
  function tell(text){feedback.textContent=text;}
  function sync(){
    if(!live())return;
    summary.textContent=value===null?aiLabel('Личность не загружена'):(revision?aiLabel('Черновик · редакция ')+revision:aiLabel('Новая личность'))+(approved?aiLabel(' · утверждена версия ')+approved:aiLabel(' · не утверждена'))+(dirty()?aiLabel(' · есть правки'):'');
    save.disabled=pending||errorState||conflict||!value||(revision>0&&!dirty());
    approve.hidden=!canApprove;approve.disabled=pending||errorState||conflict||!value||!revision||dirty();
    reload.disabled=pending;
    for(const button of tabs.querySelectorAll('button'))button.disabled=pending||!value||errorState;
    for(const input of content.querySelectorAll('input,textarea,select,button'))input.disabled=pending||errorState;
    close.disabled=pending&&Boolean(value);
  }
  function destroy(force=false){
    if(!force){requestClose();return;}
    if(handsetPicker&&dialog.contains(handsetPicker.trigger))closeHandsetPicker();
    cleanupViewport();
    if(studioDialog?.node===dialog)studioDialog=null;
    versionRequest++;value=null;baseline='';resetLab();content.replaceChildren();prompt.replaceChildren();
    if(dialog.open)dialog.close();dialog.remove();
  }
  function confirmReplace(message,run){
    if(!dirty()){resetPrompt();return run();}
    prompt.hidden=false;prompt.replaceChildren(el('p','',message),action(aiLabel('Продолжить'),()=>{resetPrompt();return run();},'primary'),action(aiLabel('Отмена'),resetPrompt,'velour-plain'));
  }
  function requestClose(){
    if(pending&&value)return;
    confirmReplace(aiLabel('Закрыть студию без сохранения правок?'),()=>destroy(true));
  }
  function handleError(error){
    if(!live())return;
    if(error.status===403||error.status===404){destroy(true);notice(aiLabel('Доступ к студии недоступен.'));return;}
    if(error.status===409)conflict=true;
    tell(error.message||aiLabel('Не удалось выполнить действие.'));
  }
  function adopt(draft){
    revision=draft?.revision||0;approved=draft?.approvedVersion||0;
    value=studioDefinition(p.name,draft?.definition);baseline=JSON.stringify(value);
    resetLab();readingPositions.clear();renderedSection=null;conflict=false;errorState=false;
  }
  async function load(){
    if(!live())return;
    pending=true;sync();tell('');
    try{
      const data=await call('draft');if(!live())return;
      canApprove=Boolean(data.canApprove);adopt(data.draft);
      render();
    }catch(error){errorState=true;handleError(error);}
    finally{pending=false;sync();}
  }
  async function persist(){
    if(!live()||pending||conflict||!value)return;
    resetPrompt();
    if(!value.identity.name.trim()){tell(aiLabel('Укажите имя персонажа.'));return;}
    const bytes=new TextEncoder().encode(JSON.stringify(value)).length;
    if(bytes>65536){tell(aiLabel('Личность превышает 64 КиБ. Сократите текст или примеры.'));return;}
    pending=true;sync();tell('');
    try{
      const data=await call('draft',{expectedRevision:revision,definition:value});if(!live())return;
      canApprove=Boolean(data.canApprove);adopt(data.draft);render();tell(aiLabel('Черновик сохранён.'));
    }catch(error){handleError(error);}
    finally{pending=false;sync();}
  }
  async function approveDraft(){
    if(!live()||pending||conflict||!canApprove||dirty()||!revision)return;
    pending=true;sync();tell('');
    try{
      await call('approve',{expectedRevision:revision});if(!live())return;
      const data=await call('draft');if(!live())return;
      adopt(data.draft);render();tell(aiLabel('Версия утверждена. Это не публикация для читателей.'));
    }catch(error){handleError(error);}
    finally{pending=false;sync();}
  }
  function changed(){resetPrompt();sync();}
  function field(parent,key,label,spec,holder){
    label=aiLabel(label);const wrapper=el('label','dossier-field studio-field',label);
    let input;
    if(spec===true){input=el('input');input.type='checkbox';input.checked=Boolean(holder[key]);wrapper.classList.add('studio-check');}
    else if(Array.isArray(spec)){input=el('select');for(const [v,t] of spec){const option=el('option','',aiLabel(t));option.value=v;input.append(option);}input.value=holder[key];}
    else{input=el(spec>300?'textarea':'input');if(spec>300)input.rows=4;else input.type='text';input.maxLength=spec;input.value=holder[key]||'';}
    input.setAttribute('aria-label',label);
    const choice=Array.isArray(spec);
    input.addEventListener(choice?'change':'input',()=>{holder[key]=spec===true?input.checked:input.value;changed();});
    wrapper.append(choice?themedSelect(input):input);parent.append(wrapper);
  }
  function pairs(parent,rows,keys,limit,addLabel){
    const list=el('div','studio-pairs');parent.append(list);
    function paint(){
      list.replaceChildren();
      rows.forEach((item,index)=>{
        const block=el('fieldset','studio-pair');block.append(el('legend','',String(index+1)));
        for(const [key,label,max] of keys)field(block,key,label+' '+(index+1),max,item);
        block.append(action(aiLabel('Удалить'),()=>{rows.splice(index,1);paint();changed();},'velour-plain'));
        list.append(block);
      });
      const add=action(addLabel,()=>{if(rows.length>=limit)return;rows.push(Object.fromEntries(keys.map(([k])=>[k,''])));paint();changed();},'velour-plain');
      add.disabled=rows.length>=limit;list.append(add);
    }
    paint();
  }
  function importDossier(){
    const clean=(v,max)=>typeof v==='string'?v.replace(/^\[\[(?:photo|portrait):[1-9]\d{0,15}\]\]$/gm,'').replace(/\[\^[1-9]\d?\]/g,'').trim().slice(0,max):'';
    const mapping=[['identity','biography','biography',6000],['identity','ageLabel','age',80],['identity','occupation','occupation',200],['identity','language','languages',35],['personality','description','personality',4000],['personality','weaknesses','weaknesses',2000],['personality','habits','habits',2000],['relationships','guidance','relationships',3000]];
    for(const [section,key,from,max] of mapping)if(!value[section][key])value[section][key]=clean(dossier[from],max);
    render();changed();tell(aiLabel('Сведения перенесены в пустые поля. Проверьте их перед сохранением.'));
  }
  async function versionsPanel(container,serial){
    container.append(el('p','muted',aiLabel('Утверждённые версии неизменяемы. Старую версию можно скопировать в новый черновик.')));
    try{
      const data=await call('versions');
      if(!live()||serial!==versionRequest||active!=='versions')return;
      if(!data.items.length){container.append(el('p','muted',aiLabel('Пока нет утверждённых версий.')));return;}
      for(const item of data.items){
        const row=el('div','studio-version');row.append(el('strong','',aiLabel('Версия ')+item.version),el('span','muted',aiLabel('Редакция ')+item.sourceRevision));
        const preview=el('div','studio-version-preview');
        row.append(action(aiLabel('Просмотреть'),async()=>{
          try{
            const result=await call('versions/'+item.version);
            if(!live()||serial!==versionRequest||active!=='versions')return;
            const definition=result.version.definition;
            preview.replaceChildren(el('p','',definition.identity.name),el('p','muted',definition.personality.description||aiLabel('Характер не заполнен')),el('p','muted',definition.voice.style||aiLabel('Манера речи не заполнена')),
              action(aiLabel('Восстановить в черновик'),()=>confirmReplace(aiLabel('Заменить несохранённые правки выбранной версией?'),()=>{
                value=studioDefinition(p.name,definition);resetLab();active='identity';render();changed();tell(aiLabel('Версия скопирована в черновик. Сохраните изменения отдельно.'));
              }),'velour-plain'));
          }catch(error){handleError(error);}
        },'velour-plain'),preview);container.append(row);
      }
    }catch(error){handleError(error);}
  }
  function applyLabExample(){
    if(!live()||pending||!value||!labOpen||active!=='examples')return;
    if(!['accepted','corrected'].includes(lab.verdict)){
      tell(aiLabel('Сначала одобрите ответ или выберите исправленный вариант.'));return;
    }
    const user=lab.user.trim(),candidate=lab.candidate.trim(),character=(lab.verdict==='corrected'?lab.corrected:lab.candidate).trim();
    if(!user||!candidate||!character||user.length>1500||candidate.length>2000||character.length>2000||
      [user,candidate,character].some(t=>t.includes('\u0000'))){
      tell(aiLabel('Заполните реплику, исходный ответ и, если нужно, исправленный ответ.'));return;
    }
    if(lab.verdict==='corrected'&&lab.reason==='none'){
      tell(aiLabel('Укажите, почему ответ нуждается в исправлении.'));return;
    }
    if(value.examples.length>=20){tell(aiLabel('В личности уже 20 примеров. Удалите ненужный пример.'));return;}
    if(value.examples.some(e=>e.user.trim()===user&&e.character.trim()===character)){
      tell(aiLabel('Такой пример уже есть в черновике.'));return;
    }
    const examples=[...value.examples,{user,character}];
    if(new TextEncoder().encode(JSON.stringify({...value,examples})).length>65536){
      tell(aiLabel('Пример превышает общий лимит личности 64 КиБ.'));return;
    }
    value.examples=examples;
    resetLab();render();changed();tell(aiLabel('Одобренный пример добавлен в черновик. Сохраните изменения отдельно.'));
  }
  function labPanel(){
    const panel=el('section','studio-lab');
    const heading=el('div','studio-lab-heading');
    heading.append(el('div','studio-lab-title','Character Lab'),el('span','studio-lab-tag',aiLabel('Ручная проверка')));
    panel.append(heading,el('p','muted',aiLabel('Вставьте тестовую реплику и ответ. Оцените, насколько он соответствует персонажу. Генерация моделью пока не подключена.')));
    field(panel,'user',aiLabel('Тестовая реплика'),1500,lab);
    field(panel,'candidate',aiLabel('Ответ для проверки'),2000,lab);
    field(panel,'verdict',aiLabel('Оценка ответа'),[
      ['unreviewed',aiLabel('Не оценён')],['accepted',aiLabel('В характере')],['corrected',aiLabel('Нужна правка')],['rejected',aiLabel('Не в характере')]
    ],lab);
    field(panel,'reason',aiLabel('Причина правки или отклонения'),[
      ['none',aiLabel('Не выбрана')],['voice',aiLabel('Манера речи')],['length',aiLabel('Длина и естественность')],['personality',aiLabel('Характер и реакция')],
      ['lore',aiLabel('Ошибка в знаниях')],['relationship',aiLabel('Отношения')],['boundary',aiLabel('Личные границы')],['other',aiLabel('Другое')]
    ],lab);
    field(panel,'corrected',aiLabel('Исправленный ответ (если нужна правка)'),2000,lab);
    panel.append(el('p','muted',aiLabel('Неодобренный ответ, оценка и причина не сохраняются. Только выбранный пример можно перенести в черновик. Не вставляйте чужие приватные переписки.')));
    const controls=el('div','studio-lab-actions');
    controls.append(action(aiLabel('Добавить одобренный пример'),applyLabExample,'primary'),
      action(aiLabel('Очистить проверку'),()=>{lab=emptyLab();render();tell(aiLabel('Проверка очищена.'));},'velour-plain'),
      action(aiLabel('К списку примеров'),()=>{labOpen=false;render();tell('');},'velour-plain'));
    panel.append(controls);content.append(panel);
  }
  function render(){
    if(!live()||!value)return;
    resetPrompt();versionRequest++;
    const sectionKey=active+(labOpen&&active==='examples'?':lab':'');
    if(renderedSection!==null)readingPositions.set(renderedSection,content.scrollTop);
    renderedSection=sectionKey;
    tabs.replaceChildren();
    for(const [section,label] of studioFields){
      const button=action(aiLabel(label),()=>{active=section;labOpen=false;render();},'velour-plain');button.setAttribute('aria-pressed',String(section===active));tabs.append(button);
    }
    content.replaceChildren();const [,label,fields]=studioFields.find(s=>s[0]===active);
    content.append(el('h3','',aiLabel(label)));
    if(active==='identity'){
      content.append(el('p','muted',aiLabel('Эти сведения доступны только авторизованным редакторам личности.')),action(aiLabel('Заполнить пустые поля из анкеты'),importDossier,'velour-plain'));
    }
    if(active==='memory')content.append(el('p','muted',aiLabel('Параметры будущего модуля памяти. Сейчас они не запускают сбор воспоминаний.')));
    if(active==='boundaries')content.append(el('p','muted',aiLabel('Настройки не меняют правила безопасности или доступ к моделям.')));
    for(const [key,title,spec] of fields)field(content,key,title,spec,value[active]);
    if(active==='behavior')pairs(content,value.behavior.reactions,[['situation',aiLabel('Ситуация'),200],['response',aiLabel('Реакция'),1000]],32,aiLabel('Добавить реакцию'));
    if(active==='examples'){
      if(labOpen)labPanel();
      else{
        content.append(action(aiLabel('Открыть Character Lab'),()=>{labOpen=true;render();tell('');},'velour-plain studio-lab-entry'),
          el('p','muted',aiLabel('Примеры задают манеру общения. В Character Lab можно проверить и исправить тестовый ответ перед добавлением.')));
        pairs(content,value.examples,[['user',aiLabel('Реплика собеседника'),1500],['character',aiLabel('Ответ персонажа'),2000]],20,aiLabel('Добавить пример'));
      }
    }
    if(active==='lore'){
      const label=el('label','dossier-field studio-field',aiLabel('Ссылки на записи лора (по одной на строку)')),input=el('textarea');
      input.rows=4;input.maxLength=5200;input.value=value.lore.references.join('\n');input.setAttribute('aria-label',aiLabel('Ссылки на записи лора'));
      input.addEventListener('input',()=>{value.lore.references=input.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);changed();});
      label.append(input);content.append(label,el('p','muted',aiLabel('Идентификаторы для будущей книги лора; сами по себе не открывают доступ к сведениям.')));
    }
    if(active==='versions')void versionsPanel(content,versionRequest);
    content.scrollTop=readingPositions.get(sectionKey)||0;
    const selected=tabs.querySelector('[aria-pressed=true]');
    if(selected&&tabs.scrollWidth>tabs.clientWidth){
      tabs.scrollLeft=Math.max(0,selected.offsetLeft-tabs.offsetLeft-(tabs.clientWidth-selected.offsetWidth)/2);
    }
    sync();
  }
  studioDialog={node:dialog,close:destroy};
  dialog.addEventListener('cancel',e=>{e.preventDefault();requestClose();});
  dialog.addEventListener('close',()=>destroy(true),{once:true});
  root.append(dialog);dialog.showModal();sync();
  await load();
}

async function showChronicle(date=appearanceDate){
  const epoch=setView('chronicle'),p=phone,content=el('section','chronicle-content');
  const filter=dateField(appLabel('До сюжетной даты'),date);
  filter.input.onchange=()=>showChronicle(filter.input.value||null).catch(fail);
  const title=header(appLabel('Хроника'),'');title.classList.add('chronicle-title');
  const controls=el('div','chronicle-range');controls.append(filter.wrap,action(appLabel('Все даты'),()=>showChronicle(null),'velour-plain'),action(appLabel('Личные заметки'),()=>showTextApp('notes',{date,returnTo:()=>showChronicle(date)}),'velour-plain'));
  root.replaceChildren(title,controls,content);
  paintChronicle(content,p,date,epoch);
}
function paintChronicle(container,p,date,epoch,{exact=false,returnTo=null,initialType='all',onLoaded=null,beforeOpen=null}={}){
  const filters=el('div','chronicle-filters velour-segments'),list=el('div','chronicle-list');filters.setAttribute('role','group');filters.setAttribute('aria-label',appLabel('Тип событий'));
  const dossierActivity=view==='dossier';
  let type=['all','tact','frames','still','text'].includes(initialType)?initialType:'all',revision=0,lastDay;
  chroniclePreviewCleanup?.();
  let observer=null;
  const disconnect=()=>{observer?.disconnect();observer=null;};
  chroniclePreviewCleanup=disconnect;
  const queuePreview=(img,ref)=>{
    const generation=appearanceGeneration;
    const start=()=>{if(epoch===routeEpoch&&generation===appearanceGeneration&&img.isConnected&&!appearanceWasHidden&&!document.hidden&&!nativeInactive)bindAppearance(img,ref,'thumbnail',1);};
    if(!('IntersectionObserver' in window)){queueMicrotask(start);return;}
    if(!observer)observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){observer?.unobserve(entry.target);entry.target.startPreview?.();delete entry.target.startPreview;}},{rootMargin:'120px'});
    observer.observe(img.parentElement);
    // Observe the visible placeholder, not the hidden image.
    img.parentElement.startPreview=start;
  };
  container.replaceChildren(filters,list);
  const buttons=['all','tact','frames','still','text'].map((key,i)=>{
    const b=action([appLabel('Всё'),handsetLabel('Tact'),appLabel('Галерея'),'Still',appLabel('Записи')][i],()=>{type=key;void load(true);},'velour-plain');
    b.dataset.eventFilter=key;b.setAttribute('aria-pressed',String(key===type));filters.append(b);return b;
  });
  async function load(reset=false,offset=0){
    const rev=++revision,generation=appearanceGeneration;
    let request=null,loadingTimer;
    if(exact){calendarDayRequest?.abort();request=new AbortController();calendarDayRequest=request;}
    if(reset){
      disconnect();list.replaceChildren();lastDay=undefined;list.setAttribute('aria-busy','true');
      if(exact)loadingTimer=setTimeout(()=>{if(!request.signal.aborted&&epoch===routeEpoch&&rev===revision&&list.isConnected)list.append(el('p','muted',appLabel('Загрузка…')));},200);
      else list.append(el('p','muted',appLabel('Загрузка…')));
      buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(['all','tact','frames','still','text'][i]===type)));
    }
    const params=new URLSearchParams({type,offset:String(offset)});if(date)params.set('storyDate',date);if(exact)params.set('exact','1');
    try{
      const data=await api('/api/phones/'+p.id+'/chronicle?'+params,request?{signal:request.signal}:{});
      if(request?.signal.aborted||epoch!==routeEpoch||rev!==revision||!container.isConnected||!list.isConnected||(dossierActivity&&(generation!==appearanceGeneration||appearanceWasHidden||document.hidden||nativeInactive)))return;
      if(reset)list.replaceChildren();
      list.querySelector('.chronicle-more')?.remove();
      for(const event of data.items){
        const card=action('',async()=>{
          if(epoch!==routeEpoch)return;
          beforeOpen?.();let opening;
          if(event.type==='tact')opening=showChat(event.target,{day:event.day});
          else if(event.type==='still')opening=showStill({postId:event.target,date:event.day});
          else if(event.type==='text')opening=showTextApp(event.app,{date:event.day,recordId:event.target,returnTo:returnTo||(()=>showChronicle(date))});
          else{storyFilter=event.day||'unknown';opening=showPhotos({id:event.target,name:event.title,restricted:event.restricted},{keepFilter:true});}
          const sourceEpoch=routeEpoch;if(returnTo)chronicleSourceBack={epoch:sourceEpoch,returnTo};
          await opening;
        },'chronicle-event');
        card.dataset.eventType=event.type;
        const glyph=launcherIcon(event.type==='tact'?'messenger':event.type==='still'?'social':event.type==='text'?event.app:'gallery'),body=el('span','chronicle-event-body');
        const media=[event.count-event.videos>0?appLabel('фото: ')+(event.count-event.videos):'',event.videos>0?appLabel('видео: ')+event.videos:''].filter(Boolean).join(' · ');
        body.append(el('strong','',event.title),el('span','muted',event.type==='tact'?appLabel('Tact · сообщений: ')+event.count+(event.sent?appLabel(' · отправлено: ')+event.sent:''):event.type==='still'?appLabel('Still · публикация'):event.type==='text'?(event.app==='contacts'?appLabel('Записная книжка'):handsetLabel(apps[event.app]))+appLabel(' · запись'):appLabel('Галерея')+(media?' · '+media:'')));
        const day=event.day||appLabel('Без сюжетной даты');
        if(dossierActivity){if(lastDay!==day){list.append(el('h3','chronicle-day-heading',day));lastDay=day;}card.setAttribute('aria-description',day);body.append(el('small','chronicle-sr-date',day));}
        else body.append(el('small','muted',day));
        if(event.restricted){const lock=el('small','chronicle-restricted');lock.append(icon('lock'),el('span','',appLabel('Только автор')));body.append(lock);}
        let visual=glyph;
        if(dossierActivity&&event.type==='frames'&&Number.isSafeInteger(event.previewId)&&event.previewId>0&&Number.isSafeInteger(event.target)&&event.target>0){
          visual=el('span','chronicle-preview');visual.append(glyph);
          const img=el('img');img.alt='';img.hidden=true;img.decoding='async';visual.append(img);queuePreview(img,{id:event.previewId,album_id:event.target});
        }
        card.append(visual,body,el('span','arrow','›'));list.append(card);
      }
      if(reset&&!data.items.length){const empty=el('div','velour-empty');empty.append(icon('calendar'),el('strong','',appLabel('Нет событий')));list.append(empty);}
      if(data.next!==null)list.append(action(appLabel('Ещё события'),()=>load(false,data.next),'chronicle-more'));
      if(rev===1)onLoaded?.();
    }catch(error){if(!request?.signal.aborted&&epoch===routeEpoch&&rev===revision&&list.isConnected&&(!dossierActivity||(generation===appearanceGeneration&&!appearanceWasHidden&&!document.hidden&&!nativeInactive))){list.replaceChildren(el('p','muted',appLabel('Не удалось загрузить активность.')),action(appLabel('Повторить'),()=>load(true)));fail(error);}}
    finally{clearTimeout(loadingTimer);if(rev===revision)list.setAttribute('aria-busy','false');if(request&&calendarDayRequest===request)calendarDayRequest=null;}
  }
  void load(true);
}
const stillBase=()=>'/api/phones/'+phone.id+'/still';
function stillQuery(date,offset=0){const params=new URLSearchParams({offset:String(offset)});if(date)params.set('storyDate',date);return '?'+params;}
function stillField(label,{type='text',value='',max=2000,required=false}={}){
  const wrap=el('label','still-field',label),input=el(type==='textarea'?'textarea':'input');
  if(type!=='textarea')input.type=type;input.value=value;input.maxLength=max;input.required=required;input.setAttribute('aria-label',label);wrap.append(['date','datetime-local'].includes(type)?themedDate(input):input);return {wrap,input};
}
async function showStill({owner=null,postId=null,date=appearanceDate}={}){
  const epoch=setView('still'),p=phone,base=stillBase();
  root.replaceChildren(header('Still',appLabel('Загрузка…')));
  const info=await api(base+stillQuery(date));if(epoch!==routeEpoch)return;
  const {profile,directory}=info;
  const target=owner===null||owner===p.id?profile:directory.find(x=>x.id===owner);
  const title=header('Still',p.name+(date?appLabel(' · до ')+date:''));
  const nav=el('div','still-nav');
  const tabs=el('div','still-tabs velour-segments');
  for(const [label,id] of [[appLabel('Лента'),null],[appLabel('Мой профиль'),p.id]]){
    const button=action(label,()=>showStill({owner:id,date}),'velour-plain');
    button.setAttribute('aria-pressed',String(!postId&&owner===id));tabs.append(button);
  }
  const profiles=el('details','still-directory'),summary=el('summary','still-directory-trigger');
  summary.append(icon('search'),el('span','',appLabel('Найти профиль')),el('span','still-directory-chevron','›'));
  profiles.append(summary);
  const search=el('input','still-directory-search');search.type='search';search.maxLength=100;
  search.placeholder=appLabel('Имя или никнейм');search.setAttribute('aria-label',appLabel('Профили Still'));
  const matches=el('div','still-directory-results');
  function paintDirectory(){
    const query=search.value.trim().toLocaleLowerCase('ru');matches.replaceChildren();
    for(const entry of directory){
      if(query&&!String(entry.name+' @'+entry.handle).toLocaleLowerCase('ru').includes(query))continue;
      const button=action('',()=>showStill({owner:entry.id,date}),'velour-plain still-directory-row');
      const identity=el('span','still-directory-identity');identity.append(el('strong','',entry.name),el('small','muted','@'+entry.handle));
      button.append(chatAvatar(entry.name,entry.avatar),identity);matches.append(button);
    }
    if(!matches.children.length)matches.append(el('p','muted',query?appLabel('Ничего не найдено.'):appLabel('Доступных профилей пока нет.')));
  }
  search.addEventListener('input',paintDirectory);paintDirectory();
  profiles.append(search,matches);nav.append(tabs,profiles);
  root.replaceChildren(title,nav);
  if(date)root.append(el('p','muted',appLabel('Публикации и взаимодействия ограничены сюжетной датой. Профили и подписки показаны в текущем состоянии.')));
  if(!postId&&owner!==null&&target){
    const hero=el('section','still-profile');
    const top=el('div','still-profile-top'),avatar=chatAvatar(target.name,target.avatar);
    const identity=el('div');identity.append(el('h2','', '@'+target.handle),el('p','muted',target.name));
    top.append(avatar,identity);hero.append(top,el('p','',target.bio),el('p','muted',target.private?appLabel('Закрытый аккаунт'):appLabel('Открытый аккаунт')));
    hero.append(el('p','muted',appLabel('Подписчиков: ')+target.followers+appLabel(' · Подписок: ')+target.following));
    if(author()&&profile&&target.id!==p.id)hero.append(action(target.followed?appLabel('Отписаться'):appLabel('Подписаться'),async()=>{
      await post(base+'/follow/'+target.id,{follow:!target.followed});if(epoch===routeEpoch)await showStill({owner,date});
    }));
    root.append(hero);
  }
  if(!postId&&author()&&(owner===p.id||(owner===null&&!profile))){
    const editor=el('details','still-editor');editor.append(el('summary','',profile?appLabel('Редактировать профиль'):appLabel('Создать профиль')));
    if(!profile)editor.open=true;
    const handle=stillField(appLabel('Никнейм'),{value:profile?.handle||'',max:30,required:true});handle.input.pattern='[a-zA-Z0-9._]{2,30}';
    const bio=stillField(appLabel('Описание профиля'),{type:'textarea',value:profile?.bio||'',max:500});
    const privateLabel=el('label','still-check'),priv=el('input');priv.type='checkbox';priv.checked=Boolean(profile?.private);privateLabel.append(priv,document.createTextNode(appLabel('Закрытый аккаунт')));
    editor.append(handle.wrap,bio.wrap,privateLabel,action(appLabel('Сохранить профиль'),async()=>{
      await post(base+'/profile',{handle:handle.input.value.trim(),bio:bio.input.value,private:priv.checked});
      if(epoch===routeEpoch)await showStill({owner:p.id,date});
    },'primary'));root.append(editor);
  }
  if(!postId&&author()&&profile&&(owner===null||owner===p.id)){
    const composer=el('details','still-editor');composer.append(el('summary','',appLabel('Новая публикация')));
    const caption=stillField(appLabel('Подпись'),{type:'textarea',max:2000}),location=stillField(appLabel('Геолокация (сюжетная)'),{max:150}),at=stillField(appLabel('Дата и время публикации'),{type:'datetime-local',required:true,value:date?date+'T12:00':''});
    const restricted=el('input');restricted.type='checkbox';restricted.checked=true;
    const restrictedLabel=el('label','still-check');restrictedLabel.append(restricted,document.createTextNode(appLabel('Только автор')));
    const selected=new Set(),picker=el('div','still-picker'),selection=el('p','muted',appLabel('Выбрано: 0 / 10'));
    let cursor=null,loaded=false;
    const loadMedia=async()=>{
      const params=new URLSearchParams({mode:'all'});if(cursor)params.set('before',cursor);
      const data=await api('/api/phones/'+p.id+'/gallery?'+params);if(epoch!==routeEpoch)return;
      picker.querySelector('.still-more')?.remove();
      for(const m of data.items){
        const b=action('',()=>{if(selected.has(m.id))selected.delete(m.id);else if(selected.size<10)selected.add(m.id);b.setAttribute('aria-pressed',String(selected.has(m.id)));selection.textContent=appLabel('Выбрано: ')+selected.size+' / 10';},'still-media-choice');
        b.setAttribute('aria-pressed','false');b.setAttribute('aria-label',appLabel('Медиа ')+m.id);
        const img=el('img');img.loading='lazy';img.decoding='async';img.src=refPath(m,'thumbnail');img.alt='';b.append(img);if(m.mime==='video/mp4')b.append(el('span','still-video-label','▶'));picker.append(b);
      }
      cursor=data.next;
      if(cursor)picker.append(action(appLabel('Ещё медиа'),loadMedia,'still-more'));
      if(!data.items.length&&!picker.children.length)picker.append(el('p','muted',appLabel('В галерее пока нет медиа.')));
    };
    composer.addEventListener('toggle',()=>{if(composer.open&&!loaded){loaded=true;loadMedia().catch(fail);}});
    const submit=action(appLabel('Опубликовать'),async()=>{
      if(!selected.size)throw new Error(appLabel('Выберите медиа из галереи.'));
      if(date&&at.input.value.slice(0,10)>date)throw new Error(appLabel('Публикация позже выбранной даты.'));
      submit.disabled=true;
      try{await post(base+'/posts',{caption:caption.input.value,location:location.input.value,storyAt:at.input.value,restricted:restricted.checked,photoIds:[...selected]});if(epoch===routeEpoch)await showStill({owner:p.id,date});}
      finally{submit.disabled=false;}
    },'primary');
    composer.append(caption.wrap,location.wrap,at.wrap,restrictedLabel,el('p','muted',appLabel('Выберите 1–10 фото или видео из галереи. Закрытые альбомы нельзя публиковать для читателей.')),selection,picker,submit);root.append(composer);
  }
  const feed=el('section','still-feed');root.append(feed);
  const emptyFeed=(heading,description)=>{
    const empty=el('div','velour-empty still-empty');
    empty.append(launcherIcon('social'),el('strong','',heading),el('p','muted',description));feed.append(empty);
  };
  // No profile exists yet: the owner editor is already visible, but /posts/:id
  // intentionally returns 404 for nonexistent profiles. Never request that feed.
  if(!postId&&owner!==null&&!target){
    if(owner===p.id)emptyFeed(appLabel('Профиль ещё не создан'),author()?appLabel('Сохраните профиль, чтобы публиковать фотографии.'):appLabel('Публикации появятся после создания профиля.'));
    else emptyFeed(appLabel('Профиль недоступен'),appLabel('Вернитесь в ленту или выберите другой профиль.'));
    return;
  }
  function card(postData){
    const c=el('article','still-post'),head=el('div','still-post-head'),who=action('@'+postData.handle,()=>showStill({owner:postData.phone_id,date}));
    head.append(who,el('small','muted',postData.story_at.replace('T',' ')));
    if(postData.restricted)head.append(el('small','muted',appLabel('Только автор')));c.append(head);
    if(postData.location)c.append(el('p','muted',postData.location));
    const gallery=el('div','still-carousel');
    for(const m of postData.media){
      if(m.mime==='video/mp4'){const video=el('video');video.controls=true;video.preload='none';video.playsInline=true;video.poster=refPath(m,'thumbnail');video.src=refPath(m,'original');gallery.append(video);}
      else{const img=el('img');img.loading='lazy';img.decoding='async';img.src=refPath(m,'screen');img.alt=appLabel('Фото публикации');gallery.append(img);}
    }
    c.append(gallery);
    if(postData.media.length>1)c.append(el('p','muted',appLabel('Медиа: ')+postData.media.length+appLabel(' · листайте вбок')));
    if(postData.caption)c.append(el('p','still-caption',postData.caption));
    c.append(el('p','still-counts','♡ '+postData.likes+appLabel(' · Комментарии: ')+postData.comments.length+(postData.comments.length===50?'+':'')));
    for(const comment of postData.comments){const line=el('div','still-comment');line.append(el('strong','','@'+comment.handle),el('span','',comment.body),el('small','muted',comment.story_at.replace('T',' ')));c.append(line);}
    if(author()&&profile){
      const controls=el('details','still-editor');controls.append(el('summary','',appLabel('Действия от @')+profile.handle));
      const at=stillField(appLabel('Дата взаимодействия'),{type:'datetime-local',value:postData.story_at,required:true}),comment=stillField(appLabel('Комментарий'),{type:'textarea',max:1000});
      const refresh=()=>showStill({owner,postId,date});
      const mutate=async(op,value)=>{if(!at.input.value||(date&&at.input.value.slice(0,10)>date))throw new Error(appLabel('Укажите допустимую сюжетную дату.'));await post(base+'/post/'+postData.id+'/'+op,{...value,storyAt:at.input.value});if(epoch===routeEpoch)await refresh();};
      controls.append(at.wrap,action(postData.liked?appLabel('Убрать лайк'):appLabel('Поставить лайк'),()=>mutate('like',{like:!postData.liked})),comment.wrap,action(appLabel('Добавить комментарий'),()=>mutate('comment',{body:comment.input.value})));
      if(postData.phone_id===p.id){
        const confirm=el('input');confirm.type='checkbox';const label=el('label','still-check');label.append(confirm,document.createTextNode(appLabel('Подтвердить удаление публикации (фото остаются в галерее)')));
        controls.append(label,action(appLabel('Удалить публикацию'),async()=>{if(!confirm.checked)return;await post(base+'/post/'+postData.id+'/delete',{});if(epoch===routeEpoch)await showStill({owner,date});}));
      }
      c.append(controls);
    }
    return c;
  }
  if(postId){const data=await api(base+'/post/'+postId+stillQuery(date));if(epoch===routeEpoch)feed.append(card(data));return;}
  async function load(offset=0){
    const data=await api(base+'/posts'+(owner===null?'':'/'+owner)+stillQuery(date,offset));if(epoch!==routeEpoch)return;
    feed.querySelector('.still-more')?.remove();
    if(!data.items.length&&offset===0)emptyFeed(appLabel('Пока нет доступных публикаций'),owner===p.id&&author()?appLabel('Создайте публикацию из фотографий галереи.'):appLabel('Здесь появятся доступные вам публикации.'));
    for(const item of data.items)feed.append(card(item));
    if(data.next!==null)feed.append(action(appLabel('Ещё публикации'),()=>load(data.next),'still-more'));
  }
  await load();
}
let chronicleSourceBack=null;
const calendarSelections=new Map();
const localDay=()=>{const d=new Date();return String(d.getFullYear()).padStart(4,'0')+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');};
function showCalendar(month=null,selected=null){
  const epoch=setView('calendar'),p=phone,cutoff=appearanceDate||null;
  const key=p.id+'|'+(cutoff||'');
  if(!month){selected=calendarSelections.get(key)||cutoff||localDay();month=selected.slice(0,7);}
  if(cutoff&&month>cutoff.slice(0,7))month=cutoff.slice(0,7);
  const [year,num]=month.split('-').map(Number);
  const first=new Date(0);first.setUTCFullYear(year,num-1,1);first.setUTCHours(12,0,0,0);
  const last=new Date(first);last.setUTCMonth(num,0);
  const current=selected&&selected.startsWith(month+'-')?selected:cutoff?.startsWith(month+'-')?cutoff:localDay().startsWith(month+'-')?localDay():month+'-01';
  const heading=header(appLabel('Календарь'),''),nav=el('div','chronicle-calendar-nav');heading.classList.add('chronicle-title');
  const label=new Intl.DateTimeFormat(dateLocale(),{month:'long',year:'numeric',timeZone:'UTC'}).format(first).replace(/ г\.$/,'');
  const picker=el('details','calendar-month-picker'),summary=el('summary','calendar-month-label');
  summary.append(el('span','',label),el('span','calendar-caret','⌄'));summary.setAttribute('aria-label',appLabel('Месяц хроники'));picker.append(summary);
  const shift=delta=>{const d=new Date(first);d.setUTCMonth(d.getUTCMonth()+delta);const y=d.getUTCFullYear();if(y<1||y>9999)return;const next=String(y).padStart(4,'0')+'-'+String(d.getUTCMonth()+1).padStart(2,'0');if(!cutoff||next<=cutoff.slice(0,7))showCalendar(next);};
  const prev=action('‹',()=>shift(-1),'velour-plain'),next=action('›',()=>shift(1),'velour-plain');prev.setAttribute('aria-label',appLabel('Предыдущий месяц'));next.setAttribute('aria-label',appLabel('Следующий месяц'));
  prev.disabled=month==='0001-01';next.disabled=month==='9999-12'||Boolean(cutoff&&month===cutoff.slice(0,7));
  const monthPanel=el('div','calendar-month-panel'),yearRow=el('div','calendar-year-row'),yearInput=el('input');yearInput.type='number';yearInput.min='1';yearInput.max=cutoff?cutoff.slice(0,4):'9999';yearInput.step='1';yearInput.value=String(year);yearInput.setAttribute('aria-label',appLabel('Год хроники'));
  const monthGrid=el('div','calendar-month-grid');
  function paintMonths(){
    monthGrid.replaceChildren();const y=Number(yearInput.value),valid=Number.isInteger(y)&&y>=1&&y<=Number(yearInput.max);
    for(let i=1;i<=12;i++){
      const target=String(y).padStart(4,'0')+'-'+String(i).padStart(2,'0');
      const d=new Date(Date.UTC(2026,i-1,1)),name=new Intl.DateTimeFormat(dateLocale(),{month:'short',timeZone:'UTC'}).format(d).replace(/\.$/,'');
      const b=action(name,()=>showCalendar(target),'velour-plain');b.disabled=!valid||Boolean(cutoff&&target>cutoff.slice(0,7));b.setAttribute('aria-label',appLabel('Месяц ')+i);b.setAttribute('aria-pressed',String(target===month));monthGrid.append(b);
    }
  }
  const stepYear=delta=>{const y=Number(yearInput.value);if(!Number.isInteger(y))return;yearInput.value=String(Math.max(1,Math.min(Number(yearInput.max),y+delta)));paintMonths();};
  const prevYear=action('‹',()=>stepYear(-1),'velour-plain'),nextYear=action('›',()=>stepYear(1),'velour-plain');prevYear.setAttribute('aria-label',appLabel('Предыдущий год'));nextYear.setAttribute('aria-label',appLabel('Следующий год'));
  yearInput.oninput=paintMonths;yearRow.append(prevYear,yearInput,nextYear);monthPanel.append(yearRow,monthGrid);picker.append(monthPanel);paintMonths();
  nav.append(prev,picker,next);
  const grid=el('div','chronicle-calendar-grid'),details=el('section','chronicle-content'),status=el('p','muted',cutoff?appLabel('История до ')+cutoff+appLabel(' · точки показывают дни с событиями.'):appLabel('Точки показывают дни с событиями.'));
  for(const [i,label] of (interfaceLocale==='en'?['Mon','Tue','Wed','Thu','Fri','Sat','Sun']:['Пн','Вт','Ср','Чт','Пт','Сб','Вс']).entries())grid.append(el('span','calendar-weekday'+(i>=5?' calendar-weekend':''),label));
  for(let i=0;i<(first.getUTCDay()+6)%7;i++)grid.append(el('span','calendar-spacer'));
  const buttons=new Map();let chosen=current;
  function select(day){
    chosen=day;calendarSelections.delete(key);calendarSelections.set(key,day);if(calendarSelections.size>64)calendarSelections.delete(calendarSelections.keys().next().value);for(const [key,b] of buttons)b.setAttribute('aria-pressed',String(day===key));
    const d=new Date(day+'T12:00:00Z');details.replaceChildren(el('h2','calendar-selected-date',new Intl.DateTimeFormat(dateLocale(),{day:'numeric',month:'long',weekday:'long',timeZone:'UTC'}).format(d)));
    const timeline=el('div');details.append(timeline);
    paintChronicle(timeline,p,day,epoch,{exact:true,returnTo:()=>showCalendar(month,day)});
  }
  for(let day=1;day<=last.getUTCDate();day++){
    const date=month+'-'+String(day).padStart(2,'0'),b=action(String(day),()=>select(date),'chronicle-day velour-plain');if(date===localDay())b.setAttribute('aria-current','date');
    if(((first.getUTCDay()+day-1)%7)===0||((first.getUTCDay()+day-1)%7)===6)b.classList.add('calendar-weekend');
    b.setAttribute('aria-label',date);b.disabled=Boolean(cutoff&&date>cutoff);buttons.set(date,b);grid.append(b);
  }
  // Month swipes are local to the date grid. Vertical scrolling, pinch and
  // Telegram/OS Back remain separate; a consumed swipe cannot select a day.
  let swipe=null;
  grid.addEventListener('touchstart',e=>{
    if(e.touches.length!==1){swipe=null;return;}
    const t=e.touches[0];swipe={id:t.identifier,x:t.clientX,y:t.clientY,axis:null};
  },{passive:true});
  grid.addEventListener('touchmove',e=>{
    if(!swipe||e.touches.length!==1){swipe=null;return;}
    const t=e.touches[0];if(t.identifier!==swipe.id){swipe=null;return;}
    const dx=Math.abs(t.clientX-swipe.x),dy=Math.abs(t.clientY-swipe.y);
    if(!swipe.axis&&Math.max(dx,dy)>12)swipe.axis=dx>dy*1.35?'x':'y';
    if(swipe.axis==='y'){swipe=null;return;}
    if(swipe.axis==='x'&&e.cancelable)e.preventDefault();
  },{passive:false});
  grid.addEventListener('touchcancel',()=>{swipe=null;});
  grid.addEventListener('touchend',e=>{
    const g=swipe;swipe=null;
    if(!g||e.touches.length||epoch!==routeEpoch||picker.open)return;
    const t=[...e.changedTouches].find(t=>t.identifier===g.id);if(!t)return;
    const dx=t.clientX-g.x,dy=t.clientY-g.y;
    if(g.axis==='x'||(!g.axis&&Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.5)){
      if(e.cancelable)e.preventDefault();
      if(Math.abs(dx)>=45&&Math.abs(dx)>Math.abs(dy)*1.5)shift(dx<0?1:-1);
    }
  },{passive:false});
  const calendar=el('section','calendar-surface');calendar.append(nav,grid,status);status.className='calendar-legend muted';status.setAttribute('role','status');grid.setAttribute('aria-busy','true');root.replaceChildren(heading,calendar,details);
  select(chosen);
  const params=new URLSearchParams({month});if(cutoff)params.set('storyDate',cutoff);
  const request=new AbortController();calendarMonthRequest=request;
  api('/api/phones/'+p.id+'/chronicle?'+params,{signal:request.signal}).then(data=>{
    if(request.signal.aborted||epoch!==routeEpoch)return;grid.setAttribute('aria-busy','false');
    for(const d of data.days){const b=buttons.get(d.day);if(!b)continue;b.classList.add('has-events');b.setAttribute('aria-description',appLabel('Сообщений: ')+d.messages+appLabel('; медиа: ')+d.media+appLabel('; публикаций: ')+d.posts+appLabel('; записей: ')+(d.records||0));b.append(el('span','chronicle-day-dot'));}
  }).catch(()=>{if(!request.signal.aborted&&epoch===routeEpoch){grid.setAttribute('aria-busy','false');status.textContent=appLabel('Не удалось загрузить дни. ');status.append(action(appLabel('Повторить'),()=>showCalendar(month,chosen),'velour-plain'));}}).finally(()=>{if(calendarMonthRequest===request)calendarMonthRequest=null;});
}
const icons={
 search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
 archive:'<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 13h4"/>',
 video:'<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
 compose:'<path d="M13 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M12 12l8-8 2 2-8 8-4 1z"/>',
 phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4m-3 14h2"/>',
 trash:'<path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/>',
 flashlight:'<path d="M8 3h8v4l-2 3v10a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V10L8 7zM8 7h8m-4 5v2"/>',
 camera:'<path d="M8 6l1-2h6l1 2h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><circle cx="12" cy="12.5" r="3.5"/>',
 messenger:'<path d="M3 11 21 3l-5 18-5-7-8-3Zm8 3 6-7"/>',
 social:'<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".7"/>',
 gallery:'<path d="M12 12c-8-2-9-8-5-9 4-1 6 6 5 9Zm0 0c2-8 8-9 9-5 1 4-6 6-9 5Zm0 0c8 2 9 8 5 9-4 1-6-6-5-9Zm0 0c-2 8-8 9-9 5-1-4 6-6 9-5Z"/><circle cx="12" cy="12" r="2"/>',
 calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h1m3 0h1m3 0h1m-9 4h1m3 0h1"/>',
 music:'<path d="M9 18V5l12-2v13M9 8l12-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="18" cy="16" rx="3" ry="2"/>',
 mail:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m3 7 9 7 9-7"/>',
 news:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 7h10M7 11h4m-4 4h4m-4 3h10m-3-7h3v4h-3z"/>',
 settings:'<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
 lock:'<rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
 unlock:'<rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V7a4 4 0 0 1 8 0"/>',
 heart:'<path d="M12 21 4 13C-2 7 6 1 12 7c6-6 14 0 8 6Z"/>',
 notes:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
 files:'<path d="M3 7V5h7l2 3h9v12H3Z"/>',
 tasks:'<rect x="4" y="3" width="16" height="18" rx="3"/><path d="m7 9 2 2 3-4m2 3h3m-10 5 2 2 3-4m2 3h3"/>',
 contacts:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-3a8 8 0 0 1 16 0v3"/>',
 security:'<path d="m12 3 8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6Z"/><path d="m9 12 2 2 4-4"/>',
 reports:'<path d="M4 20h16M6 17v-6m6 6V4m6 13V8"/>',
 routes:'<circle cx="6" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="M8 5h7a4 4 0 0 1 0 8H9a3 3 0 0 0 0 6h7"/>',
 documents:'<path d="M5 3h9l5 5v13H5Z M14 3v6h5M8 13h8m-8 4h6"/>'
};
function icon(kind){
  const n=el('span','symbol');n.setAttribute('aria-hidden','true');
  n.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+(icons[kind]||icons.gallery)+'</svg>';return n;
}
// Stable route keys are independent of fictional service branding.
const apps={messenger:'Tact',social:'Still',gallery:'Галерея',calendar:'Календарь',music:'Echo',mail:'Почта',news:'Новости',settings:'Настройки',notes:'Заметки',files:'Файлы',tasks:'Задачи',security:'Безопасность',reports:'Отчёты',routes:'Маршруты',documents:'Документы',diary:'Дневник',collection:'Коллекция'};
const serviceNames={messenger:'Мессенджер',social:'Социальная сеть',gallery:'Галерея',music:'Музыка'};
const brandGlyphs={
  messenger:'<path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/>',
  social:'<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.3"/><circle cx="17.5" cy="6.5" r=".7"/>',
  gallery:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/>',
  music:'<path d="M4 10v4m4-8v12m4-15v18m4-15v12m4-8v4"/>'
};
const systemGlyphs={
  walnut:{calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M8 14h2m4 0h2m-8 3h8"/>',mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7M3 18l6-6m12 6-6-6"/>',notes:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>',settings:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>'},
  graphite:{
    calendar:'<rect x="3" y="5" width="18" height="16" rx="1"/><path d="M7 3v4m10-4v4M3 10h18M7 14h3m4 0h3m-10 4h3m4 0h3"/>',
    mail:'<rect x="3" y="5" width="18" height="14" rx="1"/><path d="m3 6 9 7 9-7M3 18l6-6m12 6-6-6"/>',
    notes:'<path d="M5 3h14v18H5zM8 7h8M8 11h8M8 15h5"/>',
    settings:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3"/>'
  },
  velvet:{
    calendar:'<rect x="3" y="4" width="18" height="17" rx="5"/><path d="M7 2v5m10-5v5M3 9h18"/><path d="M12 18c-6-3-3-8 0-5 3-3 6 2 0 5Z"/>',
    mail:'<rect x="3" y="5" width="18" height="14" rx="5"/><path d="M3 8q9 10 18 0"/><path d="M9 15h6"/>',
    notes:'<rect x="5" y="3" width="14" height="18" rx="4"/><path d="M9 7h6M9 11h6M9 15h3"/><circle cx="15" cy="16" r="1"/>',
    settings:'<circle cx="12" cy="12" r="9"/><path d="M7 8h10M7 12h10M7 16h10"/><circle cx="10" cy="8" r="1.2"/><circle cx="14" cy="12" r="1.2"/><circle cx="10" cy="16" r="1.2"/>'
  },
  champagne:{
    calendar:'<rect x="4" y="4" width="16" height="17" rx="3"/><path d="M8 2v5m8-5v5M4 9h16"/><path d="m12 11 3 4-3 4-3-4Z"/>',
    mail:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m3 7 9 7 9-7M3 18l5-5m13 5-5-5"/><path d="m12 10 2 2-2 2-2-2Z"/>',
    notes:'<path d="M6 3h10l3 3v15H6Z M16 3v4h3M9 10h7M9 14h7M9 18h4"/><path d="M3 6v14"/>',
    settings:'<path d="m12 2 3 4 5 1-1 5 1 5-5 1-3 4-3-4-5-1 1-5-1-5 5-1Z"/><circle cx="12" cy="12" r="3"/>'
  },
  gunmetal:{
    calendar:'<path d="M3 5h18v16H3ZM7 2v6m10-6v6M3 10h18M7 14h3m4 0h3M7 18h3m4 0h3"/>',
    mail:'<path d="M3 5h18v14H3ZM3 5l9 8 9-8"/>',
    notes:'<path d="M4 3h16v18H4ZM8 7h8M8 11h8M8 15h5M4 18h16"/>',
    settings:'<path d="M3 7h18M3 12h18M3 17h18M7 4v6m10-1v6M9 14v6"/>'
  }
};
const additionalGlyphs={diary:'<path d="M5 3h14v18H5ZM8 3v18"/><path d="M14 15c-5-3-2-6 0-4 2-2 5 1 0 4Z"/>',collection:'<path d="m3 8 4-5h10l4 5-9 13Z M3 8h18M7 3l5 18 5-18"/>'};
function launcherIcon(kind,theme=phone?.theme){
  const n=el('span','symbol');n.setAttribute('aria-hidden','true');
  const brand=Object.hasOwn(brandGlyphs,kind);
  const family=systemGlyphs[theme]||systemGlyphs.graphite;
  const glyph=brand?brandGlyphs[kind]:family[kind]||additionalGlyphs[kind]||icons[kind]||icons.gallery;
  n.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+glyph+'</svg>';
  return n;
}
const profiles={
  graphite:{label:'Титан',apps:['messenger','mail','calendar','gallery','files','notes','security','settings'],dock:['messenger','mail','gallery','settings'],calendarFirst:true,widget:'Избранное',color:'#0c0e11'},
  velvet:{label:'Аметист',apps:['messenger','social','gallery','calendar','music','mail','news','settings'],dock:['messenger','social','gallery','music'],calendarFirst:false,widget:'Личное',color:'#0d0c10'},
  champagne:{label:'Кашемир',apps:['mail','calendar','notes','tasks','gallery','messenger','documents','settings'],dock:['messenger','social','calendar','gallery'],calendarFirst:true,widget:'Избранное',color:'#141210'},
  gunmetal:{label:'Олива',apps:['messenger','tasks','files','routes','gallery','reports','security','settings'],dock:['messenger','routes','gallery','settings'],calendarFirst:true,widget:'Личное',color:'#101310'},
  walnut:{label:'Орех',apps:['gallery','messenger','mail','calendar','notes','files','music','security'],dock:['social','documents','tasks','settings'],calendarFirst:true,widget:'Избранное',color:'#100e0c'}
};
const inventory={
  walnut:['messenger','gallery','social','music','calendar','mail','notes','tasks','files','documents','collection','diary','news','reports','routes','security','settings'],
  graphite:['messenger','gallery','social','music','calendar','mail','notes','tasks','files','news','reports','security','settings'],
  velvet:['messenger','gallery','social','music','calendar','mail','notes','diary','news','settings'],
  champagne:['messenger','gallery','social','music','calendar','mail','notes','tasks','files','documents','collection','news','settings'],
  gunmetal:['messenger','gallery','music','calendar','mail','notes','tasks','files','news','routes','reports','security','settings']
};
const homeDefaults={
  walnut:{apps:['gallery','messenger','mail','calendar','notes','files','music','security'],dock:['social','documents','tasks','settings'],widgets:[],columns:4,widgetPosition:'center',material:'glass'},
  graphite:{apps:['calendar','files','notes'],dock:['messenger','mail','gallery','settings'],widgets:['calendar','photo'],columns:3,widgetPosition:'left',material:'light'},
  velvet:{apps:['calendar','mail','news','settings'],dock:['messenger','social','gallery','music'],widgets:['photo','calendar'],columns:4,widgetPosition:'right',material:'light'},
  champagne:{apps:['mail','notes','documents','settings'],dock:['messenger','social','calendar','gallery'],widgets:['calendar','photo'],columns:3,widgetPosition:'center',material:'light'},
  gunmetal:{apps:['tasks','files','calendar','reports'],dock:['messenger','routes','gallery','settings'],widgets:['calendar'],columns:4,widgetPosition:'left',material:'light'}
};
const themeOf=p=>Object.hasOwn(homeDefaults,p?.theme)?p.theme:'graphite';
function homeConfig(p){
  const theme=themeOf(p),base=homeDefaults[theme],prefs=displayPrefs(p.id),saved=prefs.homeLayouts?.[theme]||{},allowed=inventory[theme];
  const valid=(v,max)=>Array.isArray(v)&&v.length<=max&&new Set(v).size===v.length&&v.every(k=>allowed.includes(k));
  const normalize=v=>Array.isArray(v)?[...new Set(v.map(k=>k==='contacts'?'messenger':k))]:v;
  const legacy=normalize(prefs.appOrder),old=profiles[theme].apps;
  const legacyOrder=valid(legacy,12)&&legacy.length===old.length&&legacy.every(k=>old.includes(k))?legacy:null;
  const savedApps=normalize(saved.apps),savedDock=normalize(saved.dock),dock=valid(savedDock,4)?savedDock:base.dock;
  const grid=valid(savedApps,12)?savedApps:legacyOrder||base.apps;
  return {apps:grid.filter(k=>!dock.includes(k)),dock,widgets:Array.isArray(saved.widgets)&&saved.widgets.length<=2&&new Set(saved.widgets).size===saved.widgets.length&&saved.widgets.every(k=>['calendar','photo'].includes(k))?saved.widgets:base.widgets,columns:[3,4].includes(saved.columns)?saved.columns:base.columns,placement:['auto','top','bottom'].includes(saved.placement)?saved.placement:'auto',widgetPosition:['left','center','right','bottom'].includes(saved.widgetPosition)?saved.widgetPosition:base.widgetPosition,material:['light','glass','solid'].includes(saved.material)?saved.material:base.material};
}
function homePresentation(p,config,{sample=false,display=sample?p:displayWallpapers(p)}={}){
  const photo=sample?null:widgetPrefs(p).photo;
  const hasPhoto=Number.isSafeInteger(photo?.id)&&photo.id>0&&Number.isSafeInteger(photo?.album_id)&&photo.album_id>0;
  return {placement:(config.placement||'auto')==='auto'?(display.wallpaper||themeOf(p)==='walnut'?'bottom':'top'):config.placement,
    widgets:config.widgets.filter(key=>key!=='photo'||sample||hasPhoto),paired:!sample&&Boolean(p.wallpaperPair)&&!personalMode};
}
function saveHome(p,patch){
  const prefs=displayPrefs(p.id),theme=themeOf(p);
  return saveDisplayPrefs(p.id,{homeLayouts:{...prefs.homeLayouts,[theme]:{...homeConfig(p),...patch}}});
}
// The selected image is device-local, scoped to the viewer role and story date.
// Every media request still goes through the server's existing album ACL.
const widgetKey=p=>'velour.widget.v1.'+(personalMode?'personal.'+personalScope+'.':role+'.')+p.id+'.'+(appearanceDate||'undated');
function widgetPrefs(p){try{const v=JSON.parse(localStorage.getItem(widgetKey(p))||'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}catch{return {};}}
function saveWidget(p,patch){try{localStorage.setItem(widgetKey(p),JSON.stringify({...widgetPrefs(p),...patch}));return true;}catch{notice(handsetLabel('Настройки виджета недоступны'));return false;}}
const widgetZoom=value=>Number.isFinite(value)?Math.min(3,Math.max(1,value)):1;
function paintWidgetCrop(img,x,y,zoom){img.style.objectPosition=x+'% '+y+'%';img.style.transformOrigin=x+'% '+y+'%';img.style.transform=zoom>1?'scale('+zoom+')':'';}
function fillWidget(node,p){
  const pref=widgetPrefs(p),ref=pref.photo;
  if(!ref||!Number.isSafeInteger(ref.id)||ref.id<=0||!Number.isSafeInteger(ref.album_id)||ref.album_id<=0)return;
  const img=el('img');img.alt='';img.src=refPath(ref,'portrait');
  img.style.objectFit=pref.fit==='cover'?'cover':'contain';
  const clamp=v=>Number.isFinite(v)?Math.max(0,Math.min(100,v)):50;
  paintWidgetCrop(img,clamp(pref.x),clamp(pref.y),pref.fit==='cover'?widgetZoom(pref.zoom):1);
  img.onerror=async()=>{
    img.onerror=null;
    try{
      const latest=await api('/api/phones/'+p.id+'/photo-ref/'+ref.id);
      if(node.isConnected&&latest.album_id!==ref.album_id){img.src=refPath(latest,'thumbnail');img.onerror=()=>{img.remove();node.classList.remove('has-widget-photo');};return;}
    }catch{}
    img.remove();node.classList.remove('has-widget-photo');
    if(node.closest('.launcher')){const group=node.parentElement;node.remove();if(group?.childElementCount)group.dataset.count=String(group.childElementCount);else group?.remove();}
  };
  img.onload=()=>{if(node.isConnected){node.querySelector('.widget-placeholder')?.remove();node.classList.add('has-widget-photo');}};
  node.prepend(img);
}
const handsetEnglish={"Галерея":"Gallery","Календарь":"Calendar","Почта":"Mail","Новости":"News","Настройки":"Settings","Заметки":"Notes","Файлы":"Files","Задачи":"Tasks","Безопасность":"Security","Отчёты":"Reports","Маршруты":"Routes","Документы":"Documents","Дневник":"Diary","Коллекция":"Collection","Мессенджер":"Messenger","Социальная сеть":"Social network","Музыка":"Music","Избранное":"Favorites","Личное":"Personal","Персонаж":"Character","Анкета персонажа":"Character dossier","Все персонажи":"All characters","Телефон":"Phone","Разблокировать":"Unlock","Настроить рабочий стол":"Customize home screen","Экран блокировки":"Lock screen","Открыть телефон":"Open phone","Камера":"Camera","Фонарик":"Flashlight","Выбрать фото":"Choose photo","Открыть календарь":"Open calendar","Все приложения":"All apps","Все приложения · свайп вверх":"All apps · swipe up","Открыть библиотеку приложений":"Open app library","Запланировано":"Planned"," — запланировано":" — planned","Сервисы":"Services","Системные":"System","Неактивные приложения запланированы. Данные в них пока недоступны.":"Inactive apps are planned. Their content is not available yet.","Редактировать рабочий стол":"Edit home screen","Рабочий стол":"Home screen","Настройки сохраняются на этом устройстве. Перетаскивайте за ручку или используйте стрелки, убирайте и возвращайте приложения; они остаются в библиотеке.":"Settings are saved on this device. Drag the handles or use the arrows to reorder apps. Removing an app from the home screen keeps it in the library."," · перетащить ":" · drag "," вверх":" up"," вниз":" down"," · убрать ":" · remove "," · добавить":" · add","Добавить приложение":"Add app"," · переместить":" · move","Иконки рабочего стола":"Home screen icons","Нижняя панель":"Dock","Виджеты и сетка":"Widgets and grid","Количество колонок":"Number of columns"," колонки":" columns","Расположение иконок":"Icon placement","Автоматически · свободные обои":"Automatic · clear wallpaper","Сверху · под виджетами":"Top · below widgets","Снизу · над нижней панелью":"Bottom · above dock","Расположение виджетов":"Widget position","Слева сверху":"Top left","По центру сверху":"Top center","Справа сверху":"Top right","Над нижней панелью":"Above dock","Прозрачность интерфейса":"Interface opacity","Лёгкая":"Light","Стекло":"Glass","Плотная":"Solid","Фотография":"Photo","Поменять виджеты местами":"Swap widgets","Фото не выбрано":"No photo selected","Выбрать фото для виджета":"Choose widget photo","Убрать фото виджета":"Remove widget photo","Кадрирование фотовиджета":"Photo widget fit","Целиком":"Fit","Заполнить":"Fill","Горизонталь фото":"Horizontal photo position","Вертикаль фото":"Vertical photo position","Восстановить стандартный рабочий стол":"Restore default home screen","Готово":"Done","Настройки виджета недоступны":"Widget settings are unavailable","Предпросмотр выключен":"Preview is off","Состояние устройства":"Device status","Доступ выключен.":"Access is off.","Фонарик использует заднюю камеру. Без просмотра, записи и отправки изображения.":"The flashlight uses the rear camera. No viewing, recording or image transmission.","Только живой предпросмотр. Без записи, сохранения и отправки.":"Live preview only. Nothing is recorded, saved or sent.","Telegram может повторно запросить разрешение.":"Telegram may request permission again.","Без записи и передачи изображения":"No recording or image transmission","Только предпросмотр · без сохранения":"Preview only · nothing saved","Этот клиент не поддерживает доступ к камере.":"This client does not support camera access.","Ожидаем разрешение устройства…":"Waiting for device permission…","Камера недоступна.":"Camera unavailable.","Доступ к устройству завершён.":"Device access ended.","Фонарик не поддерживается этим устройством или Telegram.":"The flashlight is not supported by this device or Telegram.","Не удалось подтвердить включение фонарика.":"Could not verify that the flashlight is on.","Фронтальная камера недоступна.":"Front camera unavailable.","Получаем изображение…":"Receiving image…","Изображение приостановлено. Включите камеру снова.":"The image was paused. Turn the camera on again.","Фонарик включён.":"Flashlight is on.","Камера включена.":"Camera is on.","Доступ не разрешён. Вы можете разрешить его в настройках устройства или Telegram.":"Access denied. You can allow access in device or Telegram settings.","Подходящая камера недоступна.":"A suitable camera is not available.","Камера занята или недоступна.":"The camera is busy or unavailable.","Не удалось включить устройство.":"Could not turn on the device.","Зеркало":"Mirror","Задняя камера":"Rear camera","Фронтальная камера · зеркало":"Front camera · mirror","Переключаем камеру…":"Switching cameras…","Для смены камеры нажмите «Включить камеру». Telegram может запросить доступ.":"To switch cameras, select Turn on camera. Telegram may request access.","Подключение…":"Connecting…","Изображение недоступно":"Image unavailable","Выключить":"Turn off","Разрешить доступ и включить фонарик":"Allow access and turn on flashlight","Разрешить доступ и включить камеру":"Allow access and turn on camera","Включить фонарик":"Turn on flashlight","Включить камеру":"Turn on camera","Не удалось получить изображение с камеры.":"Could not receive an image from the camera.","Доступ остановлен.":"Access stopped.","Камера не передала изображение. Попробуйте включить её снова.":"The camera did not provide an image. Try turning it on again.","Доступ остановлен. Нажмите снова для включения.":"Access stopped. Select again to turn it on.","Выключить фонарик":"Turn off flashlight","Обои: ручной выбор":"Wallpaper: manual selection","Обои: по сюжету":"Wallpaper: story-based","Обои: ранняя версия":"Wallpaper: early version","Обои: поздняя версия":"Wallpaper: later version","Не удалось загрузить обои. Повторите попытку.":"Could not load wallpaper. Try again.","Вернуться к обоям по сюжету":"Return to story wallpaper","Повторное нажатие возвращает обои по сюжету":"Select again to return to story wallpaper","Фонарик выключен.":"Flashlight is off.","Камера выключена.":"Camera is off."};
const handsetLabel=label=>interfaceLocale==='en'?(handsetEnglish[label]??label):label==='Tact'?'Такт':label;
const dateLocale=()=>interfaceLocale==='en'?'en-GB':'ru-RU';
const appEnglish={"До сюжетной даты":"Through story date","Хроника":"Timeline","Все даты":"All dates","Личные заметки":"Personal notes","Тип событий":"Event type","Всё":"All","Галерея":"Gallery","Записи":"Records","Загрузка…":"Loading…","Tact · сообщений: ":"Tact · messages: "," · отправлено: ":" · sent: ","Still · публикация":"Still · post","Записная книжка":"Address book"," · запись":" · record","Галерея · фото: ":"Gallery · photos: "," · видео: ":" · videos: ","Без сюжетной даты":"No story date","Только автор":"Author only","Нет событий":"No events","Ещё события":"More events","Не удалось загрузить активность.":"Could not load activity.","Повторить":"Retry","Календарь":"Calendar","Месяц хроники":"Timeline month","Предыдущий месяц":"Previous month","Следующий месяц":"Next month","Год хроники":"Timeline year","Месяц ":"Month ","Предыдущий год":"Previous year","Следующий год":"Next year","История до ":"Story through "," · точки показывают дни с событиями.":" · dots indicate days with events.","Точки показывают дни с событиями.":"Dots indicate days with events.","Сообщений: ":"Messages: ","; медиа: ":"; media: ","; публикаций: ":"; posts: ","; записей: ":"; records: ","Не удалось загрузить дни. ":"Could not load days. ","Лента":"Feed","Мой профиль":"My profile","Профили Still":"Still profiles","Найти профиль":"Find profile"," · до ":" · through ","Публикации и взаимодействия ограничены сюжетной датой. Профили и подписки показаны в текущем состоянии.":"Posts and interactions are limited by the story date. Profiles and follows reflect their current state.","Закрытый аккаунт":"Private account","Открытый аккаунт":"Public account","Подписчиков: ":"Followers: "," · Подписок: ":" · Following: ","Отписаться":"Unfollow","Подписаться":"Follow","Редактировать профиль":"Edit profile","Создать профиль":"Create profile","Никнейм":"Handle","Описание профиля":"Profile bio","Сохранить профиль":"Save profile","Новая публикация":"New post","Подпись":"Caption","Геолокация (сюжетная)":"Location (story)","Дата и время публикации":"Post date and time","Выбрано: 0 / 10":"Selected: 0 / 10","Выбрано: ":"Selected: ","Медиа ":"Media ","Ещё медиа":"More media","В галерее пока нет медиа.":"No media in the gallery yet.","Опубликовать":"Publish","Выберите медиа из галереи.":"Choose media from the gallery.","Публикация позже выбранной даты.":"Post is later than the selected date.","Выберите 1–10 фото или видео из галереи. Закрытые альбомы нельзя публиковать для читателей.":"Choose 1–10 photos or videos from the gallery. Media from private albums cannot be published to readers.","Фото публикации":"Post photo","Медиа: ":"Media: "," · листайте вбок":" · swipe sideways"," · Комментарии: ":" · Comments: ","Действия от @":"Actions as @","Дата взаимодействия":"Interaction date","Комментарий":"Comment","Укажите допустимую сюжетную дату.":"Enter a valid story date.","Убрать лайк":"Unlike","Поставить лайк":"Like","Добавить комментарий":"Add comment","Подтвердить удаление публикации (фото остаются в галерее)":"Confirm post deletion (photos remain in the gallery)","Удалить публикацию":"Delete post","Пока нет доступных публикаций.":"No available posts yet.","Ещё публикации":"More posts","Тема письма":"Subject","Текст письма":"Message","Отправитель / получатель":"Sender / recipient","Нет писем":"No mail","Имя контакта":"Contact name","Сведения о контакте":"Contact details","Организация / связь":"Organization / relationship","Нет контактов":"No contacts","Название заметки":"Note title","Текст заметки":"Note text","Категория":"Category","Нет заметок":"No notes","Заголовок":"Headline","Текст новости":"News text","Источник":"Source","Нет новостей":"No news","Задача":"Task","Описание и срок":"Description and deadline","Ответственный":"Assignee","Нет задач":"No tasks","Название файла":"File name","Текстовое содержимое":"Text content","Тип / папка":"Type / folder","Нет файлов":"No files","Событие":"Event","Описание события":"Event description","Нет событий безопасности":"No security events","Заголовок отчёта":"Report title","Текст отчёта":"Report text","Подразделение":"Department","Нет отчётов":"No reports","Заголовок записи":"Entry title","Личная запись":"Personal entry","Настроение / тема":"Mood / topic","Нет записей":"No entries","Название документа":"Document title","Текст документа":"Document text","Нет документов":"No documents","Название маршрута":"Route title","Пункты маршрута / примечания":"Waypoints / notes","Назначение":"Destination","Нет маршрутов":"No routes","Название":"Title","Описание":"Description","Нет записей коллекции":"No collection entries","Контакты Tact":"Tact contacts","Поиск по записям":"Search records","Поиск…":"Searching…","Сортировка":"Sort","Сначала новые":"Newest first","Сначала старые":"Oldest first","По названию":"By title","Статус задач":"Task status","Все задачи":"All tasks","Открытые":"Open","Выполненные":"Completed","Доступ":"Access","Все записи":"All records","Для читателей":"Readers","Сбросить фильтры":"Reset filters","Редактировать":"Edit","Добавить запись":"Add record","Сюжетная дата и время":"Story date and time","Выполнено":"Completed","Сохранить":"Save","Найдено: ":"Found: ","Ничего не найдено":"No results"," · Только автор":" · Author only","Открыто":"Open","Вернуть в работу":"Reopen","Отметить выполненной":"Mark complete","Подтвердить удаление":"Confirm deletion","Удалить запись":"Delete record","Удалить":"Delete","Ещё записи":"More records","Не удалось загрузить записи.":"Could not load records.","Записи будут обновлены при возврате.":"Records will refresh when you return.","фото: ":"photos: ","видео: ":"videos: ","Имя или никнейм":"Name or username","Ничего не найдено.":"No results.","Доступных профилей пока нет.":"No profiles are available yet.","Профиль ещё не создан":"Profile not created yet","Сохраните профиль, чтобы публиковать фотографии.":"Save your profile to publish photos.","Публикации появятся после создания профиля.":"Posts will appear once the profile is created.","Профиль недоступен":"Profile unavailable","Вернитесь в ленту или выберите другой профиль.":"Return to the feed or choose another profile.","Пока нет доступных публикаций":"No posts available yet","Создайте публикацию из фотографий галереи.":"Create a post using photos from the gallery.","Здесь появятся доступные вам публикации.":"Posts available to you will appear here.","Поиск писем":"Search mail","Поиск новостей":"Search news","Поиск контактов":"Search contacts","Фильтры":"Filters","Отмена":"Cancel","Попробуйте изменить поиск или фильтры.":"Try changing your search or filters.","Здесь появятся доступные вам письма.":"Mail available to you will appear here.","Здесь появятся доступные вам новости.":"News available to you will appear here.","Здесь появятся доступные вам контакты.":"Contacts available to you will appear here."};
const appLabel=value=>interfaceLocale==='en'?(appEnglish[value]??value):value==='Контакты Tact'?'Контакты Такта':value==='Tact · сообщений: '?'Такт · сообщений: ':value;
const mediaEnglish={"Вы: ":"You: ","Нет сообщений":"No messages","Вне канона · личный сценарий":"Non-canon · personal scenario","Только автор":"Author only","Непрочитанных сообщений":"Unread messages","Непрочитанных сообщений: ":"Unread messages: ","Ничего не найдено.":"No results.","Архив пуст.":"Archive is empty.","Пока нет переписок.":"No conversations yet.","Разделы Tact":"Tact sections","Поиск":"Search","Поиск в Tact":"Search Tact","Записная книжка":"Address book","Открыть":"Open","Написать":"Message","Открыть чат с ":"Open chat with ","Написать: ":"Message: ","Нет контактов.":"No contacts.","Загрузка контактов…":"Loading contacts…","Повторить":"Retry","Чаты":"Chats","Архив":"Archive","Контакты":"Contacts","Личные диалоги с ИИ":"Private AI chats","Создание переписки":"Create conversation","Новый чат":"New chat","Название группы (для личного чата не нужно)":"Group name (not needed for direct chats)","Название группы":"Group name","Участники":"Participants","Загрузка участников…":"Loading participants…","Закрытый чат · только автор":"Private chat · author only","Создать чат":"Create chat","Сначала создайте ещё один телефон.":"Create another phone first.","Не удалось загрузить участников. Закройте и откройте форму ещё раз.":"Could not load participants. Close and reopen the form.","Выберите участников":"Choose participants","Укажите название группы":"Enter a group name","Этот личный чат уже существует. Настройки доступа не изменены.":"This direct chat already exists. Access settings are unchanged.","Новый чат с персонажем вселенной":"New chat with a universe character","Персонаж вселенной":"Universe character","Выберите персонажа":"Choose a character","Начать личный сценарий":"Start personal scenario","Этот чат не меняет оригинальную историю. Вы пишете реплики самостоятельно; автоответы пока не подключены.":"This chat does not change the original story. You write the messages yourself; automatic replies are not connected here.","изменено · ":"edited · ","Закрыть":"Close","Закрыть действия сообщения":"Close message actions","Действия с сообщением":"Message actions","Нажмите для действий с сообщением":"Select for message actions","Ответить":"Reply","Новый текст сообщения":"New message text","Редактировать":"Edit","Сохранить текст":"Save text","Реакция":"Reaction","Кто реагирует":"Reacting character","Убрать":"Remove","Удалить сообщение":"Delete message","Загрузка переписки…":"Loading conversation…"," участника":" participants","Вне канона · ручной сценарий":"Non-canon · manual scenario","Удалить это сообщение у всех участников переписки? Восстановить его нельзя.":"Delete this message for all participants? It cannot be recovered.","Настроить чат":"Chat settings","Имя чата на этом телефоне":"Chat name on this phone","Закрепить":"Pin","В архив":"Archive chat","Сохранить настройки":"Save settings","Удалить переписку":"Delete conversation","Удалить переписку «":"Delete conversation “","» и все её сообщения у всех участников? Восстановить их нельзя.":"” and all its messages for all participants? They cannot be recovered.","Переписка удалена":"Conversation deleted","Ранее":"Earlier","Переписка пока пуста.":"This conversation is empty.","Отправитель":"Sender"," · роль персонажа":" · character role","Сюжетные дата и время":"Story date and time","Сообщение…":"Message…","Сообщение":"Message","Добавить":"Add","Добавить сообщение":"Add message","Отменить ответ":"Cancel reply","Ответ на сообщение":"Reply to message","Параметры сообщения":"Message options","От имени ":"As ","Укажите дату":"Enter a date","Миниатюра недоступна":"Thumbnail unavailable","Не удалось загрузить миниатюру":"Could not load thumbnail","Повторить миниатюры":"Retry thumbnails","Создать":"Create","Закрытый альбом · только автор":"Private album · author only","Непросмотренных фото":"Unseen photos","Непросмотренных обновлений":"Unseen updates"," фото":" photos","Закрытый":"Private","Подтвердить":"Confirm","Целевой альбом":"Destination album"," · Закрытый":" · Private","Нет подходящих альбомов на этом телефоне.":"No eligible albums on this phone.","Операция с фотографиями":"Photo operation","Перенести":"Move","Копировать":"Copy","Выполнить":"Apply"," все фотографии?":" all photos?"," выбранные фотографии?":" selected photos?"," фотографию?":" photo?","Обработано фотографий: ":"Photos processed: ","Управление альбомом ":"Manage album ","Название альбома":"Album name","Закрытый альбом":"Private album","Сохранить":"Save","Открыть этот альбом всем допущенным читателям, включая его фотографии и обложку?":"Open this album, including photos and cover, to all authorized readers?","Открыть альбом":"Open album","Выше":"Move up","Ниже":"Move down","Сбросить обложку":"Reset cover","Чтобы назначить обложку, откройте нужную фотографию.":"Open the desired photo to set the cover.","Перенос или копирование всех фотографий":"Move or copy all photos","Удалить пустой альбом":"Delete empty album","Удалить пустой альбом «":"Delete empty album “","Удалить альбом":"Delete album","Альбом удалён":"Album deleted","В корзине: ":"In trash: "," · восстановите или удалите окончательно перед удалением альбома.":" · restore or permanently delete before deleting the album.","Загрузка…":"Loading…","Не удалось загрузить галерею.":"Could not load gallery.","Галерея":"Gallery","Все фото":"All photos","Избранное":"Favorites","Коллекции галереи":"Gallery collections","С сюжетной датой":"With story date","Без сюжетной даты":"No story date","Видео":"Videos","Только фото":"Photos only","Недавно удалённые":"Recently deleted","Коллекции":"Collections","Новый альбом":"New album","уже находится в этом альбоме.":"is already in this album.","уже сохранена. Можно добавить ссылку на существующий оригинал.":"is already stored. You can add a reference to the existing original."," · В корзине":" · In trash","И ещё ":"And another ","Переместить выбранные фотографии в корзину?":"Move selected photos to trash?","В корзину":"Move to trash","Удалить выбранные фотографии окончательно? Восстановление невозможно.":"Permanently delete selected photos? They cannot be recovered.","Удалить навсегда":"Delete permanently","Отмена выбора":"Cancel selection","Выбрать":"Select","Выбрано: ":"Selected: ","Выбрать загруженные":"Select loaded photos","Восстановить":"Restore","В избранное":"Add to favorites","Из избранного":"Remove from favorites","Перенести / копировать выбранные":"Move / copy selected"," · Закрытый альбом":" · Private album","Сюжетная дата":"Story date","Без даты":"No date","Все даты":"All dates","Показать":"Show","Показаны фотографии без сюжетной даты":"Showing photos without a story date","Сюжетная дата: ":"Story date: ","Корзина доступна только автору. Фотографии хранятся до ручного удаления и могут быть восстановлены в исходный альбом.":"Trash is available only to the author. Photos remain until manually deleted and can be restored to the original album.","Локально: ":"Local: "," ГиБ":" GiB"," · Оригиналы в архиве: ":" · Originals in archive: ","Объём хранилища недоступен":"Storage usage unavailable","Выберите изображения и видео":"Choose images and videos","Дата в истории":"Story date","Дата создания исходника":"Original creation date","Загрузить":"Upload","Загрузка ":"Uploading "," · успешно ":" · successful ","Файл превышает текущий лимит Telegram для этого пространства.":"File exceeds the current Telegram limit for this space.","Ошибка загрузки":"Upload error","Добавлено: ":"Added: ","; пропущено дублей: ":"; duplicates skipped: ","; ошибок: ":"; errors: ","; ожидают Telegram: ":"; awaiting Telegram: ","; сохранены локально, ждут синхронизации: ":"; saved locally, awaiting sync: ","Не загружено: ":"Not uploaded: ",". Повторить можно только эти файлы, пока открыт альбом.":". Only these files can be retried while the album is open.","Повторить ошибки":"Retry failed files","Очистить список ошибок":"Clear error list","Добавить фотографии":"Add photos","Фото и MP4 · до 16 МиБ на файл. Видео H.264/AAC, до 60 секунд и Full HD.":"Photos and MP4 · up to 16 MiB per file. H.264/AAC video, up to 60 seconds and Full HD.","В этом альбоме пока нет фотографий.":"No photos in this album yet.","Открыть фотографию ":"Open photo ","Фотография ":"Photo "," с":" s","Новое фото":"New photo","Ещё фотографии":"More photos","Вернуться в телефон":"Return to phone","На весь экран":"Full screen","Показать элементы управления":"Show controls","Скрыть элементы управления":"Hide controls","Не удалось сохранить просмотр. Откройте снимок повторно.":"Could not record the view. Open the photo again.","Не удалось воспроизвести видео на этом устройстве":"Could not play video on this device","Фото ":"Photo ","Сюжет: ":"Story: ","не указана":"not specified"," · исходник: ":" · original: "," · добавлено: ":" · added: ","Исходный альбом: ":"Original album: ","Даты":"Dates","Сохранить даты":"Save dates","Отмена":"Cancel","Обложка альбома":"Album cover","Обложка сохранена":"Cover saved","Перенести / копировать":"Move / copy","На экран блокировки":"Set lock screen","На домашний экран":"Set home screen","Установить аватар":"Set avatar","Сохранено с ":"Saved from ","Сохранено":"Saved","На фотовиджет":"Set photo widget","Фото виджета сохранено на этом устройстве":"Widget photo saved on this device","Фотография перемещена в корзину":"Photo moved to trash","Здесь будут храниться архивные переписки.":"Archived chats will appear here.","Здесь будут появляться диалоги.":"Conversations will appear here.","Начать переписку":"Start a conversation","Дата исходника":"Original date","Добавлено":"Added","Не указана":"Not specified","Удалить":"Delete","Поиск участников":"Search participants","Новая переписка":"New conversation","Поиск персонажей":"Search characters","Поиск персонажей вселенной":"Search universe characters","Личный сценарий":"Personal scenario","Назад":"Back","Загрузка персонажей…":"Loading characters…","Нет доступных персонажей":"No characters available","Не удалось загрузить список. Откройте сценарий повторно.":"Could not load the list. Reopen the scenario to try again.","Ручная переписка вне канона. Реплики добавляете вы.":"Manual non-canon conversation. You write the messages.","Имя чата":"Chat name","Операция выполнена, но список не обновился. Откройте альбом заново.":"The operation completed, but the list did not refresh. Reopen the album."};
const mediaLabel=value=>interfaceLocale==='en'?(mediaEnglish[value]??value):value==='Разделы Tact'?'Разделы Такта':value==='Поиск в Tact'?'Поиск в Такте':value;
const settingsEnglish={"Настройки":"Settings"," · Без даты":" · No date","Имя телефона":"Phone name","Новое имя телефона":"New phone name","Сохранить имя":"Save name","Личное пространство":"Personal space","Анкеты для общения и отдельные отношения с персонажами.":"Profiles for conversations and separate relationships with characters.","Мои личности":"My identities","Оформление":"Appearance","Титан":"Titanium","Аметист":"Amethyst","Кашемир":"Cashmere","Олива":"Olive","Орех":"Walnut","Базовая: ":"Base: ","Постоянная тема":"Base theme","Не задана":"Not set","Используется на сюжетных датах, если отдельная версия темы ещё не задана. Обои не меняются.":"Used on story dates without a separate theme version. Wallpaper is unchanged.","Версии оформления":"Appearance versions","Без сюжетной даты":"No story date","Дата оформления в истории":"Appearance story date","Выбрать дату":"Choose date","Без даты":"No date","Дата меняет оформление, но не ограничивает галерею и переписки.":"The date changes appearance, but does not restrict gallery or conversations.","Звуки":"Sounds","Громкость и эффекты":"Volume and effects","Звуки блокировки и разблокировки":"Lock and unlock sounds","Этот переключатель отключает все звуки телефона.":"This switch turns off all phone sounds.","Звуки касаний и переходов":"Tap and navigation sounds","Громкость звуков":"Sound volume","Послушать блокировку":"Preview lock sound","Послушать разблокировку":"Preview unlock sound","Послушать касание":"Preview tap sound","Послушать переход":"Preview navigation sound","Послушать возврат":"Preview back sound","Часы и виджеты":"Clock and widgets","Настройки этого устройства":"Settings on this device","Стиль часов":"Clock style","По теме":"Match theme","Классика":"Classic","Курсив":"Italic","Антиква":"Serif","Цифровые":"Digital","Кабинет":"Study","Размер виджетов":"Widget size","Компактный":"Compact","Обычный":"Standard","Крупный":"Large","Редактировать рабочий стол":"Edit home screen","Рабочий стол":"Home screen","Иконки, нижняя панель, виджеты":"Icons, dock, widgets","Порядок и кадрирование":"Order and cropping","Дополнительные настройки":"Advanced settings","Порядок приложений":"App order"," вверх":" up"," вниз":" down","Восстановить порядок":"Restore app order","Кадрирование блокировки":"Lock screen cropping","Кадрирование рабочего стола":"Home screen cropping"," · режим":" · mode","Заполнить":"Fill","Вписать":"Fit","Приблизить ×1,2":"Zoom ×1.2","Фото не выбрано":"No photo selected","По горизонтали":"Horizontal","По вертикали":"Vertical","Сбросить кадрирование":"Reset cropping","Обои и аватар":"Wallpaper and avatar","Экран блокировки, рабочий стол, профиль":"Lock screen, home screen, profile","Экран блокировки":"Lock screen","Домашний экран":"Home screen","Аватар":"Avatar","Загрузка…":"Loading…","Изображение недоступно":"Image unavailable","Не выбрано":"Not selected","Назначено":"Assigned","Выбрать в галерее":"Choose from gallery","Сбросить":"Reset","Сбросить: ":"Reset: ","Заблокировать экран":"Lock screen","Для обоев или аватара откройте нужное фото и выберите действие в информации о фото.":"To set wallpaper or avatar, open a photo and select an action in Photo information.","Звук, часы, расположение и кадрирование сохраняются на этом устройстве.":"Sound, clock, layout and cropping are saved on this device.","Настройки устройства недоступны":"Device settings unavailable","Парные обои":"Paired wallpapers","Настроены":"Configured","Два комплекта":"Two sets","Настройка временно недоступна. Сохранённые обои не изменены.":"Settings are temporarily unavailable. Saved wallpapers are unchanged.","Вид сердечек":"Heart style","Обычные сердечки":"Regular hearts","Разбитое сердечко":"Broken heart","Сохранить комплекты":"Save sets","Отключить сердечки":"Disable hearts","Взять текущие обои для первого комплекта":"Use current wallpapers for first set","Сохраняем…":"Saving…","Сердечки отключены":"Hearts disabled","Комплекты обоев сохранены":"Wallpaper sets saved","Выберите фотографию":"Choose a photo","Отмена":"Cancel","Ещё фотографии":"More photos","Загружаем фотографии…":"Loading photos…","Выбрать фото ":"Select photo ","Нет доступных фотографий":"No available photos","Не удалось загрузить фотографии":"Could not load photos","Повторить":"Retry","Первый комплект":"First set","Второй комплект":"Second set","Блокировка":"Lock screen","Выбрано":"Selected","Выбрать":"Select","Выберите два комплекта из галереи. Сюжетная дата не изменится. Закрытые изображения остаются закрытыми.":"Choose two sets from the gallery. The story date will not change. Private images remain private.","Все звуки телефона":"All phone sounds"," · комплект":" · set","Основные обои":"Base wallpapers","Приблизить":"Zoom in","Перемещайте фото пальцем или мышью. Масштаб — двумя пальцами или колесом.":"Drag the photo with a finger or mouse. Pinch or use the wheel to zoom.","Точная настройка":"Fine adjustment","Масштаб":"Zoom"," · предпросмотр":" · preview","Сохраните или отмените текущее кадрирование.":"Save or cancel the current crop first.","Сохранить кадрирование":"Save crop","Кадрирование сохранено":"Crop saved","Кадрировать":"Crop"};
const settingsLabel=value=>interfaceLocale==='en'?(settingsEnglish[value]??value):value;
const aiEnglish={"Анкета":"Profile","Имя":"Name","Возраст (описание)":"Age (description)","Возрастная категория":"Age category","Не указана":"Not specified","Взрослый":"Adult","Несовершеннолетний":"Minor","Род деятельности":"Occupation","Язык":"Language","Биография":"Biography","Личность":"Personality","Характер":"Character","Мотивация и цели":"Motivations and goals","Ценности":"Values","Слабости и противоречия":"Weaknesses and contradictions","Привычки":"Habits","Речь":"Voice","Манера речи":"Speaking style","Первая реплика":"Opening message","Чего избегает в речи":"Speech to avoid","Формат общения":"Conversation style","Естественная переписка":"Natural chat","Литературный":"Literary","Адаптивный":"Adaptive","Реакции":"Reactions","Правила поведения":"Behavior rules","Лор":"Lore","Личная история и знания":"Personal history and knowledge","Связи":"Relationships","Начальные отношения":"Initial relationship","Динамика отношений":"Relationship dynamics","Память":"Memory","Запоминать факты":"Remember facts","Запоминать события":"Remember events","Запоминать предпочтения":"Remember preferences","Отслеживать отношения":"Track relationships","Границы":"Boundaries","Личные границы":"Personal boundaries","Романтический формат":"Romance setting","Выключен":"Off","Неоткровенное общение":"Non-explicit conversation","Примеры":"Examples","Версии":"Versions","Студия Velour":"Velour Studio","Закрыть":"Close","ЛИЧНОСТЬ ПЕРСОНАЖА":"CHARACTER PERSONALITY","Загружаем личность…":"Loading personality…","Разделы личности":"Personality sections","Сохранить черновик":"Save draft","Утвердить версию":"Approve version","Загрузить с сервера":"Reload from server","Загрузить актуальный черновик? Несохранённые правки будут потеряны.":"Load the latest draft? Unsaved edits will be lost.","Личность не загружена":"Personality not loaded","Черновик · редакция ":"Draft · revision ","Новая личность":"New personality"," · утверждена версия ":" · approved version "," · не утверждена":" · not approved"," · есть правки":" · unsaved edits","Продолжить":"Continue","Отмена":"Cancel","Закрыть студию без сохранения правок?":"Close Studio without saving edits?","Доступ к студии недоступен.":"Studio access unavailable.","Не удалось выполнить действие.":"Could not complete the action.","Укажите имя персонажа.":"Enter the character name.","Личность превышает 64 КиБ. Сократите текст или примеры.":"Personality exceeds 64 KiB. Shorten text or examples.","Черновик сохранён.":"Draft saved.","Версия утверждена. Это не публикация для читателей.":"Version approved. This does not publish it to readers.","Удалить":"Delete","Сведения перенесены в пустые поля. Проверьте их перед сохранением.":"Information copied into empty fields. Review before saving.","Утверждённые версии неизменяемы. Старую версию можно скопировать в новый черновик.":"Approved versions are immutable. An older version can be copied into a new draft.","Пока нет утверждённых версий.":"No approved versions yet.","Версия ":"Version ","Редакция ":"Revision ","Просмотреть":"View","Характер не заполнен":"Character description not provided","Манера речи не заполнена":"Speaking style not provided","Восстановить в черновик":"Restore to draft","Заменить несохранённые правки выбранной версией?":"Replace unsaved edits with the selected version?","Версия скопирована в черновик. Сохраните изменения отдельно.":"Version copied into draft. Save the edits separately.","Сначала одобрите ответ или выберите исправленный вариант.":"First approve the response or choose a corrected version.","Заполните реплику, исходный ответ и, если нужно, исправленный ответ.":"Enter the message, original reply and corrected reply if needed.","Укажите, почему ответ нуждается в исправлении.":"Specify why the response needs correction.","В личности уже 20 примеров. Удалите ненужный пример.":"There are already 20 examples. Remove an example first.","Такой пример уже есть в черновике.":"This example is already in the draft.","Пример превышает общий лимит личности 64 КиБ.":"This example exceeds the total 64 KiB personality limit.","Одобренный пример добавлен в черновик. Сохраните изменения отдельно.":"Approved example added to the draft. Save the edits separately.","Ручная проверка":"Manual review","Вставьте тестовую реплику и ответ. Оцените, насколько он соответствует персонажу. Генерация моделью пока не подключена.":"Enter a test message and reply. Assess how well the reply fits the character. Model generation is not connected here.","Тестовая реплика":"Test message","Ответ для проверки":"Reply to review","Оценка ответа":"Reply assessment","Не оценён":"Not assessed","В характере":"In character","Нужна правка":"Needs correction","Не в характере":"Out of character","Причина правки или отклонения":"Reason for correction or rejection","Не выбрана":"Not selected","Длина и естественность":"Length and naturalness","Характер и реакция":"Character and reaction","Ошибка в знаниях":"Knowledge error","Отношения":"Relationships","Другое":"Other","Исправленный ответ (если нужна правка)":"Corrected reply (if needed)","Неодобренный ответ, оценка и причина не сохраняются. Только выбранный пример можно перенести в черновик. Не вставляйте чужие приватные переписки.":"Unapproved replies, assessments and reasons are not saved. Only the selected example can be copied into the draft. Do not paste other people's private conversations.","Добавить одобренный пример":"Add approved example","Очистить проверку":"Clear review","Проверка очищена.":"Review cleared.","К списку примеров":"Back to examples","Эти сведения доступны только авторизованным редакторам личности.":"Only authorized personality editors can access this information.","Заполнить пустые поля из анкеты":"Fill empty fields from dossier","Параметры будущего модуля памяти. Сейчас они не запускают сбор воспоминаний.":"Settings for a future memory module. They do not currently collect memories.","Настройки не меняют правила безопасности или доступ к моделям.":"These settings do not change safety rules or model access.","Ситуация":"Situation","Реакция":"Reaction","Добавить реакцию":"Add reaction","Открыть Character Lab":"Open Character Lab","Примеры задают манеру общения. В Character Lab можно проверить и исправить тестовый ответ перед добавлением.":"Examples define speaking style. Character Lab lets you review and correct a test reply before adding it.","Реплика собеседника":"User message","Ответ персонажа":"Character reply","Добавить пример":"Add example","Ссылки на записи лора (по одной на строку)":"Lore references (one per line)","Ссылки на записи лора":"Lore references","Идентификаторы для будущей книги лора; сами по себе не открывают доступ к сведениям.":"Identifiers for a future lore book; they do not grant access to information by themselves.","Диалоги с ИИ":"AI chats","МОЁ ПРОСТРАНСТВО · ИИ":"MY SPACE · AI","Вне канона · только ваше пространство":"Non-canon · your space only","Обновить":"Refresh","К списку":"Back to list","Диалог закрыт.":"Chat closed.","Личные диалоги с ИИ недоступны.":"Private AI chats are unavailable.","Доступ недоступен.":"Access unavailable.","Настройки доступа изменились. Откройте диалог заново.":"Access settings changed. Reopen the chat.","Доступ изменился.":"Access changed.","Ожидаем ответ персонажа…":"Waiting for the character reply…","Загрузка…":"Loading…","Ответ не подтверждён. Расход мог сохраниться. Обновите историю; автоматического повтора не будет.":"Reply not confirmed. A charge may have been incurred. Refresh the history; there will be no automatic retry.","Запрос не выполнен.":"Request failed."," Обновите данные перед следующим действием.":" Refresh the data before the next action.","Подтвердить":"Confirm","Несовпадение разрешения.":"Permission mismatch.","Несовпадение анкеты.":"Profile mismatch.","Разрешить: ":"Allow: ","Личность собеседника":"Interlocutor identity","От чьего имени":"Speaking as","Не удалось проверить разрешение. Отправка недоступна до обновления.":"Could not verify permission. Sending is unavailable until refreshed.","Режим: ":"Mode: ","от своего имени":"as yourself","свой персонаж":"your own character",". Режим передаётся вместе с выбранными полями.":". The mode is sent with the selected fields.","Отношения с персонажем":"Relationship with character","Анкета отношений ещё не заполнена. Её можно подготовить в настройках своего телефона.":"No relationship profile yet. You can prepare it in your phone settings.","Ничего не выбрано по умолчанию. Выбранные сведения могут отправляться внешнему поставщику ИИ при каждой отдельно подтверждённой реплике.":"Nothing is selected by default. Selected information may be sent to an external AI provider with each individually confirmed message.","Разрешить выбранные сведения":"Allow selected information","Выберите хотя бы одно поле или отмените настройку.":"Select at least one field or cancel.","Отменить выбор":"Cancel selection","Прежняя личность":"Previous identity","Разрешение действует.":"Permission is active.","Анкета или отношения изменились. Подтвердите заново либо отзовите разрешение.":"Profile or relationship changed. Confirm again or revoke permission.","Разрешение отозвано. Новые поля анкеты не передаются.":"Permission revoked. No new profile fields are sent.","Доступные персонажу сведения":"Information available to the character","Пересмотреть разрешение":"Review permission","Отозвать доступ к анкете":"Revoke profile access","Отозвать передачу анкеты и отношений? Уже отправленные сведения и история переписки не удаляются.":"Revoke sharing of profile and relationships? Previously sent information and chat history are not deleted.","Личность закреплена за этой перепиской. Для другой личности создайте новый диалог.":"This identity is bound to the chat. Create a new chat for another identity.","Диалог начат без анкеты. Для выбора личности создайте новый диалог.":"This chat started without a profile. Create a new chat to select an identity.","Выбрано общение без анкеты.":"Conversation without a profile selected.","Выберите личность или продолжите без анкеты. Это можно сделать до первой отправки.":"Select an identity or continue without a profile. You can do this before the first send.","Ваша личность":"Your identity","Выберите личность":"Select identity","Я":"Me","Персонаж":"Character","Просмотреть сведения":"Review information","Выберите личность.":"Select an identity.","Пока нет анкет. Создайте их в Space → Настройки → Мои личности.":"No profiles yet. Create one in My Space → Settings → My identities.","Продолжить без анкеты":"Continue without profile","Память персонажа":"Character memory","Память недоступна.":"Memory unavailable.","Запоминание разрешено. Сохраняются только подтверждённые вами цитаты.":"Memory is enabled. Only quotes you confirm are saved.","Запоминание отключено. История диалога при этом сохраняется.":"Memory is disabled. Chat history is retained.","Отозвать согласие":"Revoke consent","Разрешить запоминание":"Allow memory","Отозвать согласие и очистить все сохранённые воспоминания? История диалога останется.":"Revoke consent and clear all saved memories? Chat history will remain.","Разрешить сохранение выбранных цитат и их использование в будущем контексте модели?":"Allow selected quotes to be saved and used in future model context?","Факт":"Fact","Событие":"Event","Предпочтение":"Preference","Воспоминание":"Memory","Забыть":"Forget","Удалить это воспоминание?":"Delete this memory?","Очистить память":"Clear memory","Удалить все сохранённые воспоминания?":"Delete all saved memories?","Исходная реплика":"Source message","Реплика ":"Message ","Тип воспоминания":"Memory type","Точная цитата из вашей реплики":"Exact quote from your message","Закрепить":"Pin","Запомнить цитату":"Remember quote","Выберите точную цитату не более 1 КиБ.":"Select an exact quote of at most 1 KiB.","Обновите данные перед новым действием.":"Refresh the data before a new action.","Переписки":"Chats","Недоступный персонаж":"Unavailable character"," · версия ":" · version "," обменов":" exchanges"," · ожидает сверки":" · awaiting reconciliation","Пока нет диалогов с ИИ.":"No AI chats yet.","Для начала нужна утверждённая личность в студии. Канонические гости не поддерживаются.":"An approved Studio personality is required. Canonical guests are not supported.","Новый диалог с ИИ":"New AI chat","Утверждённая версия персонажа сейчас недоступна для пилота.":"The approved character version is unavailable for the pilot.","Создайте личного персонажа и утвердите его личность в студии.":"Create a personal character and approve its personality in Studio.","Версия личности ":"Personality version "," · отдельная переписка с ИИ":" · separate AI chat","История диалога с ИИ":"AI chat history","Вы":"You","ИИ":"AI","Начните разговор.":"Start the conversation.","Эта версия личности недоступна для новых генераций. Историю можно прочитать или удалить.":"This personality version is unavailable for new generations. You can read or delete the history.","Запрос ещё не завершён или требует сверки. Новая отправка заблокирована.":"The request is unfinished or requires reconciliation. New sends are blocked.","Сообщение для ИИ":"Message for AI","Разрешаю отправить эту реплику и контекст внешнему поставщику ИИ":"I allow this message and context to be sent to an external AI provider","Разрешаю отправить эту реплику, утверждённую личность, историю, разрешённый лор, выбранные воспоминания и разрешённые сведения анкеты и отношений ":"I allow this message, approved personality, history, permitted lore, selected memories and permitted profile and relationship information to be sent to ","поставщику WaveSpeed (GPT).":"WaveSpeed (GPT).","внешнему поставщику ИИ.":"an external AI provider.","Отправить":"Send","Сначала подтвердите выбор личности и актуальные разрешения.":"Confirm identity selection and current permissions first.","Введите сообщение до 8 КиБ и подтвердите отправку контекста.":"Enter a message up to 8 KiB and confirm sending context.","Удалить диалог":"Delete AI chat","Удалить переписку и её память? Ранее понесённые расходы не возвращаются.":"Delete the chat and its memory? Previously incurred charges are not refunded.","Имя или псевдоним":"Name or alias","Местоимения":"Pronouns","Возраст (необязательно)":"Age (optional)","О себе":"About me","Интересы и увлечения":"Interests and hobbies","Стиль общения":"Communication style","Предпочтительные обращения":"Preferred forms of address","Обстоятельства знакомства":"How you met","Характер отношений":"Relationship type","Общая история":"Shared history","Что персонаж знает обо мне":"What the character knows about me","Личные обращения":"Personal forms of address","Границы в этих отношениях":"Boundaries in this relationship","Мои личности":"My identities","МОЁ ПРОСТРАНСТВО · ЛИЧНОСТЬ":"MY SPACE · IDENTITY","Личная анкета и отношения":"Personal profile and relationships","Несохранённые изменения будут потеряны. Продолжить?":"Unsaved changes will be lost. Continue?","Редактор закрыт.":"Editor closed.","Редактор личностей недоступен.":"Identity editor unavailable.","Сохранено.":"Saved."," Обновите данные перед повторным сохранением.":" Refresh the data before saving again."," байт":" bytes","Укажите имя или псевдоним.":"Enter a name or alias.","Сократите текст: превышен допустимый объём анкеты.":"Shorten the text: profile size limit exceeded.","Данные могли измениться. Обновите перед сохранением.":"Data may have changed. Refresh before saving.","Личности":"Identities","Выберите, от чьего имени будете общаться. Анкеты не отправляются ИИ автоматически.":"Choose who you will speak as. Profiles are not sent to AI automatically.","Пока нет личностей. Достаточно имени, остальные поля можно заполнить позже.":"No identities yet. A name is enough; other fields can be added later.","От своего имени":"As yourself","Вымышленный персонаж":"Fictional character","Создать личность":"Create identity","Редактировать личность":"Edit identity","Режим личности":"Identity mode","Свой персонаж":"Your own character","Обязательно только имя. Возраст — описание для общения, не подтверждение возраста.":"Only a name is required. Age is a description for conversation, not age verification.","Сохранить личность":"Save identity","Настроить отношения":"Set up relationships","Удалить личность":"Delete identity","Удалить анкету, её отношения и разрешения? История переписок и прежние резервные копии удаляются отдельно.":"Delete the profile, its relationships and permissions? Chat history and previous backups are deleted separately.","Отдельная история для каждого утверждённого личного персонажа.":"A separate history for each approved personal character.","Нет личных персонажей.":"No personal characters.","Сначала утвердите личность персонажа в студии.":"Approve the character personality in Studio first.","К анкете":"Back to profile","Отношения · версия ":"Relationships · version ","Сохранить отношения":"Save relationships","Настроить личность ИИ":"Configure AI personality","Проверьте поля и размер сообщения.":"Check message fields and size.","Нет разрешения на действие или сообщение отклонено.":"Action not permitted or message rejected.","Диалог с ИИ или утверждённая личность недоступны.":"AI chat or approved personality unavailable.","Состояние изменилось или запрос уже обрабатывается. Обновите историю.":"State changed or request is already being processed. Refresh history.","Контекст слишком объёмный.":"Context is too large.","Ответ не получен. Проверьте историю; расход мог сохраниться.":"No reply received. Check history; a charge may have been incurred.","Достигнут лимит хранения.":"Storage limit reached.","Не удалось выполнить AI-запрос (":"AI request failed (","Проверьте поля и размер анкеты.":"Check profile fields and size.","Личность или утверждённый персонаж недоступны.":"Identity or approved character unavailable.","Анкета или отношения изменились в другом редакторе.":"Profile or relationships changed in another editor.","Не удалось выполнить запрос (":"Request failed (","Проверьте поля и размер личности.":"Check personality fields and size.","Доступ к студии отозван.":"Studio access revoked.","Студия недоступна или версия не найдена.":"Studio unavailable or version not found.","Черновик изменён в другом редакторе. Загрузите актуальную версию перед сохранением.":"Draft changed in another editor. Load the latest version before saving.","Личность слишком объёмная.":"Personality is too large.","Достигнут лимит версий или хранилища.":"Version or storage limit reached."};
const aiLabel=value=>interfaceLocale==='en'?(aiEnglish[value]??value):value;
const appByKey=key=>[key,handsetLabel(apps[key])];
function previewApp(open,key=null){if(interfaceLocale==='en'&&!['calendar','social','notes','messenger','gallery','settings','private-ai','identities',...Object.keys(textAppLabels)].includes(key)){notice('This app is not available in English in this preview yet.');return;}return open();}
const refPath=(p,kind)=>p.appearancePhone&&p.appearanceKind?'/api/phones/'+p.appearancePhone+'/appearance-media/'+p.appearanceKind+'/'+p.id:scopedPath('/api/albums/'+p.album_id+'/photos/'+p.id+'/'+kind);
// Document-only decoded appearance cache. No localStorage, IndexedDB or service
// worker; derived HTTP images require authenticated revalidation on reuse.
const appearanceCache=new Map(),appearanceQueue=[];
const APPEARANCE_LIMIT=24*1024*1024,APPEARANCE_TTL=120000;
let appearanceBytes=0,appearanceActive=0,appearanceGeneration=0;
function eraseAppearanceNode(node){
  delete node.dataset.wallpaperContrast;
  node.dataset.appearanceState='fallback';
  if(node.tagName==='IMG'){
    node.removeAttribute('src');node.hidden=true;
    const initial=node.parentElement?.querySelector('.portrait-initial');if(initial)initial.hidden=false;
  }else{node.style.backgroundImage='';node.dataset.wallpaperState='loading';}
}
function dropAppearance(path,{erase=false}={}){
  const item=appearanceCache.get(path);if(!item)return;
  appearanceCache.delete(path);item.cancelled=true;item.controller?.abort();
  if(item.url){appearanceBytes-=item.size;URL.revokeObjectURL(item.url);}
  if(erase)for(const node of root.querySelectorAll('[data-appearance-path]'))if(node.dataset.appearancePath===path)eraseAppearanceNode(node);
  if(!item.started)item.resolve(null);
}
function clearAppearanceCache({preserveThumbnails=false}={}){
  closeDossierPortraitPreview();
  root.querySelector('.dossier-source-dialog[open]')?.close();
  appearanceGeneration++;if(preserveThumbnails)cancelGalleryThumbJobs();else clearGalleryThumbnails();
  for(const path of [...appearanceCache.keys()])dropAppearance(path,{erase:true});
  appearanceQueue.length=0;appearanceBytes=0;
  // A displayed URL may have been evicted from the map before invalidation.
  // Clear every bound node as well, including that case.
  for(const node of root.querySelectorAll('[data-appearance-path]'))eraseAppearanceNode(node);
}
function expireArchiveSession(){
  syncSystemNavigation('phones');
  document.querySelector('#header .browser-account-menu')?.removeAttribute('open');
  roleLabel.hidden=true;
  const accountActions=document.querySelector('#header>.browser-session-actions');if(accountActions)accountActions.hidden=true;
  studioDialog?.close(true);privateAIDialog?.close();interlocutorDialog?.close();privateAICapable=false;sharedAICapable=false;sharedAITurnCapable=false;interlocutorCapable=false;role=null;editablePhones.clear();wallpaperChoices.clear();routeEpoch++;appearanceRefreshId++;phoneSelectId++;closeGalleryConfirmation();
  clearAppearanceCache();clearGalleryThumbnails({erase:true});calendarSelections.clear();entryReturnY=0;albumReturnY=0;stopHardware();hardwareReset=null;chatReadCleanup?.();chatReadCleanup=null;
  if(viewer.open)viewer.close();clearViewerImages();phones=[];phone=null;album=null;photos=[];
  document.querySelector('#header>.entry-intro')?.remove();
  document.body.classList.remove('desktop-handset-active');
  root.replaceChildren(header(localizedError('Закрытый архив'),localizedError('Сессия истекла. Откройте приложение заново.')));
  if(browserHost){
    roleLabel.hidden=true;back.hidden=true;
    void showBrowserLogin(localizedError('Сессия истекла. Войдите снова.')).catch(()=>{});
  }
}
function appearancePaths(p){
  return [p.avatar&&refPath(p.avatar,'portrait'),p.lockscreen&&refPath(p.lockscreen,'screen'),p.wallpaper&&refPath(p.wallpaper,'screen'),...['before','after'].flatMap(mode=>['lockscreen','wallpaper'].map(kind=>p.wallpaperPair?.[mode]?.[kind]).filter(Boolean).map(ref=>refPath(ref,'screen')))].filter(Boolean);
}
function reconcileAppearanceCache(items){
  const allowed=new Set(items.flatMap(appearancePaths));
  for(const path of [...appearanceCache.keys()])if(!allowed.has(path))dropAppearance(path,{erase:true});
}
function reconcilePhoneAppearance(previous,current){
  const allowed=new Set(appearancePaths(current));
  for(const path of appearancePaths(previous))if(!allowed.has(path))dropAppearance(path,{erase:true});
}
function trimAppearance(keep){
  while(appearanceBytes>APPEARANCE_LIMIT||appearanceCache.size>48){
    const candidates=[...appearanceCache].filter(([key,item])=>key!==keep&&(item.url||item.failedUntil));
    if(!candidates.length)break;
    const displayed=new Set([...root.querySelectorAll('[data-appearance-path]')].map(n=>n.dataset.appearancePath));
    const entry=candidates.find(([key,item])=>!displayed.has(key)&&!item.catalogPortrait)
      ||candidates.find(([key])=>!displayed.has(key))
      ||candidates.find(([,item])=>!item.catalogPortrait)||candidates[0];
    dropAppearance(entry[0]);
  }
}
function cachedAppearance(path){
  const item=appearanceCache.get(path);
  if(!item?.url)return null;
  if(Date.now()>item.expires){dropAppearance(path);return null;}
  appearanceCache.delete(path);appearanceCache.set(path,item);return item;
}
function pumpAppearance(){
  while(appearanceQueue.length){
    // Visible portraits use bounded parallelism; selected media retains a reserved slot.
    // Speculative wallpapers must never start while foreground work is outstanding.
    const item=appearanceQueue[0];
    if(item.cancelled||item.generation!==appearanceGeneration){appearanceQueue.shift();continue;}
    const constrained=navigator.connection?.saveData||['slow-2g','2g','3g'].includes(navigator.connection?.effectiveType);
    const normal=constrained?2:4;
    if(item.priority===0&&appearanceActive>0)break;
    if(appearanceActive>=(item.priority===2?normal+1:normal))break;
    appearanceQueue.shift();
    item.started=true;appearanceActive++;
    void downloadAppearance(item).finally(()=>{appearanceActive--;pumpAppearance();});
  }
}
// A conservative local sample of an already authorized, decoded derivative.
// Bright regions may move with the selected crop; never persist pixel data.
function appearanceContrast(image){
  try{
    const canvas=document.createElement('canvas');canvas.width=16;canvas.height=16;
    const context=canvas.getContext('2d',{willReadFrequently:true});
    context.drawImage(image,0,0,16,16);
    const pixels=context.getImageData(0,0,16,16).data;
    let bright=0;
    for(let i=0;i<pixels.length;i+=4){
      if(pixels[i+3]>127&&.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2]>=150)bright++;
    }
    return bright>=13?'strong':'standard';
  }catch{return 'strong';}
}
async function downloadAppearance(item){
  let result=null;
  try{
    for(let attempt=0;attempt<2&&!item.cancelled;attempt++){
      const request=new AbortController();item.controller=request;
      const timeout=setTimeout(()=>request.abort(),10000);
      let candidate=null;
      try{
        const response=await fetch(item.path,{credentials:'same-origin',cache:'no-cache',signal:request.signal,priority:item.priority?'high':'low'});
        if(response.status===401){if(!item.cancelled&&item.generation===appearanceGeneration)expireArchiveSession();break;}
        if(!response.ok){
          if(response.status<500){item.failedUntil=Date.now()+5000;break;}
          throw Error('Temporary media response');
        }
        const blob=await response.blob();
        if(item.cancelled||request.signal.aborted||item.generation!==appearanceGeneration)throw Error('Cancelled');
        if(!blob.type.startsWith('image/')||blob.size>APPEARANCE_LIMIT)throw Error('Invalid image');
        candidate=URL.createObjectURL(blob);
        const image=new Image();image.src=candidate;
        await Promise.race([image.decode(),new Promise((_,reject)=>{
          if(request.signal.aborted)reject(Error('Cancelled'));
          else request.signal.addEventListener('abort',()=>reject(Error('Cancelled')),{once:true});
        })]);
        if(item.cancelled||request.signal.aborted||item.generation!==appearanceGeneration)break;
        item.url=candidate;candidate=null;item.size=blob.size;item.width=image.naturalWidth;item.height=image.naturalHeight;item.expires=Date.now()+APPEARANCE_TTL;
        item.contrast=appearanceContrast(image);
        appearanceBytes+=item.size;trimAppearance(item.path);result=item;break;
      }catch{
        if(item.cancelled||item.generation!==appearanceGeneration)break;
        if(attempt===0)await new Promise(r=>setTimeout(r,150));
      }finally{clearTimeout(timeout);if(candidate)URL.revokeObjectURL(candidate);item.controller=null;}
    }
  }finally{
    if(!result&&appearanceCache.get(item.path)===item&&!item.failedUntil)appearanceCache.delete(item.path);
    item.resolve(result);
  }
}
function appearanceImage(ref,kind,priority=true){
  if(!ref||!role||document.hidden||nativeInactive)return Promise.resolve(null);
  priority=priority===2?2:priority?1:0;
  const path=refPath(ref,kind),hit=cachedAppearance(path);
  if(hit){if(kind==='portrait')hit.catalogPortrait=true;return Promise.resolve(hit);}
  let item=appearanceCache.get(path);
  if(item?.failedUntil&&Date.now()>=item.failedUntil){dropAppearance(path);item=null;}
  if(item){
    if(kind==='portrait')item.catalogPortrait=true;
    if(priority>item.priority){
      item.priority=priority;
      if(!item.started){appearanceQueue.sort((a,b)=>b.priority-a.priority);pumpAppearance();}
    }
    return item.promise;
  }
  // Prefetch is optional; do not allow an unbounded queue.
  if(!priority&&appearanceQueue.length>=16)return Promise.resolve(null);
  if(priority&&appearanceQueue.length>=48){
    const candidate=appearanceQueue.findLastIndex(entry=>entry.priority<priority);
    if(candidate<0)return Promise.resolve(null);
    const [last]=appearanceQueue.splice(candidate,1);dropAppearance(last.path);
  }
  item={path,priority,catalogPortrait:kind==='portrait',generation:appearanceGeneration,started:false,cancelled:false};
  item.promise=new Promise(resolve=>{item.resolve=resolve;});
  appearanceCache.set(path,item);
  appearanceQueue.push(item);appearanceQueue.sort((a,b)=>b.priority-a.priority);pumpAppearance();
  return item.promise;
}
function bindAppearance(node,ref,kind,priority=true,onReady){
  const epoch=routeEpoch,path=refPath(ref,kind),generation=appearanceGeneration;
  node.dataset.appearancePath=path;
  node.dataset.appearanceState='pending';
  const apply=item=>{
    if(!item||item.cancelled||generation!==appearanceGeneration||epoch!==routeEpoch||node.dataset.appearancePath!==path)return;
    if(node.tagName==='IMG'){
      node.src=item.url;node.hidden=false;
      const initial=node.parentElement?.querySelector('.portrait-initial');if(initial)initial.hidden=true;
    }else{node.dataset.wallpaperContrast=item.contrast||'strong';node.style.backgroundImage='url("'+item.url+'")';node.dataset.wallpaperState='ready';}
    node.dataset.appearanceState='ready';
    onReady?.(item);
  };
  const hit=cachedAppearance(path);
  if(hit){node.classList.add('cached-appearance');apply(hit);return;}
  if(node.tagName!=='IMG')node.dataset.wallpaperState='loading';
  void appearanceImage(ref,kind,priority).then(item=>{
    if(!node.isConnected||epoch!==routeEpoch||generation!==appearanceGeneration||node.dataset.appearancePath!==path)return;
    if(item)apply(item);
    else{
      node.dataset.appearanceState='fallback';
      if(node.tagName!=='IMG')node.dataset.wallpaperState='fallback';
      else{
        const initial=node.parentElement?.querySelector('.portrait-initial');
        if(initial)initial.hidden=false;
      }
    }
    document.dispatchEvent(new Event('velour:appearance-settled'));
  });
}
function discardObsoleteForeground(ref){
  const keep=ref?refPath(ref,'screen'):null;
  // Do not discard completed media: only release work belonging to the
  // previous screen so the current wallpaper can use its reserved slot.
  for(const [path,item] of appearanceCache)
    if(path!==keep&&item.priority===2&&!item.url&&!item.failedUntil)dropAppearance(path);
}
function loadWallpaper(node,ref,p,kind){
  bindAppearance(node,ref,'screen',2,item=>{if(p&&kind)applyComposition(node,p,kind,item);});
}
let appearanceWasHidden=false,nativeInactive=false;
function suspendAppearance(){root.querySelector('.crop-editor[open]')?.closeCrop?.();stopPreviewCue();chroniclePreviewCleanup?.();chroniclePreviewCleanup=null;closeHandsetPicker();closeRecentApps();appearanceWasHidden=true;root.querySelector('.dossier-source-dialog[open]')?.close();studioDialog?.close(true);privateAIDialog?.close();interlocutorDialog?.close();clearAppearanceCache();closeGalleryConfirmation();textAppLifecycle?.suspend();}
async function resumeAppearance(){
  if(workspacePending||!appearanceWasHidden||document.hidden||nativeInactive||!role)return;
  appearanceWasHidden=false;
  const epoch=routeEpoch,current=phone,screen=view,generation=appearanceGeneration;
  try{
    const session=await api('/api/me');
    if(epoch!==routeEpoch||generation!==appearanceGeneration||document.hidden)return;
    const nextGrants=new Set(session.editablePhones??[]);
    if(session.role!==role||(session.privateAI===true&&session.role==='author')!==privateAICapable||(session.sharedAISessions===true)!==sharedAICapable||(session.sharedAITurns===true)!==sharedAITurnCapable||(session.interlocutors===true&&session.role==='author')!==interlocutorCapable||nextGrants.size!==editablePhones.size||[...nextGrants].some(id=>!editablePhones.has(id))){location.reload();return;}
    if(screen==='phones'){await showPhones();return;}
    if(screen==='dossier'&&dossierResume){await dossierResume(generation);return;}
    if(!current)return;
    const fresh=await api('/api/phones/'+current.id+'/appearance'+appearanceQuery());
    if(epoch!==routeEpoch||generation!==appearanceGeneration||appearanceWasHidden||document.hidden)return;
    reconcilePhoneAppearance(current,fresh);phone=fresh;
    if(screen==='lock')showLock(fresh);
    else if(screen==='phone')showPhone(fresh);
    else if(screen==='settings')showSettings({restoreReading:true});
    else if(screen==='text-app')await textAppLifecycle?.resume();
    else if(!busy&&root.querySelector('.gallery-loading,[data-thumb-state=cancelled]')){
      if(screen==='albums')await showAlbums();
      else if(screen==='photos'&&album)await showPhotos(album,{keepFilter:true});
    }
  }catch(error){
    if(epoch===routeEpoch&&generation===appearanceGeneration&&role){appearanceWasHidden=true;fail(error);}
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)suspendAppearance();else void resumeAppearance();});
window.addEventListener('focus',()=>{void resumeAppearance();});
window.addEventListener('pagehide',suspendAppearance);
window.addEventListener('pageshow',()=>{void resumeAppearance();});
webapp?.onEvent?.('deactivated',()=>{nativeInactive=true;suspendAppearance();});
webapp?.onEvent?.('activated',()=>{nativeInactive=false;void resumeAppearance();});
const textAppLabels={
  mail:['Тема письма','Текст письма','Отправитель / получатель','Нет писем'],
  contacts:['Имя контакта','Сведения о контакте','Организация / связь','Нет контактов'],
  notes:['Название заметки','Текст заметки','Категория','Нет заметок'],
  news:['Заголовок','Текст новости','Источник','Нет новостей'],
  tasks:['Задача','Описание и срок','Ответственный','Нет задач'],
  files:['Название файла','Текстовое содержимое','Тип / папка','Нет файлов'],
  security:['Событие','Описание события','Категория','Нет событий безопасности'],
  reports:['Заголовок отчёта','Текст отчёта','Подразделение','Нет отчётов'],
  diary:['Заголовок записи','Личная запись','Настроение / тема','Нет записей'],
  documents:['Название документа','Текст документа','Категория','Нет документов'],
  routes:['Название маршрута','Пункты маршрута / примечания','Назначение','Нет маршрутов'],
  collection:['Название','Описание','Категория','Нет записей коллекции']
};
async function showTextApp(kind,{date=appearanceDate||null,returnTo=null,recordId=null,filters={}}={}){
  const labels=textAppLabels[kind]?.map(appLabel);if(!labels)return showPhone(phone);
  const nativeText=['mail','news','contacts'].includes(kind);
  const epoch=setView('text-app'),p=phone;rememberRecent(kind);
  if(returnTo)chronicleSourceBack={epoch,returnTo};
  const base='/api/phones/'+p.id+'/text-apps/'+kind;
  const selected={q:filters.q||'',state:filters.state||'all',sort:filters.sort||'newest',visibility:filters.visibility||'all',filterOpen:!!filters.filterOpen};
  const query=(offset=0)=>{
    const params=new URLSearchParams({offset:String(offset),sort:selected.sort});
    if(date)params.set('storyDate',date);
    if(selected.q.trim())params.set('q',selected.q.trim());
    if(selected.state!=='all')params.set('state',selected.state);
    if(selected.visibility!=='all')params.set('visibility',selected.visibility);
    return '?'+params;
  };
  const again=()=>showTextApp(kind,{date,returnTo,recordId,filters:selected});
  const head=header(kind==='contacts'?appLabel('Записная книжка'):handsetLabel(apps[kind]),p.name+(date?appLabel(' · до ')+date:''));
  head.classList.add('text-app-title');head.dataset.textKind=kind;
  const list=el('section','text-app-list'),toolbar=el('div','text-app-toolbar');
  root.replaceChildren(head,toolbar,list);
  const filter=dateField(appLabel('До сюжетной даты'),date);
  filter.input.onchange=()=>showTextApp(kind,{date:filter.input.value||null,returnTo,recordId,filters:selected}).catch(fail);
  toolbar.append(filter.wrap,action(appLabel('Все даты'),()=>showTextApp(kind,{date:null,returnTo,recordId,filters:selected}),'velour-plain'));
  if(kind==='notes')toolbar.append(action(appLabel('Хроника'),()=>showChronicle(date),'velour-plain'));
  if(nativeText&&recordId)toolbar.hidden=true;
  const tactLink=kind==='contacts'?action(appLabel('Контакты Tact'),()=>showConversations(),'velour-plain text-tact-link'):null;
  if(tactLink&&!nativeText)toolbar.append(tactLink);
  const browser=el('section','text-app-browser'),resultStatus=el('p','muted text-result-status');
  resultStatus.setAttribute('role','status');
  let searchTimer=null;
  function refresh(){
    clearTimeout(searchTimer);searchTimer=null;
    if(epoch!==routeEpoch||nativeInactive||document.hidden)return;
    revision++;loading=false;
    list.replaceChildren(el('p','muted',appLabel('Загрузка…')));
    resultStatus.textContent='';
    void load(0);
  }
  if(!recordId){
    const search=el('input','text-app-search');
    search.type='search';search.maxLength=100;search.placeholder=({mail:appLabel('Поиск писем'),news:appLabel('Поиск новостей'),contacts:appLabel('Поиск контактов')})[kind]||appLabel('Поиск по записям');search.setAttribute('aria-label',appLabel('Поиск по записям'));search.value=selected.q;
    search.oninput=()=>{
      selected.q=search.value;clearTimeout(searchTimer);
      revision++;loading=false;list.replaceChildren(el('p','muted',appLabel('Поиск…')));resultStatus.textContent='';
      searchTimer=setTimeout(refresh,240);
    };
    const controls=el('div','text-app-filters');
    function choice(label,key,options){
      const wrap=el('label','text-filter-field'),input=el('select');
      wrap.append(el('span','muted',label));input.setAttribute('aria-label',label);
      for(const [value,name] of options){const option=el('option','',name);option.value=value;input.append(option);}
      input.value=selected[key];input.onchange=()=>{selected[key]=input.value;refresh();};
      wrap.append(themedSelect(input));controls.append(wrap);return input;
    }
    const sorting=choice(appLabel('Сортировка'),'sort',[['newest',appLabel('Сначала новые')],['oldest',appLabel('Сначала старые')],['title',appLabel('По названию')]]);
    const status=kind==='tasks'?choice(appLabel('Статус задач'),'state',[['all',appLabel('Все задачи')],['open',appLabel('Открытые')],['done',appLabel('Выполненные')]]):null;
    const visibility=author()?choice(appLabel('Доступ'),'visibility',[['all',appLabel('Все записи')],['shared',appLabel('Для читателей')],['private',appLabel('Только автор')]]):null;
    const clear=action(appLabel('Сбросить фильтры'),()=>{
      Object.assign(selected,{q:'',sort:'newest',state:'all',visibility:'all'});
      search.value='';sorting.value='newest';sorting.syncChoice();if(status){status.value='all';status.syncChoice();}if(visibility){visibility.value='all';visibility.syncChoice();}refresh();
    },'velour-plain');
    if(nativeText){
      const disclosure=el('details','text-filter-disclosure');disclosure.open=selected.filterOpen||!!date||selected.sort!=='newest'||selected.visibility!=='all';
      disclosure.append(el('summary','',appLabel('Фильтры')),toolbar,controls,clear);
      disclosure.addEventListener('toggle',()=>{selected.filterOpen=disclosure.open;});
      browser.append(search,disclosure,resultStatus);
      if(tactLink)browser.append(tactLink);
    }else browser.append(search,controls,clear,resultStatus);
    root.insertBefore(browser,list);
  }
  function editor(record=null){
    const details=el('details','still-editor'+(nativeText?' text-record-editor':''));details.open=false;
    const summary=el('summary','text-editor-summary');
    const createLabel=({mail:pickerText('Создать письмо','Compose letter'),news:pickerText('Добавить новость','Add news'),contacts:pickerText('Добавить контакт','Add contact')})[kind]||appLabel('Добавить запись');
    if(nativeText)summary.append(icon(record?'edit':'plus'));
    summary.append(el('span','',record?appLabel('Редактировать'):createLabel));details.append(summary);
    const form=el('form','still-editor');
    const title=stillField(labels[0],{value:record?.title||'',max:160,required:true});
    const body=stillField(labels[1],{type:'textarea',value:record?.body||'',max:8000});
    const counterpart=stillField(labels[2],{value:record?.counterpart||'',max:160});
    const now=new Date();
    const at=stillField(appLabel('Сюжетная дата и время'),{type:'datetime-local',required:true,value:record?.story_at||(date||localDay())+'T'+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')});
    if(date)at.input.max=date+'T23:59';
    const restricted=el('input');restricted.type='checkbox';restricted.checked=record?Boolean(record.restricted):true;
    const visibility=el('label','still-check');visibility.append(restricted,document.createTextNode(appLabel('Только автор')));
    const done=el('input');done.type='checkbox';done.checked=record?.status==='done';
    const doneLabel=el('label','still-check');doneLabel.append(done,document.createTextNode(appLabel('Выполнено')));
    const save=el('button','primary',appLabel('Сохранить'));save.type='submit';
    form.append(title.wrap,body.wrap,counterpart.wrap,at.wrap,visibility);
    if(kind==='tasks')form.append(doneLabel);
    form.append(save);
    if(nativeText){
      const initialFields=[...form.querySelectorAll('input,textarea')].map(field=>({field,value:field.value,checked:field.checked}));
      details.cancelEdit=()=>{for(const {field,value,checked} of initialFields){if(field.type==='checkbox')field.checked=checked;else{field.value=value;field.syncChoice?.();}}details.open=false;};
      form.append(action(appLabel('Отмена'),details.cancelEdit,'velour-plain'));
    }
    details.append(form);
    form.onsubmit=async e=>{
      e.preventDefault();if(epoch!==routeEpoch)return;save.disabled=true;
      try{
        await post(base+(record?'/'+record.id:'')+(date?'?storyDate='+encodeURIComponent(date):''),{
          title:title.input.value,body:body.input.value,counterpart:counterpart.input.value,storyAt:at.input.value,
          restricted:restricted.checked,status:done.checked?'done':'open'
        });
        if(epoch===routeEpoch&&!nativeInactive&&!document.hidden)await again();
      }catch(error){fail(error);}finally{save.disabled=false;}
    };
    return details;
  }
  if(author()&&!recordId)root.insertBefore(editor(),list);
  let loading=false,revision=0;
  async function load(offset=0){
    if(loading)return;loading=true;const rev=++revision;
    try{
      const data=await api(recordId?base+'/'+recordId+(date?'?storyDate='+encodeURIComponent(date):''):base+query(offset));if(epoch!==routeEpoch||revision!==rev||nativeInactive||document.hidden)return;
      if(offset===0)list.replaceChildren();
      list.querySelector('.still-more')?.remove();
      if(!recordId&&Number.isSafeInteger(data.total))resultStatus.textContent=(!nativeText||selected.q.trim()||selected.state!=='all'||selected.visibility!=='all'||date)?appLabel('Найдено: ')+data.total:'';
      if(!offset&&!data.items.length){
        const empty=el('div','velour-empty text-empty'),filtered=Boolean(selected.q.trim()||selected.state!=='all'||selected.visibility!=='all');
        empty.dataset.textKind=kind;
        empty.append(launcherIcon(kind),el('strong','',filtered?appLabel('Ничего не найдено'):labels[3]));
        if(filtered)empty.append(el('p','muted',appLabel('Попробуйте изменить поиск или фильтры.')));
        else if(nativeText)empty.append(el('p','muted',({mail:appLabel('Здесь появятся доступные вам письма.'),news:appLabel('Здесь появятся доступные вам новости.'),contacts:appLabel('Здесь появятся доступные вам контакты.')})[kind]));
        list.append(empty);
      }
      for(const record of data.items){
        const card=el('article','text-app-record');card.dataset.recordId=String(record.id);card.dataset.textKind=kind;
        if(kind==='contacts'){const avatar=chatAvatar(record.title,null);avatar.classList.add('text-contact-avatar');avatar.setAttribute('aria-hidden','true');card.append(avatar);}
        const title=nativeText&&!recordId?action(record.title,()=>showTextApp(kind,{date,recordId:record.id,returnTo:again,filters:selected}),'text-record-title text-record-open velour-plain'):el('strong','text-record-title',record.title);
        if(nativeText&&!recordId)title.setAttribute('aria-label',pickerText('Открыть: ','Open: ')+record.title);
        if(nativeText&&recordId)card.dataset.reading='true';
        card.append(title,el('p','muted text-record-meta',record.story_at.replace('T',' ')+(record.counterpart?' · '+record.counterpart:'')+(record.restricted?appLabel(' · Только автор'):'')));
        if(kind==='tasks'){
          card.dataset.taskState=record.status;
          card.append(el('p','muted',record.status==='done'?appLabel('Выполнено'):appLabel('Открыто')));
          if(author()){
            const toggle=action(record.status==='done'?appLabel('Вернуть в работу'):appLabel('Отметить выполненной'),async()=>{
              if(toggle.disabled||epoch!==routeEpoch||nativeInactive||document.hidden)return;
              toggle.disabled=true;
              try{
                await post(base+'/'+record.id+'/status'+(date?'?storyDate='+encodeURIComponent(date):''),{status:record.status==='done'?'open':'done'});
                if(epoch===routeEpoch&&!nativeInactive&&!document.hidden)refresh();
              }finally{toggle.disabled=false;}
            },'velour-plain text-task-action');
            card.append(toggle);
          }
        }
        const content=el('p','text-record-body',record.body);content.style.whiteSpace='pre-wrap';content.style.overflowWrap='anywhere';card.append(content);
        if(author()){
          card.append(editor(record));
          const confirm=el('input');confirm.type='checkbox';
          const label=el('label','still-check');label.append(confirm,document.createTextNode(appLabel('Подтвердить удаление')));
          const controls=el('details','still-editor');
          const remove=action(appLabel('Удалить запись'),async()=>{
            if(!confirm.checked||remove.disabled||epoch!==routeEpoch)return;
            remove.disabled=true;
            try{await api(base+'/'+record.id+(date?'?storyDate='+encodeURIComponent(date):''),{method:'DELETE'});if(epoch===routeEpoch&&!nativeInactive&&!document.hidden)await showTextApp(kind,{date,returnTo,filters:selected});}
            finally{remove.disabled=false;}
          });
          controls.append(el('summary','',appLabel('Удалить')),label,remove);
          card.append(controls);
        }
        list.append(card);
      }
      if(data.next!==null)list.append(action(appLabel('Ещё записи'),()=>load(data.next),'still-more'));
    }catch(error){
      if(epoch===routeEpoch&&revision===rev&&!nativeInactive&&!document.hidden){list.replaceChildren(el('p','muted',appLabel('Не удалось загрузить записи.')),action(appLabel('Повторить'),()=>load(0)));fail(error);}
    }finally{if(rev===revision)loading=false;}
  }
  textAppLifecycle={
    suspend(){clearTimeout(searchTimer);searchTimer=null;revision++;loading=false;resultStatus.textContent='';list.replaceChildren(el('p','muted',appLabel('Записи будут обновлены при возврате.')));},
    resume(){return load(0);}
  };
  list.append(el('p','muted',appLabel('Загрузка…')));await load();
}
function launchHandsetApp(key){
  return previewApp(()=>key==='settings'?showSettings():key==='messenger'?showConversations():key==='notes'?showChronicle():Object.hasOwn(textAppLabels,key)?showTextApp(key):key==='calendar'?showCalendar():key==='social'?showStill():showAlbums(),key);
}
function appButton(a){const b=action('',()=>launchHandsetApp(a[0]),'app');b.dataset.kind=a[0];b.setAttribute('aria-label',a[1]);const tile=el('span','app-icon');tile.dataset.identity=Object.hasOwn(brandGlyphs,a[0])?'brand':'system';tile.append(launcherIcon(a[0]));b.append(tile,el('span','app-label',a[1]));if(serviceNames[a[0]])b.title=handsetLabel(serviceNames[a[0]]);if(!Object.hasOwn(textAppLabels,a[0])&&!['gallery','settings','messenger','calendar','social'].includes(a[0])){b.disabled=true;b.title=(serviceNames[a[0]]?handsetLabel(serviceNames[a[0]])+' · ':'')+handsetLabel('Запланировано');b.setAttribute('aria-label',a[1]+handsetLabel(' — запланировано'));}return b;}
function showAppLibrary(){
  setView('app-library');root.replaceChildren(header(handsetLabel('Все приложения'),phone.name));
  const keys=inventory[phone.theme]||inventory.graphite;
  for(const [label,group] of [[handsetLabel('Сервисы'),keys.filter(k=>Object.hasOwn(brandGlyphs,k))],[handsetLabel('Системные'),keys.filter(k=>!Object.hasOwn(brandGlyphs,k))]]){
    const section=el('section','library-section');section.append(el('h2','',label));
    const grid=el('div','apps library-grid');for(const key of group)grid.append(appButton(appByKey(key)));
    section.append(grid);root.append(section);
  }
  root.append(el('p','muted',handsetLabel('Неактивные приложения запланированы. Данные в них пока недоступны.')),action(handsetLabel('Редактировать рабочий стол'),()=>showHomeEditor(phone)));
  refreshUnseen().catch(()=>{});
}
const calendarDate=()=>appearanceDate?new Date(appearanceDate+'T12:00:00'):new Date();
function paintHomeDate(node,theme,day){
  const numeric=theme==='graphite'||theme==='gunmetal';
  const month=numeric?String(day.getMonth()+1).padStart(2,'0'):theme==='champagne'&&interfaceLocale!=='en'?day.toLocaleDateString(dateLocale(),{day:'numeric',month:'long'}).replace(/^\d+\s+/,''):day.toLocaleDateString(dateLocale(),{month:'long'});
  const number=String(day.getDate()).padStart(numeric?2:1,'0');
  const values=[theme==='graphite'?'':month,theme==='graphite'?number+'.'+month:number,day.toLocaleDateString(dateLocale(),{weekday:'long'})];
  for(const [i,cls] of ['.month-label','.day-number','.weekday'].entries()){const text=node.querySelector(cls);if(text&&text.textContent!==values[i])text.textContent=values[i];}
}
function updateClock(){
  const clocks=document.querySelectorAll('[data-clock]'),dates=document.querySelectorAll('[data-date]');
  const homeDates=document.querySelectorAll('[data-home-date]');
  if(!clocks.length&&!dates.length&&!homeDates.length)return;
  const now=new Date();
  const timeText=now.toLocaleTimeString(dateLocale(),{hour:'2-digit',minute:'2-digit',hour12:false});
  for(const node of clocks)if(node.textContent!==timeText)node.textContent=timeText;
  if(!dates.length&&!homeDates.length)return;
  const day=calendarDate();
  for(const node of homeDates)paintHomeDate(node,node.dataset.homeDate,day);
  const dateText=document.body.dataset.clockStyle==='gunmetal'?day.toLocaleDateString(dateLocale(),{day:'2-digit',month:'2-digit'})+' · '+day.toLocaleDateString(dateLocale(),{weekday:'long'}).toUpperCase():day.toLocaleDateString(dateLocale(),{weekday:'long',day:'numeric',month:'long'}).replace(/^./,letter=>letter.toLocaleUpperCase(dateLocale()));
  for(const node of dates)if(node.textContent!==dateText)node.textContent=dateText;
}
setInterval(updateClock,1000);
function wallpaper(screen,p,kind='wallpaper'){
  if(p[kind]){screen.style.backgroundImage='linear-gradient(180deg,#0003,#0001 35%,#0008),url("'+refPath(p[kind],'original')+'")';}
}
let hardwareStream=null,hardwareEpoch=0,hardwareReset=null,hardwareFrameCancel=null;
function stopHardware(){
  hardwareEpoch++;
  hardwareFrameCancel?.();hardwareFrameCancel=null;
  if(hardwareStream){for(const track of hardwareStream.getTracks())track.stop();hardwareStream=null;}
  const video=root.querySelector('.hardware-preview');if(video)video.srcObject=null;
}
// A successful permission request or play() alone does not mean the viewfinder
// has received a decoded frame. Keep the pending state until video data arrives.
function waitForCameraFrame(video,track){
  return new Promise((resolve,reject)=>{
    let done=false,timer;
    const events=['loadeddata','canplay','playing','resize','timeupdate'];
    const finish=error=>{
      if(done)return;done=true;clearTimeout(timer);
      for(const type of events)video.removeEventListener(type,check);
      video.removeEventListener('error',failed);track.removeEventListener?.('unmute',check);
      if(hardwareFrameCancel===cancel)hardwareFrameCancel=null;
      error?reject(error):resolve();
    };
    const check=()=>{if(video.readyState>=2&&video.videoWidth>0&&video.videoHeight>0&&!track.muted)finish();};
    const failed=()=>finish(Error(handsetLabel('Не удалось получить изображение с камеры.')));
    const cancel=()=>finish(Error(handsetLabel('Доступ остановлен.')));
    hardwareFrameCancel=cancel;
    for(const type of events)video.addEventListener(type,check);
    video.addEventListener('error',failed);track.addEventListener('unmute',check);
    timer=setTimeout(()=>finish(Error(handsetLabel('Камера не передала изображение. Попробуйте включить её снова.'))),7000);
    // Attach event handlers before playback and bound both play() and frame readiness.
    Promise.resolve().then(()=>video.play()).then(check,failed);
    check();
  });
}
function syncNativeSwipes(next){
  try{if(webapp?.isVersionAtLeast?.('7.7')){
    // Scroll-heavy archive surfaces must not accidentally collapse the Mini App.
    // Telegram's explicit Close control remains available.
    if(['phone','lock','hardware','phones','albums','photos','dossier','calendar'].includes(next))webapp.disableVerticalSwipes?.();
    else webapp.enableVerticalSwipes?.();
  }}catch{/* Older Telegram clients fall back to DOM gestures. */}
}
function suspendHardware(){
  if(view!=='hardware')return;
  stopHardware();hardwareReset?.(handsetLabel('Доступ остановлен. Нажмите снова для включения.'));
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)suspendHardware();});
window.addEventListener('pagehide',suspendHardware);
webapp?.onEvent?.('deactivated',suspendHardware);
function syncHardwareViewport(event){
  if(view!=='hardware'||event?.isStateStable===false)return;
  const height=Number(webapp?.viewportStableHeight);
  // Telegram may briefly report a partial height during a host animation.
  // Never apply that transient value; a stable resize is allowed to reflow.
  if(Number.isFinite(height)&&height>=240&&height<=2400)root.style.setProperty('--hardware-stable-height',Math.round(height)+'px');
  else root.style.removeProperty('--hardware-stable-height');
}
webapp?.onEvent?.('viewportChanged',syncHardwareViewport);
function showHardware(kind,p){
  setView('hardware');syncHardwareViewport();
  const torch=kind==='flashlight',deviceLabel=torch?handsetLabel('Фонарик'):handsetLabel('Камера');
  const panel=el('section','hardware-panel');panel.dataset.hardware=kind;
  const top=el('div','hardware-top');
  const title=el('div','hardware-title');title.append(el('h1','',deviceLabel));
  // The host BackButton (or the existing in-page back button on older clients)
  // already exits this screen and releases the camera. No second exit control.
  top.append(title);
  const stage=el('div',torch?'hardware-stage torch-stage':'hardware-stage camera-stage');
  const video=el('video','hardware-preview');video.autoplay=true;video.muted=true;video.playsInline=true;video.hidden=torch;
  const idle=el('div','hardware-idle');const idleLabel=el('span','',handsetLabel('Предпросмотр выключен'));idle.append(icon(torch?'flashlight':'camera'),idleLabel);
  if(!torch)stage.append(video,idle);
  const status=el('div','hardware-state');status.tabIndex=0;status.setAttribute('aria-label',handsetLabel('Состояние устройства'));const dot=el('span','hardware-state-dot');dot.setAttribute('aria-hidden','true');
  const offMessage=torch?handsetLabel('Фонарик выключен.'):handsetLabel('Камера выключена.');
  const msg=el('p','hardware-message',offMessage);msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');status.append(dot,msg);
  const consent=el('p','hardware-privacy',torch?handsetLabel('Фонарик использует заднюю камеру. Без просмотра, записи и отправки изображения.'):handsetLabel('Только живой предпросмотр. Без записи, сохранения и отправки.'));
  const hostNotice=el('p','hardware-host-notice',handsetLabel('Telegram может повторно запросить разрешение.'));
  const privacy=el('div','hardware-info');
  const privacySummary=action(torch?handsetLabel('Без записи и передачи изображения'):handsetLabel('Только предпросмотр · без сохранения'),()=>{
    openHandsetPicker(privacySummary,pickerText('Конфиденциальность','Privacy'),body=>{body.append(consent,hostNotice,action(pickerText('Закрыть','Close'),closeHandsetPicker,'primary'));});
  },'hardware-info-trigger velour-plain');
  privacySummary.setAttribute('aria-haspopup','dialog');privacy.append(privacySummary);
  const controls=el('div','hardware-controls');
  const toggleLabel=el('span','hardware-toggle-label');
  let facing='environment';
  panel.dataset.facing=facing;
  async function enable(){
    if(nativeInactive||document.hidden)return;
    stopHardware();const epoch=hardwareEpoch;
    if(!navigator.mediaDevices?.getUserMedia){paint('error',handsetLabel('Этот клиент не поддерживает доступ к камере.'));return;}
    paint('pending',handsetLabel('Ожидаем разрешение устройства…'));
    try{
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:torch?{exact:'environment'}:facing==='user'?{exact:'user'}:{ideal:'environment'}},audio:false});
      if(epoch!==hardwareEpoch||view!=='hardware'||document.hidden){for(const t of stream.getTracks())t.stop();return;}
      hardwareStream=stream;const track=stream.getVideoTracks()[0];
      if(!track)throw Error(handsetLabel('Камера недоступна.'));
      track.addEventListener('ended',()=>{if(epoch===hardwareEpoch){stopHardware();paint('off',handsetLabel('Доступ к устройству завершён.'));}});
      if(torch){
        const caps=track.getCapabilities?.();
        if(!(caps?.torch===true||Array.isArray(caps?.torch)&&caps.torch.includes(true)))throw Error(handsetLabel('Фонарик не поддерживается этим устройством или Telegram.'));
        await track.applyConstraints({advanced:[{torch:true}]});
        if(epoch!==hardwareEpoch||view!=='hardware')return;
        if(track.getSettings?.().torch!==true)throw Error(handsetLabel('Не удалось подтвердить включение фонарика.'));
      }else{
        const actual=track.getSettings?.().facingMode;
        if(facing==='user'&&actual&&actual!=='user')throw Error(handsetLabel('Фронтальная камера недоступна.'));
        // A desktop or single-camera device may satisfy the rear ideal
        // with its front lens. Reflect the actual lens rather than rejecting it.
        if(actual==='user'&&facing==='environment'){facing='user';panel.dataset.facing=facing;}
        panel.dataset.mirrored=String(actual==='user'||facing==='user');
        video.srcObject=stream;panel.dataset.preview='loading';idleLabel.textContent=handsetLabel('Получаем изображение…');
        await waitForCameraFrame(video,track);
        if(epoch!==hardwareEpoch||view!=='hardware')return;
        track.addEventListener('mute',()=>{if(epoch===hardwareEpoch&&panel.dataset.state==='on'){stopHardware();paint('off',handsetLabel('Изображение приостановлено. Включите камеру снова.'));}});
      }
      paint('on',torch?handsetLabel('Фонарик включён.'):handsetLabel('Камера включена.'));
    }catch(error){
      if(epoch!==hardwareEpoch)return;
      stopHardware();
      paint('error',error?.name==='NotAllowedError'?handsetLabel('Доступ не разрешён. Вы можете разрешить его в настройках устройства или Telegram.'):error?.name==='NotFoundError'||error?.name==='OverconstrainedError'?handsetLabel('Подходящая камера недоступна.'):error?.name==='NotReadableError'?handsetLabel('Камера занята или недоступна.'):(interfaceLocale==='en'&&!Object.values(handsetEnglish).includes(error?.message)?handsetLabel('Не удалось включить устройство.'):(error?.message||handsetLabel('Не удалось включить устройство.'))));
    }
  }
  const start=action('',()=>{if(panel.dataset.state==='on'){stopHardware();paint('off',offMessage);}else return enable();},'hardware-start');
  const powerGlyph=el('span','hardware-power-glyph');powerGlyph.setAttribute('aria-hidden','true');
  powerGlyph.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 3v9M7 5.5a8.5 8.5 0 1 0 10 0"/></svg>';
  if(torch){const dial=el('span','hardware-dial');dial.setAttribute('aria-hidden','true');dial.append(powerGlyph);start.append(dial,toggleLabel);}
  else start.append(powerGlyph,toggleLabel);
  const lensBar=el('div','hardware-lenses');
  const rear=action(handsetLabel('Камера'),()=>chooseLens('environment'),'velour-plain'),mirror=action(handsetLabel('Зеркало'),()=>chooseLens('user'),'velour-plain');
  rear.setAttribute('aria-label',handsetLabel('Задняя камера'));mirror.setAttribute('aria-label',handsetLabel('Фронтальная камера · зеркало'));
  if(!torch)lensBar.append(rear,mirror);
  async function chooseLens(next){
    if(torch||next===facing||panel.dataset.state==='pending'||nativeInactive||document.hidden)return;
    const wasOn=panel.dataset.state==='on';
    facing=next;panel.dataset.facing=next;
    if(!wasOn){paint('off',offMessage);return;}
    const track=hardwareStream?.getVideoTracks()[0],epoch=hardwareEpoch;
    const current=()=>epoch===hardwareEpoch&&view==='hardware'&&!nativeInactive&&!document.hidden;
    paint('pending',handsetLabel('Переключаем камеру…'));
    try{
      if(!track?.applyConstraints||!track.getSettings)throw Error('Lens switch unavailable');
      // Some mobile tracks are bound to one physical device. Do not silently
      // request another permission, and do not claim a switch without evidence.
      let timer;
      try{
        await Promise.race([track.applyConstraints({facingMode:{exact:next}}),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Lens switch timeout')),4000);})]);
      }finally{clearTimeout(timer);}
      if(!current())return;
      if(track.getSettings().facingMode!==next||track.readyState==='ended')throw Error('Lens switch not verified');
      panel.dataset.mirrored=String(next==='user');
      panel.dataset.preview='loading';
      await waitForCameraFrame(video,track);
      if(current())paint('on',handsetLabel('Камера включена.'));
    }catch{
      if(!current())return;
      stopHardware();
      paint('off',handsetLabel('Для смены камеры нажмите «Включить камеру». Telegram может запросить доступ.'));
    }
  }
  function paint(state,message){
    panel.dataset.state=state;
    const active=state==='on',pending=state==='pending';
    if(!pending)delete panel.dataset.preview;
    if(!pending&&!active)delete panel.dataset.mirrored;
    rear.disabled=mirror.disabled=pending;
    rear.setAttribute('aria-pressed',String(facing==='environment'));mirror.setAttribute('aria-pressed',String(facing==='user'));
    idleLabel.textContent=pending?handsetLabel('Подключение…'):state==='error'?handsetLabel('Изображение недоступно'):handsetLabel('Предпросмотр выключен');
    // Keep the expanded privacy disclosure stable during acquisition and use.
    start.disabled=pending;
    start.setAttribute('aria-pressed',String(active));
    const label=active?handsetLabel('Выключить'):pending?handsetLabel('Подключение…'):torch?handsetLabel('Разрешить доступ и включить фонарик'):handsetLabel('Разрешить доступ и включить камеру');
    start.setAttribute('aria-label',label);
    toggleLabel.textContent=active?(torch?handsetLabel('Выключить фонарик'):handsetLabel('Выключить')):pending?handsetLabel('Подключение…'):torch?handsetLabel('Включить фонарик'):handsetLabel('Включить камеру');
    msg.textContent=handsetLabel(message);status.scrollTop=0;
  }
  hardwareReset=message=>paint('off',message);
  if(torch){stage.append(start);controls.append(status,privacy);}
  else controls.append(lensBar,start,status,privacy);
  panel.append(top,stage,controls);
  root.replaceChildren(panel);paint('off',offMessage);
}
function syncNativePalette(){
  try{
    const color=['phones','dossier'].includes(view)?'#090a0d':(profiles[phone?.theme]||profiles.graphite).color;
    webapp?.setHeaderColor?.(color);webapp?.setBackgroundColor?.(color);
  }catch{ /* Older clients keep their existing chrome. */ }
}
function immersive(){
  syncNativePalette();
  try{if(!desktopHost&&webapp?.isVersionAtLeast?.('8.0')&&!webapp.isFullscreen)webapp.requestFullscreen?.();}
  catch{ /* Older clients keep the expanded view. */ }
}
function syncFullscreen(){
  const full=Boolean(webapp?.isFullscreen);
  const switching=full!==document.body.classList.contains('telegram-fullscreen');
  const previous=switching&&['phones','dossier','albums','photos'].includes(view)?archiveScroll().scrollTop:null;
  document.body.classList.toggle('telegram-fullscreen',full);
  document.body.classList.toggle('native-app-back',nativeBackAvailable());
  let insetChanged=switching;
  for(const edge of ['top','right','bottom','left']){
    const total=Math.max(0,Number(webapp?.safeAreaInset?.[edge])||0)+Math.max(0,Number(webapp?.contentSafeAreaInset?.[edge])||0);
    if(edge==='bottom')document.body.classList.toggle('android-nav-fallback',webapp?.platform==='android'&&total===0);
    const key='--velour-native-'+edge,value=Math.min(200,total)+'px';
    if(document.body.style.getPropertyValue(key)!==value)insetChanged=true;document.body.style.setProperty(key,value);
  }
  if(previous!==null)archiveScroll().scrollTop=previous;
  if(insetChanged&&view==='dossier')root.querySelector('.dossier-tabs')?.revealAfterRestore?.();
  if(switching)syncHardwareViewport();
}
webapp?.onEvent?.('fullscreenChanged',syncFullscreen);
webapp?.onEvent?.('fullscreenFailed',syncFullscreen);
webapp?.onEvent?.('safeAreaChanged',syncFullscreen);
webapp?.onEvent?.('contentSafeAreaChanged',syncFullscreen);
// Wide-screen context uses existing authorized routes; no extra media or
// network reads. Narrow screens retain the same handset and native controls.
function handsetContext(p,open=null){
  const shortcut=(label,glyph,fn)=>{
    const b=action('',fn,'velour-plain handset-context-action');
    b.setAttribute('aria-label',label);b.title=label;b.append(icon(glyph));return b;
  };
  const left=el('aside','handset-context handset-context-left');
  left.setAttribute('aria-label',handsetLabel('Персонаж'));
  left.append(shortcut(handsetLabel('Анкета персонажа'),'contacts',()=>showDossier(p,appearanceDate)),
    shortcut(handsetLabel('Все персонажи'),'gallery',()=>showPhones()));
  const right=el('aside','handset-context handset-context-right');
  right.setAttribute('aria-label',handsetLabel('Телефон'));
  if(open)right.append(shortcut(handsetLabel('Разблокировать'),'unlock',open));
  else right.append(shortcut(handsetLabel('Настроить рабочий стол'),'settings',()=>showHomeEditor(p)),
    shortcut(handsetLabel('Экран блокировки'),'lock',()=>showLock(p,{sound:true})));
  return [left,right];
}
// Only the two wallpaper slots are overridden; application state keeps the
// original authorized phone, story date, theme and avatar.
function wallpaperMode(p){
  const saved=wallpaperChoices.get(p.id);
  if(!personalMode&&p.wallpaperPair&&saved?.date===appearanceDate&&saved.signature===JSON.stringify(p.wallpaperPair))return saved.mode;
  wallpaperChoices.delete(p.id);return null;
}
function displayWallpapers(p,mode=wallpaperMode(p)){
  const pair=!personalMode&&p.wallpaperPair?.[mode];
  const matching=!pair&&!personalMode&&p.wallpaperPair&&['before','after'].find(key=>['lockscreen','wallpaper'].every(kind=>p[kind]?.id===p.wallpaperPair[key][kind]?.id));
  return pair?{...p,lockscreen:pair.lockscreen,wallpaper:pair.wallpaper,cropPairMode:mode}:matching?{...p,cropPairMode:matching}:p;
}
function wallpaperSwitch(p){
  if(personalMode||!p.wallpaperPair)return null;
  const manual=wallpaperMode(p),pair=p.wallpaperPair;
  const matching=mode=>['lockscreen','wallpaper'].every(kind=>p[kind]?.id===pair[mode][kind].id);
  const active=manual||(['before','after'].find(matching)??null);
  const group=el('div','wallpaper-switch');group.dataset.style=pair.style;
  group.setAttribute('role','group');group.setAttribute('aria-label',manual?handsetLabel('Обои: ручной выбор'):handsetLabel('Обои: по сюжету'));
  let pending=false;
  for(const mode of ['before','after']){
    const label=mode==='before'?handsetLabel('Обои: ранняя версия'):handsetLabel('Обои: поздняя версия');
    const b=action('',async()=>{
      if(pending||!group.isConnected)return;
      pending=true;group.setAttribute('aria-busy','true');
      const epoch=routeEpoch,generation=appearanceGeneration,screen=view,date=appearanceDate;
      for(const node of group.querySelectorAll('button'))node.disabled=true;
      const alive=()=>epoch===routeEpoch&&generation===appearanceGeneration&&date===appearanceDate&&phone?.id===p.id&&!personalMode&&!document.hidden&&!nativeInactive&&Boolean(role);
      try{
        // Re-read authorization and assignments before using a cached image.
        const fresh=await api('/api/phones/'+p.id+'/appearance'+appearanceQuery());
        if(!alive())return;
        if(!fresh.wallpaperPair||JSON.stringify(fresh.wallpaperPair)!==JSON.stringify(pair)){
          wallpaperChoices.delete(p.id);reconcilePhoneAppearance(p,fresh);
          if(screen==='lock')showLock(fresh);else showPhone(fresh);return;
        }
        const next=manual===mode?null:mode;
        const target=displayWallpapers(fresh,next),kind=screen==='lock'?'lockscreen':'wallpaper';
        if(target[kind]&&!await appearanceImage(target[kind],'screen',2)){
          if(alive())notice(handsetLabel('Не удалось загрузить обои. Повторите попытку.'));return;
        }
        if(!alive())return;
        if(next)wallpaperChoices.set(p.id,{mode:next,date,signature:JSON.stringify(pair)});
        else wallpaperChoices.delete(p.id);
        reconcilePhoneAppearance(p,fresh);
        const focused=document.activeElement===b;
        if(screen==='lock')showLock(fresh);else showPhone(fresh);
        if(focused)root.querySelector('.wallpaper-switch button[data-mode='+mode+']')?.focus({preventScroll:true});
      }finally{
        pending=false;group.removeAttribute('aria-busy');for(const node of group.querySelectorAll('button'))node.disabled=false;
      }
    },'wallpaper-switch-button velour-plain');
    b.dataset.mode=mode;b.dataset.sound='none';b.setAttribute('aria-label',label);b.setAttribute('aria-pressed',String(active===mode));
    b.title=manual===mode?handsetLabel('Вернуться к обоям по сюжету'):label;
    if(manual===mode)b.setAttribute('aria-description',handsetLabel('Повторное нажатие возвращает обои по сюжету'));
    const glyph=el('span','symbol');glyph.setAttribute('aria-hidden','true');
    const broken=pair.style==='broken'&&mode==='after';
    const filled=pair.style==='broken'?mode==='before':mode==='after';
    glyph.innerHTML='<svg viewBox="0 0 24 24" fill="'+(filled?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>'+(broken?'<path d="m12 5.7-2 5 4 2-3 4.4"/>':'')+'</svg>';
    b.append(glyph);group.append(b);
  }
  return group;
}
function showLock(p,{sound=false}={}){
  if(sound)playCue(p,'lock');
  phone=p;album=null;setView('lock');const art=displayWallpapers(p);discardObsoleteForeground(art.lockscreen);immersive();
  const screen=el('section','phone lock-screen');
  if(art.lockscreen){screen.classList.add('has-lock-wallpaper');loadWallpaper(screen,art.lockscreen,art,'lockCrop');applyComposition(screen,art,'lockCrop');}
  if(art.wallpaper)void appearanceImage(art.wallpaper,'screen',false);
  const open=()=>{if(view!=='lock'||phone?.id!==p.id)return;playCue(p,'unlock');showPhone(p,{unlocked:true});};
  // Native mobile uses swipe or the existing lock glyph; desktop keeps a visible control.
  const lock=el('div','lock-symbol');
  lock.append(icon('lock'));
  if(mobileHost){
    const target=action('',open,'lock-accessible-unlock velour-plain');
    target.setAttribute('aria-label',handsetLabel('Открыть телефон'));
    lock.append(target);
  }
  const date=el('span','lock-date');date.dataset.date='';
  const time=el('strong','lock-time');time.dataset.clock='';
  const top=el('div','lock-top');top.append(lock,date,time);
  const switcher=wallpaperSwitch(p);if(switcher){top.classList.add('with-wallpaper-switch');top.append(switcher);}
  const bottom=el('div','lock-bottom');
  const shortcuts=el('div','lock-shortcuts');
  for(const kind of ['flashlight','camera']){const tile=action('',()=>showHardware(kind,p),'lock-shortcut');tile.setAttribute('aria-label',kind==='camera'?handsetLabel('Камера'):handsetLabel('Фонарик'));tile.append(icon(kind));shortcuts.append(tile);}
  bottom.append(shortcuts);
  if(mobileHost){const hint=el('span','lock-swipe-hint',pickerText('Смахните вверх','Swipe up'));hint.setAttribute('aria-hidden','true');shortcuts.append(hint);}
  if(!mobileHost){
    const unlock=action('',open,'lock-unlock');unlock.setAttribute('aria-label',handsetLabel('Открыть телефон'));unlock.append(el('span','desktop-control-label',handsetLabel('Открыть телефон')),el('span','home-indicator'));
    bottom.append(unlock);
  }
  screen.append(top,bottom);
  let y=null;screen.addEventListener('touchstart',e=>{y=e.touches.length===1&&!e.target.closest('.lock-shortcut,.wallpaper-switch')?e.touches[0].clientY:null;},{passive:true});screen.addEventListener('touchcancel',()=>{y=null;});screen.addEventListener('touchend',e=>{if(y!==null&&y-e.changedTouches[0].clientY>55)open();y=null;},{passive:true});
  root.replaceChildren(screen,...handsetContext(p,open));updateClock();
}
function showPhone(p,{unlocked=false}={}){
  phone=p;album=null;batch=null;setView('phone');const display=displayWallpapers(p);discardObsoleteForeground(display.wallpaper);
  const profile=profiles[p.theme]||profiles.graphite;
  const screen=el('section','phone launcher');
  if(unlocked)screen.classList.add('just-unlocked');
  if(display.wallpaper){
    screen.classList.add('has-home-wallpaper');
    const art=el('div','launcher-wallpaper');art.setAttribute('aria-hidden','true');
    loadWallpaper(art,display.wallpaper,display,'homeCrop');
    screen.append(art);applyComposition(art,display,'homeCrop');
  }
  const status=el('div','phone-status');const time=el('span');time.dataset.clock='';status.append(time,el('span','','•••  ▰'));
  const config=homeConfig(p);
  screen.dataset.columns=String(config.columns);screen.dataset.widgetPosition=config.widgetPosition;screen.dataset.homeMaterial=config.material;
  const presentation=homePresentation(p,config,{display});screen.dataset.appPlacement=presentation.placement;
  const visibleWidgets=presentation.widgets;
  const widgets=el('div','widgets');widgets.dataset.count=String(visibleWidgets.length);
  const pic=action('',()=>previewApp(showAlbums,'gallery'),'photo-widget');
  const placeholder=el('span','widget-placeholder');placeholder.append(launcherIcon('gallery'),el('span','',handsetLabel('Выбрать фото')));
  pic.append(placeholder,el('span','widget-name',handsetLabel(profile.widget)));
  if(visibleWidgets.includes('photo'))fillWidget(pic,p);
  const cal=action('',()=>previewApp(showCalendar,'calendar'),'calendar-widget home-date velour-plain');cal.setAttribute('aria-label',handsetLabel('Открыть календарь'));cal.dataset.homeDate=themeOf(p);
  const month=el('span','month-label'),day=el('strong','day-number'),weekday=el('span','weekday');cal.append(month,day,weekday);
  if(themeOf(p)==='graphite'||themeOf(p)==='gunmetal')cal.append(el('span','date-divider'));
  for(const key of visibleWidgets)widgets.append(key==='calendar'?cal:pic);
  const grid=el('div','apps');for(const key of config.apps)grid.append(appButton(appByKey(key)));
  const dock=el('div','dock');dock.style.setProperty('--dock-count',String(Math.max(1,config.dock.length)));for(const key of config.dock)dock.append(appButton(appByKey(key)));dock.hidden=!config.dock.length;
  const bottom=el('div','launcher-bottom');
  const library=action('',showAppLibrary,'app-library-handle');library.setAttribute('aria-label',handsetLabel('Все приложения'));library.title=handsetLabel('Все приложения · свайп вверх');library.append(el('span','library-chevron'),el('span','desktop-control-label',handsetLabel('Все приложения')));
  const grip=action('',showAppLibrary,'launcher-grip');grip.setAttribute('aria-label',handsetLabel('Открыть библиотеку приложений'));grip.append(el('span','home-indicator'));
  bottom.append(library,dock,grip);
  screen.append(status);
  const switcher=wallpaperSwitch(p);
  if(switcher){
    const top=el('div','launcher-wallpaper-controls');top.append(switcher);
    if(visibleWidgets.length&&config.widgetPosition!=='bottom'){top.dataset.widgets=String(visibleWidgets.length);top.append(widgets);}
    screen.append(top);
  }else if(visibleWidgets.length&&config.widgetPosition!=='bottom')screen.append(widgets);
  if(config.apps.length)screen.append(grid);if(visibleWidgets.length&&config.widgetPosition==='bottom')screen.append(widgets);screen.append(bottom);
  // Touch events are handled explicitly because Android WebView may cancel
  // pointer events when Telegram or the document recognizes a vertical pan.
  let gesture=null,hold=null;
  const clearHold=()=>{clearTimeout(hold);hold=null;};
  const canSwipe=target=>{
    const button=target.closest('button');
    if(target.closest('.launcher-bottom'))return true;
    if(button)return false;
    const scroller=document.scrollingElement;
    return !scroller||scroller.scrollHeight<=scroller.clientHeight+4;
  };
  const begin=(id,x,y,target)=>{
    clearHold();gesture={id,x,y,swipe:canSwipe(target)};
    if(!target.closest('.app-library-handle,.launcher-grip,.wallpaper-switch'))hold=setTimeout(()=>{if(view==='phone'&&phone?.id===p.id&&gesture){gesture=null;showHomeEditor(p);}},550);
  };
  const move=(id,x,y)=>{if(gesture?.id!==id)return;if(Math.hypot(x-gesture.x,y-gesture.y)>12)clearHold();};
  const finish=(id,x,y)=>{
    if(gesture?.id!==id)return false;
    clearHold();const g=gesture;gesture=null;
    if(g.swipe&&g.y-y>45&&Math.abs(g.x-x)<Math.max(60,(g.y-y)*.65)&&view==='phone'){
      playCue(p,'open');showAppLibrary();return true;
    }
    return false;
  };
  screen.addEventListener('touchstart',e=>{
    if(e.touches.length!==1){clearHold();gesture=null;return;}
    const t=e.touches[0];begin(t.identifier,t.clientX,t.clientY,e.target);
  },{passive:true});
  screen.addEventListener('touchmove',e=>{
    if(e.touches.length!==1){clearHold();gesture=null;return;}
    const t=e.touches[0];move(t.identifier,t.clientX,t.clientY);
    if(gesture?.swipe&&gesture.y-t.clientY>12&&Math.abs(t.clientX-gesture.x)<65&&e.cancelable)e.preventDefault();
  },{passive:false});
  screen.addEventListener('touchend',e=>{const t=e.changedTouches[0];if(t&&finish(t.identifier,t.clientX,t.clientY)&&e.cancelable)e.preventDefault();},{passive:false});
  screen.addEventListener('touchcancel',()=>{clearHold();gesture=null;});
  screen.addEventListener('pointerdown',e=>{
    if(e.pointerType==='touch'||!e.isPrimary||e.button!==0)return;
    begin(e.pointerId,e.clientX,e.clientY,e.target);
    if(gesture.swipe)e.target.setPointerCapture?.(e.pointerId);
  });
  screen.addEventListener('pointermove',e=>{if(e.pointerType!=='touch')move(e.pointerId,e.clientX,e.clientY);});
  screen.addEventListener('pointercancel',e=>{if(e.pointerType!=='touch'){clearHold();gesture=null;}});
  screen.addEventListener('pointerup',e=>{if(e.pointerType!=='touch'&&finish(e.pointerId,e.clientX,e.clientY))e.preventDefault();});
  screen.addEventListener('contextmenu',e=>{e.preventDefault();clearHold();gesture=null;if(view==='phone'&&!e.target.closest('.wallpaper-switch'))showHomeEditor(p);});
  root.replaceChildren(screen,...handsetContext(p));updateClock();
  refreshUnseen().catch(()=>{});
}
const chatBase=()=>'/api/phones/'+phone.id+'/conversations';
function chatAvatar(name,ref){
  const node=el('span','chat-avatar',name.slice(0,1).toUpperCase());
  if(ref){const img=el('img');img.src=refPath(ref,'thumbnail');img.alt='';node.replaceChildren(img);}
  return node;
}
function tactEmpty(kind,heading,description='',next=null){
  const panel=el('div','tact-empty');panel.append(icon(kind),el('strong','',heading));
  if(description)panel.append(el('p','muted',description));
  if(next)panel.append(action(mediaLabel('Начать переписку'),next,'velour-plain tact-empty-action'));
  return panel;
}
function paintConversationList(list,items){
  list.replaceChildren();
  list.chatItems=items;
  const archived=list.dataset.archived==='true';
  const query=(list.dataset.search||'').trim().toLocaleLowerCase('ru');
  const visible=items.filter(c=>Boolean(c.archived)===archived&&(!query||[c.title,c.originalTitle,c.last?.body,...c.participants.map(p=>p.name)].some(v=>String(v||'').toLocaleLowerCase('ru').includes(query)))).sort((a,b)=>Number(b.pinned)-Number(a.pinned));
  for(const c of visible){
    const button=action('',()=>showChat(c.id),'chat-row velour-plain');button.setAttribute('aria-label',c.title);
    const label=el('span','chat-row-body'),top=el('span','chat-row-top');
    top.append(el('strong','',(c.pinned?'⌖ ':'')+c.title),el('small','',c.last?c.last.story_at.slice(11):''));
    const sender=c.last?c.participants.find(x=>x.id===c.last.sender_id):null;
    label.append(top,el('span','chat-preview',c.last?(c.last.sender_id===phone.id?mediaLabel('Вы: '):c.kind==='group'?(sender?.name||'')+': ':'')+c.last.body:mediaLabel('Нет сообщений')));
    if(c.nonCanon)label.append(el('small','chat-scenario',mediaLabel('Вне канона · личный сценарий')));
    else if(c.restricted){const lock=el('span','chat-access-mark');lock.append(icon('lock'));lock.title=mediaLabel('Только автор');lock.setAttribute('aria-hidden','true');top.querySelector('strong').append(lock);}
    button.append(chatAvatar(c.title,c.avatar),label);setUnseenBadge(button,c.unseen,mediaLabel('Непрочитанных сообщений'));const description=[c.restricted?mediaLabel('Только автор'):'',c.nonCanon?mediaLabel('Вне канона · личный сценарий'):'',c.unseen?mediaLabel('Непрочитанных сообщений: ')+c.unseen:''].filter(Boolean).join(' · ');if(description)button.setAttribute('aria-description',description);list.append(button);
  }
  if(!visible.length)list.append(query?tactEmpty('search',mediaLabel('Ничего не найдено.')):
    archived?tactEmpty('archive',mediaLabel('Архив пуст.'),mediaLabel('Здесь будут храниться архивные переписки.')):
    tactEmpty('messenger',mediaLabel('Пока нет переписок.'),mediaLabel('Здесь будут появляться диалоги.'),list.startChat));
}
async function showConversations(){
  const epoch=setView('messenger'),phoneId=phone.id;const title=header(handsetLabel('Tact'),phone.name);title.classList.add('tact-title');root.replaceChildren(title);
  const result=await api(chatBase());if(epoch!==routeEpoch)return;
  const list=el('div','chat-list');list.dataset.archived='false';
  const tabs=el('div','chat-tabs velour-segments');tabs.setAttribute('role','group');tabs.setAttribute('aria-label',mediaLabel('Разделы Tact'));
  const search=el('input','tact-search');search.type='search';search.placeholder=mediaLabel('Поиск');search.setAttribute('aria-label',mediaLabel('Поиск в Tact'));search.maxLength=100;
  const searchShell=el('div','tact-search-wrap');searchShell.append(icon('search'),search);
  const directory=el('div','tact-directory');directory.hidden=true;
  const addressBook=action('',()=>showTextApp('contacts',{returnTo:()=>showConversations()}),'velour-plain tact-address-book');
  addressBook.setAttribute('aria-label',mediaLabel('Записная книжка'));addressBook.title=mediaLabel('Записная книжка');addressBook.append(icon('contacts'));title.append(addressBook);
  let section='chats',contacts=null,loading=false,openCreate=null;
  function paintDirectory(){
    if(!contacts)return;
    const q=search.value.trim().toLocaleLowerCase('ru');
    directory.replaceChildren();
    const matches=contacts.filter(p=>p.id!==phoneId&&p.name.toLocaleLowerCase('ru').includes(q));
    for(const p of matches){
      const chat=(list.chatItems||result.items).find(c=>c.kind==='direct'&&c.participants.some(x=>x.id===p.id));
      const row=el('div','tact-directory-row');
      const avatar=chatAvatar(p.name,p.avatar),name=el('strong','',p.name);
      if(chat||fullAuthor()){
        const b=action('',()=>chat?showChat(chat.id):openCreate?.(p.id),'velour-plain tact-contact-action');
        b.setAttribute('aria-label',(chat?mediaLabel('Открыть чат с '):mediaLabel('Написать: '))+p.name);
        b.append(avatar,name,icon('messenger'));row.append(b);
      }else row.append(avatar,name);
      directory.append(row);
    }
    if(!matches.length)directory.append(q?tactEmpty('search',mediaLabel('Ничего не найдено.')):tactEmpty('contacts',mediaLabel('Нет контактов.')));
  }
  async function loadDirectory(){
    if(contacts||loading)return;
    loading=true;directory.replaceChildren(el('p','muted',mediaLabel('Загрузка контактов…')));
    try{const data=await api('/api/phones');if(epoch!==routeEpoch)return;contacts=data.items;paintDirectory();}
    catch(error){if(epoch===routeEpoch){directory.replaceChildren(action(mediaLabel('Повторить'),loadDirectory));fail(error);}}finally{loading=false;}
  }
  const selectSection=value=>{
    section=value;list.hidden=value==='contacts';directory.hidden=value!=='contacts';
    for(const [key,button] of [['chats',active],['archive',archive],['contacts',contactsTab]])button.setAttribute('aria-pressed',String(value===key));
    if(value==='contacts'){void loadDirectory();paintDirectory();}
    else{list.dataset.archived=String(value==='archive');paintConversationList(list,list.chatItems||result.items);}
  };
  const active=action(mediaLabel('Чаты'),()=>selectSection('chats'),'velour-plain'),archive=action(mediaLabel('Архив'),()=>selectSection('archive'),'velour-plain'),contactsTab=action(mediaLabel('Контакты'),()=>selectSection('contacts'),'velour-plain');
  active.setAttribute('aria-pressed','true');archive.setAttribute('aria-pressed','false');contactsTab.setAttribute('aria-pressed','false');
  search.oninput=()=>{list.dataset.search=search.value;if(section==='contacts')paintDirectory();else paintConversationList(list,list.chatItems||result.items);};
  list.startChat=fullAuthor()?()=>selectSection('contacts'):null;
  tabs.append(active,archive,contactsTab);paintConversationList(list,result.items);
  const directoryChrome=el('div','tact-directory-chrome');directoryChrome.append(searchShell,tabs);root.append(directoryChrome,list,directory);
  if(personalMode&&role==='author'&&privateAICapable&&phone.kind==='self'){
    const ai=action(mediaLabel('Личные диалоги с ИИ'),()=>previewApp(openPrivateAI,'private-ai'),'velour-plain private-ai-entry');
    root.insertBefore(ai,directoryChrome);
  }else if(personalMode&&sharedAICapable&&phone.kind==='self'){
    root.insertBefore(action(aiLabel('Диалоги с ИИ'),()=>previewApp(openSharedAI,'private-ai'),'velour-plain private-ai-entry'),directoryChrome);
  }
  if(fullAuthor()){
    const panel=el('details','manage-panel tact-create');const summary=el('summary','',mediaLabel('Создание переписки'));panel.append(summary);
    const compose=action('',()=>{panel.open=!panel.open;if(panel.open)void loadParticipants();},'tact-new velour-plain');compose.setAttribute('aria-label',mediaLabel('Новый чат'));compose.setAttribute('aria-expanded','false');compose.append(icon('compose'));root.querySelector('.tact-title').append(compose);
    let selectedContact=null;
    const form=el('form','chat-create');
    const title=el('input');title.type='text';title.placeholder=mediaLabel('Название группы');title.maxLength=100;title.setAttribute('aria-label',mediaLabel('Название группы'));
    const field=el('fieldset','tact-participants');field.append(el('legend','',mediaLabel('Участники')));
    const participantSearch=el('input','tact-participant-search');participantSearch.type='search';participantSearch.placeholder=mediaLabel('Поиск участников');participantSearch.setAttribute('aria-label',mediaLabel('Поиск участников'));
    participantSearch.oninput=()=>{const q=participantSearch.value.trim().toLocaleLowerCase('ru');for(const row of field.querySelectorAll('.tact-participant'))row.hidden=!row.dataset.search.includes(q);};
    const updateGroup=()=>{const group=field.querySelectorAll('input[name=participant]:checked').length>1;title.hidden=!group;if(!group)title.value='';};
    title.hidden=true;
    const participantsStatus=el('p','muted',mediaLabel('Загрузка участников…'));participantsStatus.setAttribute('aria-live','polite');field.append(participantsStatus);
    let participantsReady=false,participantsLoading=false;
    const restricted=el('input');restricted.type='checkbox';restricted.checked=true;
    const privacy=el('label');privacy.append(restricted,document.createTextNode(mediaLabel('Закрытый чат · только автор')));
    const save=el('button','primary',mediaLabel('Создать чат'));save.type='submit';save.disabled=true;
    async function loadParticipants(){
      if(participantsReady||participantsLoading||!panel.open||epoch!==routeEpoch)return;
      participantsLoading=true;participantsStatus.textContent=mediaLabel('Загрузка участников…');
      try{
        const data=await api('/api/phones');
        if(epoch!==routeEpoch||!panel.isConnected)return;
        const available=data.items.filter(x=>x.id!==phoneId);
        participantsStatus.remove();
        for(const person of available){const label=el('label','tact-participant');label.dataset.search=person.name.toLocaleLowerCase('ru');const cb=el('input');cb.type='checkbox';cb.value=person.id;cb.name='participant';cb.setAttribute('aria-label',person.name);cb.onchange=updateGroup;label.append(chatAvatar(person.name,person.avatar),el('span','',person.name),cb);field.append(label);}
        participantSearch.oninput();
        if(!available.length)field.append(el('p','muted',mediaLabel('Сначала создайте ещё один телефон.')));
        save.disabled=!available.length;participantsReady=true;selectContact();
      }catch(error){
        if(epoch===routeEpoch&&panel.isConnected){
          participantsStatus.textContent=mediaLabel('Не удалось загрузить участников. Закройте и откройте форму ещё раз.');
          fail(error);
        }
      }finally{participantsLoading=false;}
    }
    function selectContact(){if(selectedContact===null||!participantsReady)return;for(const cb of field.querySelectorAll('input[name=participant]'))cb.checked=Number(cb.value)===selectedContact;selectedContact=null;updateGroup();}
    openCreate=async id=>{selectedContact=id;panel.open=true;await loadParticipants();selectContact();panel.scrollIntoView({block:'nearest'});};
    panel.addEventListener('toggle',()=>{compose.setAttribute('aria-expanded',String(panel.open));if(panel.open){void loadParticipants();participantSearch.focus({preventScroll:true});}else if(panel.isConnected&&!root.querySelector('.tact-guest-create[open]')){compose.focus({preventScroll:true});}});
    const composeHead=el('div','tact-compose-heading');composeHead.append(el('h2','',mediaLabel('Новая переписка')),action(mediaLabel('Отмена'),()=>{panel.open=false;},'velour-plain'));
    form.append(composeHead,participantSearch,title,field,privacy,save);
    form.onsubmit=async e=>{
      e.preventDefault();if(!participantsReady||save.disabled||epoch!==routeEpoch)return;const ids=[phone.id,...[...field.querySelectorAll('input:checked')].map(x=>Number(x.value))];
      if(ids.length<2){notice(mediaLabel('Выберите участников'));return;}
      const kind=ids.length>2?'group':'direct';
      if(kind==='group'&&!title.value.trim()){notice(mediaLabel('Укажите название группы'));return;}
      save.disabled=true;
      try{const c=await post(chatBase(),{participants:ids,kind,title:title.value,restricted:restricted.checked});if(epoch===routeEpoch){if(c.existing)notice(mediaLabel('Этот личный чат уже существует. Настройки доступа не изменены.'));await showChat(c.id);}}catch(error){fail(error);}finally{save.disabled=false;}
    };
    panel.append(form);root.insertBefore(panel,directoryChrome);
    if(personalMode){
      const guestPanel=el('details','manage-panel tact-guest-create');guestPanel.append(el('summary','',mediaLabel('Новый чат с персонажем вселенной')));
      const guestHeading=el('div','tact-compose-heading');
      const guestSearch=el('input','tact-participant-search');guestSearch.type='search';guestSearch.placeholder=mediaLabel('Поиск персонажей');guestSearch.setAttribute('aria-label',mediaLabel('Поиск персонажей вселенной'));
      const picker=el('fieldset','tact-participants');picker.append(el('legend','',mediaLabel('Персонаж вселенной')));
      const guestStatus=el('p','muted');guestStatus.setAttribute('role','status');
      let canonicalId=null;
      guestSearch.oninput=()=>{const q=guestSearch.value.trim().toLocaleLowerCase('ru');for(const row of picker.querySelectorAll('.tact-participant'))row.hidden=!row.dataset.search.includes(q);};
      const closeGuest=()=>{guestPanel.open=false;panel.open=true;};
      guestHeading.append(el('h2','',mediaLabel('Личный сценарий')),action(mediaLabel('Назад'),closeGuest,'velour-plain'));
      const guestEntry=action(mediaLabel('Новый чат с персонажем вселенной'),()=>{panel.open=false;guestPanel.open=true;},'velour-plain tact-guest-entry');
      form.prepend(guestEntry);
      let directoryReady=false,directoryLoading=false;
      const start=action(mediaLabel('Начать личный сценарий'),async()=>{
        if(canonicalId===null||start.disabled||epoch!==routeEpoch||!guestPanel.open)return;start.disabled=true;
        try{const c=await post('/api/phones/'+phoneId+'/canon-chat',{canonicalId});if(epoch===routeEpoch&&guestPanel.open)await showChat(c.id);}
        finally{start.disabled=canonicalId===null;}
      },'primary');
      start.disabled=true;
      guestPanel.addEventListener('toggle',async()=>{
        if(!guestPanel.open||directoryReady||directoryLoading||epoch!==routeEpoch)return;
        directoryLoading=true;guestStatus.textContent=mediaLabel('Загрузка персонажей…');
        try{
          const directory=await api('/api/personal/canon-directory');
          if(epoch!==routeEpoch||!guestPanel.isConnected)return;
          for(const person of directory.items){
            const row=el('label','tact-participant');row.dataset.search=person.name.toLocaleLowerCase('ru');
            const radio=el('input');radio.type='radio';radio.name='canonical-participant';radio.value=String(person.id);radio.setAttribute('aria-label',person.name);
            radio.onchange=()=>{canonicalId=Number(radio.value);start.disabled=false;};
            row.append(chatAvatar(person.name,null),el('span','',person.name),radio);picker.append(row);
          }
          directoryReady=true;guestStatus.textContent=directory.items.length?'':mediaLabel('Нет доступных персонажей');guestSearch.oninput();
        }catch(error){if(epoch===routeEpoch){guestStatus.textContent=mediaLabel('Не удалось загрузить список. Откройте сценарий повторно.');fail(error);}}finally{directoryLoading=false;}
      });
      guestPanel.append(guestHeading,el('p','muted',mediaLabel('Ручная переписка вне канона. Реплики добавляете вы.')),guestSearch,guestStatus,picker,start);
      guestPanel.addEventListener('toggle',()=>{if(guestPanel.open)guestSearch.focus({preventScroll:true});});
      guestPanel.returnToCompose=closeGuest;
      root.insertBefore(guestPanel,directoryChrome);
    }
  }
}
// #278. Shared AI uses the same Tact modal lifecycle and isolated server
// sessions. No manual-chat writes, optimistic replies or local persistence.
async function openSharedAI(){
  if(privateAIDialog||!personalMode||!sharedAICapable||phone?.kind!=='self'||view!=='messenger')return;
  const epoch=routeEpoch,principalRole=role,base='/api/personal/ai/shared';
  const l=(ru,en)=>interfaceLocale==='en'?en:ru;
  const dialog=el('dialog','studio-dialog private-ai-dialog'),top=el('header','studio-top'),title=el('h2','',aiLabel('Диалоги с ИИ'));
  title.id='shared-ai-heading';dialog.setAttribute('aria-labelledby',title.id);
  const titleBox=el('div','studio-title');titleBox.append(el('span','studio-kicker',aiLabel('МОЁ ПРОСТРАНСТВО · ИИ')),title,el('p','muted',aiLabel('Вне канона · только ваше пространство')));
  top.append(titleBox,action(aiLabel('Закрыть'),destroy,'velour-plain studio-close'));
  const content=el('section','studio-content private-ai-content'),feedback=el('p','studio-feedback'),prompt=el('div','studio-confirm'),footer=el('footer','studio-footer');
  feedback.setAttribute('role','status');prompt.hidden=true;
  const refresh=action(aiLabel('Обновить'),()=>{resetQuote();return run(load);},'velour-plain');
  const listButton=action(aiLabel('К списку'),()=>run(async()=>{currentId=null;session=null;draft='';resetQuote();await load();}),'velour-plain');
  footer.append(listButton,refresh);dialog.append(top,content,feedback,prompt,footer);
  let currentId=null,session=null,items=[],targets=[],draft='',quoted=null,controller=null,busy=false,blocked=false;
  // Ambiguous sends remain fenced in this modal until a terminal revision
  // is observed. A refresh of an unchanged revision is not proof of no spend.
  const unresolved=new Map();
  const live=()=>dialog.isConnected&&privateAIDialog?.node===dialog&&epoch===routeEpoch&&personalMode&&role===principalRole&&sharedAICapable&&!document.hidden&&!nativeInactive;
  const tell=text=>{if(live())feedback.textContent=text;};
  function resetQuote(){quoted=null;prompt.hidden=true;prompt.replaceChildren();}
  function destroy(){
    controller?.abort();controller=null;
    if(privateAIDialog?.node===dialog)privateAIDialog=null;
    currentId=session=null;items=[];targets=[];draft='';unresolved.clear();resetQuote();content.replaceChildren();
    if(dialog.open)dialog.close();dialog.remove();
  }
  const call=(resource,data)=>api(base+resource,{signal:controller?.signal,...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})},true);
  const path=()=>'/sessions/'+encodeURIComponent(currentId);
  async function checkCapability(){
    const me=await api('/api/me',{signal:controller?.signal});
    if(!live())throw Error(aiLabel('Диалог закрыт.'));
    if(me.role!==principalRole||me.sharedAISessions!==true||(me.sharedAITurns===true)!==sharedAITurnCapable){
      destroy();throw Error(aiLabel('Доступ изменился.'));
    }
  }
  async function load(){
    const [catalog,list]=await Promise.all([call('/catalog'),call('/sessions')]);
    if(!live())return;targets=catalog.items;items=list.items;
    if(currentId){
      const result=await call(path());if(!live())return;session=result.session;
      const fence=unresolved.get(currentId);
      if(fence!==undefined&&session.revision>=fence+2&&!session.pending)unresolved.delete(currentId);
    }else session=null;
    blocked=false;
  }
  function sync(){
    if(!live())return;
    for(const n of [...content.querySelectorAll('button,input,textarea,select'),...prompt.querySelectorAll('button,input')])n.disabled=busy||n.dataset.locked==='true';
    refresh.disabled=busy;listButton.disabled=busy;listButton.hidden=!currentId;
  }
  async function run(fn,kind='read'){
    if(!live()||busy)return;
    busy=true;controller=new AbortController();sync();tell(kind==='send'?aiLabel('Ожидаем ответ персонажа…'):aiLabel('Загрузка…'));
    let result=null,failed=false;
    try{await checkCapability();if(live())result=await fn();}
    catch(error){
      failed=true;if(!live())return;
      blocked=true;resetQuote();
      if(kind==='read'){session=null;items=[];targets=[];}
      tell(kind==='send'?l('Ответ не подтверждён. Расход мог сохраниться. Обновите историю; автоматического повтора не будет.','Reply not confirmed. A charge may remain. Refresh history; there will be no automatic retry.'):(error.message||aiLabel('Запрос не выполнен.')));
    }finally{
      busy=false;controller=null;if(live()){render();sync();if(!failed)tell(result||'');}
    }
  }
  const targetFor=s=>targets.find(t=>t.kind===s.kind&&t.phoneId===s.phoneId&&t.version===s.version&&(!s.profileId||t.profileId===s.profileId));
  const targetName=s=>targetFor(s)?.name||l('Недоступный персонаж','Unavailable character');
  const labelTarget=t=>t.name+' · '+(t.kind==='canonical'?l('Канон','Canon'):l('Личный','Personal'))+' · v'+t.version;
  const selection=t=>Object.fromEntries(['kind','phoneId','version','definitionSha256','profileId','policyRevision'].map(k=>[k,t[k]]));
  function lock(n,yes){n.dataset.locked=String(Boolean(yes));return n;}
  function render(){
    if(!live())return;
    content.replaceChildren();prompt.replaceChildren();prompt.hidden=true;
    if(blocked)content.append(el('p','muted',aiLabel('Обновите данные перед новым действием.')));
    if(!currentId){
      content.append(el('h3','',aiLabel('Переписки')));
      for(const item of items)content.append(action(targetName(item)+' · v'+item.version+' · '+item.turnCount+(item.pending?' · '+l('ожидает сверки','pending review'):''),()=>{
        resetQuote();draft='';currentId=item.sessionId;session=null;return run(load);
      },'chat-row velour-plain'));
      if(!items.length)content.append(el('p','muted',aiLabel('Пока нет диалогов с ИИ.')));
      if(targets.length){
        const chooser=el('select');chooser.setAttribute('aria-label',aiLabel('Персонаж'));
        for(const [i,t] of targets.entries()){const o=el('option','',labelTarget(t));o.value=String(i);chooser.append(o);}
        const label=el('label','studio-field');label.append(el('span','',aiLabel('Персонаж')),chooser);content.append(label);
        content.append(lock(action(aiLabel('Новый диалог с ИИ'),()=>run(async()=>{
          const t=targets[Number(chooser.value)];if(!t)return;
          const data=await call('/sessions',selection(t));if(!live())return;
          currentId=data.session.sessionId;session=data.session;draft='';await load();
        },'write'),'primary'),blocked));
      }else content.append(el('p','muted',l('Нет доступных персонажей. Доступ выдаётся в Studio.','No available characters. Access is granted in Studio.')));
      return;
    }
    if(!session)return;
    const target=targetFor(session),waiting=Boolean(session.pending)||unresolved.has(currentId);
    content.append(el('h3','',targetName(session)),el('p','muted',aiLabel('Версия личности ')+session.version+aiLabel(' · отдельная переписка с ИИ')));
    const history=el('div','private-ai-history');history.setAttribute('aria-label',aiLabel('История диалога с ИИ'));
    for(const t of session.turns)for(const [side,label,text] of [['outgoing',aiLabel('Вы'),t.user],['incoming',aiLabel('ИИ'),t.assistant]]){
      const line=el('div','chat-message '+side),bubble=el('div','chat-bubble');bubble.append(el('small','muted',label),el('div','chat-text',text));line.append(bubble);history.append(line);
    }
    if(!session.turns.length)history.append(el('p','muted',aiLabel('Начните разговор.')));
    content.append(history,el('p','muted',l('Контекст ограничен этим чатом и утверждённой личностью. Дополнительная память пока недоступна.','Context is limited to this chat and the approved character. Additional memory is not available yet.')));
    if(waiting)content.append(el('p','muted',l('Запрос ожидает завершения или сверки. Новая отправка заблокирована.','A request is awaiting completion or reconciliation. New sends are blocked.')));
    if(!sharedAITurnCapable||!target||target.mode!=='free')content.append(el('p','muted',l('Новые генерации сейчас недоступны. Историю можно прочитать или удалить.','New generations are unavailable. You can read or delete the history.')));
    else{
      const compose=el('div','private-ai-compose'),input=el('textarea');input.maxLength=8192;input.value=draft;
      input.setAttribute('aria-label',aiLabel('Сообщение для ИИ'));
      const label=el('label','studio-field');label.append(el('span','',aiLabel('Сообщение для ИИ')),input);compose.append(label);
      const valid=()=>draft.trim()&&draft.isWellFormed()&&!draft.includes('\0')&&new TextEncoder().encode(draft).length<=8192;
      const quote=action(l('Проверить стоимость','Review cost'),()=>run(async()=>{
        resetQuote();
        const body={expectedRevision:session.revision,requestId:crypto.randomUUID(),text:draft,policyRevision:target.policyRevision,definitionSha256:target.definitionSha256};
        const q=await call(path()+'/quote',body);if(!live())return;
        if(q.currency!=='VL'||q.mode!=='free'||q.priceVL!==0||!q.offer||!q.consent?.audience||!Number.isSafeInteger(q.offer.expiresAt))throw Error(l('Предложение недоступно.','Quote unavailable.'));
        quoted={body,q};
      },'quote'),'primary');
      const gate=()=>{lock(quote,blocked||waiting||!valid());sync();};
      input.oninput=()=>{draft=input.value;resetQuote();gate();};lock(input,blocked||waiting);compose.append(quote);content.append(compose);gate();
      if(quoted){
        const {body,q}=quoted;
        if(body.text!==draft||body.expectedRevision!==session.revision||body.policyRevision!==target.policyRevision||body.definitionSha256!==target.definitionSha256)resetQuote();
        else{
          prompt.hidden=false;
          const a=q.consent.audience,agree=el('input');agree.type='checkbox';
          const disclosure=l('Разрешаю передать ','I allow sending ')+a.provider+' · '+a.model+l(': текущую реплику, утверждённую личность (включая вошедшие в контекст лор, отношения и примеры) и ограниченную историю этого чата. Другие чаты и дополнительная память не передаются.',': this message, the approved character (including included lore, relationships and examples), and bounded history of this chat. Other chats and additional memory are not sent.');
          agree.setAttribute('aria-label',l('Согласие на передачу контекста','Consent to send context'));
          const consent=el('label','private-ai-consent');consent.append(agree,el('span','',disclosure));
          const send=action(aiLabel('Отправить'),()=>{
            if(!agree.checked||quoted?.body!==body||draft!==body.text||Date.now()/1000>=q.offer.expiresAt){resetQuote();tell(l('Предложение истекло или изменилось. Проверьте стоимость заново.','Quote expired or changed. Review the cost again.'));return;}
            return run(async()=>{
              resetQuote();draft='';unresolved.set(currentId,body.expectedRevision);
              const r=await call(path()+'/send',{...body,providerConsent:true,offer:q.offer,consent:q.consent});
              if(!live())return;
              if(r.status==='recovery_required'){await load();return l('Требуется сверка. Автоматического повтора не будет.','Reconciliation required. There will be no automatic retry.');}
              if(r.status!=='reconciled'||r.requestId!==body.requestId)throw Error('Unconfirmed result');
              await load();return r.dialogue==='completed'?'':l('Ответ не сохранён. Подтверждённый расход учтён.','Reply not saved. Verified charge accounted for.');
            },'send');
          },'primary');
          lock(send,true);agree.onchange=()=>{lock(send,!agree.checked||blocked||waiting);sync();};
          prompt.append(el('p','',l('Стоимость: ','Cost: ')+q.priceVL+' VL'),consent,send,action(aiLabel('Отмена'),resetQuote,'velour-plain'));
        }
      }
    }
    content.append(lock(action(aiLabel('Удалить диалог'),()=>{
      resetQuote();prompt.hidden=false;prompt.append(el('p','',l('Удалить переписку? Уже понесённые расходы не возвращаются.','Delete this chat? Charges already incurred are not refunded.')),
        action(aiLabel('Подтвердить'),()=>run(async()=>{await call(path()+'/delete',{expectedRevision:session.revision});if(!live())return;unresolved.delete(currentId);currentId=session=null;draft='';resetQuote();await load();},'write'),'primary'),
        action(aiLabel('Отмена'),()=>{resetQuote();},'velour-plain'));
    },'velour-plain'),blocked));
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();destroy();});
  privateAIDialog={node:dialog,close:destroy};root.append(dialog);dialog.showModal();await run(load);
}
// #208. Separate private AI view, never writes manual Tact messages.
async function openPrivateAI(){
  if(privateAIDialog||!personalMode||role!=='author'||!privateAICapable||phone?.kind!=='self'||view!=='messenger')return;
  const epoch=routeEpoch,base='/api/personal/ai/sessions';
  const dialog=el('dialog','studio-dialog private-ai-dialog'),top=el('header','studio-top'),title=el('h2','',aiLabel('Диалоги с ИИ'));
  title.id='private-ai-heading';dialog.setAttribute('aria-labelledby',title.id);
  const titleBox=el('div','studio-title');titleBox.append(el('span','studio-kicker',aiLabel('МОЁ ПРОСТРАНСТВО · ИИ')),title,el('p','muted',aiLabel('Вне канона · только ваше пространство')));
  const close=action(aiLabel('Закрыть'),destroy,'velour-plain studio-close');top.append(titleBox,close);
  const content=el('section','studio-content private-ai-content'),feedback=el('p','studio-feedback'),prompt=el('div','studio-confirm'),footer=el('footer','studio-footer');
  feedback.setAttribute('role','status');prompt.hidden=true;
  const refresh=action(aiLabel('Обновить'),()=>run(load,'read'),'velour-plain');
  const listButton=action(aiLabel('К списку'),()=>run(async()=>{currentId=null;session=null;memory=null;await load();},'read'),'velour-plain');
  footer.append(listButton,refresh);dialog.append(top,content,feedback,prompt,footer);
  let currentId=null,session=null,memory=null,items=[],targets=[],pilot=null,pending=false,blocked=false,controller=null;
  let grant=null,identities=[],identityPreview=null,identityReview=null,identityUnavailable=false,anonymousConfirmed=false;
  const live=()=>dialog.isConnected&&privateAIDialog?.node===dialog&&epoch===routeEpoch&&personalMode&&role==='author'&&privateAICapable&&!document.hidden&&!nativeInactive;
  const tell=t=>{if(live())feedback.textContent=t;};
  const resetPrompt=()=>{prompt.hidden=true;prompt.replaceChildren();};
  function destroy(){
    controller?.abort();controller=null;
    if(privateAIDialog?.node===dialog)privateAIDialog=null;
    currentId=session=memory=pilot=null;items=[];targets=[];clearIdentity();content.replaceChildren();resetPrompt();
    if(dialog.open)dialog.close();dialog.remove();
  }
  const call=(resource,data)=>api(base+resource,{signal:controller?.signal,...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})},true);
  const path=()=>'/'+encodeURIComponent(currentId);
  const identityCall=(resource,data)=>api('/api/personal/interlocutors'+resource,{signal:controller?.signal,...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})},true);
  const grantPath=()=>'/sessions/'+encodeURIComponent(currentId)+'/grant';
  const personPath=id=>'/'+encodeURIComponent(id);
  const relationPath=id=>personPath(id)+'/relationships/'+session.phoneId+'/'+session.version;
  function clearIdentity(){grant=null;identities=[];identityPreview=null;identityReview=null;identityUnavailable=false;anonymousConfirmed=false;}
  async function checkCapability(){
    const me=await api('/api/me',{signal:controller?.signal});
    if(!live())throw Error(aiLabel('Диалог закрыт.'));
    if(me.role!=='author'||me.privateAI!==true){
      privateAICapable=false;destroy();notice(aiLabel('Личные диалоги с ИИ недоступны.'));throw Error(aiLabel('Доступ недоступен.'));
    }
    if((me.interlocutors===true)!==interlocutorCapable){
      interlocutorCapable=me.interlocutors===true;destroy();notice(aiLabel('Настройки доступа изменились. Откройте диалог заново.'));throw Error(aiLabel('Доступ изменился.'));
    }
  }
  async function load(){
    await checkCapability();if(!live())return;
    if(currentId){
      const [data,m]=await Promise.all([call(path()),call(path()+'/memory')]);
      if(!live())return;session=data.session;memory=m.memory;pilot=data.pilot??null;
      await loadIdentity();
    }else{
      clearIdentity();
      const [data,p]=await Promise.all([call(''),api('/api/phones',{signal:controller.signal},true)]);
      if(!live())return;items=data.items;targets=p.items.filter(x=>x.kind==='character');pilot=data.pilot??null;
    }
    blocked=false;
  }
  function sync(){
    if(!live())return;
    for(const node of content.querySelectorAll('button,input,textarea,select'))node.disabled=pending||node.dataset.locked==='true';
    listButton.disabled=pending;listButton.hidden=!currentId;refresh.disabled=pending;
  }
  async function run(fn,kind='write'){
    if(!live()||pending)return;
    pending=true;resetPrompt();controller=new AbortController();sync();tell(kind==='send'?aiLabel('Ожидаем ответ персонажа…'):aiLabel('Загрузка…'));
    try{
      if(kind!=='read')await checkCapability();
      if(!live())return;
      await fn();
      if(live())tell('');
    }catch(error){
      if(!live())return;
      if(kind==='review'){identityReview=null;}
      else if(kind!=='read')blocked=true;
      else{session=null;memory=null;pilot=null;items=[];targets=[];clearIdentity();blocked=true;}
      tell(kind==='send'?aiLabel('Ответ не подтверждён. Расход мог сохраниться. Обновите историю; автоматического повтора не будет.'):(error.message||aiLabel('Запрос не выполнен.'))+(kind==='write'?aiLabel(' Обновите данные перед следующим действием.'):''));
    }finally{
      pending=false;controller=null;if(live()){render();sync();}
    }
  }
  function confirm(message,fn){
    resetPrompt();prompt.hidden=false;prompt.append(el('p','',message),action(aiLabel('Подтвердить'),()=>run(fn),'primary'),action(aiLabel('Отмена'),resetPrompt,'velour-plain'));
  }
  function locked(node,yes){if(yes)node.dataset.locked='true';return node;}
  function labeled(container,label,node){node.setAttribute('aria-label',label);const l=el('label','studio-field');l.append(el('span','',label),node);container.append(l);return node;}
  function select(container,label,choices){
    const s=el('select');for(const [v,t] of choices){const o=el('option','',t);o.value=String(v);s.append(o);}return labeled(container,label,s);
  }
  // The list and preview are for this authenticated owner's review only.
  // Never send the text as client input; the server loads the selected revision.
  async function loadIdentity(){
    clearIdentity();
    if(!interlocutorCapable||!currentId||!session)return;
    try{
      const data=await identityCall(grantPath());
      if(!live())return;grant=data.grant;
      if(grant&&(grant.sessionId!==currentId||grant.phoneId!==session.phoneId||grant.version!==session.version||
        !['current','stale','revoked'].includes(grant.status)||!Number.isSafeInteger(grant.revision)||grant.revision<1))throw Error(aiLabel('Несовпадение разрешения.'));
      const list=await identityCall('');
      if(!live())return;identities=list.items;
      if(grant?.status==='current'){
        const profile=identities.find(p=>p.personaId===grant.personaId);
        if(!profile||profile.revision!==grant.profileRevision){grant={...grant,status:'stale'};return;}
        const relationship=grant.relationshipFields.length?(await identityCall(relationPath(grant.personaId))).relationship:null;
        if(!live())return;
        if(grant.relationshipFields.length&&relationship?.revision!==grant.relationshipRevision){grant={...grant,status:'stale'};return;}
        identityPreview={profile,relationship};
      }
    }catch{if(live())identityUnavailable=true;}
  }
  async function reviewIdentity(id){
    const p=(await identityCall(personPath(id))).profile;
    const r=(await identityCall(relationPath(id))).relationship;
    if(!live())return;
    if(p.personaId!==id||r&&(r.personaId!==id||r.phoneId!==session.phoneId||r.version!==session.version))throw Error(aiLabel('Несовпадение анкеты.'));
    identityReview={profile:p,relationship:r,profileFields:new Set(),relationshipFields:new Set(),expectedRevision:grant?.revision??0};
  }
  function identityReady(){
    if(!interlocutorCapable)return true;
    if(identityUnavailable||identityReview||grant?.status==='stale')return false;
    return Boolean(grant?.status==='current'||grant?.status==='revoked'||session?.revision>0||anonymousConfirmed);
  }
  function identityValues(container,definition,descriptors,selected=null,editable=false){
    for(const [key,rawLabel] of descriptors){const label=aiLabel(rawLabel);
      const value=definition?.[key];
      if(!value||!editable&&!selected?.includes(key))continue;
      const item=el('div','identity-preview-row');
      if(editable){
        const cb=el('input');cb.type='checkbox';cb.checked=selected.has(key);
        cb.setAttribute('aria-label',aiLabel('Разрешить: ')+label);
        cb.onchange=()=>{if(cb.checked)selected.add(key);else selected.delete(key);};
        const l=el('label','identity-preview-choice');l.append(cb,el('span','',label));item.append(l);
      }else item.append(el('strong','',label));
      item.append(el('p','identity-preview-value',value));container.append(item);
    }
  }
  function identityPanel(){
    const panel=el('section','studio-version tact-identity');
    panel.setAttribute('aria-label',aiLabel('Личность собеседника'));panel.append(el('h3','',aiLabel('От чьего имени')));
    if(identityUnavailable){
      panel.append(el('p','muted',aiLabel('Не удалось проверить разрешение. Отправка недоступна до обновления.')));
      return panel;
    }
    if(identityReview){
      const review=identityReview,p=review.profile,r=review.relationship;
      panel.append(el('p','',p.definition.displayName),el('p','muted',aiLabel('Режим: ')+(p.definition.mode==='self'?aiLabel('от своего имени'):aiLabel('свой персонаж'))+aiLabel('. Режим передаётся вместе с выбранными полями.')));
      const profileGroup=el('div','identity-preview-group');profileGroup.append(el('h4','',aiLabel('Анкета')));
      identityValues(profileGroup,p.definition,interlocutorFields,review.profileFields,true);
      const relationshipGroup=el('div','identity-preview-group');relationshipGroup.append(el('h4','',aiLabel('Отношения с персонажем')));
      if(r)identityValues(relationshipGroup,r.definition,interlocutorRelationshipFields,review.relationshipFields,true);
      else relationshipGroup.append(el('p','muted',aiLabel('Анкета отношений ещё не заполнена. Её можно подготовить в настройках своего телефона.')));
      panel.append(profileGroup,relationshipGroup,el('p','muted',aiLabel('Ничего не выбрано по умолчанию. Выбранные сведения могут отправляться внешнему поставщику ИИ при каждой отдельно подтверждённой реплике.')));
      const apply=action(aiLabel('Разрешить выбранные сведения'),()=>{
        if(!review.profileFields.size&&!review.relationshipFields.size){tell(aiLabel('Выберите хотя бы одно поле или отмените настройку.'));return;}
        const payload={enabled:true,personaId:p.personaId,expectedRevision:review.expectedRevision,
          expectedProfileRevision:p.revision,expectedRelationshipRevision:review.relationshipFields.size?r.revision:0,
          profileFields:[...review.profileFields],relationshipFields:[...review.relationshipFields]};
        return run(async()=>{await identityCall(grantPath(),payload);if(live())await loadIdentity();});
      },'primary');
      panel.append(locked(apply,blocked||Boolean(session.pending)),action(aiLabel('Отменить выбор'),()=>{identityReview=null;render();},'velour-plain'));
      return panel;
    }
    if(grant){
      const label=identities.find(p=>p.personaId===grant.personaId)?.definition.displayName||aiLabel('Прежняя личность');
      panel.append(el('p','',label),el('p','muted',grant.status==='current'?aiLabel('Разрешение действует.'):grant.status==='stale'?aiLabel('Анкета или отношения изменились. Подтвердите заново либо отзовите разрешение.'):aiLabel('Разрешение отозвано. Новые поля анкеты не передаются.')));
      if(grant.status==='current'&&identityPreview){
        const preview=el('details','identity-preview-group');preview.append(el('summary','',aiLabel('Доступные персонажу сведения')));
        preview.append(el('p','muted',aiLabel('Режим: ')+(identityPreview.profile.definition.mode==='self'?aiLabel('от своего имени'):aiLabel('свой персонаж'))));
        identityValues(preview,identityPreview.profile.definition,interlocutorFields,grant.profileFields);
        if(identityPreview.relationship){
          preview.append(el('h4','',aiLabel('Отношения')));
          identityValues(preview,identityPreview.relationship.definition,interlocutorRelationshipFields,grant.relationshipFields);
        }
        panel.append(preview);
      }
      if(identities.some(p=>p.personaId===grant.personaId))
        panel.append(locked(action(aiLabel('Пересмотреть разрешение'),()=>run(()=>reviewIdentity(grant.personaId),'review'),'velour-plain'),blocked||Boolean(session.pending)));
      if(grant.enabled)panel.append(locked(action(aiLabel('Отозвать доступ к анкете'),()=>confirm(aiLabel('Отозвать передачу анкеты и отношений? Уже отправленные сведения и история переписки не удаляются.'),async()=>{
        await identityCall(grantPath(),{enabled:false,expectedRevision:grant.revision});if(live())await loadIdentity();
      }),'velour-plain'),blocked));
      panel.append(el('p','muted',aiLabel('Личность закреплена за этой перепиской. Для другой личности создайте новый диалог.')));
      return panel;
    }
    if(session.revision>0){
      panel.append(el('p','muted',aiLabel('Диалог начат без анкеты. Для выбора личности создайте новый диалог.')));return panel;
    }
    panel.append(el('p','muted',anonymousConfirmed?aiLabel('Выбрано общение без анкеты.'):aiLabel('Выберите личность или продолжите без анкеты. Это можно сделать до первой отправки.')));
    if(identities.length){
      const chooser=select(panel,aiLabel('Ваша личность'),[['',aiLabel('Выберите личность')],...identities.map(p=>[p.personaId,p.definition.displayName+' · '+(p.definition.mode==='self'?aiLabel('Я'):aiLabel('Персонаж'))])]);
      panel.append(locked(action(aiLabel('Просмотреть сведения'),()=>{
        if(!chooser.value){tell(aiLabel('Выберите личность.'));return;}
        return run(()=>reviewIdentity(chooser.value),'review');
      },'velour-plain'),blocked||Boolean(session.pending)));
    }else panel.append(el('p','muted',aiLabel('Пока нет анкет. Создайте их в Space → Настройки → Мои личности.')));
    if(!anonymousConfirmed)panel.append(locked(action(aiLabel('Продолжить без анкеты'),()=>{anonymousConfirmed=true;render();},'velour-plain'),blocked||Boolean(session.pending)));
    return panel;
  }
  function memoryPanel(){
    const panel=el('details','private-ai-memory');panel.append(el('summary','',aiLabel('Память персонажа')));
    if(!memory){panel.append(el('p','muted',aiLabel('Память недоступна.')));return panel;}
    panel.append(el('p','muted',memory.consent?aiLabel('Запоминание разрешено. Сохраняются только подтверждённые вами цитаты.'):aiLabel('Запоминание отключено. История диалога при этом сохраняется.')));
    const update=async(resource,data)=>{const r=await call(path()+'/memory/'+resource,{expectedRevision:memory.revision,...data});if(live())memory=r.memory;};
    const toggle=action(memory.consent?aiLabel('Отозвать согласие'):aiLabel('Разрешить запоминание'),()=>{
      if(memory.consent)confirm(aiLabel('Отозвать согласие и очистить все сохранённые воспоминания? История диалога останется.'),()=>update('consent',{consent:false}));
      else confirm(aiLabel('Разрешить сохранение выбранных цитат и их использование в будущем контексте модели?'),()=>update('consent',{consent:true}));
    },'velour-plain');panel.append(locked(toggle,blocked));
    for(const r of memory.records){
      const card=el('div','studio-version');card.append(el('p','',r.quote),el('small','muted',({fact:aiLabel('Факт'),event:aiLabel('Событие'),preference:aiLabel('Предпочтение'),relationship:aiLabel('Отношения')})[r.kind]||aiLabel('Воспоминание')),
        locked(action(aiLabel('Забыть'),()=>confirm(aiLabel('Удалить это воспоминание?'),()=>update('forget',{memoryId:r.id})),'velour-plain'),blocked));
      panel.append(card);
    }
    if(memory.records.length)panel.append(locked(action(aiLabel('Очистить память'),()=>confirm(aiLabel('Удалить все сохранённые воспоминания?'),()=>update('clear',{})),'velour-plain'),blocked));
    if(memory.consent&&session.turns.length){
      const group=el('div','studio-version');
      const source=select(group,aiLabel('Исходная реплика'),session.turns.map((t,i)=>[t.requestId,aiLabel('Реплика ')+(i+1)]));
      const kind=select(group,aiLabel('Тип воспоминания'),[['fact',aiLabel('Факт')],['preference',aiLabel('Предпочтение')],['event',aiLabel('Событие')],['relationship',aiLabel('Отношения')]]);
      const quote=labeled(group,aiLabel('Точная цитата из вашей реплики'),el('textarea'));quote.maxLength=1024;
      const pin=el('input');pin.type='checkbox';labeled(group,aiLabel('Закрепить'),pin);
      const sourceText=el('p','muted',session.turns[0].user);
      source.onchange=()=>{sourceText.textContent=session.turns.find(t=>t.requestId===source.value)?.user||'';quote.value='';};
      group.insertBefore(sourceText,group.children[1]);
      group.append(locked(action(aiLabel('Запомнить цитату'),()=>{
        const t=session.turns.find(t=>t.requestId===source.value);
        if(!quote.value.trim()||!t?.user.includes(quote.value)||new TextEncoder().encode(quote.value).length>1024){tell(aiLabel('Выберите точную цитату не более 1 КиБ.'));return;}
        const input={id:crypto.randomUUID(),kind:kind.value,quote:quote.value,sourceRequestId:source.value,pinned:pin.checked};
        return run(()=>update('confirm',{input}));
      },'primary'),blocked));panel.append(group);
    }
    return panel;
  }
  function render(){
    if(!live())return;resetPrompt();content.replaceChildren();
    if(blocked)content.append(el('p','muted',aiLabel('Обновите данные перед новым действием.')));
    if(!currentId){
      content.append(el('h3','',aiLabel('Переписки')));
      for(const item of items){
        const name=targets.find(p=>p.id===item.phoneId)?.name||aiLabel('Недоступный персонаж');
        content.append(action(name+aiLabel(' · версия ')+item.version+' · '+item.turnCount+aiLabel(' обменов')+(item.pending?aiLabel(' · ожидает сверки'):''),()=>run(async()=>{currentId=item.sessionId;session=null;memory=null;await load();},'read'),'chat-row velour-plain'));
      }
      if(!items.length)content.append(el('p','muted',aiLabel('Пока нет диалогов с ИИ.')));
      const eligible=pilot?targets.filter(p=>pilot.available===true&&p.id===pilot.phoneId):targets;
      if(eligible.length){
        const target=select(content,aiLabel('Персонаж'),eligible.map(p=>[p.id,p.name]));
        content.append(el('p','muted',aiLabel('Для начала нужна утверждённая личность в студии. Канонические гости не поддерживаются.')),locked(action(aiLabel('Новый диалог с ИИ'),()=>run(async()=>{
          const data=await call('',{phoneId:Number(target.value)});if(!live())return;
          currentId=data.session.sessionId;session=data.session;memory=null;await load();
        }),'primary'),blocked));
      }else content.append(el('p','muted',pilot?aiLabel('Утверждённая версия персонажа сейчас недоступна для пилота.'):aiLabel('Создайте личного персонажа и утвердите его личность в студии.')));
    }else if(session){
      const name=targets.find(p=>p.id===session.phoneId)?.name||aiLabel('Персонаж');
      content.append(el('h3','',name),el('p','muted',aiLabel('Версия личности ')+session.version+aiLabel(' · отдельная переписка с ИИ')));
      const history=el('div','private-ai-history');history.setAttribute('aria-label',aiLabel('История диалога с ИИ'));
      for(const t of session.turns)for(const [side,label,text] of [['outgoing',aiLabel('Вы'),t.user],['incoming',aiLabel('ИИ'),t.assistant]]){
        const line=el('div','chat-message '+side),bubble=el('div','chat-bubble');bubble.append(el('small','muted',label),el('div','chat-text',text));line.append(bubble);history.append(line);
      }
      if(!session.turns.length)history.append(el('p','muted',aiLabel('Начните разговор.')));
      content.append(history);
      const pilotBlocked=Boolean(pilot&&(pilot.available!==true||session.phoneId!==pilot.phoneId||session.version!==pilot.version));
      if(pilotBlocked)content.append(el('p','muted',aiLabel('Эта версия личности недоступна для новых генераций. Историю можно прочитать или удалить.')));
      if(interlocutorCapable)content.append(identityPanel());
      if(session.pending)content.append(el('p','muted',aiLabel('Запрос ещё не завершён или требует сверки. Новая отправка заблокирована.')));
      const compose=el('div','private-ai-compose'),input=labeled(compose,aiLabel('Сообщение для ИИ'),el('textarea'));input.maxLength=8192;
      const consent=el('input');consent.type='checkbox';consent.setAttribute('aria-label',aiLabel('Разрешаю отправить эту реплику и контекст внешнему поставщику ИИ'));const consentLabel=el('label','private-ai-consent');
      consentLabel.append(consent,el('span','', aiLabel('Разрешаю отправить эту реплику, утверждённую личность, историю, разрешённый лор, выбранные воспоминания и разрешённые сведения анкеты и отношений ')+(pilot?.provider==='WaveSpeed'?aiLabel('поставщику WaveSpeed (GPT).'):aiLabel('внешнему поставщику ИИ.'))));
      compose.append(consentLabel);
      const send=action(aiLabel('Отправить'),()=>{
        const text=input.value;
        if(!identityReady()){tell(aiLabel('Сначала подтвердите выбор личности и актуальные разрешения.'));return;}
        if(pilotBlocked||blocked||session.pending||!consent.checked||!text.trim()||new TextEncoder().encode(text).length>8192||text.includes('\u0000')){tell(aiLabel('Введите сообщение до 8 КиБ и подтвердите отправку контекста.'));return;}
        const data={requestId:crypto.randomUUID(),expectedRevision:session.revision,text,consent:true,...(interlocutorCapable?{expectedInterlocutorRevision:grant?.revision??0}:{})};
        consent.checked=false;input.value='';
        return run(async()=>{const result=await call(path()+'/send',data);if(live()){session=result.session;await loadIdentity();}},'send');
      },'primary');
      const gate=()=>{const disabled=blocked||pilotBlocked||Boolean(session.pending)||pending||!identityReady()||!consent.checked||!input.value.trim();send.disabled=disabled;send.dataset.locked=String(disabled);};
      input.oninput=consent.onchange=gate;gate();compose.append(send);content.append(compose,memoryPanel());
      content.append(locked(action(aiLabel('Удалить диалог'),()=>confirm(aiLabel('Удалить переписку и её память? Ранее понесённые расходы не возвращаются.'),async()=>{
        await call(path()+'/delete',{expectedRevision:session.revision});if(!live())return;
        currentId=session=memory=null;await load();
      }),'velour-plain'),blocked));
    }
    sync();
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();destroy();});
  privateAIDialog={node:dialog,close:destroy};root.append(dialog);dialog.showModal();await run(load,'read');
}
function closeMessageActions(menu,restoreFocus=false){
  menu.open=false;
  const bubble=menu.parentElement?.querySelector('.chat-bubble');
  bubble?.setAttribute('aria-expanded','false');
  if(restoreFocus)bubble?.focus({preventScroll:true});
}
function messageBubble(m,chat,onReply,onMutation){
  const own=m.sender_id===phone.id,person=chat.participants.find(x=>x.id===m.sender_id);
  const line=el('div','chat-message '+(own?'outgoing':'incoming'));line.dataset.messageId=m.id;if(m.unseen)line.dataset.unseen='';
  const bubble=el('div','chat-bubble');
  if(chat.kind==='group'&&!own)bubble.append(el('div','chat-sender',person?.name||''));
  if(m.reply){
    const reply=el('div','chat-reply-preview');
    reply.append(el('strong','',chat.participants.find(p=>p.id===m.reply.sender_id)?.name||''),el('span','',m.reply.body));bubble.append(reply);
  }
  bubble.append(el('div','chat-text',m.body));const meta=el('div','chat-meta');meta.append(el('small','chat-time',(m.edited_at?mediaLabel('изменено · '):'')+m.story_at.slice(11)));
  if(m.reactions?.length){
    const reactions=el('div','chat-reactions');
    for(const emoji of new Set(m.reactions.map(r=>r.reaction))){
      const people=m.reactions.filter(r=>r.reaction===emoji).map(r=>chat.participants.find(p=>p.id===r.phone_id)?.name||'');
      const badge=el('span','chat-reaction',emoji+' '+people.length);badge.title=people.join(', ');badge.setAttribute('aria-label',emoji+' '+people.join(', '));reactions.append(badge);
    }
    bubble.append(reactions);
  }
  if(author()&&onReply&&onMutation){
    const menu=el('details','chat-message-actions');menu.id='message-actions-'+m.id;
    const summary=el('summary','',mediaLabel('Закрыть'));summary.setAttribute('aria-label',mediaLabel('Закрыть действия сообщения'));menu.append(summary);
    bubble.title=mediaLabel('Действия с сообщением');bubble.tabIndex=0;bubble.setAttribute('role','button');bubble.setAttribute('aria-expanded','false');
    bubble.setAttribute('aria-controls',menu.id);bubble.setAttribute('aria-description',mediaLabel('Нажмите для действий с сообщением'));
    const tools=el('div','chat-message-tools');
    tools.append(action(mediaLabel('Ответить'),()=>{closeMessageActions(menu);onReply(m);}));
    const edit=el('textarea');edit.value=m.body;edit.maxLength=4000;edit.setAttribute('aria-label',mediaLabel('Новый текст сообщения'));
    const editPanel=el('details');editPanel.append(el('summary','',mediaLabel('Редактировать')),edit,action(mediaLabel('Сохранить текст'),()=>onMutation(m.id,'edit',{body:edit.value})));
    const reactionPanel=el('details');reactionPanel.append(el('summary','',mediaLabel('Реакция')));
    const actor=el('select');actor.setAttribute('aria-label',mediaLabel('Кто реагирует'));
    for(const p of chat.participants.filter(p=>fullAuthor()||p.id===phone.id)){const opt=el('option','',p.name);opt.value=p.id;actor.append(opt);}actor.value=phone.id;
    const emojis=el('div','chat-reaction-options');
    for(const value of ['❤️','👍','😂','🔥','😮','😢',null])emojis.append(action(value??mediaLabel('Убрать'),()=>onMutation(m.id,'reaction',{actorId:Number(actor.value),reaction:value})));
    reactionPanel.append(themedSelect(actor),emojis);if(fullAuthor()||own)tools.append(editPanel);tools.append(reactionPanel);
    if(fullAuthor()||own)tools.append(action(mediaLabel('Удалить сообщение'),()=>onMutation(m.id,'delete',null),'tact-danger velour-plain'));
    menu.append(tools);
    let timer=null,origin=null,moved=false;
    const cancel=()=>{clearTimeout(timer);timer=null;origin=null;};
    const open=()=>{
      if(!line.isConnected)return;
      for(const other of line.parentElement.querySelectorAll('.chat-message-actions[open]'))if(other!==menu)closeMessageActions(other);
      menu.open=true;bubble.setAttribute('aria-expanded','true');summary.focus({preventScroll:true});
    };
    menu.addEventListener('toggle',()=>bubble.setAttribute('aria-expanded',String(menu.open)));
    bubble.addEventListener('pointerdown',e=>{
      if(e.button!==0||!e.isPrimary)return;
      cancel();moved=false;origin=[e.clientX,e.clientY];timer=setTimeout(()=>{cancel();open();},550);
    });
    bubble.addEventListener('pointermove',e=>{if(origin&&Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>9){moved=true;cancel();}});
    bubble.addEventListener('pointerup',cancel);
    for(const event of ['pointercancel','pointerleave'])bubble.addEventListener(event,()=>{if(origin)moved=true;cancel();});
    bubble.addEventListener('click',()=>{if(!moved&&!window.getSelection()?.toString())open();});
    bubble.addEventListener('contextmenu',e=>{e.preventDefault();cancel();open();});
    bubble.addEventListener('keydown',e=>{
      if(['Enter',' ','ContextMenu'].includes(e.key)||(e.shiftKey&&e.key==='F10')){e.preventDefault();open();}
    });
    menu.addEventListener('keydown',e=>{if(e.key==='Escape'){closeMessageActions(menu,true);e.stopPropagation();}});
    summary.addEventListener('click',e=>{e.preventDefault();closeMessageActions(menu,true);});
    line.append(menu);
  }
  bubble.append(meta);line.prepend(bubble);return line;
}
async function showChat(id,{draft=null,day=null}={}){
  const epoch=setView('chat'),base=chatBase()+'/'+id;
  root.replaceChildren(el('p','muted',mediaLabel('Загрузка переписки…')));
  const [chat,data]=await Promise.all([api(base),api(base+'/messages'+(day?'?storyDate='+encodeURIComponent(day):''))]);if(epoch!==routeEpoch)return;
  const screen=el('section','messenger-screen'),heading=el('div','chat-heading');
  const label=el('div','tact-contact');label.append(el('strong','',chat.title),el('small','',chat.kind==='group'?chat.participants.length+mediaLabel(' участника'):phone.name));
  heading.append(chatAvatar(chat.title,chat.avatar),label);if(chat.nonCanon)label.append(el('small','muted',mediaLabel('Вне канона · ручной сценарий')));if(day)heading.append(el('small','muted',day));
  const history=el('div','chat-history');let items=data.items,next=data.next,replyTo=draft?.replyTo??null;
  let replyLabel=null,composeInput=null,composeSender=null,composeAt=null;
  const chooseReply=m=>{replyTo=m.id;if(replyLabel){replyLabel.hidden=false;replyLabel.querySelector('span').textContent=(chat.participants.find(p=>p.id===m.sender_id)?.name||'')+': '+m.body.slice(0,160);composeInput?.focus();}};
  let mutating=false;
  const mutateMessage=async(message,kind,payload)=>{
    if(mutating||epoch!==routeEpoch)return;mutating=true;
    try{
      if(kind==='delete'){
        if(!await confirmGalleryAction(mediaLabel('Удалить это сообщение у всех участников переписки? Восстановить его нельзя.'),{danger:true,label:mediaLabel('Удалить сообщение')})||epoch!==routeEpoch)return;
        await api(base+'/messages/'+message,{method:'DELETE'});
        if(replyTo===message)replyTo=null;
      }else await post(base+'/messages/'+message+'/'+kind,payload);
      if(epoch===routeEpoch)await showChat(id,{draft:{body:composeInput?.value??'',sender:composeSender?.value,at:composeAt?.value,replyTo}});
    }finally{mutating=false;}
  };
  if(author()&&!day){
    const settings=el('details','chat-organization');const settingsSummary=el('summary','',mediaLabel('Настроить чат'));settingsSummary.setAttribute('aria-label',mediaLabel('Настроить чат'));settings.append(settingsSummary);
    const menu=el('div','chat-organization-menu');
    const preferences={alias:chat.alias??null,pinned:Boolean(chat.pinned),archived:Boolean(chat.archived)};
    const renameLabel=pickerText('Переименовать переписку','Rename conversation');
    const rename=action('',()=>{
      settings.open=false;
      openHandsetPicker(settingsSummary,renameLabel,body=>{
        const alias=el('input');alias.value=preferences.alias??'';alias.maxLength=100;alias.placeholder=chat.originalTitle;alias.setAttribute('aria-label',mediaLabel('Имя чата на этом телефоне'));
        const form=el('form','chat-rename-form'),save=el('button','primary',pickerText('Сохранить имя','Save name'));save.type='submit';form.append(alias,save);body.append(form);
        form.onsubmit=async e=>{e.preventDefault();const ownDialog=handsetPicker?.dialog;save.disabled=true;try{if(await changePreferences({alias:alias.value.trim()||null})&&handsetPicker?.dialog===ownDialog){closeHandsetPicker();}}finally{save.disabled=false;}};
      });
    },'chat-organization-action velour-plain');
    rename.append(icon('notes'),el('span','',renameLabel));
    const pin=action('',()=>changePreferences({pinned:!preferences.pinned}),'chat-organization-action velour-plain');
    const archive=action('',()=>changePreferences({archived:!preferences.archived},{returnToList:true}),'chat-organization-action velour-plain');
    function paintPreferences(){
      const mark=el('span','chat-menu-glyph','⌖');mark.setAttribute('aria-hidden','true');pin.replaceChildren(mark,el('span','',preferences.pinned?pickerText('Открепить','Unpin'):mediaLabel('Закрепить')));
      archive.replaceChildren(icon('files'),el('span','',preferences.archived?pickerText('Вернуть из архива','Unarchive'):pickerText('Переместить в архив','Move to archive')));
      label.querySelector('strong').textContent=preferences.alias||chat.originalTitle;
    }
    async function changePreferences(patch,{returnToList=false}={}){
      if(mutating||epoch!==routeEpoch||nativeInactive||document.hidden)return false;
      mutating=true;for(const b of menu.querySelectorAll('button'))b.disabled=true;
      try{
        const next={...preferences,...patch};await post(base+'/preferences',next);
        if(epoch!==routeEpoch||nativeInactive||document.hidden)return false;
        Object.assign(preferences,next);paintPreferences();settings.open=false;
        if(returnToList)await showConversations();
        return true;
      }catch(error){fail(error);return false;}
      finally{mutating=false;for(const b of menu.querySelectorAll('button'))b.disabled=false;}
    }
    menu.append(rename,pin,archive);settings.append(menu);paintPreferences();
    if(fullAuthor())menu.append(action(mediaLabel('Удалить переписку'),async()=>{
      if(mutating||epoch!==routeEpoch)return;mutating=true;
      try{
        if(!await confirmGalleryAction(mediaLabel('Удалить переписку «')+chat.title+mediaLabel('» и все её сообщения у всех участников? Восстановить их нельзя.'),{danger:true,label:mediaLabel('Удалить переписку')})||epoch!==routeEpoch)return;
        await api(base,{method:'DELETE'});
        if(epoch===routeEpoch){await showConversations();if(view==='messenger'&&phone&&base.startsWith(chatBase()+'/'))notice(mediaLabel('Переписка удалена'));}
      }finally{mutating=false;}
    },'tact-danger velour-plain'));
    heading.append(settings);
  }
  // A read receipt is scoped to the viewer and current fictional phone. Only
  // messages substantially inside the visible scroll area are acknowledged.
  const pending=new Set();let frame=0;
  async function acknowledgeVisible(){
    frame=0;
    if(epoch!==routeEpoch||document.hidden||!history.isConnected)return;
    const rect=history.getBoundingClientRect();
    const top=Math.max(rect.top,0),bottom=Math.min(rect.bottom,window.innerHeight);
    if(bottom<=top)return;
    const byId=new Map(items.map(m=>[m.id,m]));
    const ids=[];
    for(const node of history.querySelectorAll('.chat-message[data-unseen]')){
      const m=byId.get(Number(node.dataset.messageId));if(!m?.unseen||pending.has(m.id))continue;
      const r=node.getBoundingClientRect(),visible=Math.min(r.bottom,bottom)-Math.max(r.top,top);
      if(r.height>0&&visible>=Math.min(r.height*.6,120))ids.push(m.id);
      if(ids.length===60)break;
    }
    if(!ids.length)return;
    for(const id of ids)pending.add(id);
    try{
      await post(base+'/viewed',{messageIds:ids});
      for(const id of ids){const m=byId.get(id);if(m)m.unseen=false;}
      for(const node of history.querySelectorAll('.chat-message[data-unseen]'))if(ids.includes(Number(node.dataset.messageId)))node.removeAttribute('data-unseen');
    }catch{/* Retry on next visible interaction, never pretend a failed receipt succeeded. */}
    finally{for(const id of ids)pending.delete(id);}
  }
  function scheduleRead(){if(!frame&&epoch===routeEpoch&&!document.hidden)frame=requestAnimationFrame(acknowledgeVisible);}
  history.addEventListener('scroll',scheduleRead,{passive:true});
  const visibility=()=>{if(epoch!==routeEpoch){document.removeEventListener('visibilitychange',visibility);window.removeEventListener('focus',visibility);return;}scheduleRead();};
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('focus',visibility);
  const dismissActions=e=>{
    const organization=heading.querySelector('.chat-organization[open]');
    if(organization&&!organization.contains(e.target)&&!document.querySelector('dialog[open]'))organization.open=false;
    // Another bubble opens its own panel on click/hold. Do not shift it
    // under the pointer by collapsing a previous panel on pointerdown.
    if(back.contains(e.target)||e.target.closest('.chat-bubble[role=button],dialog.handset-picker'))return;
    for(const menu of history.querySelectorAll('.chat-message-actions[open]'))
      if(!menu.parentElement.contains(e.target))closeMessageActions(menu);
  };
  document.addEventListener('pointerdown',dismissActions);
  chatReadCleanup=()=>{document.removeEventListener('visibilitychange',visibility);window.removeEventListener('focus',visibility);document.removeEventListener('pointerdown',dismissActions);if(frame)cancelAnimationFrame(frame);};
  function paint(){
    history.replaceChildren();
    if(next)history.append(action(mediaLabel('Ранее'),async()=>{
      const old=history.scrollHeight,scroll=history.scrollTop,cursor=next;
      const more=await api(base+'/messages?before='+cursor+(day?'&storyDate='+encodeURIComponent(day):''));
      if(epoch!==routeEpoch||next!==cursor)return;
      items=[...more.items,...items];next=more.next;paint();history.scrollTop=history.scrollHeight-old+scroll;scheduleRead();
    },'chat-earlier'));
    let previousDay='';
    for(const m of items){const date=m.story_at.slice(0,10);if(date!==previousDay){history.append(el('div','chat-day',date.split('-').reverse().join('.')));previousDay=date;}history.append(messageBubble(m,chat,day?null:chooseReply,day?null:mutateMessage));}
    if(!items.length)history.append(el('p','chat-empty',mediaLabel('Переписка пока пуста.')));
  }
  paint();screen.append(heading,history);
  if(author()&&!day){
    const form=el('form','chat-compose');const sender=el('select');sender.setAttribute('aria-label',mediaLabel('Отправитель'));
    for(const p of chat.participants.filter(p=>fullAuthor()||p.id===phone.id)){const option=el('option','',p.name+(p.canonGuest?mediaLabel(' · роль персонажа'):''));option.value=p.id;sender.append(option);}
    sender.value=phone.id;
    const at=el('input');at.type='datetime-local';at.required=true;at.setAttribute('aria-label',mediaLabel('Сюжетные дата и время'));
    if(items.length)at.value=items.at(-1).story_at;else if(chat.nonCanon){const now=new Date();at.value=localDay()+'T'+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');}
    const input=el('textarea');input.placeholder=mediaLabel('Сообщение…');input.setAttribute('aria-label',mediaLabel('Сообщение'));input.maxLength=4000;input.required=true;
    const send=el('button','primary tact-send');send.type='submit';send.setAttribute('aria-label',mediaLabel('Добавить'));send.title=mediaLabel('Добавить сообщение');const arrow=el('span','tact-send-arrow','↑');arrow.setAttribute('aria-hidden','true');send.append(arrow);
    composeInput=input;
    replyLabel=el('div','chat-compose-reply');replyLabel.hidden=true;
    const clearReply=action('×',()=>{replyTo=null;replyLabel.hidden=true;});clearReply.setAttribute('aria-label',mediaLabel('Отменить ответ'));
    replyLabel.append(el('span'),clearReply);
    composeSender=sender;composeAt=at;
    if(draft){
      input.value=draft.body;
      if(chat.participants.some(p=>String(p.id)===draft.sender))sender.value=draft.sender;
      if(draft.at)at.value=draft.at;
      const target=items.find(m=>m.id===replyTo);
      if(target){replyLabel.hidden=false;replyLabel.querySelector('span').textContent=(chat.participants.find(p=>p.id===target.sender_id)?.name||'')+': '+target.body.slice(0,160);}
      else if(replyTo!==null){replyLabel.hidden=false;replyLabel.querySelector('span').textContent=mediaLabel('Ответ на сообщение');}
    }
    const authorContext=el('details','tact-author-context'),contextSummary=el('summary','tact-context-summary');
    contextSummary.setAttribute('aria-label',mediaLabel('Параметры сообщения'));
    const contextLabel=el('span','tact-context-label');
    const contextValue=el('span','tact-context-value');
    contextSummary.append(contextLabel,contextValue);
    const context=el('div','tact-compose-context');
    context.append(sender.options.length===2?quickSender(sender):themedSelect(sender),themedDate(at));authorContext.append(contextSummary,context);
    function paintContext(){
      contextLabel.textContent=mediaLabel('От имени ')+(sender.selectedOptions[0]?.textContent||'');
      contextValue.textContent=at.value?at.value.slice(0,10).split('-').reverse().join('.')+' · '+at.value.slice(11):mediaLabel('Укажите дату');
      contextSummary.setAttribute('aria-description',contextLabel.textContent+' · '+contextValue.textContent);
    }
    sender.addEventListener('change',paintContext);at.addEventListener('input',paintContext);
    at.addEventListener('invalid',()=>{authorContext.open=true;});
    authorContext.open=!at.value;paintContext();
    form.append(authorContext,replyLabel,input,send);
    form.onsubmit=async e=>{
      e.preventDefault();if(send.disabled)return;send.disabled=true;
      try{await post(base+'/messages',{senderId:Number(sender.value),storyAt:at.value,body:input.value,replyTo});if(epoch===routeEpoch)await showChat(id);}catch(error){fail(error);send.disabled=false;}
    };
    screen.append(form);
  }
  root.replaceChildren(screen);history.scrollTop=history.scrollHeight;scheduleRead();
}
let homeEditorOrigin='phone';
// Single local control surface; selection never implies a server write by itself.
const pickerText=(ru,en)=>interfaceLocale==='en'?en:ru;
function closeHandsetPicker(){
  const current=handsetPicker;if(!current)return;
  handsetPicker=null;
  if(current.dialog.open)current.dialog.close();
  current.dialog.remove();current.cleanup?.();current.onClose?.();
  if(current.trigger.isConnected&&!document.hidden&&!nativeInactive)current.trigger.focus({preventScroll:true});
}
function bindDialogViewport(dialog){
  const viewport=window.visualViewport,controller=new AbortController(),signal=controller.signal;
  const fit=()=>{const top=Math.max(0,viewport?.offsetTop||0),height=viewport?.height||innerHeight;
    dialog.style.setProperty('--picker-visible-top',Math.round(top)+'px');
    dialog.style.setProperty('--picker-visible-bottom',Math.max(0,Math.round(innerHeight-top-height))+'px');};
  viewport?.addEventListener('resize',fit,{passive:true,signal});viewport?.addEventListener('scroll',fit,{passive:true,signal});window.addEventListener('resize',fit,{passive:true,signal});fit();
  return ()=>controller.abort();
}
function openHandsetPicker(trigger,label,build,{mount=document.body,onClose=null,className=''}={}){
  if(!trigger.isConnected||trigger.disabled||nativeInactive||document.hidden)return false;
  closeHandsetPicker();
  const dialog=el('dialog','handset-picker'+(className?' '+className:'')),heading=el('h2','',label),body=el('div','handset-picker-body');
  heading.id='handset-picker-heading';dialog.setAttribute('aria-labelledby',heading.id);
  const close=action('×',closeHandsetPicker,'handset-picker-close');close.setAttribute('aria-label',pickerText('Отмена','Cancel'));
  const top=el('header','handset-picker-header');top.append(heading,close);dialog.append(top,body);
  dialog.addEventListener('cancel',e=>{e.preventDefault();closeHandsetPicker();});
  dialog.addEventListener('close',()=>{if(handsetPicker?.dialog===dialog)closeHandsetPicker();});
  const cleanup=bindDialogViewport(dialog);
  mount.append(dialog);handsetPicker={dialog,trigger,onClose,cleanup};
  try{build(body);dialog.showModal();return true;}catch(error){closeHandsetPicker();throw error;}
}
function quickSender(select){
  const field=el('fieldset','tact-quick-sender'),label=select.getAttribute('aria-label');field.append(el('legend','',label));
  select.dataset.choiceLabel=label;select.removeAttribute('aria-label');select.hidden=true;select.tabIndex=-1;
  field.append(select);
  const radios=[];
  for(const option of select.options){
    const radio=el('input');radio.type='radio';radio.name='tact-quick-sender';radio.value=option.value;radio.checked=option.selected;
    const item=el('label','tact-sender-choice');item.append(radio,el('span','',option.textContent));field.append(item);radios.push(radio);
    radio.onchange=()=>{if(radio.checked){select.value=radio.value;select.dispatchEvent(new Event('change',{bubbles:true}));}};
  }
  select.addEventListener('change',()=>{for(const r of radios)r.checked=r.value===select.value;});
  return field;
}
function themedSelect(select,{preview=null}={}){
  const label=select.getAttribute('aria-label'),wrap=el('div','handset-choice'),trigger=action('',open,'handset-choice-trigger');
  trigger.setAttribute('aria-label',label);trigger.setAttribute('aria-haspopup','dialog');
  select.dataset.choiceLabel=label;select.removeAttribute('aria-label');select.hidden=true;select.tabIndex=-1;
  const sync=()=>{trigger.textContent=select.selectedOptions[0]?.textContent||'';trigger.disabled=select.disabled;trigger.dataset.value=select.value;};
  function open(){
    if(select.disabled)return;
    openHandsetPicker(trigger,label,body=>{
      for(const option of select.options){
        const b=action('',()=>{
          if(!select.isConnected||select.disabled||option.disabled||nativeInactive||document.hidden)return closeHandsetPicker();
          closeHandsetPicker();select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));sync();
        },'handset-picker-option');
        b.dataset.value=option.value;b.disabled=option.disabled;b.setAttribute('aria-pressed',String(option.selected));
        if(preview){const sample=preview(option.value);if(sample)b.append(sample);}
        b.append(el('span','',option.textContent),el('span','handset-choice-mark',option.selected?'✓':''));
        body.append(b);
      }
    });
  }
  select.addEventListener('change',sync);select.syncChoice=sync;
  // Disabled may change while a wallpaper is decoding or being saved.
  const observer=new MutationObserver(sync);observer.observe(select,{attributes:true,attributeFilter:['disabled']});
  wrap.append(select,trigger);sync();return wrap;
}
function themedDate(input){
  const label=input.getAttribute('aria-label'),withTime=input.type==='datetime-local',wrap=el('div','handset-choice');
  const trigger=action('',open,'handset-choice-trigger handset-date-trigger');trigger.setAttribute('aria-label',label);trigger.setAttribute('aria-haspopup','dialog');
  input.dataset.choiceLabel=label;input.removeAttribute('aria-label');input.hidden=true;input.tabIndex=-1;
  const sync=()=>{
    trigger.replaceChildren(el('span','',input.value?input.value.slice(0,10).split('-').reverse().join('.')+(withTime?' · '+input.value.slice(11):''):pickerText('Укажите дату','Choose date')),icon('calendar'));
    trigger.dataset.value=input.value;trigger.disabled=input.disabled;
  };
  function open(){
    openHandsetPicker(trigger,label,body=>{
      const original=input.value,now=new Date(),start=original.slice(0,10)||localDay();
      let year=Number(start.slice(0,4)),month=Number(start.slice(5,7)),chosen=original.slice(0,10)||'';
      const date=el('input');date.type='text';date.inputMode='text';date.placeholder='YYYY-MM-DD';date.value=chosen;date.maxLength=10;date.setAttribute('aria-label',pickerText('Дата (ГГГГ-ММ-ДД)','Date (YYYY-MM-DD)'));
      const time=el('input');time.type='text';time.inputMode='text';time.placeholder='HH:MM';time.maxLength=5;time.value=original.slice(11,16)||String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');time.setAttribute('aria-label',pickerText('Время (ЧЧ:ММ)','Time (HH:MM)'));
      const nav=el('div','handset-date-nav'),monthGrid=el('div','handset-month-grid'),grid=el('div','handset-date-grid'),yearInput=el('input');
      monthGrid.hidden=true;
      const title=action('',()=>{monthGrid.hidden=!monthGrid.hidden;title.setAttribute('aria-expanded',String(!monthGrid.hidden));},'velour-plain handset-month-trigger');
      title.setAttribute('aria-label',pickerText('Выбрать месяц','Choose month'));title.setAttribute('aria-expanded','false');
      for(let m=1;m<=12;m++){const name=new Intl.DateTimeFormat(dateLocale(),{month:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2024,m-1,1)));
        const button=action(name,()=>{month=m;monthGrid.hidden=true;title.setAttribute('aria-expanded','false');paint();title.focus({preventScroll:true});},'velour-plain');button.dataset.month=String(m);monthGrid.append(button);}

      yearInput.type='number';yearInput.min='1';yearInput.max='9999';yearInput.step='1';yearInput.value=String(year);yearInput.setAttribute('aria-label',pickerText('Год','Year'));
      const pad=(n,len=2)=>String(n).padStart(len,'0');
      const monthDate=()=>{const d=new Date(0);d.setUTCFullYear(year,month-1,1);d.setUTCHours(12,0,0,0);return d;};
      const prev=action('‹',()=>shift(-1),'velour-plain'),next=action('›',()=>shift(1),'velour-plain');
      prev.setAttribute('aria-label',pickerText('Предыдущий месяц','Previous month'));next.setAttribute('aria-label',pickerText('Следующий месяц','Next month'));
      function shift(delta){const d=monthDate();d.setUTCMonth(d.getUTCMonth()+delta);const y=d.getUTCFullYear();if(y<1||y>9999)return;year=y;month=d.getUTCMonth()+1;yearInput.value=String(year);paint();}
      function paint(){
        const first=monthDate(),last=new Date(first);last.setUTCMonth(month,0);
        title.textContent=new Intl.DateTimeFormat(dateLocale(),{month:'long',timeZone:'UTC'}).format(first);
        prev.disabled=year===1&&month===1;next.disabled=year===9999&&month===12;for(const b of monthGrid.children)b.setAttribute('aria-pressed',String(Number(b.dataset.month)===month));grid.replaceChildren();
        for(const day of (interfaceLocale==='en'?['Mo','Tu','We','Th','Fr','Sa','Su']:['Пн','Вт','Ср','Чт','Пт','Сб','Вс']))grid.append(el('span','handset-date-weekday',day));
        for(let i=0;i<(first.getUTCDay()+6)%7;i++)grid.append(el('span'));
        for(let i=1;i<=last.getUTCDate();i++){
          const value=pad(year,4)+'-'+pad(month)+'-'+pad(i);
          const day=action(String(i),()=>{chosen=date.value=value;for(const b of grid.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.value===value));},'handset-date-day');
          day.dataset.value=value;day.setAttribute('aria-label',value);day.setAttribute('aria-pressed',String(chosen===value));if(value===localDay())day.setAttribute('aria-current','date');
          day.disabled=Boolean((input.min&&value<input.min.slice(0,10))||(input.max&&value>input.max.slice(0,10)));grid.append(day);
        }
      }
      yearInput.onchange=()=>{const y=Number(yearInput.value);if(Number.isInteger(y)&&y>=1&&y<=9999){year=y;paint();}else yearInput.value=String(year);};
      date.oninput=()=>{chosen=date.value;for(const b of grid.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.value===chosen));};
      nav.append(prev,title,next);const manual=el('div','handset-date-manual');manual.append(date);if(withTime)manual.append(time);
      const error=el('p','handset-picker-error');error.setAttribute('role','alert');
      const apply=action(pickerText('Применить','Apply'),()=>{
        if(!input.isConnected||input.disabled)return closeHandsetPicker();
        const value=date.value.trim()+(withTime?'T'+time.value.trim():'');
        // Validate on a detached native input, without mutating the real draft.
        const check=document.createElement('input');check.type=input.type;check.min=input.min;check.max=input.max;check.step=input.step;check.required=true;check.value=value;
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date.value.trim())||(withTime&&!/^\d{2}:\d{2}$/.test(time.value.trim()))||!check.value||!check.validity.valid){error.textContent=pickerText('Укажите допустимую дату и время.','Enter a valid date and time.');return;}
        closeHandsetPicker();input.value=check.value;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));sync();
      },'primary');
      body.append(nav,yearInput,monthGrid,grid,manual,error,apply);
      if(!input.required)body.append(action(pickerText('Очистить дату','Clear date'),()=>{closeHandsetPicker();if(!input.isConnected||input.disabled)return;input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));sync();},'velour-plain'));
      paint();
    });
  }
  input.addEventListener('input',sync);input.addEventListener('change',sync);input.syncChoice=sync;const observer=new MutationObserver(sync);observer.observe(input,{attributes:true,attributeFilter:['disabled']});
  input.addEventListener('invalid',e=>{e.preventDefault();queueMicrotask(()=>{if(input.isConnected&&!handsetPicker){trigger.focus();open();}});});
  wrap.append(input,trigger);sync();return wrap;
}
// A miniature is display-only, uses the same keys and theme glyphs as the launcher.
function homeMiniature(p,{sample=false,config=sample?homeDefaults[themeOf(p)]:homeConfig(p)}={}){
  const theme=themeOf(p),display=sample?p:displayWallpapers(p),preview=el('span','home-miniature');
  preview.dataset.theme=theme;preview.dataset.columns=String(config.columns);
  preview.dataset.widgetPosition=config.widgetPosition;preview.dataset.material=config.material;
  const presentation=homePresentation(p,config,{sample,display});
  preview.dataset.placement=presentation.placement;preview.dataset.widgetSize=sample?'standard':document.body.dataset.widgetSize||'standard';
  preview.setAttribute('aria-hidden','true');
  if(!sample&&display.wallpaper){const art=el('span','home-mini-art');preview.append(art);loadWallpaper(art,display.wallpaper,display,'homeCrop');}
  const status=el('span','home-mini-status');const clock=el('span','home-mini-clock','09:41');if(!sample)clock.dataset.clock='';status.append(clock,el('span','','••• ▰'));preview.append(status);
  const widgets=el('span','home-mini-widgets'),grid=el('span','home-mini-grid'),dock=el('span','home-mini-dock');
  const tile=k=>{const cell=el('span','home-mini-tile');cell.dataset.app=k;const glyph=el('span','home-mini-glyph');glyph.append(launcherIcon(k,theme));cell.append(glyph,el('span','home-mini-label',appByKey(k)[1]));return cell;};
  for(const key of presentation.widgets){
    if(key==='photo'){
      const ref=sample?null:widgetPrefs(p).photo;
      if(!sample&&!(Number.isSafeInteger(ref?.id)&&ref.id>0&&Number.isSafeInteger(ref.album_id)&&ref.album_id>0))continue;
      const photo=el('span','home-mini-photo');photo.append(el('span','widget-placeholder'));if(!sample)fillWidget(photo,p);else photo.append(launcherIcon('gallery',theme));widgets.append(photo);
    }else{
      const date=el('span','home-mini-date');
      date.append(el('span','month-label'),el('strong','day-number'),el('span','weekday'));
      if(!sample)date.dataset.homeDate=theme;
      paintHomeDate(date,theme,sample?new Date(2026,11,29,12):calendarDate());widgets.append(date);
    }
  }
  for(const key of config.apps)grid.append(tile(key));for(const key of config.dock)dock.append(tile(key));
  if(presentation.paired){const pair=el('span','home-mini-pair',wallpaperMode(p)==='after'?'♡':'♥');preview.append(pair);}
  if(widgets.childElementCount&&config.widgetPosition!=='bottom')preview.append(widgets);
  if(grid.childElementCount)preview.append(grid);
  if(widgets.childElementCount&&config.widgetPosition==='bottom')preview.append(widgets);
  if(dock.childElementCount){dock.style.setProperty('--mini-dock-count',String(config.dock.length));preview.append(dock);}
  preview.append(el('span','home-mini-indicator'));return preview;
}
function showHomeEditor(p){
  if(view!=='home-editor')homeEditorOrigin=view;
  phone=p;setView('home-editor');root.replaceChildren(header(handsetLabel('Рабочий стол'),p.name));
  const config=homeConfig(p),allowed=inventory[themeOf(p)];
  const apply=patch=>{const y=archiveScroll().scrollTop;if(saveHome(p,patch)){showHomeEditor(p);archiveScroll().scrollTop=y;}};
  const overview=el('section','home-editor-overview'),copy=el('div','home-editor-copy');
  copy.append(el('h2','',pickerText('Предпросмотр','Preview')),el('p','muted',pickerText('Изменения видны сразу и сохраняются на этом устройстве.','Changes appear immediately and are saved on this device.')),el('p','muted',pickerText('Перетаскивайте приложения или используйте стрелки. Убранные приложения остаются в библиотеке.','Drag apps or use the arrows. Removed apps remain in the library.')));
  overview.append(homeMiniature(p),copy);root.append(overview);updateClock();
  const makeList=(key,title,max)=>{
    const card=el('section','appearance-card');card.append(el('h2','',title));
    const selected=config[key];
    selected.forEach((k,i)=>{
      const line=el('div','home-edit-row');line.dataset.homeGroup=key;line.dataset.homeIndex=String(i);
      const grip=el('button','home-drag-handle','⠿');grip.type='button';grip.setAttribute('aria-label',title+handsetLabel(' · перетащить ')+handsetLabel(apps[k]));grip.dataset.sound='none';
      let moving=false;const finish=()=>{moving=false;line.classList.remove('dragging');};
      grip.addEventListener('pointerdown',e=>{if(e.button!==0||!e.isPrimary)return;moving=true;grip.setPointerCapture?.(e.pointerId);line.classList.add('dragging');});
      grip.addEventListener('pointercancel',finish);
      grip.addEventListener('pointerup',e=>{if(!moving)return;finish();const row=document.elementFromPoint(e.clientX,e.clientY)?.closest('.home-edit-row');if(row?.dataset.homeGroup!==key)return;const j=Number(row.dataset.homeIndex);if(!Number.isInteger(j)||j<0||j>=selected.length||j===i)return;const next=[...selected];next.splice(j,0,next.splice(i,1)[0]);apply({[key]:next});});
      const identity=el('span','home-edit-identity');identity.append(launcherIcon(k),el('span','',handsetLabel(apps[k])));line.append(grip,identity);
      for(const delta of [-1,1]){
        const b=action(delta<0?'↑':'↓',()=>{const next=[...selected];[next[i],next[i+delta]]=[next[i+delta],next[i]];apply({[key]:next});});
        b.disabled=i+delta<0||i+delta>=selected.length;b.setAttribute('aria-label',title+' · '+handsetLabel(apps[k])+(delta<0?handsetLabel(' вверх'):handsetLabel(' вниз')));line.append(b);
      }
      const remove=action('−',()=>apply({[key]:selected.filter(v=>v!==k)}));remove.setAttribute('aria-label',title+handsetLabel(' · убрать ')+handsetLabel(apps[k]));line.append(remove);card.append(line);
    });
    const add=el('select');add.setAttribute('aria-label',title+handsetLabel(' · добавить'));const empty=el('option','',handsetLabel('Добавить приложение'));empty.value='';add.append(empty);
    const other=key==='apps'?'dock':'apps';
    for(const k of allowed.filter(k=>!selected.includes(k))){const o=el('option','',handsetLabel(apps[k])+(config[other].includes(k)?handsetLabel(' · переместить'):''));o.value=k;add.append(o);}
    add.disabled=selected.length>=max;add.onchange=()=>{const k=add.value;if(k&&selected.length<max&&allowed.includes(k)&&!selected.includes(k))apply({[key]:[...selected,k],[other]:config[other].filter(v=>v!==k)});};
    card.append(themedSelect(add));root.append(card);
  };
  makeList('apps',handsetLabel('Иконки рабочего стола'),12);makeList('dock',handsetLabel('Нижняя панель'),4);
  const card=el('section','appearance-card');card.append(el('h2','',handsetLabel('Виджеты и сетка')));
  const cols=el('select');cols.setAttribute('aria-label',handsetLabel('Количество колонок'));
  for(const n of [3,4]){const opt=el('option','',n+handsetLabel(' колонки'));opt.value=String(n);cols.append(opt);}
  cols.value=String(config.columns);cols.onchange=()=>apply({columns:Number(cols.value)});card.append(themedSelect(cols,{preview:value=>homeMiniature(p,{sample:true,config:{...config,columns:Number(value)}})}));
  const placement=el('select');placement.setAttribute('aria-label',handsetLabel('Расположение иконок'));
  for(const [v,label] of [['auto',handsetLabel('Автоматически · свободные обои')],['top',handsetLabel('Сверху · под виджетами')],['bottom',handsetLabel('Снизу · над нижней панелью')]]){const opt=el('option','',label);opt.value=v;placement.append(opt);}
  placement.value=config.placement;placement.onchange=()=>apply({placement:placement.value});const placementLabel=el('label','home-placement-label',handsetLabel('Расположение иконок'));placementLabel.append(themedSelect(placement,{preview:value=>homeMiniature(p,{sample:true,config:{...config,placement:value}})}));card.append(placementLabel);
  for(const [key,label,options] of [['widgetPosition',handsetLabel('Расположение виджетов'),[['left',handsetLabel('Слева сверху')],['center',handsetLabel('По центру сверху')],['right',handsetLabel('Справа сверху')],['bottom',handsetLabel('Над нижней панелью')]]],['material',handsetLabel('Прозрачность интерфейса'),[['light',handsetLabel('Лёгкая')],['glass',handsetLabel('Стекло')],['solid',handsetLabel('Плотная')]]]]){
    const control=el('select');control.setAttribute('aria-label',label);for(const [v,caption] of options){const opt=el('option','',caption);opt.value=v;control.append(opt);}control.value=config[key];control.onchange=()=>apply({[key]:control.value});const l=el('label','home-placement-label',label);l.append(themedSelect(control,{preview:value=>homeMiniature(p,{sample:true,config:{...config,[key]:value}})}));card.append(l);
  }
  for(const [key,label] of [['calendar',handsetLabel('Календарь')],['photo',handsetLabel('Фотография')]]){
    const cb=el('input');cb.type='checkbox';cb.checked=config.widgets.includes(key);
    const l=el('label');l.append(cb,document.createTextNode(label));cb.onchange=()=>apply({widgets:cb.checked?[...config.widgets,key]:config.widgets.filter(k=>k!==key)});card.append(l);
  }
  if(config.widgets.length===2)card.append(action(handsetLabel('Поменять виджеты местами'),()=>apply({widgets:[...config.widgets].reverse()})));
  const preview=el('div','photo-widget widget-edit-preview');preview.append(el('span','widget-placeholder',handsetLabel('Фото не выбрано')));fillWidget(preview,p);
  const pref=widgetPrefs(p);
  card.append(preview,action(handsetLabel('Выбрать фото для виджета'),()=>previewApp(showAlbums,'gallery')),action(handsetLabel('Убрать фото виджета'),()=>{if(saveWidget(p,{photo:null}))showHomeEditor(p);}));
  const fit=el('select');fit.setAttribute('aria-label',handsetLabel('Кадрирование фотовиджета'));
  for(const [v,label] of [['contain',handsetLabel('Целиком')],['cover',handsetLabel('Заполнить')]]){const o=el('option','',label);o.value=v;fit.append(o);}fit.value=pref.fit==='cover'?'cover':'contain';
  const positionControls=el('div','widget-position-controls'),ranges={};
  fit.onchange=()=>{if(saveWidget(p,{fit:fit.value}))showHomeEditor(p);};positionControls.append(themedSelect(fit));
  const coordinate=(axis)=>Number.isFinite(pref[axis])?Math.max(0,Math.min(100,pref[axis])):50;
  const zoom=el('input');zoom.type='range';zoom.min='1';zoom.max='3';zoom.step='.1';zoom.value=String(widgetZoom(pref.zoom));zoom.setAttribute('aria-label',pickerText('Масштаб фото','Photo zoom'));
  const zoomLabel=el('label','widget-zoom',pickerText('Масштаб фото','Photo zoom')),zoomValue=el('output','',Number(zoom.value).toFixed(1)+'×');
  zoomLabel.append(zoomValue,zoom);zoomLabel.hidden=fit.value!=='cover';positionControls.append(zoomLabel);
  function paintPosition(x,y){const z=fit.value==='cover'?Number(zoom.value):1;zoomValue.textContent=Number(zoom.value).toFixed(1)+'×';for(const img of [preview.querySelector('img'),overview.querySelector('.home-mini-photo img')])if(img)paintWidgetCrop(img,x,y,z);}
  zoom.oninput=()=>paintPosition(Number(ranges.x.value),Number(ranges.y.value));
  zoom.onchange=()=>{if(!saveWidget(p,{zoom:Number(zoom.value)})){zoom.value=String(widgetZoom(pref.zoom));zoom.oninput();}};
  for(const [axis,label] of [['x',handsetLabel('Горизонталь фото')],['y',handsetLabel('Вертикаль фото')]]){
    const r=el('input');r.type='range';r.min='0';r.max='100';r.value=String(coordinate(axis));r.setAttribute('aria-label',label);ranges[axis]=r;
    r.oninput=()=>paintPosition(Number(ranges.x.value),Number(ranges.y.value));
    r.onchange=()=>{if(!saveWidget(p,{[axis]:Number(r.value)})){r.value=String(coordinate(axis));r.oninput();}};const l=el('label','',label);l.append(r);positionControls.append(l);
  }
  positionControls.append(action(pickerText('Сбросить положение фото','Reset photo position'),()=>{if(saveWidget(p,{x:50,y:50,zoom:1})){ranges.x.value=ranges.y.value='50';zoom.value='1';paintPosition(50,50);}},'velour-plain'));
  const hasPhoto=Number.isSafeInteger(pref.photo?.id)&&pref.photo.id>0&&Number.isSafeInteger(pref.photo?.album_id)&&pref.photo.album_id>0;
  positionControls.hidden=!hasPhoto;card.append(positionControls);
  if(hasPhoto){
    const help=el('p','muted widget-position-help',pickerText('В режиме заполнения перемещайте фото пальцем или мышью. Точная настройка — ниже.','In Fill mode, drag the photo with a finger or mouse. Fine adjustment is below.'));
    card.insertBefore(help,positionControls);
    let drag=null;
    const clamp=n=>Math.max(0,Math.min(100,Math.round(n)));
    preview.addEventListener('pointerdown',e=>{const img=preview.querySelector('img');if(!img?.complete||!img.naturalWidth||fit.value!=='cover'||e.button!==0||!e.isPrimary)return;
      const r=preview.getBoundingClientRect(),scale=Math.max(r.width/img.naturalWidth,r.height/img.naturalHeight)*Number(zoom.value);
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,ox:Number(ranges.x.value),oy:Number(ranges.y.value),w:Math.max(1,img.naturalWidth*scale-r.width),h:Math.max(1,img.naturalHeight*scale-r.height)};
      preview.setPointerCapture(e.pointerId);e.preventDefault();
    });
    preview.addEventListener('pointermove',e=>{if(drag?.id!==e.pointerId)return;const x=clamp(drag.ox-(e.clientX-drag.x)*100/drag.w),y=clamp(drag.oy-(e.clientY-drag.y)*100/drag.h);ranges.x.value=String(x);ranges.y.value=String(y);paintPosition(x,y);});
    function end(e,commit){if(drag?.id!==e.pointerId)return;const d=drag;drag=null;if(!commit||!saveWidget(p,{x:Number(ranges.x.value),y:Number(ranges.y.value)})){ranges.x.value=String(d.ox);ranges.y.value=String(d.oy);paintPosition(d.ox,d.oy);}if(preview.hasPointerCapture(e.pointerId))preview.releasePointerCapture(e.pointerId);}
    preview.addEventListener('pointerup',e=>end(e,true));preview.addEventListener('pointercancel',e=>end(e,false));preview.addEventListener('lostpointercapture',e=>end(e,false));
    preview.dataset.widgetFit=fit.value;
  }
  const restore=action(handsetLabel('Восстановить стандартный рабочий стол'),()=>openHandsetPicker(restore,handsetLabel('Восстановить стандартный рабочий стол'),body=>{
    body.append(el('p','muted',pickerText('Сбросятся расположение приложений, сетка, виджеты и материал рабочего стола. Обои, фотографии и остальные настройки сохранятся.','The app layout, grid, widgets and home material will reset. Wallpapers, photos and other settings will stay.')));
    body.append(action(pickerText('Восстановить','Restore'),()=>{closeHandsetPicker();apply({...homeDefaults[themeOf(p)],placement:'auto'});},'primary'));
  }),'velour-plain');
  root.append(card,action(settingsLabel('Восстановить порядок'),()=>apply({apps:homeDefaults[themeOf(p)].apps.filter(k=>!config.dock.includes(k))}),'velour-plain'),restore,action(handsetLabel('Готово'),()=>showPhone(p),'primary'));
}
function whenDisclosed(node,load){
  const parents=[];for(let p=node.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')parents.push(p);
  const check=()=>{if(!node.isConnected||parents.some(p=>!p.open))return;for(const p of parents)p.removeEventListener('toggle',check);load();};
  for(const p of parents)p.addEventListener('toggle',check);check();
}

const interlocutorFields=[
  ['displayName','Имя или псевдоним',150,false],['pronouns','Местоимения',100,false],['ageLabel','Возраст (необязательно)',80,false],
  ['description','О себе',1500,true],['interests','Интересы и увлечения',1000,true],['communication','Стиль общения',1000,true],
  ['preferredAddress','Предпочтительные обращения',150,false],['boundaries','Личные границы',1500,true]
];
const interlocutorRelationshipFields=[
  ['initialSituation','Обстоятельства знакомства',1200,true],['relationship','Характер отношений',600,true],
  ['sharedHistory','Общая история',1600,true],['characterKnows','Что персонаж знает обо мне',1600,true],
  ['preferredAddress','Личные обращения',150,false],['boundaries','Границы в этих отношениях',1000,true]
];
async function openInterlocutorEditor(){
  if(interlocutorDialog||!personalMode||role!=='author'||!interlocutorCapable||phone?.kind!=='self'||view!=='settings')return;
  const epoch=routeEpoch,base='/api/personal/interlocutors';
  const dialog=el('dialog','studio-dialog interlocutor-dialog'),top=el('header','studio-top'),heading=el('h2','',aiLabel('Мои личности'));
  heading.id='interlocutor-heading';dialog.setAttribute('aria-labelledby',heading.id);
  const title=el('div','studio-title');title.append(el('span','studio-kicker',aiLabel('МОЁ ПРОСТРАНСТВО · ЛИЧНОСТЬ')),heading,el('p','muted',aiLabel('Личная анкета и отношения')));
  const close=action(aiLabel('Закрыть'),()=>requestClose(),'velour-plain studio-close');top.append(title,close);
  const content=el('section','studio-content interlocutor-content'),feedback=el('p','studio-feedback'),prompt=el('div','studio-confirm'),footer=el('footer','studio-footer');
  feedback.setAttribute('role','status');prompt.hidden=true;
  const backButton=action(aiLabel('К списку'),()=>confirmDiscard(()=>run(loadList)),'velour-plain');
  const reload=action(aiLabel('Обновить'),()=>confirmDiscard(()=>run(refreshCurrent)),'velour-plain');
  footer.append(backButton,reload);dialog.append(top,content,feedback,prompt,footer);
  let page='list',items=[],current=null,draft=null,relation=null,relationDraft=null,target=null,dirty=false,busy=false,blocked=false,controller=null;
  const live=()=>dialog.isConnected&&interlocutorDialog?.node===dialog&&epoch===routeEpoch&&personalMode&&role==='author'&&interlocutorCapable&&!document.hidden&&!nativeInactive;
  const say=text=>{if(live())feedback.textContent=text;};
  const resetPrompt=()=>{prompt.hidden=true;prompt.replaceChildren();};
  function destroy(){
    controller?.abort();controller=null;
    if(interlocutorDialog?.node===dialog)interlocutorDialog=null;
    current=draft=relation=relationDraft=target=null;items=[];content.replaceChildren();resetPrompt();
    if(dialog.open)dialog.close();dialog.remove();
  }
  function confirm(message,fn){resetPrompt();prompt.hidden=false;prompt.append(el('p','',message),action(aiLabel('Продолжить'),()=>{resetPrompt();return fn();},'primary'),action(aiLabel('Отмена'),resetPrompt,'velour-plain'));}
  function confirmDiscard(fn){if(dirty)confirm(aiLabel('Несохранённые изменения будут потеряны. Продолжить?'),fn);else return fn();}
  function requestClose(){if(busy){destroy();return;}return confirmDiscard(destroy);}
  const call=(resource,data)=>api(base+resource,{signal:controller?.signal,...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})},true);
  const profilePath=()=>'/'+encodeURIComponent(current.personaId);
  const relationPath=()=>profilePath()+'/relationships/'+target.id+'/'+target.version;
  async function checkCapability(){
    const me=await api('/api/me',{signal:controller?.signal});
    if(!live())throw Error(aiLabel('Редактор закрыт.'));
    if(me.role!=='author'||me.interlocutors!==true){interlocutorCapable=false;destroy();notice(aiLabel('Редактор личностей недоступен.'));throw Error(aiLabel('Доступ недоступен.'));}
  }
  async function loadList(){
    const result=await call('');if(!live())return;
    items=result.items;page='list';current=draft=relation=relationDraft=target=null;dirty=false;blocked=false;
  }
  async function loadProfile(id){
    const data=await call('/'+encodeURIComponent(id));if(!live())return;
    current=data.profile;draft={...current.definition};page='profile';dirty=false;blocked=false;relation=relationDraft=target=null;
  }
  async function loadRelationship(){
    const data=await call(relationPath());if(!live())return;
    relation=data.relationship;relationDraft={...(relation?.definition||{})};page='relationship';dirty=false;blocked=false;
  }
  async function refreshCurrent(){
    if(page==='profile'&&current)return loadProfile(current.personaId);
    if(page==='relationship'&&current&&target)return loadRelationship();
    return loadList();
  }
  function sync(){
    if(!live())return;
    for(const n of content.querySelectorAll('button,input,textarea,select'))n.disabled=busy||n.dataset.locked==='true';
    backButton.hidden=page==='list';backButton.disabled=busy;reload.disabled=busy;
  }
  async function run(fn,mutation=false){
    if(!live()||busy)return;
    busy=true;resetPrompt();controller=new AbortController();sync();say(aiLabel('Загрузка…'));
    try{await checkCapability();if(!live())return;await fn();if(live())say(mutation?aiLabel('Сохранено.'):'');}
    catch(error){if(!live())return;if(mutation)blocked=true;say((error.message||aiLabel('Запрос не выполнен.'))+(mutation?aiLabel(' Обновите данные перед повторным сохранением.'):''));}
    finally{busy=false;controller=null;if(live()){render();sync();}}
  }
  function select(label,choices,value){
    const s=el('select');s.setAttribute('aria-label',label);
    for(const [id,name] of choices){const o=el('option','',name);o.value=String(id);s.append(o);}
    if(value!==undefined)s.value=String(value);return s;
  }
  function labeled(label,node){node.setAttribute('aria-label',label);const l=el('label','studio-field');l.append(el('span','',label),node);return l;}
  function fields(definition,descriptors){
    const section=el('div','interlocutor-fields');
    for(const [key,rawLabel,limit,multi] of descriptors){const label=aiLabel(rawLabel);
      const input=el(multi?'textarea':'input');if(!multi)input.type='text';input.value=definition[key]||'';input.maxLength=limit;
      const hint=el('small','muted interlocutor-counter');
      const count=()=>{const n=new TextEncoder().encode(input.value).length;hint.textContent=n+' / '+limit+aiLabel(' байт');hint.classList.toggle('over-limit',n>limit);};
      input.oninput=()=>{definition[key]=input.value;dirty=true;count();};
      const l=labeled(label,input);l.append(hint);section.append(l);count();
    }return section;
  }
  function valid(definition,descriptors,max,required=false){
    const values=Object.fromEntries(descriptors.map(([key])=>[key,(definition[key]||'').trim()]));
    if(required&&!values.displayName){say(aiLabel('Укажите имя или псевдоним.'));return false;}
    if(descriptors.some(([key,,limit])=>new TextEncoder().encode(definition[key]||'').length>limit||String(definition[key]||'').includes('\u0000'))||new TextEncoder().encode(JSON.stringify(values)).length>max){
      say(aiLabel('Сократите текст: превышен допустимый объём анкеты.'));return false;
    }return true;
  }
  function locked(button,value){if(value)button.dataset.locked='true';return button;}
  function render(){
    if(!live())return;content.replaceChildren();
    if(blocked)content.append(el('p','muted',aiLabel('Данные могли измениться. Обновите перед сохранением.')));
    if(page==='list'){
      content.append(el('h3','',aiLabel('Личности')),el('p','muted',aiLabel('Выберите, от чьего имени будете общаться. Анкеты не отправляются ИИ автоматически.')));
      if(!items.length)content.append(el('p','muted',aiLabel('Пока нет личностей. Достаточно имени, остальные поля можно заполнить позже.')));
      for(const p of items){
        const button=action('',()=>run(()=>loadProfile(p.personaId)),'interlocutor-list-row velour-plain');
        const text=el('span','interlocutor-list-caption');text.append(el('strong','',p.definition.displayName),el('small','muted',p.definition.mode==='self'?aiLabel('От своего имени'):aiLabel('Вымышленный персонаж')));
        button.append(text,el('span','muted','›'));content.append(button);
      }
      content.append(action(aiLabel('Создать личность'),()=>{current=null;draft={mode:'self',displayName:''};page='profile';dirty=false;blocked=false;render();sync();},'primary'));
    }else if(page==='profile'&&draft){
      content.append(el('h3','',current?aiLabel('Редактировать личность'):aiLabel('Новая личность')));
      const mode=select(aiLabel('Режим личности'),[['self',aiLabel('От своего имени')],['fictional',aiLabel('Свой персонаж')]],draft.mode);
      if(current)mode.dataset.locked='true';mode.onchange=()=>{draft.mode=mode.value;dirty=true;};
      content.append(labeled(aiLabel('Режим личности'),mode),el('p','muted',aiLabel('Обязательно только имя. Возраст — описание для общения, не подтверждение возраста.')),fields(draft,interlocutorFields,6144));
      content.append(locked(action(aiLabel('Сохранить личность'),()=>{
        if(!valid(draft,interlocutorFields,6144,true))return;
        const definition={mode:draft.mode,...Object.fromEntries(interlocutorFields.map(([key])=>[key,draft[key]||'']))};
        return run(async()=>{const data=await call(current?profilePath():'',current?{definition,expectedRevision:current.revision}:{definition});if(!live())return;
          current=data.profile;draft={...current.definition};dirty=false;blocked=false;},true);
      },'primary'),blocked));
      if(current){
        content.append(action(aiLabel('Настроить отношения'),()=>confirmDiscard(()=>run(async()=>{
          const p=await api('/api/phones',{signal:controller.signal},true);if(!live())return;
          items=p.items.filter(x=>x.kind==='character');page='targets';dirty=false;blocked=false;
        })),'velour-plain'),locked(action(aiLabel('Удалить личность'),()=>confirm(aiLabel('Удалить анкету, её отношения и разрешения? История переписок и прежние резервные копии удаляются отдельно.'),()=>run(async()=>{
          await call(profilePath()+'/delete',{expectedRevision:current.revision});if(live())await loadList();
        },true)),'velour-plain'),blocked));
      }
    }else if(page==='targets'){
      content.append(el('h3','',aiLabel('Отношения')),el('p','muted',aiLabel('Отдельная история для каждого утверждённого личного персонажа.')));
      if(!items.length)content.append(el('p','muted',aiLabel('Нет личных персонажей.')));
      for(const p of items)content.append(action(p.name,()=>run(async()=>{
        const result=await api('/api/personal/phones/'+p.id+'/studio/draft',{signal:controller.signal},true);
        if(!result.draft?.approvedVersion)throw Error(aiLabel('Сначала утвердите личность персонажа в студии.'));
        target={id:p.id,name:p.name,version:result.draft.approvedVersion};await loadRelationship();
      }),'interlocutor-list-row velour-plain'));
      content.append(action(aiLabel('К анкете'),()=>run(()=>loadProfile(current.personaId)),'velour-plain'));
    }else if(page==='relationship'&&relationDraft&&target){
      content.append(el('h3','',target.name),el('p','muted',aiLabel('Отношения · версия ')+target.version+' · '+current.definition.displayName),fields(relationDraft,interlocutorRelationshipFields,4096));
      content.append(locked(action(aiLabel('Сохранить отношения'),()=>{
        if(!valid(relationDraft,interlocutorRelationshipFields,4096))return;
        const definition=Object.fromEntries(interlocutorRelationshipFields.map(([key])=>[key,relationDraft[key]||'']));
        return run(async()=>{const data=await call(relationPath(),{expectedRevision:relation?.revision??0,definition});if(!live())return;
          relation=data.relationship;relationDraft={...relation.definition};dirty=false;blocked=false;},true);
      },'primary'),blocked),action(aiLabel('К анкете'),()=>confirmDiscard(()=>run(()=>loadProfile(current.personaId))),'velour-plain'));
    }
    sync();
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();requestClose();});
  interlocutorDialog={node:dialog,close:destroy,requestClose};root.append(dialog);dialog.showModal();await run(loadList);
}

function wallpaperPairEditor(container,p){
  const id=p.id,epoch=routeEpoch,generation=appearanceGeneration,date=appearanceDate;
  const sameScope=()=>container.isConnected&&epoch===routeEpoch&&phone?.id===id&&!personalMode&&role==='author'&&!nativeInactive&&!document.hidden;
  const alive=()=>sameScope()&&generation===appearanceGeneration;
  const configured=Object.hasOwn(p,'wallpaperPairSettings')?p.wallpaperPairSettings:(p.wallpaperPair?{style:p.wallpaperPair.style,
    before:{lockscreen:p.wallpaperPair.before.lockscreen.id,wallpaper:p.wallpaperPair.before.wallpaper.id},
    after:{lockscreen:p.wallpaperPair.after.lockscreen.id,wallpaper:p.wallpaperPair.after.wallpaper.id}}:null);
  const draft=configured?JSON.parse(JSON.stringify(configured)):{style:'heart',before:{lockscreen:null,wallpaper:null},after:{lockscreen:null,wallpaper:null}};
  const refs=new Map();
  for(const mode of ['before','after'])for(const kind of ['lockscreen','wallpaper']){
    const ref=p.wallpaperPair?.[mode]?.[kind];if(ref?.album_id)refs.set(ref.id,ref);
  }
  for(const kind of ['lockscreen','wallpaper'])if(p[kind]?.album_id)refs.set(p[kind].id,p[kind]);
  const style=el('select');style.setAttribute('aria-label',settingsLabel('Вид сердечек'));
  for(const [value,label] of [['heart',settingsLabel('Обычные сердечки')],['broken',settingsLabel('Разбитое сердечко')]]){
    const option=el('option','',label);option.value=value;style.append(option);
  }
  style.value=draft.style;style.onchange=()=>{draft.style=style.value;};
  const slots=el('div','wallpaper-pair-slots'),picker=el('section','wallpaper-pair-picker');
  picker.hidden=true;
  const status=el('p','muted');status.setAttribute('role','status');
  let saving=false,picking=0;
  const valid=()=>['before','after'].every(mode=>['lockscreen','wallpaper'].every(kind=>Number.isSafeInteger(draft[mode][kind])))&&['lockscreen','wallpaper'].some(kind=>draft.before[kind]!==draft.after[kind]);
  const save=action(settingsLabel('Сохранить комплекты'),()=>persist(draft),'primary');
  const disable=action(settingsLabel('Отключить сердечки'),()=>persist(null),'velour-plain');
  const current=action(settingsLabel('Взять текущие обои для первого комплекта'),()=>{
    for(const kind of ['lockscreen','wallpaper'])if(p[kind]?.id)draft.before[kind]=p[kind].id;
    paint();
  },'velour-plain');
  current.disabled=!p.lockscreen||!p.wallpaper;
  const persist=async selection=>{
    if(saving||!alive()||(selection!==null&&!valid()))return;
    saving=true;paint();status.textContent=settingsLabel('Сохраняем…');
    try{
      const value=selection===null?null:JSON.parse(JSON.stringify(selection));
      const updated=await post('/api/phones/'+id+'/appearance',{kind:'wallpaperPair',selection:value,appearanceDate:date});
      // A successful appearance POST invalidates its own cache once. Any
      // additional invalidation or route/session change makes this result stale.
      if(!sameScope()||appearanceGeneration!==generation+1)return;
      appearanceWasHidden=false;wallpaperChoices.delete(id);reconcilePhoneAppearance(p,updated);phone=updated;
      notice(selection===null?settingsLabel('Сердечки отключены'):settingsLabel('Комплекты обоев сохранены'));showSettings({restoreReading:true});
    }finally{saving=false;if(alive()){paint();status.textContent='';}}
  };
  function closePicker(){picking++;picker.hidden=true;picker.replaceChildren();}
  async function pick(mode,kind){
    if(saving||!alive())return;
    const token=++picking;picker.hidden=false;
    const title=el('h3','',settingsLabel('Выберите фотографию'));
    const cancel=action(settingsLabel('Отмена'),closePicker,'velour-plain');
    const grid=el('div','wallpaper-pair-photo-grid'),more=action(settingsLabel('Ещё фотографии'),()=>load(!grid.childElementCount),'velour-plain');
    const message=el('p','muted',settingsLabel('Загружаем фотографии…'));
    picker.replaceChildren(title,cancel,message,grid,more);
    let next=null,loading=false;
    const active=()=>alive()&&token===picking&&!picker.hidden;
    async function load(first){
      if(loading||!active()||(!first&&!next))return;
      loading=true;more.disabled=true;
      try{
        const data=await api('/api/phones/'+id+'/gallery?mode=images'+(next?'&before='+encodeURIComponent(next):''));
        if(!active())return;
        for(const ref of data.items){
          if(!Number.isSafeInteger(ref.id)||!Number.isSafeInteger(ref.album_id)||!ref.mime?.startsWith('image/'))continue;
          refs.set(ref.id,ref);
          const b=action('',()=>{if(!active())return;draft[mode][kind]=ref.id;closePicker();paint();},'wallpaper-pair-photo');
          b.setAttribute('aria-label',settingsLabel('Выбрать фото ')+ref.id);
          b.append(galleryThumbnail(refPath(ref,'thumbnail'),'pair-picker:'+id+':'+ref.id,'',false));grid.append(b);
        }
        next=data.next;more.hidden=!next;more.textContent=settingsLabel('Ещё фотографии');message.textContent=grid.childElementCount?'':settingsLabel('Нет доступных фотографий');
      }catch(error){if(active()){message.textContent=settingsLabel('Не удалось загрузить фотографии');more.hidden=false;more.textContent=settingsLabel('Повторить');}throw error;}
      finally{loading=false;if(active())more.disabled=false;}
    }
    await load(true);
  }
  function paint(){
    slots.replaceChildren();
    for(const [mode,label] of [['before',settingsLabel('Первый комплект')],['after',settingsLabel('Второй комплект')]]){
      const group=el('section','wallpaper-pair-set');group.append(el('h3','',label));
      for(const [kind,name] of [['lockscreen',settingsLabel('Блокировка')],['wallpaper',settingsLabel('Домашний экран')]]){
        const photoId=draft[mode][kind],ref=refs.get(photoId);
        const b=action('',()=>pick(mode,kind),'wallpaper-pair-slot');b.disabled=saving;
        b.dataset.slot=mode+'-'+kind;b.setAttribute('aria-label',label+' · '+name);
        const visual=el('span','wallpaper-pair-preview');
        if(ref)visual.append(galleryThumbnail(refPath(ref,'thumbnail'),'pair-slot:'+id+':'+mode+':'+kind,'',true));
        else visual.append(icon('gallery'));
        b.append(visual,el('span','',name),el('small','muted',photoId?settingsLabel('Выбрано'):settingsLabel('Выбрать')));group.append(b);
      }
      slots.append(group);
    }
    save.disabled=saving||!valid();disable.disabled=saving;style.disabled=saving;
  }
  container.append(el('p','muted',settingsLabel('Выберите два комплекта из галереи. Сюжетная дата не изменится. Закрытые изображения остаются закрытыми.')),themedSelect(style),current,slots,picker,status,save,disable);
  paint();
}
function showSettings({restoreReading=false}={}){
  const reading=restoreReading&&view==='settings'?{
    open:new Set([...root.querySelectorAll('details[open] > summary')].map(e=>e.querySelector('.settings-row-caption strong')?.textContent||e.textContent)),
    y:archiveScroll().scrollTop
  }:null;
  setView('settings');root.replaceChildren(header(settingsLabel('Настройки'),phone.name+(appearanceDate?' · '+appearanceDate:settingsLabel(' · Без даты'))));
  if(personalMode){
    const panel=el('details','appearance-card');panel.append(el('summary','',settingsLabel('Имя телефона')));
    const form=el('form'),input=el('input');input.value=phone.name;input.maxLength=100;input.required=true;input.setAttribute('aria-label',settingsLabel('Новое имя телефона'));
    const save=el('button','primary',settingsLabel('Сохранить имя'));save.type='submit';form.append(input,save);
    form.onsubmit=async e=>{e.preventDefault();const epoch=routeEpoch,id=phone.id;save.disabled=true;try{await post('/api/phones/'+id+'/name',{name:input.value});const fresh=await api('/api/phones/'+id+'/appearance'+appearanceQuery());if(epoch===routeEpoch){phone=fresh;showSettings();}}catch(error){fail(error);}finally{save.disabled=false;}};
    panel.append(form);root.append(panel);
  }
  const section=el('div','appearance-settings');
  if(personalMode&&role==='author'&&interlocutorCapable&&phone.kind==='self'){
    const card=el('section','appearance-card interlocutor-settings');card.append(el('h2','',settingsLabel('Личное пространство')),el('p','muted',settingsLabel('Анкеты для общения и отдельные отношения с персонажами.')),action(settingsLabel('Мои личности'),()=>previewApp(openInterlocutorEditor,'identities'),'velour-plain interlocutor-entry'));section.append(card);
  }
  const themeCard=el('section','appearance-card settings-theme-card');
  themeCard.append(el('h2','',settingsLabel('Оформление')));
  const themeNames={graphite:settingsLabel('Титан'),velvet:settingsLabel('Аметист'),champagne:settingsLabel('Кашемир'),gunmetal:settingsLabel('Олива'),walnut:settingsLabel('Орех')};
  const themeGrid=(kind,selected)=>{
    const grid=el('div','settings-theme-grid');
    for(const [theme,profile] of Object.entries(profiles)){
      const b=action('',async()=>{
        const epoch=routeEpoch,id=phone.id;
        for(const node of grid.querySelectorAll('button'))node.disabled=true;
        try{const updated=await post('/api/phones/'+id+'/appearance',{kind,theme,appearanceDate});if(epoch===routeEpoch&&phone?.id===id&&!nativeInactive&&!document.hidden){appearanceWasHidden=false;phone=updated;showSettings({restoreReading:true});}}
        finally{for(const node of grid.querySelectorAll('button'))node.disabled=false;}
      },'theme-option velour-plain');b.dataset.theme=theme;b.setAttribute('aria-label',kind==='baseTheme'?settingsLabel('Базовая: ')+settingsLabel(profile.label):settingsLabel(profile.label));b.setAttribute('aria-pressed',String(selected===theme));
      const preview=homeMiniature({theme},{sample:true});preview.classList.add('theme-miniature');
      b.append(preview,el('span','theme-option-name',themeNames[theme]));grid.append(b);
    }
    return grid;
  };
  if(author())themeCard.append(themeGrid('theme',phone.theme));else themeCard.append(el('p','muted',settingsLabel((profiles[phone.theme]||profiles.graphite).label)));
  section.append(themeCard);
  const settingsGroup=(name,glyph,subtitle)=>{
    const panel=el('details','settings-group'),summary=el('summary','settings-row');
    const mark=el('span','settings-glyph');mark.append(icon(glyph));const caption=el('span','settings-row-caption');caption.append(el('strong','',name));if(subtitle)caption.append(el('small','muted',subtitle));
    summary.append(mark,caption,el('span','settings-chevron','›'));panel.append(summary);
    const content=el('div','settings-group-content');panel.append(content);section.append(panel);
    summary.setAttribute('aria-label',name);
    panel.addEventListener('toggle',()=>{if(panel.open){for(const other of section.querySelectorAll(':scope > details.settings-group[open]'))if(other!==panel)other.open=false;}});
    return content;
  };
  const baseCard=settingsGroup(settingsLabel('Постоянная тема'),'settings',settingsLabel(profiles[phone.baseTheme]?.label||'Не задана'));
  baseCard.append(el('p','muted',settingsLabel('Используется на сюжетных датах, если отдельная версия темы ещё не задана. Обои не меняются.')));
  if(author())baseCard.append(themeGrid('baseTheme',phone.baseTheme));
  const versions=settingsGroup(settingsLabel('Версии оформления'),'calendar',appearanceDate||settingsLabel('Без сюжетной даты'));
  const selection=el('div','appearance-date-picker');
  const label=el('label','',settingsLabel('Дата оформления в истории'));
  const input=el('input');input.type='date';input.value=appearanceDate||'';input.setAttribute('aria-label',settingsLabel('Дата оформления в истории'));label.append(themedDate(input));
  let dateSelection=0;
  const selectDate=async date=>{
    const currentPhone=phone.id,epoch=routeEpoch,selection=++dateSelection,generation=appearanceGeneration;
    const updated=await api('/api/phones/'+currentPhone+'/appearance'+(date?'?appearanceDate='+encodeURIComponent(date):''));
    if(epoch!==routeEpoch||phone?.id!==currentPhone||selection!==dateSelection||generation!==appearanceGeneration||nativeInactive||document.hidden)return;
    appearanceWasHidden=false;clearAppearanceCache();wallpaperChoices.clear();appearanceDate=date;phone=updated;showSettings({restoreReading:true});
  };
  selection.append(label,action(settingsLabel('Выбрать дату'),()=>input.value?selectDate(input.value):undefined),action(settingsLabel('Без даты'),()=>selectDate(null)),el('p','muted',settingsLabel('Дата меняет оформление, но не ограничивает галерею и переписки.')));
  versions.append(selection);
  if(!personalMode&&role==='author'){
    const pairs=settingsGroup(settingsLabel('Парные обои'),'heart',phone.wallpaperPair?settingsLabel('Настроены'):settingsLabel('Два комплекта'));
    if(phone.wallpaperPairSettingsAvailable===false)pairs.append(el('p','muted',settingsLabel('Настройка временно недоступна. Сохранённые обои не изменены.')));
    else wallpaperPairEditor(pairs,phone);
  }
  const local=settingsGroup(settingsLabel('Звуки'),'music',settingsLabel('Громкость и эффекты'));
  const prefs=displayPrefs(phone.id),id=phone.id;
  const sound=el('input');sound.type='checkbox';sound.checked=prefs.sound!==false;
  const soundLabel=el('label','settings-sound-toggle');soundLabel.append(sound,document.createTextNode(settingsLabel('Все звуки телефона')));
  sound.onchange=()=>{if(!saveDisplayPrefs(id,{sound:sound.checked}))sound.checked=!sound.checked;if(!sound.checked)stopPreviewCue();local.dataset.soundEnabled=String(sound.checked);};local.dataset.soundEnabled=String(sound.checked);
  local.append(soundLabel,el('p','muted',settingsLabel('Этот переключатель отключает все звуки телефона.')));
  const interaction=el('input');interaction.type='checkbox';interaction.checked=prefs.interactionSound!==false;
  const interactionLabel=el('label','settings-sound-toggle');interactionLabel.append(interaction,document.createTextNode(settingsLabel('Звуки касаний и переходов')));
  interaction.onchange=()=>{if(!saveDisplayPrefs(id,{interactionSound:interaction.checked}))interaction.checked=!interaction.checked;};
  interaction.dataset.sound='none';sound.dataset.sound='none';
  const volume=el('input');volume.type='range';volume.min='0';volume.max='100';volume.step='5';volume.value=String(Number.isFinite(prefs.volume)?Math.round(prefs.volume*100):75);volume.setAttribute('aria-label',settingsLabel('Громкость звуков'));
  const volumeLabel=el('label','settings-volume',settingsLabel('Громкость звуков')),volumeValue=el('output','settings-volume-value',volume.value+'%');volumeLabel.append(volumeValue,volume);volume.oninput=()=>{volumeValue.textContent=volume.value+'%';};volume.onchange=()=>{if(!saveDisplayPrefs(id,{volume:Number(volume.value)/100})){volume.value=String(Math.round((displayPrefs(id).volume??.75)*100));volume.oninput();}};
  local.append(interactionLabel,volumeLabel);
  const soundPreviews=el('div','settings-sound-previews');local.append(soundPreviews);
  for(const [kind,label] of [['lock',settingsLabel('Послушать блокировку')],['unlock',settingsLabel('Послушать разблокировку')],['tap',settingsLabel('Послушать касание')],['open',settingsLabel('Послушать переход')],['back',settingsLabel('Послушать возврат')]]){
    const b=action('',()=>playCue(phone,kind,{preview:true}),'velour-plain sound-preview-row');b.dataset.sound='none';b.setAttribute('aria-label',label);const mark=el('span','sound-preview-play','▷');mark.setAttribute('aria-hidden','true');b.append(el('span','',label),mark);soundPreviews.append(b);
  }
  const display=settingsGroup(settingsLabel('Часы и виджеты'),'calendar',settingsLabel('Настройки этого устройства'));
  // Native radios keep keyboard/assistive technology semantics without an OS popup.
  const visualChoice=(label,choices,selected,kind,save)=>{
    const field=el('fieldset','settings-visual-choice settings-choice-'+kind);
    field.append(el('legend','',label));
    for(const [value,caption] of choices){
      const option=el('label','settings-choice-option');
      const radio=el('input');radio.type='radio';radio.name='display-'+kind;radio.value=value;radio.checked=value===selected;
      const preview=el('span','settings-choice-preview');preview.setAttribute('aria-hidden','true');
      if(kind==='clock'){preview.dataset.clock=value||themeOf(phone);preview.textContent='09:41';}
      else{preview.dataset.size=value;preview.append(el('span','settings-size-sample','29'));}
      option.append(radio,preview,el('span','settings-choice-caption',caption));field.append(option);
      radio.onchange=()=>{if(!radio.checked)return;if(save(value)){selected=value;applyDisplay(phone);}else for(const r of field.querySelectorAll('input'))r.checked=r.value===selected;};
    }
    return field;
  };
  display.append(visualChoice(settingsLabel('Стиль часов'),[['',settingsLabel('По теме')],['graphite',settingsLabel('Классика')],['velvet',settingsLabel('Курсив')],['champagne',settingsLabel('Антиква')],['gunmetal',settingsLabel('Цифровые')],['walnut',settingsLabel('Кабинет')]],clockStyles.includes(prefs.clock)?prefs.clock:'','clock',value=>saveDisplayPrefs(id,{clock:value})));
  display.append(visualChoice(settingsLabel('Размер виджетов'),[['compact',settingsLabel('Компактный')],['standard',settingsLabel('Обычный')],['large',settingsLabel('Крупный')]],['compact','large'].includes(prefs.widgetSize)?prefs.widgetSize:'standard','size',value=>saveDisplayPrefs(id,{widgetSize:value})));
  const homeRow=action('',()=>showHomeEditor(phone),'settings-row settings-action velour-plain');homeRow.setAttribute('aria-label',settingsLabel('Редактировать рабочий стол'));const homeIcon=el('span','settings-glyph');homeIcon.append(icon('settings'));const homeText=el('span','settings-row-caption');homeText.append(el('strong','',settingsLabel('Рабочий стол')),el('small','muted',settingsLabel('Иконки, нижняя панель, виджеты')));homeRow.append(homeIcon,homeText,el('span','settings-chevron','›'));section.append(homeRow);
  const deferredAppearance=[];
  const advanced=settingsGroup(settingsLabel('Порядок и кадрирование'),'files',settingsLabel('Дополнительные настройки'));
  advanced.append(action(settingsLabel('Порядок приложений'),()=>showHomeEditor(phone),'velour-plain settings-order-link'));
  for(const [kind,label,defaultY] of [['lockCrop',settingsLabel('Кадрирование блокировки'),50],['homeCrop',settingsLabel('Кадрирование рабочего стола'),0]]){
    const panel=el('details','manage-panel crop-editor');panel.append(el('summary','',label));
    const modal=el('dialog','crop-fullscreen'),modalTop=el('header','crop-modal-top'),modalBody=el('div','crop-modal-body');
    const heading=el('h2','',label);heading.id='crop-heading-'+kind;modal.setAttribute('aria-labelledby',heading.id);
    const close=action(pickerText('Закрыть','Close'),()=>closeCrop(),'velour-plain');modalTop.append(heading,close);
    modal.append(modalTop,modalBody);panel.append(modal);
    let releaseViewport=null;
    function closeCrop(){panel.open=false;refreshPreview();}
    panel.closeCrop=closeCrop;
    modal.addEventListener('cancel',e=>{e.preventDefault();closeCrop();});
    modal.addEventListener('close',()=>{if(!modal.open&&panel.open)closeCrop();});
    const owner=phone,epoch=routeEpoch,refKey=kind==='homeCrop'?'wallpaper':'lockscreen';
    const mode=el('select');mode.setAttribute('aria-label',label+settingsLabel(' · комплект'));
    for(const [key,name] of [['base',settingsLabel('Основные обои')],['before',settingsLabel('Первый комплект')],['after',settingsLabel('Второй комплект')]]){
      if(key!=='base'&&!owner.wallpaperPair?.[key]?.[refKey])continue;
      const option=el('option','',name);option.value=key;mode.append(option);
    }
    const fit=el('select');fit.setAttribute('aria-label',label+settingsLabel(' · режим'));
    for(const [v,caption] of [['cover',settingsLabel('Заполнить')],['contain',settingsLabel('Вписать')],['zoom',settingsLabel('Приблизить')]]){const opt=el('option','',caption);opt.value=v;fit.append(opt);}
    const stage=el('div','crop-preview-shell'),hints=el('p','muted',settingsLabel('Перемещайте фото пальцем или мышью. Масштаб — двумя пальцами или колесом.'));
    let preview,decoded,selected='base',art=owner,saved,draft,previewObserver;
    const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
    const defaults=()=>({fit:'cover',x:50,y:defaultY,zoom:1.2});
    const clean=value=>({...defaults(),fit:['cover','contain','zoom'].includes(value?.fit)?value.fit:'cover',x:Number.isFinite(value?.x)?clamp(value.x,0,100):50,y:Number.isFinite(value?.y)?clamp(value.y,0,100):defaultY,zoom:Number.isFinite(value?.zoom)?clamp(value.zoom,1,3):1.2});
    const more=el('details','crop-accessible');more.append(el('summary','',settingsLabel('Точная настройка')));
    const sliders={};
    for(const [axis,caption,min,max,step] of [['x',settingsLabel('По горизонтали'),0,100,1],['y',settingsLabel('По вертикали'),0,100,1],['zoom',settingsLabel('Масштаб'),1,3,.05]]){
      const input=el('input');input.type='range';input.min=String(min);input.max=String(max);input.step=String(step);
      const l=el('label','',caption);input.setAttribute('aria-label',label+' · '+caption);l.append(input);sliders[axis]=input;more.append(l);
      input.oninput=()=>{draft[axis]=Number(input.value);if(axis==='zoom')draft.fit=draft.zoom>1?'zoom':'cover';paintDraft();};
    }
    const dirty=()=>JSON.stringify(saved)!==JSON.stringify(draft);
    function geometry(){
      if(!decoded?.width||!decoded?.height||!preview)return null;
      const w=preview.clientWidth,h=preview.clientHeight;
      if(!w||!h)return null;
      const scale=(draft.fit==='contain'?Math.min(w/decoded.width,h/decoded.height):Math.max(w/decoded.width,h/decoded.height))*(draft.fit==='zoom'?draft.zoom:1);
      return {width:decoded.width*scale,height:decoded.height*scale,w,h};
    }
    function paintDraft(){
      if(!preview)return;
      fit.value=draft.fit;fit.syncChoice?.();for(const axis of Object.keys(sliders))sliders[axis].value=String(draft[axis]);
      preview.style.backgroundPosition=draft.x+'% '+draft.y+'%';
      const box=geometry();
      preview.style.backgroundSize=draft.fit==='zoom'&&box?Math.ceil(box.width)+'px '+Math.ceil(box.height)+'px':draft.fit==='contain'?'contain':'cover';
    }
    function pan(dx,dy){
      const box=geometry();if(!box)return;
      if(box.width>box.w+.5)draft.x=clamp(draft.x-dx/(box.width-box.w)*100,0,100);
      if(box.height>box.h+.5)draft.y=clamp(draft.y-dy/(box.height-box.h)*100,0,100);
      paintDraft();
    }
    function scaleBy(factor,from=null,to=from){
      const old=geometry();if(!old)return;
      const rect=preview.getBoundingClientRect();
      const point=from?{x:from.x-rect.left,y:from.y-rect.top}:{x:old.w/2,y:old.h/2};
      const next=to?{x:to.x-rect.left,y:to.y-rect.top}:point;
      const imageX=(point.x-(old.w-old.width)*draft.x/100)/old.width;
      const imageY=(point.y-(old.h-old.height)*draft.y/100)/old.height;
      draft.zoom=clamp((draft.fit==='zoom'?draft.zoom:1)*factor,1,3);
      draft.fit=draft.zoom>1.001?'zoom':'cover';
      const box=geometry();
      if(box.width>box.w+.5)draft.x=clamp((imageX*box.width-next.x)/(box.width-box.w)*100,0,100);
      if(box.height>box.h+.5)draft.y=clamp((imageY*box.height-next.y)/(box.height-box.h)*100,0,100);
      paintDraft();
    }
    const alive=()=>epoch===routeEpoch&&phone?.id===id&&!nativeInactive&&!document.hidden&&!appearanceWasHidden;
    function openPreview(){
      art=selected==='base'?{...owner,cropPairMode:null}:displayWallpapers(owner,selected);
      const key=cropKey(art,kind),prefs=displayPrefs(id),ref=art[refKey];
      const stored=key===kind?prefs[key]:prefs[key]?.photoId===ref?.id?prefs[key]:prefs[kind];
      saved=clean(stored);draft={...saved};decoded=null;
      const node=el('div','crop-preview');preview=node;node.tabIndex=0;
      node.setAttribute('role','group');node.setAttribute('aria-label',label+settingsLabel(' · предпросмотр'));
      const overlay=el('div','crop-phone-overlay');overlay.setAttribute('aria-hidden','true');
      if(kind==='lockCrop'){
        overlay.classList.add('crop-lock-overlay');
        const clock=el('span','crop-clock','09:41'),shortcuts=el('span','crop-lock-shortcuts');
        shortcuts.append(icon('flashlight'),icon('camera'));const date=el('span','crop-date');date.dataset.date='';clock.dataset.clock='';overlay.append(icon('lock'),date,clock,shortcuts);
      }else{
        const config=homeConfig(art),apps=el('span','crop-apps-overlay'),dock=el('span','crop-apps-overlay crop-dock-overlay');
        overlay.classList.add('crop-home-overlay');overlay.dataset.placement=config.placement==='auto'?(ref||art.theme==='walnut'?'bottom':'top'):config.placement;
        apps.style.setProperty('--crop-columns',String(config.columns));dock.style.setProperty('--crop-columns',String(Math.max(1,config.dock.length)));
        const tile=key=>{const box=el('i');box.append(launcherIcon(key,art.theme));return box;};
        for(const key of config.apps)apps.append(tile(key));for(const key of config.dock)dock.append(tile(key));
        overlay.append(el('span','crop-home-status','09:41'),apps);if(config.dock.length)overlay.append(dock);
      }
      const feedback=el('span','crop-preview-feedback');feedback.setAttribute('role','status');
      feedback.append(el('span','crop-preview-pending',settingsLabel('Загрузка…')),el('span','crop-preview-unavailable',settingsLabel('Изображение недоступно')),el('span','crop-preview-empty',settingsLabel('Фото не выбрано')));
      node.dataset.appearanceState=ref?'pending':'empty';
      const guides=el('span','crop-alignment-guides');guides.setAttribute('aria-hidden','true');node.append(overlay,guides,feedback);stage.replaceChildren(node);updateClock();
      save.disabled=true;fit.disabled=true;reset.disabled=true;for(const input of Object.values(sliders))input.disabled=true;
      if(ref)bindAppearance(node,ref,'screen',2,item=>{
        if(node!==preview||!alive())return;
        decoded=item;save.disabled=false;fit.disabled=false;reset.disabled=false;for(const input of Object.values(sliders))input.disabled=false;paintDraft();
      });
      previewObserver?.disconnect();
      if(typeof ResizeObserver==='function'){
        const observer=new ResizeObserver(()=>{if(!node.isConnected){observer.disconnect();return;}if(node===preview&&alive())paintDraft();});
        previewObserver=observer;observer.observe(node);
      }
      const pointers=new Map();
      const metrics=()=>{const values=[...pointers.values()];if(!values.length)return null;const [a,b]=values;return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}:{...a,d:0};};
      node.addEventListener('pointerdown',e=>{if(!ref||!alive()||!decoded||e.button!==0)return;e.preventDefault();node.focus({preventScroll:true});pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});node.setPointerCapture(e.pointerId);});
      node.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId)||!alive())return;const old=metrics();pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});const now=metrics();if(old.d>0&&now.d>0)scaleBy(now.d/old.d,old,now);else pan(now.x-old.x,now.y-old.y);});
      for(const type of ['pointerup','pointercancel','lostpointercapture'])node.addEventListener(type,e=>pointers.delete(e.pointerId));
      node.addEventListener('wheel',e=>{if(!ref||!alive()||!decoded)return;e.preventDefault();scaleBy(Math.exp(-e.deltaY*.002),{x:e.clientX,y:e.clientY});},{passive:false});
      node.addEventListener('keydown',e=>{if(!ref||!alive()||!decoded)return;if(['+','=','-','0','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();if(e.key==='0'){draft=defaults();paintDraft();}else if(['+','=','-'].includes(e.key))scaleBy(e.key==='-'?.85:1.15);else pan(e.key==='ArrowLeft'?12:e.key==='ArrowRight'?-12:0,e.key==='ArrowUp'?12:e.key==='ArrowDown'?-12:0);}});
      paintDraft();
    }
    mode.onchange=()=>{if(dirty()){mode.value=selected;mode.syncChoice?.();notice(settingsLabel('Сохраните или отмените текущее кадрирование.'));return;}selected=mode.value;openPreview();};
    fit.onchange=()=>{draft.fit=fit.value;if(draft.fit==='zoom'&&draft.zoom<=1)draft.zoom=1.2;paintDraft();};
    const save=action(settingsLabel('Сохранить кадрирование'),()=>{
      if(!alive()||!art[refKey]||!decoded||save.disabled)return;
      const key=cropKey(art,kind),value={...draft};if(key!==kind)value.photoId=art[refKey].id;
      if(saveDisplayPrefs(id,{[key]:value})){saved={...draft};notice(settingsLabel('Кадрирование сохранено'));closeCrop();}
    },'primary');
    const cancel=action(settingsLabel('Отмена'),()=>{draft={...saved};paintDraft();closeCrop();},'velour-plain');
    const reset=action(settingsLabel('Сбросить кадрирование'),()=>{draft=defaults();paintDraft();},'velour-plain');
    const refreshPreview=()=>{
      if(panel.open&&advanced.closest('details').open&&alive()){
        if(!preview){for(const sibling of advanced.querySelectorAll('.crop-editor[open]'))if(sibling!==panel)sibling.closeCrop?.();selected=mode.value;openPreview();}
        if(!modal.open){releaseViewport?.();releaseViewport=bindDialogViewport(modal);modal.showModal();}
      }else{
        if(modal.open)modal.close();releaseViewport?.();releaseViewport=null;
        if(preview){previewObserver?.disconnect();stage.replaceChildren();preview=null;decoded=null;}
      }
    };

    panel.addEventListener('toggle',refreshPreview);
    advanced.closest('details').addEventListener('toggle',refreshPreview);
    if(mode.options.length>1)modalBody.append(themedSelect(mode));
    const footer=el('div','crop-editor-footer');footer.append(reset,cancel,save);modalBody.append(stage,hints,themedSelect(fit),more);modal.append(footer);advanced.append(panel);
    if(!owner[refKey]&&mode.options.length===1){save.disabled=true;}
    // Media is fetched only after both ancestor and editor are disclosed.
    deferredAppearance.push(refreshPreview);
  }
  const images=settingsGroup(settingsLabel('Обои и аватар'),'gallery',settingsLabel('Экран блокировки, рабочий стол, профиль'));
  images.classList.add('settings-image-catalogue');
  for(const [kind,label] of [['lockscreen',settingsLabel('Экран блокировки')],['wallpaper',settingsLabel('Домашний экран')],['avatar',settingsLabel('Аватар')]]){
    const card=el('section','appearance-card settings-image-card');card.dataset.appearanceKind=kind;card.append(el('h2','',label));
    const ref=phone[kind],frame=el('div','appearance-preview-frame');
    const img=el('img','appearance-preview');img.alt=label;img.hidden=true;img.dataset.appearanceState=ref?'pending':'empty';
    const feedback=el('span','appearance-preview-feedback');feedback.setAttribute('role','status');
    feedback.append(el('span','appearance-wait',settingsLabel('Загрузка…')),el('span','appearance-unavailable',settingsLabel('Изображение недоступно')),el('span','appearance-empty',settingsLabel('Не выбрано')));
    frame.append(img,feedback);card.append(frame);
    if(ref){card.append(el('p','appearance-assigned',settingsLabel('Назначено')));deferredAppearance.push(()=>whenDisclosed(img,()=>bindAppearance(img,ref,kind==='avatar'?'portrait':'screen',2)));}
    if(kind!=='avatar'&&ref)card.append(action(settingsLabel('Кадрировать'),()=>{
      const target=[...advanced.querySelectorAll('.crop-editor')].find((_,i)=>i===(kind==='wallpaper'?1:0));
      if(target){advanced.closest('details').open=true;target.open=true;target.scrollIntoView({block:'start'});}
    },'velour-plain'));
    if(author()){
      card.append(action(settingsLabel('Выбрать в галерее'),()=>showAlbums()));
      if(ref||appearanceDate){
        const reset=action(settingsLabel('Сбросить'),async()=>{
          if(reset.disabled)return;
          const epoch=routeEpoch,id=phone.id,date=appearanceDate;reset.disabled=true;
          try{
            const updated=await post('/api/phones/'+id+'/appearance',{kind,photoId:null,appearanceDate:date});
            if(epoch===routeEpoch&&phone?.id===id&&!nativeInactive&&!document.hidden){appearanceWasHidden=false;phone=updated;showSettings({restoreReading:true});}
          }finally{reset.disabled=false;}
        });
        reset.setAttribute('aria-label',settingsLabel('Сбросить: ')+label);card.append(reset);
      }
    }
    images.append(card);
  }
  const lockButton=action(settingsLabel('Заблокировать экран'),()=>showLock(phone,{sound:true}));lockButton.dataset.sound='none';
  images.append(el('p','muted',settingsLabel('Для обоев или аватара откройте нужное фото и выберите действие в информации о фото.')));root.append(section,el('p','muted settings-local-note',settingsLabel('Звук, часы, расположение и кадрирование сохраняются на этом устройстве.')),lockButton);
  if(reading){
    for(const panel of root.querySelectorAll('details'))panel.open=reading.open.has(panel.querySelector(':scope > summary .settings-row-caption strong')?.textContent||panel.querySelector(':scope > summary')?.textContent);
    archiveScroll().scrollTop=reading.y;
  }
  for(const start of deferredAppearance)start();
}
function framesTitle(title,description){const h=header(title,description);h.classList.add('frames-title');return h;}
function albumCard(a,cover,count,unseen=0,priority=false){
  const b=action('',()=>showPhotos(a),'album-card');b.dataset.albumKey=String(a.mode||a.id);
  const visual=el('span','album-cover');
  if(cover)visual.append(galleryThumbnail(refPath(cover,'thumbnail'),'cover:'+(a.mode||a.id),'',priority));
  else visual.append(icon(a.mode==='favorites'?'heart':a.restricted?'lock':'gallery'));
  const label=el('span','album-label');const countLabel=el('span','album-count',String(count)+mediaLabel(' фото'));if(a.restricted){const mark=el('span','frames-count-lock');mark.append(icon('lock'),el('span','',mediaLabel('Закрытый')));countLabel.append(document.createTextNode(' · '),mark);}label.append(el('strong','',a.name),countLabel);
  b.append(visual,label);setUnseenBadge(b,unseen);return b;
}
let galleryConfirmPending=false;
function closeGalleryConfirmation(){
  const dialog=document.querySelector('#galleryConfirm');if(dialog?.open)dialog.close('cancel');
}
function confirmGalleryAction(message,{danger=false,label=mediaLabel('Подтвердить')}={}){
  const dialog=document.querySelector('#galleryConfirm'),confirm=document.querySelector('#galleryConfirmAccept');
  if(dialog.open||galleryConfirmPending||busy||!author()||appearanceWasHidden||document.hidden)return Promise.resolve(false);
  const epoch=routeEpoch,generation=appearanceGeneration;
  document.querySelector('#galleryConfirmMessage').textContent=message;
  dialog.dataset.danger=String(danger);confirm.textContent=label;dialog.returnValue='cancel';
  return new Promise(resolve=>{
    galleryConfirmPending=true;
    dialog.onclose=()=>{galleryConfirmPending=false;dialog.onclose=null;resolve(dialog.returnValue==='accept'&&epoch===routeEpoch&&generation===appearanceGeneration&&author()&&!busy&&!appearanceWasHidden&&!document.hidden);};
    try{dialog.showModal();}catch{galleryConfirmPending=false;dialog.onclose=null;resolve(false);}
  });
}
function albumTransferForm(source,items,photoId,done){
  const form=el('form','album-transfer');
  const ownerId=phone?.id,epoch=routeEpoch,scope=personalMode,scopeId=personalScope,date=appearanceDate;
  const live=()=>epoch===routeEpoch&&phone?.id===ownerId&&personalMode===scope&&personalScope===scopeId&&appearanceDate===date&&author()&&!appearanceWasHidden&&!document.hidden&&!nativeInactive;
  const select=el('select');select.setAttribute('aria-label',mediaLabel('Целевой альбом'));
  const eligible=items.filter(a=>a.id!==source.id&&(!source.restricted||a.restricted));
  for(const a of eligible){const option=el('option','',a.name+(a.restricted?mediaLabel(' · Закрытый'):''));option.value=String(a.id);select.append(option);}
  if(!eligible.length){form.append(el('p','muted',mediaLabel('Нет подходящих альбомов на этом телефоне.')));return form;}
  const mode=el('select');mode.setAttribute('aria-label',mediaLabel('Операция с фотографиями'));
  for(const [value,label] of [['move',mediaLabel('Перенести')],['copy',mediaLabel('Копировать')]]){const option=el('option','',label);option.value=value;mode.append(option);}
  const submit=el('button','primary',mediaLabel('Выполнить'));submit.type='submit';form.append(themedSelect(select),themedSelect(mode),submit);
  form.onsubmit=async e=>{
    e.preventDefault();if(busy||submit.disabled||!live()||!form.isConnected)return;
    const targetId=Number(select.value),operation=mode.value;
    if(!eligible.some(a=>a.id===targetId))return;
    if(!await confirmGalleryAction((operation==='move'?mediaLabel('Перенести'):mediaLabel('Копировать'))+(photoId===null?mediaLabel(' все фотографии?'):Array.isArray(photoId)?mediaLabel(' выбранные фотографии?'):mediaLabel(' фотографию?')),{label:operation==='move'?mediaLabel('Перенести'):mediaLabel('Копировать')})||!live()||!form.isConnected||busy)return;
    busy=true;submit.disabled=true;
    let committed=false,refreshEpoch=null;
    const refreshLive=()=>phone?.id===ownerId&&personalMode===scope&&personalScope===scopeId&&appearanceDate===date&&routeEpoch===refreshEpoch&&['albums','photos'].includes(view)&&!appearanceWasHidden&&!document.hidden&&!nativeInactive;
    try{
      const result=await post('/api/albums/'+source.id+'/transfer',{targetId,mode:operation,...(Array.isArray(photoId)?{photoIds:photoId}:{photoId})});
      committed=true;
      if(!live())return;
      if(operation==='move'&&result.count>0)reuseMovedThumbnails(source.id,targetId,photoId===null?null:new Set(Array.isArray(photoId)?photoId:[photoId]));
      const refreshAppearance=()=>api('/api/phones/'+ownerId+'/appearance'+(date?'?appearanceDate='+encodeURIComponent(date):''));
      refreshEpoch=routeEpoch+1;
      await done({refreshAppearance});
      if(refreshLive())notice(mediaLabel('Обработано фотографий: ')+result.count);
    }catch(error){
      if(committed){if(refreshLive())notice(mediaLabel('Операция выполнена, но список не обновился. Откройте альбом заново.'));}
      else if(live())fail(error);
    }finally{busy=false;if(!committed)submit.disabled=false;}
  };
  return form;
}
function albumEditor(a,items){
  const panel=el('details','album-editor');const summary=el('summary','','⋯');summary.setAttribute('aria-label',mediaLabel('Управление альбомом ')+a.name);panel.append(summary);
  const form=el('form','album-settings');const name=el('input');name.value=a.name;name.required=true;name.maxLength=100;name.setAttribute('aria-label',mediaLabel('Название альбома'));
  const label=el('label');const restricted=el('input');restricted.type='checkbox';restricted.checked=Boolean(a.restricted);label.append(restricted,document.createTextNode(mediaLabel('Закрытый альбом')));
  const save=el('button','primary',mediaLabel('Сохранить'));save.type='submit';form.append(name,label,save);
  form.onsubmit=async e=>{
    e.preventDefault();if(busy)return;
    const opening=Boolean(a.restricted)&&!restricted.checked;
    if(opening&&!await confirmGalleryAction(mediaLabel('Открыть этот альбом всем допущенным читателям, включая его фотографии и обложку?'),{label:mediaLabel('Открыть альбом')}))return;
    save.disabled=true;busy=true;try{await post('/api/albums/'+a.id+'/settings',{name:name.value,restricted:restricted.checked,confirmOpen:opening});await showAlbums();}catch(error){fail(error);}finally{busy=false;save.disabled=false;}
  };
  const controls=el('div','album-controls');
  const i=items.findIndex(x=>x.id===a.id);
  for(const [direction,text,disabled] of [[-1,mediaLabel('Выше'),i===0],[1,mediaLabel('Ниже'),i===items.length-1]]){
    const button=action(text,async()=>{if(busy)return;busy=true;try{await post('/api/albums/'+a.id+'/reorder',{direction});await showAlbums();}finally{busy=false;}});button.disabled=disabled;controls.append(button);
  }
  if(a.manual_cover_id)controls.append(action(mediaLabel('Сбросить обложку'),async()=>{if(busy)return;await post('/api/albums/'+a.id+'/settings',{coverId:null});await showAlbums();}));
  panel.append(form,controls,el('p','muted',mediaLabel('Чтобы назначить обложку, откройте нужную фотографию.')));
  if(a.count){panel.append(el('p','muted',mediaLabel('Перенос или копирование всех фотографий')),albumTransferForm(a,items,null,showAlbums));}
  const del=action(mediaLabel('Удалить пустой альбом'),async()=>{
    if(busy||!await confirmGalleryAction(mediaLabel('Удалить пустой альбом «')+a.name+(interfaceLocale==='en'?'”?':'»?'),{danger:true,label:mediaLabel('Удалить альбом')}))return;
    busy=true;try{await api('/api/albums/'+a.id,{method:'DELETE'});await showAlbums();notice(mediaLabel('Альбом удалён'));}finally{busy=false;}
  },'album-delete');del.disabled=Boolean(a.count||a.trash_count);if(a.trash_count)panel.append(el('p','muted',mediaLabel('В корзине: ')+a.trash_count+mediaLabel(' · восстановите или удалите окончательно перед удалением альбома.')));panel.append(del);
  return panel;
}
async function galleryLoading(title,kind,read,retry){
  const epoch=routeEpoch;
  const grid=el('div',kind+' gallery-loading');
  grid.setAttribute('aria-hidden','true');
  for(let i=0;i<(kind==='grid'?9:4);i++)grid.append(el('span'));
  const status=el('span','gallery-loading-label',mediaLabel('Загрузка…'));
  status.setAttribute('role','status');
  grid.hidden=true;
  root.replaceChildren(framesTitle(title,phone.name),status,grid);
  const timer=setTimeout(()=>{if(epoch===routeEpoch&&grid.isConnected)grid.hidden=false;},180);
  try{return await read();}
  catch(error){
    if(epoch===routeEpoch&&role)root.replaceChildren(framesTitle(title,phone.name),
      el('p','muted',mediaLabel('Не удалось загрузить галерею.')),action(mediaLabel('Повторить'),retry));
    throw error;
  }finally{clearTimeout(timer);}
}
let albumReturnY=0;
async function showAlbums({refreshAppearance=null}={}){
  const scroll=view==='photos'?albumReturnY:view==='albums'?archiveScroll().scrollTop:0;
  const revision=viewRevision,generation=appearanceGeneration;
  const epoch=setView('albums');album=null;batch=null;selecting=false;selectedPhotos.clear();
  const [data,summary,fresh]=await galleryLoading('Frames','album-grid',()=>Promise.all([
    api('/api/phones/'+phone.id+'/albums'),api('/api/phones/'+phone.id+'/gallery'),refreshAppearance?.()
  ]),()=>showAlbums({refreshAppearance}));
  if(epoch!==routeEpoch||generation!==appearanceGeneration||!role||appearanceWasHidden||document.hidden)return;
  if(fresh)phone=fresh;
  const items=data.items;
  const list=el('div','album-grid');
  list.append(albumCard({mode:'all',name:mediaLabel('Все фото')},summary.cover,summary.count,summary.unseen,true),albumCard({mode:'favorites',name:mediaLabel('Избранное')},summary.favoriteCover,summary.favorites,summary.unseenFavorites,true));
  for(const [i,a] of items.entries()){
    const card=albumCard(a,a.cover_id?{album_id:a.id,id:a.cover_id}:null,a.count,a.unseen,i<4);
    const group=el('div','album-group');group.append(card);if(author())group.append(albumEditor(a,items));list.append(group);
  }
  root.replaceChildren(framesTitle('Frames',phone.name),galleryRetryButton(showAlbums),list);
  if(revision!==viewRevision)refreshWhenVisible();
  const smart=el('div','smart-collections');smart.setAttribute('role','group');smart.setAttribute('aria-label',mediaLabel('Коллекции галереи'));
  smart.append(action(mediaLabel('С сюжетной датой'),()=>showPhotos({mode:'dated',name:mediaLabel('С сюжетной датой')}),'velour-plain'),action(mediaLabel('Без сюжетной даты'),()=>showPhotos({mode:'undated',name:mediaLabel('Без сюжетной даты')}),'velour-plain'));
  smart.append(action(mediaLabel('Видео'),()=>showPhotos({mode:'videos',name:mediaLabel('Видео')}),'velour-plain'),action(mediaLabel('Только фото'),()=>showPhotos({mode:'images',name:mediaLabel('Только фото')}),'velour-plain'));
  if(author())smart.append(action(mediaLabel('Недавно удалённые'),()=>showPhotos({mode:'trash',name:mediaLabel('Недавно удалённые')}),'velour-plain'));
  for(const [button,glyph] of [...smart.querySelectorAll('button')].map((button,i)=>[button,['calendar','archive','video','gallery','trash'][i]])){
    button.setAttribute('aria-label',button.textContent);button.prepend(icon(glyph));
  }
  root.append(el('h2','frames-collections-title',mediaLabel('Коллекции')),smart);
  if(author()){
    const panel=el('details','manage-panel frames-create'),summary=el('summary','',mediaLabel('Новый альбом')),ownerId=phone.id;
    const form=createForm(mediaLabel('Название альбома'),async(name,restricted)=>{if(epoch!==routeEpoch||phone?.id!==ownerId)return;await post('/api/phones/'+ownerId+'/albums',{name,restricted});if(epoch===routeEpoch&&phone?.id===ownerId)await showAlbums();},{restricted:true});
    const cancel=action(mediaLabel('Отмена'),()=>{form.reset();panel.open=false;summary.focus({preventScroll:true});},'velour-plain');
    form.append(cancel);panel.append(summary,form);root.append(panel);
    panel.addEventListener('toggle',()=>{if(panel.open)form.querySelector('input').focus({preventScroll:true});});
  }
  archiveScroll().scrollTop=scroll;
}
let unreadRefreshEpoch=-1,viewRevision=0;
const pendingViews=new WeakSet();
async function refreshUnseen(){
  if(workspacePending||!role||document.hidden||appearanceWasHidden||unreadRefreshEpoch===routeEpoch||!['phones','phone','app-library','albums','messenger'].includes(view))return;
  const epoch=routeEpoch,screen=view,id=phone?.id,revision=viewRevision,generation=appearanceGeneration;
  const stale=()=>epoch!==routeEpoch||generation!==appearanceGeneration||appearanceWasHidden||document.hidden||!role;
  unreadRefreshEpoch=epoch;
  try{
    if(screen==='phones'){
      const data=await api('/api/phones'+appearanceQuery());
      if(workspacePending||stale())return;
      if(JSON.stringify(data.items.map(appearanceSignature))!==JSON.stringify(phones.map(appearanceSignature))){paintPhones(data.items);return;}
      phones=data.items;reconcileAppearanceCache(phones);
      const counts=new Map(data.items.map(p=>[String(p.id),p.unseenPhotos+(p.unseenMessages||0)]));
      for(const card of root.querySelectorAll('.phone-card'))if(counts.has(card.dataset.phoneId))setUnseenBadge(card,counts.get(card.dataset.phoneId),tr('unseen'));
    }else if(screen==='albums'){
      const [summary,data]=await Promise.all([api('/api/phones/'+id+'/gallery'),api('/api/phones/'+id+'/albums')]);
      if(stale())return;
      const counts=new Map([['all',summary.unseen],['favorites',summary.unseenFavorites],...data.items.map(a=>[String(a.id),a.unseen])]);
      for(const card of root.querySelectorAll('.album-card'))if(counts.has(card.dataset.albumKey))setUnseenBadge(card,counts.get(card.dataset.albumKey));
    }else if(screen==='messenger'){
      const data=await api('/api/phones/'+id+'/conversations');
      if(stale())return;
      const list=root.querySelector('.chat-list');
      if(list&&!list.contains(document.activeElement))paintConversationList(list,data.items);
    }else{
      const {apps}=await api('/api/phones/'+id+'/activity');
      if(stale())return;
      for(const button of root.querySelectorAll('.app[data-kind]')){
        const key=button.dataset.kind,count=button.disabled?0:(apps[key]||0);
        const label=key==='messenger'?mediaLabel('Непрочитанных сообщений'):key==='gallery'?mediaLabel('Непросмотренных фото'):mediaLabel('Непросмотренных обновлений');
        setUnseenBadge(button.querySelector('.app-icon'),count,label);
        if(count)button.setAttribute('aria-description',label+': '+count);else button.removeAttribute('aria-description');
      }
    }
  }finally{
    if(unreadRefreshEpoch===epoch){
      unreadRefreshEpoch=-1;
      if(revision!==viewRevision)refreshWhenVisible();
    }
  }
}
const refreshWhenVisible=()=>refreshUnseen().catch(()=>{});
window.addEventListener('focus',refreshWhenVisible);
document.addEventListener('visibilitychange',refreshWhenVisible);
setInterval(refreshWhenVisible,30000);
const photosPath=()=>album.mode==='trash'?'/api/phones/'+phone.id+'/trash':album.mode?'/api/phones/'+phone.id+'/gallery':'/api/albums/'+album.id+'/photos';
const mediaPath=(p,kind)=>album?.mode==='trash'?scopedPath('/api/phones/'+phone.id+'/trash/'+p.id+'/'+kind):refPath(p,kind);
const photoActionPath=(p,kind)=>refPath(p,kind);
async function loadPhotos(){
  const epoch=routeEpoch,generation=appearanceGeneration,target=photosPath(),before=cursor;
  const params=new URLSearchParams();if(before)params.set('before',before);if(album.mode&&album.mode!=='trash')params.set('mode',album.mode);if(storyFilter)params.set('storyDate',storyFilter);
  const data=await api(target+(params.size?'?'+params:''));
  if(epoch!==routeEpoch||generation!==appearanceGeneration||!role||appearanceWasHidden||document.hidden||target!==photosPath()||before!==cursor)return false;
  photos.push(...data.items);cursor=data.next;return true;
}
async function showPhotos(a,{keepFilter=false,refreshAppearance=null}={}){
  const scroll=view==='photos'&&keepFilter?archiveScroll().scrollTop:0;
  if(view==='albums')albumReturnY=archiveScroll().scrollTop;
  selecting=false;selectedPhotos.clear();if(album?.id!==a.id||album?.mode!==a.mode){batch=null;uploadOpen=false;}if(!keepFilter)storyFilter=null;album=a;
  const epoch=setView('photos');photos=[];cursor=null;
  const [loaded,fresh]=await galleryLoading(a.name,'grid',()=>Promise.all([loadPhotos(),refreshAppearance?.()]),()=>showPhotos(a,{keepFilter:true,refreshAppearance}));
  if(loaded&&epoch===routeEpoch&&!appearanceWasHidden&&!document.hidden){if(fresh)phone=fresh;renderPhotos();archiveScroll().scrollTop=scroll;}
}
function dateField(label,value=''){
  const wrap=el('label','date-field');wrap.append(document.createTextNode(label));
  const input=el('input');input.type='date';input.min='0001-01-01';input.max='9999-12-31';input.value=value||'';input.setAttribute('aria-label',label);
  wrap.append(themedDate(input));return {wrap,input};
}
async function setFilter(value){if(busy||view!=='photos'||!album)return;storyFilter=value;await showPhotos(album,{keepFilter:true});}
function warnDuplicate(result,filename){
  const dialog=document.querySelector('#duplicateConfirm'),preview=document.querySelector('#duplicatePreview'),locations=document.querySelector('#duplicateLocations'),reuse=document.querySelector('#reuseDuplicate');
  document.querySelector('#duplicateMessage').textContent=filename+' — '+(result.sameAlbum?mediaLabel('уже находится в этом альбоме.'):mediaLabel('уже сохранена. Можно добавить ссылку на существующий оригинал.'));
  locations.replaceChildren(...result.locations.map(x=>el('li','',x.phone_name+' / '+x.album_name+(x.trashed_at?mediaLabel(' · В корзине'):''))));
  if(result.count>result.locations.length)locations.append(el('li','',mediaLabel('И ещё ')+(result.count-result.locations.length)));
  if(result.locations.length){const p=result.locations[0];preview.src=p.trashed_at?scopedPath('/api/phones/'+p.phone_id+'/trash/'+p.id+'/thumbnail'):refPath(p,'thumbnail');}else preview.removeAttribute('src');
  reuse.hidden=result.sameAlbum;
  return new Promise(resolve=>{
    dialog.returnValue='skip';
    document.querySelector('#skipDuplicate').onclick=()=>dialog.close('skip');
    reuse.onclick=()=>dialog.close('reuse');
    dialog.onclose=()=>{preview.removeAttribute('src');resolve(dialog.returnValue==='reuse'&&!result.sameAlbum);};
    dialog.showModal();
  });
}
async function applyPhotoBatch(operation,ids){
  if(busy||!ids.length)return;
  if(operation==='trash'&&!await confirmGalleryAction(mediaLabel('Переместить выбранные фотографии в корзину?'),{danger:true,label:mediaLabel('В корзину')}))return;
  if(operation==='purge'&&!await confirmGalleryAction(mediaLabel('Удалить выбранные фотографии окончательно? Восстановление невозможно.'),{danger:true,label:mediaLabel('Удалить навсегда')}))return;
  busy=true;back.disabled=true;
  const current=album;
  try{
    await post('/api/phones/'+phone.id+'/photo-batch',{ids,operation,confirmPurge:operation==='purge'});
    phone=await api('/api/phones/'+phone.id+'/appearance'+appearanceQuery());
    if(viewer.open)closeViewer({refresh:false});
    await showPhotos(current,{keepFilter:true});notice(mediaLabel('Обработано фотографий: ')+ids.length);
  }catch(error){fail(error);}finally{busy=false;back.disabled=false;}
}
function selectionControls(){
  const controls=el('div','selection-controls');
  if(!author())return controls;
  controls.append(action(selecting?mediaLabel('Отмена выбора'):mediaLabel('Выбрать'),()=>{if(busy)return;selecting=!selecting;selectedPhotos.clear();renderPhotos();}));
  if(!selecting)return controls;
  controls.append(el('span','muted',mediaLabel('Выбрано: ')+selectedPhotos.size+' / 100'),action(mediaLabel('Выбрать загруженные'),()=>{if(busy)return;selectedPhotos=new Set(photos.slice(0,100).map(p=>p.id));renderPhotos();}));
  const ids=[...selectedPhotos];
  const options=album.mode==='trash'?[['restore',mediaLabel('Восстановить')],['purge',mediaLabel('Удалить навсегда')]]:[['favorite',mediaLabel('В избранное')],['unfavorite',mediaLabel('Из избранного')],['trash',mediaLabel('В корзину')]];
  for(const [operation,label] of options){const b=action(label,()=>applyPhotoBatch(operation,ids));b.disabled=!ids.length;controls.append(b);}
  if(!album.mode){
    const b=action(mediaLabel('Перенести / копировать выбранные'),async()=>{
      if(busy)return;const epoch=routeEpoch,source=album;
      const data=await api('/api/phones/'+phone.id+'/albums');if(epoch!==routeEpoch||!controls.isConnected)return;
      const form=albumTransferForm(source,data.items,ids,({refreshAppearance})=>showPhotos(source,{keepFilter:true,refreshAppearance}));
      controls.querySelector('form')?.remove();controls.append(form);
    });b.disabled=!ids.length;controls.append(b);
  }
  return controls;
}
function renderPhotos(){
  const scroll=archiveScroll().scrollTop;
  root.replaceChildren(framesTitle(album.name,phone.name+(album.restricted?mediaLabel(' · Закрытый альбом'):'')));
  if(album.mode!=='trash'){
  const filters=el('form','gallery-filter');const date=dateField(mediaLabel('Сюжетная дата'),storyFilter==='unknown'?'':storyFilter);
  filters.append(date.wrap,action(mediaLabel('Без даты'),()=>setFilter('unknown')),action(mediaLabel('Все даты'),()=>setFilter(null)));
  const apply=el('button','primary',mediaLabel('Показать'));apply.type='submit';filters.append(apply);
  filters.onsubmit=e=>{e.preventDefault();setFilter(date.input.value||null).catch(fail);};
  const filterPanel=el('details','filter-panel');filterPanel.open=Boolean(storyFilter);filterPanel.append(el('summary','',mediaLabel('Сюжетная дата')),filters);root.append(filterPanel);
  if(storyFilter)root.append(el('p','muted',storyFilter==='unknown'?mediaLabel('Показаны фотографии без сюжетной даты'):mediaLabel('Сюжетная дата: ')+storyFilter));
  }
  if(author())root.append(selectionControls());
  if(album.mode==='trash')root.append(el('p','muted',mediaLabel('Корзина доступна только автору. Фотографии хранятся до ручного удаления и могут быть восстановлены в исходный альбом.')));
  if(author()&&!album.mode){
    const usage=el('p','muted');
    let maxImageUploadBytes=16*1024*1024,maxVideoUploadBytes=16*1024*1024;
    api('/api/storage').then(v=>{
      if(Number.isSafeInteger(v.maxImageUploadBytes)&&v.maxImageUploadBytes>0)maxImageUploadBytes=v.maxImageUploadBytes;
      if(Number.isSafeInteger(v.maxVideoUploadBytes)&&v.maxVideoUploadBytes>0)maxVideoUploadBytes=v.maxVideoUploadBytes;
      usage.textContent=mediaLabel('Локально: ')+(v.usedBytes/1073741824).toFixed(2)+' / '+(v.quotaBytes/1073741824).toFixed(0)+mediaLabel(' ГиБ')+(Number.isSafeInteger(v.archiveOriginalBytes)?mediaLabel(' · Оригиналы в архиве: ')+(v.archiveOriginalBytes/1073741824).toFixed(2)+mediaLabel(' ГиБ'):'');}).catch(()=>{usage.textContent=mediaLabel('Объём хранилища недоступен');});
    const form=el('form','upload-form');const file=el('input');file.type='file';file.multiple=true;file.accept='image/png,image/jpeg,image/webp,image/gif,video/mp4,.mp4';file.setAttribute('aria-label',mediaLabel('Выберите изображения и видео'));
    const story=dateField(mediaLabel('Дата в истории'),storyFilter==='unknown'?'':storyFilter);
    const source=dateField(mediaLabel('Дата создания исходника'));
    const upload=el('button','primary',mediaLabel('Загрузить'));upload.type='submit';
    const progress=el('p','muted');progress.setAttribute('role','status');
    form.append(file,story.wrap,source.wrap,upload,progress);
    async function runBatch(queue){
      if(busy||!queue.files.length)return;
      busy=true;back.disabled=true;
      for(const field of form.querySelectorAll('input,button'))field.disabled=true;
      const target=photosPath(),current=album,failed=[];let done=0,duplicates=0,queued=0,localPending=0;
      const params=new URLSearchParams();if(queue.storyDate)params.set('storyDate',queue.storyDate);if(queue.sourceDate)params.set('sourceDate',queue.sourceDate);
      try{
        for(let i=0;i<queue.files.length;i++){
          const f=queue.files[i];
          progress.textContent=mediaLabel('Загрузка ')+(i+1)+'/'+queue.files.length+mediaLabel(' · успешно ')+done;
          try{
            if(f.size>(f.type==='video/mp4'||/\.mp4$/i.test(f.name)?maxVideoUploadBytes:maxImageUploadBytes))
              throw new Error(mediaLabel('Файл превышает текущий лимит Telegram для этого пространства.'));
            const url=target+(params.size?'?'+params:'');
            const send=confirmedSha=>api(url,{method:'POST',headers:{'Content-Type':'application/octet-stream',...(confirmedSha?{'X-Confirm-Duplicate-Sha':confirmedSha}:{})},body:f});
            let result=await send();
            while(result.duplicate){
              if(!await warnDuplicate(result,f.name)){duplicates++;break;}
              result=await send(result.sha);
            }
            if(!result.duplicate){
              done++;
              if(result.storageState==='queued')queued++;
              if(result.storageState==='local-pending')localPending++;
            }
          }catch(error){failed.push({file:f,error:error.message||mediaLabel('Ошибка загрузки')});}
        }
      }finally{
        busy=false;back.disabled=false;
        for(const field of form.querySelectorAll('input,button'))field.disabled=false;
      }
      batch=failed.length?{...queue,files:failed.map(x=>x.file),errors:failed}:null;
      notice(mediaLabel('Добавлено: ')+done+mediaLabel('; пропущено дублей: ')+duplicates+mediaLabel('; ошибок: ')+failed.length+(queued?mediaLabel('; ожидают Telegram: ')+queued:'')+(localPending?mediaLabel('; сохранены локально, ждут синхронизации: ')+localPending:''));
      try{await showPhotos(current,{keepFilter:true});}catch(err){fail(err);}
    }
    form.onsubmit=e=>{
      e.preventDefault();if(busy)return;const selected=[...file.files];if(!selected.length)return;
      runBatch({files:selected,storyDate:story.input.value||null,sourceDate:source.input.value||null}).catch(fail);
    };
    if(batch?.files.length){
      const summary=el('p','muted',mediaLabel('Не загружено: ')+batch.files.length+mediaLabel('. Повторить можно только эти файлы, пока открыт альбом.'));
      const errors=el('ul','upload-errors');for(const error of batch.errors.slice(0,20))errors.append(el('li','',error.file.name+' — '+error.error));
      form.append(summary,errors,action(mediaLabel('Повторить ошибки'),()=>runBatch(batch)),action(mediaLabel('Очистить список ошибок'),()=>{batch=null;renderPhotos();}));
    }
    const panel=el('details','manage-panel');panel.open=uploadOpen||Boolean(batch);panel.addEventListener('toggle',()=>{uploadOpen=panel.open;});panel.append(el('summary','',mediaLabel('Добавить фотографии')),el('p','muted',mediaLabel('Фото и MP4 · до 16 МиБ на файл. Видео H.264/AAC, до 60 секунд и Full HD.')),usage,form);root.append(panel);
  }
  if(!photos.length)root.append(el('p','muted',mediaLabel('В этом альбоме пока нет фотографий.')));
  const grid=el('div','grid');
  photos.forEach((p,i)=>{
    const b=action('',()=>{if(busy)return;if(selecting){if(selectedPhotos.has(p.id))selectedPhotos.delete(p.id);else if(selectedPhotos.size<100)selectedPhotos.add(p.id);renderPhotos();}else openViewer(i);},'tile');if(selecting){b.setAttribute('aria-pressed',String(selectedPhotos.has(p.id)));b.classList.toggle('selected-photo',selectedPhotos.has(p.id));}b.dataset.photoId=String(p.id);b.setAttribute('aria-label',mediaLabel('Открыть фотографию ')+(i+1));const img=galleryThumbnail(mediaPath(p,'thumbnail'),'tile:'+p.id,mediaLabel('Фотография ')+(i+1),i<6);b.append(img);if(p.mime==='video/mp4')b.append(el('span','video-mark','▶ '+Math.ceil((p.duration_ms||0)/1000)+mediaLabel(' с')));if(selecting)b.append(el('span','selection-mark',selectedPhotos.has(p.id)?'✓':'○'));if(p.unseen)b.append(el('span','unseen-dot',''));if(p.favorite)b.append(el('span','tile-heart','♥'));if(p.unseen)b.querySelector('.unseen-dot').setAttribute('aria-label',mediaLabel('Новое фото'));grid.append(b);
  });
  const currentAlbum=album,currentEpoch=routeEpoch;
  root.append(galleryRetryButton(()=>currentEpoch===routeEpoch&&view==='photos'&&album===currentAlbum?showPhotos(currentAlbum,{keepFilter:true}):undefined),grid);
  if(cursor)root.append(action(mediaLabel('Ещё фотографии'),async()=>{if(!busy&&await loadPhotos())renderPhotos();}));
  archiveScroll().scrollTop=scroll;
}
function transform(){
  const w=photo.clientWidth,h=photo.clientHeight,iw=photo.naturalWidth,ih=photo.naturalHeight;
  const fit=w&&h&&iw&&ih?Math.min(w/iw,h/ih):0;
  const bx=Math.max(0,(iw*fit*zoom-stage.clientWidth)/2),by=Math.max(0,(ih*fit*zoom-stage.clientHeight)/2);
  panX=Math.max(-bx,Math.min(bx,panX));panY=Math.max(-by,Math.min(by,panY));
  photo.style.transform='translate('+panX+'px,'+panY+'px) scale('+zoom+')';
  stage.classList.toggle('image-zoomed',zoom>1);
}
function resetZoom(){zoom=1;panX=0;panY=0;transform();}
function setZoom(next,anchor=null){
  if(!Number.isFinite(next)||!video.hidden)return;
  const previous=zoom;zoom=Math.min(4,Math.max(1,next));
  if(anchor&&previous!==zoom){
    const b=stage.getBoundingClientRect(),x=anchor.x-b.left-b.width/2,y=anchor.y-b.top-b.height/2;
    panX=x+(panX-x)*zoom/previous;panY=y+(panY-y)*zoom/previous;
  }
  if(zoom===1){panX=0;panY=0;}transform();
}
photo.addEventListener('load',transform);
if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(viewer.open&&video.hidden)transform();}).observe(stage);
function openViewer(i){index=i;document.querySelector('#viewerOptions').open=false;document.querySelector('#details').open=false;setViewerImmersive(false);renderViewer();if(!viewer.open)viewer.showModal();}
function dropViewerImage(path){
  const item=viewerImages.get(path);if(!item)return;
  viewerImages.delete(path);item.controller.abort();if(item.url)URL.revokeObjectURL(item.url);
}
function clearViewerImages(){
  viewerLoadId++;viewerPath=null;
  photo.removeAttribute('src');delete photo.dataset.originalPath;delete photo.dataset.mediaState;
  for(const path of viewerImages.keys())dropViewerImage(path);
}
function clearViewerMedia(){
  cancelGalleryThumbJobs(job=>job.key.startsWith('film:'));
  document.querySelector('#filmstrip').replaceChildren();
  clearViewerImages();video.onloadeddata=null;video.onerror=null;video.pause();video.removeAttribute('src');video.removeAttribute('poster');video.load();
}
function loadViewerImage(path){
  const cached=viewerImages.get(path);if(cached&&(!cached.url||Date.now()<cached.expires))return cached.promise;
  if(cached)dropViewerImage(path);
  const controller=new AbortController(),item={controller,url:null};
  viewerImages.set(path,item);
  item.promise=(async()=>{
    let candidate=null;
    const timeout=setTimeout(()=>controller.abort(),30000);
    try{
      const response=await fetch(path,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
      if(controller.signal.aborted)return null;
      if(response.status===401){expireArchiveSession();return null;}
      if(response.status===403||response.status===404)return {denied:true};
      if(!response.ok)return null;
      const length=Number(response.headers.get('content-length'));
      if(length>VIEWER_IMAGE_LIMIT)return null;
      const blob=await response.blob();
      if(controller.signal.aborted||blob.size>VIEWER_IMAGE_LIMIT||!blob.type.startsWith('image/'))return null;
      candidate=URL.createObjectURL(blob);
      const decoded=new Image();decoded.src=candidate;await decoded.decode();
      if(controller.signal.aborted||viewerImages.get(path)!==item)return null;
      item.url=candidate;item.expires=Date.now()+VIEWER_IMAGE_TTL;candidate=null;return item;
    }catch{return null;}
    finally{
      clearTimeout(timeout);if(candidate)URL.revokeObjectURL(candidate);
      if(!item.url&&viewerImages.get(path)===item)viewerImages.delete(path);
    }
  })();
  return item.promise;
}
function showViewerImage(current,source,mark){
  const loadId=++viewerLoadId,epoch=routeEpoch;
  viewerPath=source;photo.dataset.originalPath=source;photo.dataset.mediaState='preview';
  // The next frame is the normal swipe direction; prioritize it over the
  // previous frame. On Save-Data connections do not prefetch full originals.
  const neighbors=[photos[index+1],photos[index-1]].filter(p=>p&&p.mime!=='video/mp4').map(p=>mediaPath(p,'original'));
  for(const [path,item] of viewerImages)if((path!==source&&(!neighbors.includes(path)||!item.url))||(item.url&&Date.now()>=item.expires))dropViewerImage(path);
  const ready=viewerImages.get(source)?.url;
  photo.src=ready||mediaPath(current,'thumbnail');
  const active=()=>viewer.open&&!document.hidden&&epoch===routeEpoch&&loadId===viewerLoadId&&viewerPath===source;
  // A visible, authorised preview counts even when the original is still in flight.
  // Never run this for the grid, filmstrip or the adjacent image prefetch.
  function acknowledgeDisplay(){
    const src=photo.src;
    void photo.decode().then(()=>requestAnimationFrame(()=>{
      if(active()&&photo.currentSrc===src&&photo.naturalWidth&&!photo.hidden)void mark();
    })).catch(()=>{}); // Replacing a preview can cancel its decode.
  }
  acknowledgeDisplay();
  void loadViewerImage(source).then(result=>{
    if(!active())return;
    if(result?.denied){photo.removeAttribute('src');photo.dataset.mediaState='denied';notice(interfaceLocale==='en'?'Photo unavailable':'Фотография недоступна');return;}
    if(!result?.url){photo.dataset.mediaState='preview-error';notice(interfaceLocale==='en'?'Original did not load. Open the photo again.':'Оригинал не загрузился. Откройте фото повторно.');return;}
    photo.src=result.url;photo.dataset.mediaState='original';
    acknowledgeDisplay();
    // One adjacent original at a time; ready entries are limited to current ±1.
    const next=neighbors.find(path=>!viewerImages.has(path));
    if(next&&!navigator.connection?.saveData)void loadViewerImage(next);
  });
}
function setViewerImmersive(value){
  if(value)document.querySelector('#viewerOptions').open=false;
  viewer.classList.toggle('immersive',value);
  const button=document.querySelector('#toggleViewerChrome');
  button.setAttribute('aria-pressed',String(value));
  button.setAttribute('aria-label',desktopHost?(value?mediaLabel('Вернуться в телефон'):mediaLabel('На весь экран')):(value?mediaLabel('Показать элементы управления'):mediaLabel('Скрыть элементы управления')));
  requestAnimationFrame(()=>{if(viewer.open)transform();});
  button.textContent=value?'⊞':'⛶';
}
document.querySelector('#toggleViewerChrome').onclick=()=>setViewerImmersive(!viewer.classList.contains('immersive'));
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)clearViewerImages();
  else if(viewer.open&&photos[index]?.mime!=='video/mp4')renderViewer();
});
window.addEventListener('pagehide',clearViewerImages);
function renderViewer(){
  const current=photos[index];if(!current)return;
  const isVideo=current.mime==='video/mp4',source=mediaPath(current,'original'),epoch=routeEpoch;
  const sameVideo=isVideo&&video.getAttribute('src')===source,sameImage=!isVideo&&viewerPath===source;
  if(!sameVideo&&!sameImage){document.querySelector('#viewerOptions').open=false;pointers.clear();start=null;pinch=false;resetZoom();}
  if(isVideo&&!sameVideo){clearViewerMedia();setViewerImmersive(false);}
  if(!isVideo&&video.hasAttribute('src')){video.onloadeddata=null;video.onerror=null;video.pause();video.removeAttribute('src');video.removeAttribute('poster');video.load();}
  photo.hidden=isVideo;video.hidden=!isVideo;stage.classList.toggle('video-stage',isVideo);
  for(const id of ['zoomIn','zoomOut'])document.querySelector('#'+id).disabled=isVideo;
  const mark=async()=>{
    if(!current.unseen||pendingViews.has(current)||document.hidden||epoch!==routeEpoch||
       !viewer.open||photos[index]!==current||album.mode==='trash')return;
    pendingViews.add(current);
    try{
      await post(photoActionPath(current,'viewed'),{});
      current.unseen=false;
      viewRevision++;
      if(view==='photos'){
        const displayed=photos.find(p=>p.id===current.id);
        if(displayed){
          displayed.unseen=false;
          root.querySelector('.tile[data-photo-id="'+current.id+'"] .unseen-dot')?.remove();
        }
      }else refreshWhenVisible();
    }catch(error){
      if(epoch===routeEpoch&&role)notice(mediaLabel('Не удалось сохранить просмотр. Откройте снимок повторно.'));
    }finally{pendingViews.delete(current);}
  };
  if(isVideo){
    video.poster=mediaPath(current,'thumbnail');video.onloadeddata=mark;
    video.onerror=()=>{if(viewer.open&&epoch===routeEpoch)notice(mediaLabel('Не удалось воспроизвести видео на этом устройстве'));};
    if(!sameVideo)video.src=source;
    if(video.readyState>=2)mark();
  }else{
    if(!sameImage||photo.dataset.mediaState==='preview-error'||photo.dataset.mediaState==='denied')showViewerImage(current,source,mark);
  }
  position.textContent=(index+1)+' / '+photos.length+(cursor?'+':'');
  const remove=document.querySelector('#deletePhoto');remove.hidden=!author()||album.mode==='trash';
  remove.replaceChildren(icon('trash'),el('span','viewer-tool-label',mediaLabel('Удалить')));
  remove.onclick=()=>{document.querySelector('#viewerOptions').open=false;confirmPhotoDelete(current);};
  const favorite=document.querySelector('#favoritePhoto');favorite.textContent=current.favorite?'♥':'♡';favorite.disabled=!author()||album.mode==='trash';favorite.setAttribute('aria-pressed',String(Boolean(current.favorite)));
  favorite.onclick=async()=>{if(!author())return;favorite.disabled=true;try{await post(photoActionPath(current,'favorite'),{favorite:!current.favorite});current.favorite=current.favorite?0:1;
    const tile=root.querySelector('.tile[data-photo-id="'+current.id+'"]');
    tile?.querySelector('.tile-heart')?.remove();
    if(current.favorite)tile?.append(el('span','tile-heart','♥'));
    renderViewer();}catch(e){fail(e);}finally{favorite.disabled=false;}};
  const strip=document.querySelector('#filmstrip');cancelGalleryThumbJobs(job=>job.key.startsWith('film:'));strip.replaceChildren();for(let i=Math.max(0,index-12);i<Math.min(photos.length,index+13);i++){const b=action('',()=>{index=i;renderViewer();},'film-frame'+(i===index?' selected':''));b.setAttribute('aria-label',mediaLabel('Фото ')+(i+1));if(i===index)b.setAttribute('aria-current','true');const img=galleryThumbnail(mediaPath(photos[i],'thumbnail'),'film:'+photos[i].id,'',i===index);b.append(img);if(photos[i].mime==='video/mp4')b.append(el('span','video-mark','▶'));strip.append(b);}strip.querySelector('.selected')?.scrollIntoView({block:'nearest',inline:'center'});
  const metadata=document.querySelector('#photoMetadata'),details=document.querySelector('#details'),options=document.querySelector('#viewerOptions'),menu=document.querySelector('#viewerPhotoActions');
  menu.replaceChildren();
  const dates=el('dl','photo-date-list');
  for(const [label,value] of [[mediaLabel('Сюжетная дата'),current.story_date],[mediaLabel('Дата исходника'),current.source_date],[mediaLabel('Добавлено'),current.created_at.slice(0,10)]]){
    dates.append(el('dt','',label),el('dd','',value||mediaLabel('Не указана')));
  }
  metadata.replaceChildren(dates);
  const menuAction=(label,fn)=>menu.append(action(label,()=>{
    options.open=false;options.querySelector('summary').focus({preventScroll:true});return fn();
  },'velour-plain'));
  const showEditor=(...nodes)=>{metadata.replaceChildren(...nodes);details.open=true;if(keyboardNavigation)details.querySelector('summary').focus({preventScroll:true});};
  if(album.mode==='trash'){
    metadata.replaceChildren(el('span','muted',mediaLabel('Исходный альбом: ')+current.album_name),action(mediaLabel('Восстановить'),()=>applyPhotoBatch('restore',[current.id])),action(mediaLabel('Удалить навсегда'),()=>applyPhotoBatch('purge',[current.id])));
    document.querySelector('#details').open=true;document.querySelector('#prev').disabled=index===0;document.querySelector('#next').disabled=index===photos.length-1&&!cursor;return;
  }
  if(author())menuAction(mediaLabel('Даты'),()=>{
    const contextAlbum=album,contextEpoch=routeEpoch;
    const form=el('form','date-editor');const story=dateField(mediaLabel('Дата в истории'),current.story_date),source=dateField(mediaLabel('Дата создания исходника'),current.source_date);
    const save=el('button','primary',mediaLabel('Сохранить даты'));save.type='submit';form.append(story.wrap,source.wrap,save,action(mediaLabel('Отмена'),renderViewer));
    form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{
      await post(photoActionPath(current,'dates'),{storyDate:story.input.value||null,sourceDate:source.input.value||null});
      if(contextEpoch!==routeEpoch||view!=='photos'||album!==contextAlbum||!viewer.open)return;
      closeViewer({refresh:false});await showPhotos(contextAlbum,{keepFilter:true});
    }catch(error){fail(error);save.disabled=false;}};
    showEditor(form);
  });
  if(author()){
    menuAction(mediaLabel('Обложка альбома'),async()=>{await post('/api/albums/'+current.album_id+'/settings',{coverId:current.id});notice(mediaLabel('Обложка сохранена'));});
    menuAction(mediaLabel('Перенести / копировать'),async()=>{
      const contextAlbum=album,contextEpoch=routeEpoch,contextPhone=phone.id;
      const data=await api('/api/phones/'+contextPhone+'/albums'),source=data.items.find(a=>a.id===current.album_id);
      if(contextEpoch!==routeEpoch||album!==contextAlbum||!source||photos[index]?.id!==current.id||!viewer.open)return;
      showEditor(albumTransferForm(source,data.items,current.id,async({refreshAppearance})=>{
        if(contextEpoch!==routeEpoch||album!==contextAlbum)return;
        if(viewer.open)closeViewer({refresh:false});
        await showPhotos(contextAlbum,{keepFilter:true,refreshAppearance});
      }),action(mediaLabel('Отмена'),renderViewer));
    });
  }
  if(author()&&!isVideo)for(const [kind,label] of [['lockscreen',mediaLabel('На экран блокировки')],['wallpaper',mediaLabel('На домашний экран')],['avatar',mediaLabel('Установить аватар')]])menuAction(label,async()=>{phone=await post('/api/phones/'+phone.id+'/appearance',{kind,photoId:current.id,appearanceDate});notice(appearanceDate?mediaLabel('Сохранено с ')+appearanceDate:mediaLabel('Сохранено'));});
  if(!isVideo)menuAction(mediaLabel('На фотовиджет'),()=>{const ref={id:Number(current.id),album_id:Number(current.album_id||album?.id)};if(!Number.isSafeInteger(ref.id)||!Number.isSafeInteger(ref.album_id))return;const p=phone;if(saveWidget(p,{photo:ref})){const cfg=homeConfig(p);if(!cfg.widgets.includes('photo'))saveHome(p,{widgets:[...cfg.widgets,'photo']});notice(mediaLabel('Фото виджета сохранено на этом устройстве'));}});
  document.querySelector('#prev').disabled=index===0;document.querySelector('#next').disabled=index===photos.length-1&&!cursor;
}
function confirmPhotoDelete(current){
  if(!author()||busy)return;
  const dialog=document.querySelector('#deleteConfirm'),cancel=document.querySelector('#cancelDelete'),confirm=document.querySelector('#confirmDelete');
  cancel.onclick=()=>dialog.close();
  confirm.onclick=async()=>{
    if(busy)return;busy=true;confirm.disabled=true;cancel.disabled=true;
    try{
      const result=await post('/api/phones/'+phone.id+'/photo-batch',{ids:[current.id],operation:'trash'});
      phone=appearanceDate||phone.wallpaperPair?await api('/api/phones/'+phone.id+'/appearance'+appearanceQuery()):result.phone;dialog.close();closeViewer({refresh:false});await showPhotos(album,{keepFilter:true});notice(mediaLabel('Фотография перемещена в корзину'));
    }catch(error){dialog.close();fail(error);}
    finally{busy=false;confirm.disabled=false;cancel.disabled=false;}
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.showModal();
}
async function navigate(delta){
  if(delta===1&&index===photos.length-1&&cursor){if(await loadPhotos())renderPhotos();}
  const n=index+delta;if(n>=0&&n<photos.length){index=n;renderViewer();}
}
function closeViewer({refresh=true}={}){
  document.querySelector('#viewerOptions').open=false;viewer.close();clearViewerMedia();
  if(refresh&&view==='photos'&&album?.mode==='favorites')showPhotos(album,{keepFilter:true}).catch(fail);
}
document.querySelector('#closeViewer').onclick=()=>closeViewer();
document.querySelector('#prev').onclick=()=>navigate(-1).catch(fail);
document.querySelector('#next').onclick=()=>navigate(1).catch(fail);
document.querySelector('#zoomOut').onclick=()=>setZoom(zoom/1.4);
document.querySelector('#zoomIn').onclick=()=>setZoom(zoom*1.4);
viewer.addEventListener('close',()=>{if(!viewer.open){pointers.clear();start=null;pinch=false;resetZoom();clearViewerMedia();}});
viewer.addEventListener('cancel',e=>{e.preventDefault();const options=document.querySelector('#viewerOptions');if(options.open){options.open=false;options.querySelector('summary').focus();}else if(!busy)closeViewer();});
viewer.addEventListener('keydown',e=>{
  if(!video.hidden||e.defaultPrevented||e.target.closest('input,textarea,select,[contenteditable=true]')||document.querySelector('#deleteConfirm[open],#galleryConfirm[open],#duplicateConfirm[open]'))return;
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();navigate(e.key==='ArrowLeft'?-1:1).catch(fail);}
  else if(['+','=','Add'].includes(e.key)){e.preventDefault();setZoom(zoom*1.4);}
  else if(['-','_','Subtract'].includes(e.key)){e.preventDefault();setZoom(zoom/1.4);}
  else if(e.key==='0'){e.preventDefault();resetZoom();}
});
// Consume wheel zoom over the image, never over video or elsewhere in the
// application. Browser accessibility zoom outside the viewer is intact.
stage.addEventListener('wheel',e=>{
  if(!viewer.open||!video.hidden||e.deltaY===0||document.querySelector('#deleteConfirm[open],#galleryConfirm[open],#duplicateConfirm[open]'))return;
  e.preventDefault();
  const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?stage.clientHeight:1);
  setZoom(zoom*Math.exp(Math.max(-1,Math.min(1,-delta*.002))),{x:e.clientX,y:e.clientY});
},{passive:false});
const pointers=new Map();let start=null,pinch=false,pinchDistance=0,pinchZoom=1;
function distance(){const [a,b]=[...pointers.values()];return Math.hypot(a.x-b.x,a.y-b.y);}
stage.addEventListener('pointerdown',e=>{
  if(!video.hidden||(e.pointerType==='mouse'&&e.button!==0))return;
  document.querySelector('#viewerOptions').open=false;
  stage.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size===1){start={x:e.clientX,y:e.clientY};pinch=false;}
  if(pointers.size===2){pinch=true;pinchDistance=distance();pinchZoom=zoom;}
});
stage.addEventListener('pointermove',e=>{
  if(!pointers.has(e.pointerId))return;const old=pointers.get(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size===2&&pinchDistance>0){setZoom(pinchZoom*distance()/pinchDistance);}
  else if(pointers.size===1&&zoom>1){panX+=e.clientX-old.x;panY+=e.clientY-old.y;transform();}
});
function pointerEnd(e){
  if(!pointers.has(e.pointerId))return;pointers.delete(e.pointerId);
  if(!pointers.size){
    if(e.type==='pointerup'&&!pinch&&zoom===1&&start&&Math.abs(e.clientX-start.x)>60&&Math.abs(e.clientY-start.y)<100&&Math.abs(e.clientX-start.x)>Math.abs(e.clientY-start.y)*1.25){const delta=e.clientX<start.x?1:-1;if(delta<0?index>0:index<photos.length-1||cursor)playCue(phone,delta<0?'back':'open');navigate(delta).catch(fail);}
    else if(e.type==='pointerup'&&e.pointerType==='touch'&&!pinch&&zoom===1&&start&&Math.abs(e.clientY-start.y)>60&&Math.abs(e.clientY-start.y)>Math.abs(e.clientX-start.x)*1.5){
      const details=document.querySelector('#details');
      if(e.clientY<start.y){setViewerImmersive(false);details.open=true;}
      else if(album?.mode!=='trash')details.open=false;
    }
    else if(e.type==='pointerup'&&!pinch&&zoom===1&&start&&Math.abs(e.clientX-start.x)<12&&Math.abs(e.clientY-start.y)<12)setViewerImmersive(!viewer.classList.contains('immersive'));
    start=null;pinch=false;
  }
}
stage.addEventListener('pointerup',pointerEnd);stage.addEventListener('pointercancel',pointerEnd);
let backPending=false;
async function goBack(){if(backPending)return;backPending=true;try{return await navigateBack();}finally{backPending=false;}}
async function navigateBack(){if(handsetPicker){closeHandsetPicker();return;}if(recentDialog){closeRecentApps();return;}if(interlocutorDialog){interlocutorDialog.requestClose();return;}if(privateAIDialog){privateAIDialog.close();return;}if(studioDialog){studioDialog.close();return;}const sourceDialog=root.querySelector('.dossier-source-dialog[open],.dossier-avatar-dialog[open]');if(sourceDialog){sourceDialog.close();return;}if(document.querySelector('#galleryConfirm').open){closeGalleryConfirmation();return;}if(phone&&view!=='phone'&&view!=='lock'&&!back.disabled)playCue(phone,'back');const duplicate=document.querySelector('#duplicateConfirm');if(duplicate.open){duplicate.close('skip');return;}const confirmation=document.querySelector('#deleteConfirm');if(confirmation.open){if(!busy)confirmation.close();return;}if(viewer.open){const options=document.querySelector('#viewerOptions');if(options.open){options.open=false;options.querySelector('summary').focus({preventScroll:true});}else closeViewer();return;}if(back.disabled)return;const creation=view==='albums'?root.querySelector('.frames-create[open]'):view==='phones'?root.querySelector('.entry-create[open]'):null;if(creation){creation.querySelector('form')?.reset();creation.open=false;return;}const guestPanel=view==='messenger'&&root.querySelector('.tact-guest-create[open]');if(guestPanel){guestPanel.returnToCompose();return;}const chatSettings=view==='chat'&&root.querySelector('.chat-organization[open]');if(chatSettings){chatSettings.open=false;chatSettings.querySelector('summary').focus({preventScroll:true});return;}const cropPanel=view==='settings'&&root.querySelector('.settings-group[open] .crop-editor[open]');if(cropPanel){cropPanel.closeCrop?.();return;}const settingSection=view==='settings'&&root.querySelector('.settings-group[open]');if(settingSection){settingSection.open=false;return;}const composePanel=view==='messenger'&&root.querySelector('.tact-create[open]');if(composePanel){composePanel.open=false;return;}const textEditor=view==='text-app'&&root.querySelector('.text-record-editor[open]');if(textEditor){textEditor.cancelEdit?.();return;}const localDisclosure=view==='still'?root.querySelector('.still-directory[open]'):view==='calendar'?root.querySelector('.calendar-month-picker[open]'):null;if(localDisclosure){localDisclosure.open=false;localDisclosure.querySelector('summary')?.focus({preventScroll:true});return;}const openActions=view==='chat'&&root.querySelector('.chat-message-actions[open]');if(openActions){closeMessageActions(openActions,true);return;}if(dossierRelationBack?.epoch===routeEpoch&&(dossierRelationBack.kind==='profile'||view==='lock')){const cb=dossierRelationBack.returnTo;dossierRelationBack=null;return cb();}if(chronicleSourceBack?.epoch===routeEpoch){const cb=chronicleSourceBack.returnTo;chronicleSourceBack=null;return cb();}if(view==='photos')await showAlbums();else if(view==='chat')await showConversations();else if(view==='home-editor'){if(homeEditorOrigin==='settings')showSettings();else if(homeEditorOrigin==='app-library')showAppLibrary();else showPhone(phone);}else if(view==='albums'||view==='settings'||view==='messenger'||view==='app-library'||view==='chronicle'||view==='calendar'||view==='still'||view==='text-app')showPhone(phone);else if(view==='phone')showLock(phone,{sound:true});else if(view==='hardware')showLock(phone);else await showPhones();}
back.onclick=()=>goBack().catch(fail);webapp?.BackButton?.onClick(()=>goBack().catch(fail));
document.addEventListener('keydown',e=>{
  // Native mobile Back, native dialogs, and focused input widgets own their keys.
  if(e.key!=='Escape'||e.defaultPrevented||nativeBackAvailable()||!role||view==='phones'||document.querySelector('dialog[open]')||e.target.closest?.('input,textarea,select,[contenteditable=true]'))return;
  e.preventDefault();void goBack().catch(fail);
});
async function showBrowserLogin(message=tr('loginPrompt')){
  syncSystemNavigation('phones');
  delete document.body.dataset.screen;document.body.classList.remove('desktop-handset-active');back.hidden=true;roleLabel.hidden=true;
  const panel=el('section','entry-intro browser-login');
  panel.append(el('h1','','Velour'),el('p','muted',message));
  root.replaceChildren(panel);
  try{
    const response=await fetch('/api/browser-login',{credentials:'same-origin',cache:'no-store'});
    if(!response.ok)throw Error('Login unavailable');
    const config=await response.json();
    if(role||!panel.isConnected)return;
    if(config.enabled!==true){
      panel.append(el('p','muted',tr('telegramOnly')));return;
    }
    const signIn=action(tr('login'),async()=>{
      signIn.disabled=true;
      try{
        const data=await api('/api/browser-login/start',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({personal:personalMode})},false);
        const destination=new URL(data.authorizationUrl);
        if(destination.origin!=='https://oauth.telegram.org'||destination.pathname!=='/auth'||
          destination.username||destination.password)throw Error(localizedError('Некорректный адрес входа.'));
        location.assign(destination.href);
      }finally{signIn.disabled=false;}
    },'primary');
    panel.append(signIn);
  }catch{
    if(!role&&panel.isConnected)panel.append(el('p','muted',tr('loginUnavailable')),
      action(tr('retry'),()=>showBrowserLogin(message),'primary'));
  }
}
function confirmLocale(){
  if(interfaceLocale)return Promise.resolve();
  document.body.dataset.screen='age-notice';back.hidden=true;roleLabel.hidden=true;
  const panel=el('section','adult-notice locale-notice');
  panel.append(el('span','adult-wordmark','VELOUR'),el('h1','','Выберите язык'),el('p','','Choose your language'));
  return new Promise(resolve=>{
    for(const [value,label] of [['ru','Русский'],['en','English']]){
      const button=action(label,()=>{
        if(!selectLocale(value))return;
        delete document.body.dataset.screen;root.replaceChildren(el('p','muted',tr('loading')));resolve();
      },'velour-plain adult-decline locale-choice');
      button.lang=value;button.dataset.locale=value;panel.append(button);
    }
    root.replaceChildren(panel);
  });
}
const adultNoticeKey='velour.adult-notice.v1';
function confirmAdultNotice(){
  try{if(localStorage.getItem(adultNoticeKey)==='accepted')return Promise.resolve(true);}catch{}
  document.body.dataset.screen='age-notice';
  back.hidden=true;roleLabel.hidden=true;
  const panel=el('section','adult-notice');
  const mark=el('span','adult-wordmark','VELOUR');
  const age=el('span','adult-age','18+');
  const heading=el('h1','',tr('adult'));
  const message=el('p','',tr('adultMessage'));
  const prompt=el('p','adult-prompt',tr('adultPrompt'));
  return new Promise(resolve=>{
    const yes=action(tr('adultYes'),()=>{
      try{localStorage.setItem(adultNoticeKey,'accepted');}catch{}
      delete document.body.dataset.screen;
      root.replaceChildren(el('p','muted',tr('loading')));
      resolve(true);
    },'primary adult-accept');
    const no=action(tr('adultNo'),()=>{
      panel.replaceChildren(mark,age,el('h1','',tr('denied')),el('p','',tr('adultDenied')));
      resolve(false);
      try{webapp?.close?.();}catch{}
    },'velour-plain adult-decline');
    panel.append(mark,age,heading,message,prompt,yes,no);
    root.replaceChildren(panel);
  });
}
async function boot(){
  webapp?.ready?.();webapp?.expand?.();syncFullscreen();
  await confirmLocale();
  if(!await confirmAdultNotice())return;
  try{
    let resume=false;
    try{const marker=JSON.parse(sessionStorage.getItem('velour.workspace.switch')||'null');sessionStorage.removeItem('velour.workspace.switch');resume=marker?.target===location.search&&Number.isFinite(marker.at)&&Date.now()-marker.at>=0&&Date.now()-marker.at<30000;}catch{}
    let session;
    if(browserHost){
      const url=new URL(location.href),failed=url.searchParams.get('login')==='failed';
      if(url.searchParams.has('login')){url.searchParams.delete('login');history.replaceState(null,'',url.href);}
      const response=await fetch('/api/me',{credentials:'same-origin',cache:'no-store'});
      if(response.status===401)return await showBrowserLogin(failed?tr('loginFailed'):undefined);
      if(!response.ok)throw Error(localizedError('Не удалось проверить сессию.'));
      session=await response.json();
    }else{
      if(resume){try{session=await api('/api/me');}catch{}}
      if(!session){if(!webapp?.initData)throw new Error(localizedError('Откройте мини-приложение через Telegram.'));session=await post('/api/session',{initData:webapp.initData});}
    }
    if(document.body.hasAttribute('data-entry-art'))document.body.dataset.screen='entry-loading';
    // Both reads use the established server-side session. Do not render
    // personal data or enable refresh handlers until its preference scope is known.
    const [context,result]=await Promise.all([
      personalMode?api('/api/personal/context'):null,
      api('/api/phones'+appearanceQuery())
    ]);
    if(personalMode)personalScope=context.scope;
    role=session.role;editablePhones=new Set(session.editablePhones??[]);privateAICapable=session.privateAI===true&&role==='author';sharedAICapable=session.sharedAISessions===true;sharedAITurnCapable=sharedAICapable&&session.sharedAITurns===true;interlocutorCapable=session.interlocutors===true&&role==='author';
    syncWorkspaceRole();
    paintPhones(result.items);
    // Request native fullscreen once after the authorized entry is ready; expanded clients still work.
    immersive();
  }catch(err){
    delete document.body.dataset.screen;
    root.replaceChildren(header(localizedError('Закрытый архив'),localizedError(err?.message||'Доступ недоступен.')));
    if(browserHost&&!role)root.append(action(tr('retry'),()=>location.reload(),'primary'));
  }
}
boot();
