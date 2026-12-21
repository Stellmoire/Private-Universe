const root=document.querySelector('#root'),status=document.querySelector('#status'),back=document.querySelector('#back'),roleLabel=document.querySelector('#role');
const viewer=document.querySelector('#viewer'),stage=document.querySelector('#stage'),photo=document.querySelector('#photo'),position=document.querySelector('#position');
const webapp=window.Telegram?.WebApp;
let role=null,phones=[],phone=null,album=null,photos=[],cursor=null,view='phones',index=0,zoom=1,panX=0,panY=0,statusTimer,routeEpoch=0,busy=false,storyFilter=null,batch=null;
const author=()=>role==='author';
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
function action(text,fn,cls=''){const b=el('button',cls,text);b.type='button';b.addEventListener('click',()=>Promise.resolve(fn()).catch(fail));return b;}
function notice(text){status.textContent=text;clearTimeout(statusTimer);if(text)statusTimer=setTimeout(()=>status.textContent='',5500);}
function fail(error){notice(error?.message||'Не удалось выполнить действие');}
function header(title,desc){const h=el('div');h.append(el('h1','',title));if(desc)h.append(el('p','muted',desc));return h;}
async function api(path,options={}){
  const res=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});
  if(!res.ok){
    if(res.status===401)throw new Error('Сессия истекла. Откройте приложение заново.');
    if(res.status===403)throw new Error('Доступ запрещён.');
    if(res.status===413)throw new Error('Файл превышает лимит 16 МБ.');
    if(res.status===507)throw new Error('Лимит хранилища или свободного места достигнут.');
    if(res.status===422)throw new Error('Формат не поддерживается или файл повреждён.');
    throw new Error('Не удалось выполнить запрос ('+res.status+').');
  }
  return res.json();
}
const post=(path,value)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
function setView(next){routeEpoch++;view=next;back.hidden=next==='phones';if(webapp?.BackButton){if(back.hidden)webapp.BackButton.hide();else webapp.BackButton.show();}return routeEpoch;}
function row(label,sub,fn,initial){
  const b=action('',fn,'item');
  const labelNode=el('span','',label);
  if(sub)labelNode.append(el('span','sub',sub));
  b.append(el('span','initial',initial),labelNode,el('span','arrow','›'));return b;
}
function createForm(label,submit,{restricted=false}={}){
  const form=el('form');const input=el('input');input.type='text';input.placeholder=label;input.setAttribute('aria-label',label);input.required=true;input.maxLength=100;
  const save=el('button','primary','Создать');save.type='submit';form.append(input);
  let checkbox;
  if(restricted){const l=el('label');checkbox=el('input');checkbox.type='checkbox';l.append(checkbox,document.createTextNode('Закрытый альбом · только автор'));form.append(l);}
  form.append(save);
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{await submit(input.value,Boolean(checkbox?.checked));}catch(err){fail(err);}finally{save.disabled=false;}};
  return form;
}
async function showPhones(){
  const epoch=setView('phones');phone=null;album=null;root.replaceChildren(header('Телефоны','Выберите персонажа'));
  const result=await api('/api/phones');if(epoch!==routeEpoch)return;phones=result.items;
  const list=el('div','list');
  for(const p of phones)list.append(row(p.name,'Открыть телефон',()=>showPhone(p),p.name.slice(0,1).toUpperCase()));
  if(!phones.length)list.append(el('p','muted','Телефоны пока не созданы.'));
  root.append(list);
  if(author())root.append(createForm('Имя персонажа',async name=>{await post('/api/phones',{name});await showPhones();}));
}
const apps=[['messenger','Telegram','↗'],['social','Instagram','◎'],['gallery','Галерея','▧'],['calendar','Календарь','▦'],['music','Музыка','♫'],['mail','Почта','✉'],['news','Новости','≡'],['settings','Настройки','⚙']];
function appButton(a){const b=action('',()=>showAlbums(),'app');b.dataset.kind=a[0];b.append(el('span','app-icon',a[2]),el('span','',a[1]));if(a[0]!=='gallery'){b.disabled=true;b.title='Запланировано';b.setAttribute('aria-label',a[1]+' — запланировано');}return b;}
function updateClock(){const now=new Date();const time=document.querySelector('#clock-time'),date=document.querySelector('#clock-date');if(time)time.textContent=now.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});if(date)date.textContent=now.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'});}
setInterval(updateClock,1000);
function showPhone(p){
  phone=p;album=null;batch=null;setView('phone');
  const screen=el('section','phone');
  const clock=el('div','clock');const time=el('strong');time.id='clock-time';const date=el('span');date.id='clock-date';clock.append(time,date,el('p','phone-name',p.name));
  const grid=el('div','apps');for(const a of apps)grid.append(appButton(a));
  const dock=el('div','dock');for(const i of [0,1,2,5])dock.append(appButton(apps[i]));
  screen.append(clock,grid,el('p','hint','Галерея доступна · остальные приложения в разработке'),dock);
  root.replaceChildren(screen);updateClock();
}
async function showAlbums(){
  const epoch=setView('albums');album=null;batch=null;root.replaceChildren(header('Галерея',phone.name));
  const items=(await api('/api/phones/'+phone.id+'/albums')).items;if(epoch!==routeEpoch)return;
  const list=el('div','list');
  for(const a of items)list.append(row(a.name,a.restricted?'Закрытый альбом':'Альбом',()=>showPhotos(a),'▧'));
  if(!items.length)list.append(el('p','muted','Пока нет альбомов.'));
  root.append(list);
  if(author())root.append(createForm('Название альбома',async(name,restricted)=>{await post('/api/phones/'+phone.id+'/albums',{name,restricted});await showAlbums();},{restricted:true}));
}
const photosPath=()=>'/api/albums/'+album.id+'/photos';
const mediaPath=(p,kind)=>photosPath()+'/'+p.id+'/'+kind;
async function loadPhotos(){
  const epoch=routeEpoch,target=photosPath(),before=cursor;
  const params=new URLSearchParams();if(before)params.set('before',before);if(storyFilter)params.set('storyDate',storyFilter);
  const data=await api(target+(params.size?'?'+params:''));
  if(epoch!==routeEpoch || target!==photosPath() || before!==cursor)return false;
  photos.push(...data.items);cursor=data.next;return true;
}
async function showPhotos(a,{keepFilter=false}={}){
  if(album?.id!==a.id){batch=null;}if(!keepFilter)storyFilter=null;album=a;setView('photos');photos=[];cursor=null;root.replaceChildren(header(a.name,'Загрузка…'));if(await loadPhotos())renderPhotos();
}
function dateField(label,value=''){
  const wrap=el('label','date-field');wrap.append(document.createTextNode(label));
  const input=el('input');input.type='date';input.min='0001-01-01';input.max='9999-12-31';input.value=value||'';input.setAttribute('aria-label',label);
  wrap.append(input);return {wrap,input};
}
async function setFilter(value){if(busy)return;storyFilter=value;await showPhotos(album,{keepFilter:true});}
function renderPhotos(){
  root.replaceChildren(header(album.name,phone.name+(album.restricted?' · Закрытый альбом':'')));
  const filters=el('form','gallery-filter');const date=dateField('Сюжетная дата',storyFilter==='unknown'?'':storyFilter);
  filters.append(date.wrap,action('Без даты',()=>setFilter('unknown')),action('Все даты',()=>setFilter(null)));
  const apply=el('button','primary','Показать');apply.type='submit';filters.append(apply);
  filters.onsubmit=e=>{e.preventDefault();setFilter(date.input.value||null).catch(fail);};
  root.append(filters);
  if(storyFilter)root.append(el('p','muted',storyFilter==='unknown'?'Показаны фотографии без сюжетной даты':'Сюжетная дата: '+storyFilter));
  if(author()){
    const usage=el('p','muted');root.append(usage);
    api('/api/storage').then(v=>{usage.textContent='Хранилище: '+(v.usedBytes/1073741824).toFixed(2)+' / '+(v.quotaBytes/1073741824).toFixed(0)+' ГиБ';}).catch(()=>{usage.textContent='Объём хранилища недоступен';});
    const form=el('form','upload-form');const file=el('input');file.type='file';file.multiple=true;file.accept='image/png,image/jpeg,image/webp,image/gif';file.setAttribute('aria-label','Выберите изображения');
    const story=dateField('Дата в истории',storyFilter==='unknown'?'':storyFilter);
    const source=dateField('Дата создания исходника');
    const upload=el('button','primary','Загрузить');upload.type='submit';
    const progress=el('p','muted');progress.setAttribute('role','status');
    form.append(file,story.wrap,source.wrap,upload,progress);
    async function runBatch(queue){
      if(busy||!queue.files.length)return;
      busy=true;back.disabled=true;
      for(const field of form.querySelectorAll('input,button'))field.disabled=true;
      const target=photosPath(),current=album,failed=[];let done=0,duplicates=0;
      const params=new URLSearchParams();if(queue.storyDate)params.set('storyDate',queue.storyDate);if(queue.sourceDate)params.set('sourceDate',queue.sourceDate);
      try{
        for(let i=0;i<queue.files.length;i++){
          const f=queue.files[i];
          progress.textContent='Загрузка '+(i+1)+'/'+queue.files.length+' · успешно '+done;
          try{
            if(f.size>16*1024*1024)throw new Error('Файл превышает лимит 16 МБ.');
            const result=await api(target+(params.size?'?'+params:''),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:f});
            done++;if(result.duplicate)duplicates++;
          }catch(error){failed.push({file:f,error:error.message||'Ошибка загрузки'});}
        }
      }finally{
        busy=false;back.disabled=false;
        for(const field of form.querySelectorAll('input,button'))field.disabled=false;
      }
      batch=failed.length?{...queue,files:failed.map(x=>x.file),errors:failed}:null;
      notice('Готово: '+done+'; дубликатов: '+duplicates+'; ошибок: '+failed.length);
      try{await showPhotos(current,{keepFilter:true});}catch(err){fail(err);}
    }
    form.onsubmit=e=>{
      e.preventDefault();if(busy)return;const selected=[...file.files];if(!selected.length)return;
      runBatch({files:selected,storyDate:story.input.value||null,sourceDate:source.input.value||null}).catch(fail);
    };
    if(batch?.files.length){
      const summary=el('p','muted','Не загружено: '+batch.files.length+'. Повторить можно только эти файлы, пока открыт альбом.');
      const errors=el('ul','upload-errors');for(const error of batch.errors.slice(0,20))errors.append(el('li','',error.file.name+' — '+error.error));
      form.append(summary,errors,action('Повторить ошибки',()=>runBatch(batch)),action('Очистить список ошибок',()=>{batch=null;renderPhotos();}));
    }
    root.append(form);
  }
  if(!photos.length)root.append(el('p','muted','В этом альбоме пока нет фотографий.'));
  const grid=el('div','grid');
  photos.forEach((p,i)=>{
    const b=action('',()=>{if(!busy)openViewer(i);},'tile');b.setAttribute('aria-label','Открыть фотографию '+(i+1));const img=el('img');img.src=mediaPath(p,'thumbnail');img.loading='lazy';img.decoding='async';img.alt='Фотография '+(i+1);b.append(img);grid.append(b);
  });
  root.append(grid);
  if(cursor)root.append(action('Ещё фотографии',async()=>{if(!busy&&await loadPhotos())renderPhotos();}));
}
function transform(){photo.style.transform='translate('+panX+'px,'+panY+'px) scale('+zoom+')';}
function resetZoom(){zoom=1;panX=0;panY=0;transform();}
function setZoom(next){zoom=Math.min(4,Math.max(1,next));if(zoom===1){panX=0;panY=0;}transform();}
function openViewer(i){index=i;renderViewer();if(!viewer.open)viewer.showModal();}
function renderViewer(){
  resetZoom();const current=photos[index];photo.src=mediaPath(current,'original');position.textContent=(index+1)+' / '+photos.length+(cursor?'+':'');
  const metadata=document.querySelector('#photoMetadata');metadata.replaceChildren(el('span','muted','Сюжет: '+(current.story_date||'не указана')+' · исходник: '+(current.source_date||'не указана')+' · добавлено: '+current.created_at.slice(0,10)));
  if(author())metadata.append(action('Даты',()=>{
    const form=el('form','date-editor');const story=dateField('Дата в истории',current.story_date),source=dateField('Дата создания исходника',current.source_date);
    const save=el('button','primary','Сохранить даты');save.type='submit';form.append(story.wrap,source.wrap,save,action('Отмена',renderViewer));
    form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{
      await post(photosPath()+'/'+current.id+'/dates',{storyDate:story.input.value||null,sourceDate:source.input.value||null});
      closeViewer();await showPhotos(album,{keepFilter:true});
    }catch(error){fail(error);save.disabled=false;}};
    metadata.replaceChildren(form);
  }));
  document.querySelector('#prev').disabled=index===0;document.querySelector('#next').disabled=index===photos.length-1&&!cursor;
}
async function navigate(delta){
  if(delta===1&&index===photos.length-1&&cursor){if(await loadPhotos())renderPhotos();}
  const n=index+delta;if(n>=0&&n<photos.length){index=n;renderViewer();}
}
function closeViewer(){viewer.close();photo.removeAttribute('src');}
document.querySelector('#closeViewer').onclick=closeViewer;
document.querySelector('#prev').onclick=()=>navigate(-1).catch(fail);
document.querySelector('#next').onclick=()=>navigate(1).catch(fail);
document.querySelector('#zoomOut').onclick=()=>setZoom(zoom/1.4);
document.querySelector('#zoomIn').onclick=()=>setZoom(zoom*1.4);
viewer.addEventListener('close',()=>photo.removeAttribute('src'));
viewer.addEventListener('keydown',e=>{if(e.key==='ArrowLeft')navigate(-1).catch(fail);if(e.key==='ArrowRight')navigate(1).catch(fail);});
const pointers=new Map();let start=null,pinch=false,pinchDistance=0,pinchZoom=1;
function distance(){const [a,b]=[...pointers.values()];return Math.hypot(a.x-b.x,a.y-b.y);}
stage.addEventListener('pointerdown',e=>{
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
    if(e.type==='pointerup'&&!pinch&&zoom===1&&start&&Math.abs(e.clientX-start.x)>60&&Math.abs(e.clientY-start.y)<100)navigate(e.clientX<start.x?1:-1).catch(fail);
    start=null;pinch=false;
  }
}
stage.addEventListener('pointerup',pointerEnd);stage.addEventListener('pointercancel',pointerEnd);
async function goBack(){if(viewer.open){closeViewer();return;}if(back.disabled)return;if(view==='photos')await showAlbums();else if(view==='albums')showPhone(phone);else await showPhones();}
back.onclick=()=>goBack().catch(fail);webapp?.BackButton?.onClick(()=>goBack().catch(fail));
async function boot(){
  webapp?.ready();webapp?.expand();
  try{
    if(!webapp?.initData)throw new Error('Откройте Mini App через Telegram.');const session=await post('/api/session',{initData:webapp.initData});
    role=session.role;roleLabel.textContent=author()?'Автор':'Читатель';await showPhones();
  }catch(err){root.replaceChildren(header('Закрытый архив',err?.message||'Доступ недоступен.'));}
}
boot();
