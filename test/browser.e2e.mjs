import {chooseHandset,enterHandsetDate} from './handset-picker-fixture.mjs';
import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeFixture,AUTHOR,READER,READER2,OUTSIDER} from './fixtures.mjs';

test('mobile phone gallery: author uploads, viewer navigation, reader isolation', {timeout:90000}, async t=>{
  const f=await makeFixture();
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const errors=[];
  async function client(user){
    const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    const page=await adultFixturePage(context);
    // The test key and SDK response are synthetic. No real Telegram or account is contacted.
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({
      contentType:'text/javascript',
      body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'
    }));
    page.on('pageerror',()=>errors.push('client error'));
    await page.goto(f.origin);return {page,context};
  }
  const {page,context}=await client(AUTHOR);
  const title=text=>page.getByRole('heading',{name:text,exact:true});
  await title('Персонажи').waitFor();
  await page.getByText('+ Добавить персонажа',{exact:true}).click();
  await page.getByRole('textbox',{name:'Имя персонажа'}).fill('Fixture A');
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.getByRole('button',{name:/Fixture A/}).click();
  await page.locator('.lock-screen').waitFor();
  assert.equal(await page.locator('.lock-shortcut').count(),2);
  assert.equal(await page.locator('.lock-shortcuts').getAttribute('aria-hidden'),null);
  assert.equal(await page.locator('.lock-shortcuts button').count(),2);
  assert.equal(await page.locator('.lock-screen .phone-name').count(),0);
  const clockBox=await page.locator('.lock-time').boundingBox();
  assert.ok(clockBox.y+clockBox.height<852*.30);

  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=gallery]').first().click();
  await title('Frames').waitFor();
  await page.getByText('Новый альбом',{exact:true}).click();
  await page.getByRole('textbox',{name:'Название альбома'}).fill('Shared');
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.getByRole('button',{name:/Shared/}).waitFor();
  await page.getByText('Новый альбом',{exact:true}).click();
  await page.getByRole('textbox',{name:'Название альбома'}).fill('Restricted');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.getByRole('button',{name:/Restricted/}).waitFor();
  await page.getByRole('button',{name:/Shared/}).click();
  await page.getByText('Добавить фотографии',{exact:true}).click();
  await page.locator('input[type=file]').setInputFiles([
    {name:'fixture-one.png',mimeType:'image/png',buffer:f.image},
    {name:'fixture-two.jpg',mimeType:'image/jpeg',buffer:f.image2}
  ]);
  await enterHandsetDate(page,'Дата в истории','2024-02-29');
  await enterHandsetDate(page,'Дата создания исходника','2025-01-03');
  let uploads=0;
  await page.route(/\/api\/albums\/\d+\/photos(?:\?|$)/,route=>{
    if(route.request().method()==='POST'&&++uploads===2)return route.fulfill({status:503,body:'{}'});
    return route.continue();
  });
  await page.getByRole('button',{name:'Загрузить',exact:true}).click();
  await page.getByRole('button',{name:'Повторить ошибки',exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===1);
  await page.getByRole('button',{name:'Повторить ошибки',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===2);
  assert.equal(uploads,3);
  await page.locator('input[type=file]').setInputFiles({name:'renamed.png',mimeType:'image/png',buffer:f.image});
  await page.getByRole('button',{name:'Загрузить',exact:true}).click();
  await page.getByRole('heading',{name:'Фотография уже существует'}).waitFor();
  assert.equal(await page.locator('#reuseDuplicate').isVisible(),false);
  await page.getByRole('button',{name:'Пропустить',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('пропущено дублей: 1'));
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===2);

  await page.locator('.filter-panel > summary').click();
  await enterHandsetDate(page,'Сюжетная дата','2024-02-29');
  await page.getByRole('button',{name:'Показать',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===2);

  const originalRequests=[];
  let releaseOriginal;
  const originalGate=new Promise(resolve=>{releaseOriginal=resolve;});
  await page.route(/\/api\/albums\/\d+\/photos\/\d+\/original$/,async route=>{
    originalRequests.push(route.request().url());
    if(originalRequests.length===1)await originalGate;
    await route.continue();
  });
  await page.locator('.tile').first().click();
  await page.waitForFunction(()=>document.querySelector('#photo').naturalWidth>0 && document.querySelector('#position').textContent==='1 / 2');
  assert.equal(await page.locator('#photo').getAttribute('data-media-state'),'preview');
  assert.match(await page.locator('#photo').getAttribute('src'),/thumbnail$/);
  releaseOriginal();
  await page.waitForFunction(()=>document.querySelector('#photo').dataset.mediaState==='original');
  assert.match(await page.locator('#photo').getAttribute('src'),/^blob:/);
  await page.locator('#toggleViewerChrome').click();
  assert.equal(await page.locator('#filmstrip').isVisible(),false);
  assert.equal(await page.locator('#closeViewer').isVisible(),true);
  await page.locator('#toggleViewerChrome').click();
  assert.equal(await page.locator('#filmstrip').isVisible(),true);
  const box=await page.locator('#stage').boundingBox();
  const cdp=await context.newCDPSession(page);
  const y=Math.round(box.y+box.height/2);
  const points=x=>[{x,y,id:1}];
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(320)});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(180)});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(60)});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.waitForFunction(()=>document.querySelector('#position').textContent==='2 / 2');
  await page.waitForFunction(()=>document.querySelector('#photo').dataset.mediaState==='original');
  assert.equal(originalRequests.length,2,'adjacent photo original fetched only once');
  assert.equal(await page.locator('#zoomIn').isVisible(),false);
  assert.equal(await page.locator('#filmstrip').evaluate(e=>e.parentElement.classList.contains('viewer-controls')),true);
  await page.getByLabel('Действия с фото',{exact:true}).click();
  assert.equal(await page.locator('.viewer-option-tools #deletePhoto').count(),0);
  assert.equal(await page.locator('.viewer-option-panel > #deletePhoto:last-child').isVisible(),true);
  await page.locator('#zoomIn').click();
  assert.match(await page.locator('#photo').getAttribute('style'),/scale\(1\.4\)/);
  await page.locator('#prev').click();
  await page.waitForFunction(()=>document.querySelector('#position').textContent==='1 / 2');
  await page.locator('#favoritePhoto').click();
  await page.waitForFunction(()=>document.querySelector('#favoritePhoto').getAttribute('aria-pressed')==='true');
  await page.waitForFunction(()=>document.querySelector('#photo').dataset.mediaState==='original');
  assert.equal(originalRequests.length,2,'return and favorite keep decoded originals');
  // Vertical swipe reveals only metadata; existing horizontal swipe and zoom remain independent.
  const infoStage=await page.locator('#stage').boundingBox();
  const swipeXInfo=Math.round(infoStage.x+infoStage.width/2),swipeYInfo=Math.round(infoStage.y+infoStage.height*.7);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:swipeXInfo,y:swipeYInfo,id:2}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:swipeXInfo,y:swipeYInfo-90,id:2}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.locator('#details[open] .photo-date-list').waitFor();
  assert.equal(await page.locator('#photoMetadata>button').count(),0);
  assert.equal(await page.locator('.photo-date-list dt').count(),3);
  assert.equal(await page.locator('.film-frame[aria-current=true]').count(),1);
  for(const name of ['На домашний экран','На экран блокировки','Установить аватар']){
    await page.getByLabel('Действия с фото',{exact:true}).click();
    await page.getByRole('button',{name,exact:true}).click();
    assert.equal(await page.locator('#viewerOptions').evaluate(e=>e.open),false);
  }
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Сохранено');
  await page.locator('#closeViewer').click();
  assert.equal(await page.locator('#viewer').isVisible(),false);
  assert.equal(await page.locator('#photo').getAttribute('src'),null,'viewer close removes the in-memory media reference');
  await page.unroute(/\/api\/albums\/\d+\/photos\/\d+\/original$/);
  assert.equal(await page.locator('.tile').count(),2);
  await page.locator('#back').click();
  await page.getByRole('heading',{name:'Frames',exact:true}).waitFor();
  await page.getByRole('button',{name:/Избранное/}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===1);
  await page.locator('#back').click();
  await page.getByRole('heading',{name:'Frames',exact:true}).waitFor();
  await page.locator('#back').click();
  await page.waitForFunction(()=>document.querySelector('.launcher-wallpaper')?.dataset.wallpaperState==='ready');
  assert.equal(await page.locator('.dock .app').count(),4);
  assert.equal(await page.locator('.launcher .hint').count(),0);
  assert.equal(await page.locator('.launcher-wallpaper').getAttribute('aria-hidden'),'true');
  const appBox=await page.locator('.launcher .apps').boundingBox();
  const dockBox=await page.locator('.launcher .dock').boundingBox();
  assert.equal(await page.locator('.launcher').getAttribute('data-app-placement'),'bottom');
  assert.ok(dockBox.y-(appBox.y+appBox.height)<65);
  const widgetBox=await page.locator('.launcher .widgets').boundingBox();
  assert.ok(appBox.y-(widgetBox.y+widgetBox.height)>852*.18);

  await page.locator('#back').click();
  await page.waitForFunction(()=>document.querySelector('.lock-screen')?.dataset.wallpaperState==='ready');
  assert.ok((await page.locator('.lock-screen').evaluate(e=>getComputedStyle(e).backgroundSize)).split(',').every(x=>x.trim()==='cover'));
  const lock=await page.locator('.lock-screen').boundingBox();
  const swipeX=Math.round(lock.x+lock.width/2);
  const swipeY=Math.round(lock.y+lock.height*.82);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:swipeX,y:swipeY,id:1}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:swipeX,y:swipeY-100,id:1}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.locator('.launcher').waitFor();
  await page.locator('[data-kind=gallery]').first().click();
  await page.getByRole('button',{name:/Shared/}).click();
  await page.locator('.tile').first().click();
  await page.getByLabel('Действия с фото',{exact:true}).click();
  await page.getByRole('button',{name:'Удалить фото',exact:true}).click();
  await page.getByRole('button',{name:'Отмена',exact:true}).click();
  assert.equal(await page.locator('#viewer').isVisible(),true);
  await page.getByLabel('Действия с фото',{exact:true}).click();
  await page.getByRole('button',{name:'Удалить фото',exact:true}).click();
  await page.getByRole('button',{name:'Удалить',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('#viewer').open&&document.querySelectorAll('.tile').length===1);

  await page.locator('#back').click();
  await title('Frames').waitFor();
  await page.getByRole('button',{name:'Недавно удалённые',exact:true}).click();
  await page.locator('.tile').first().waitFor();
  await page.getByRole('button',{name:'Выбрать',exact:true}).click();
  await page.locator('.tile').first().click();
  await page.getByRole('button',{name:'Восстановить',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===0);
  await page.locator('#back').click();
  await title('Frames').waitFor();
  await page.getByRole('button',{name:/Shared/}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===2);
  await page.getByRole('button',{name:'Выбрать',exact:true}).click();
  await page.locator('.tile').first().click();
  await page.getByRole('button',{name:'В корзину',exact:true}).click();
  await page.locator('#galleryConfirm').getByRole('button',{name:'Отмена',exact:true}).click();
  assert.equal(await page.locator('.tile').count(),2);
  await page.getByRole('button',{name:'В корзину',exact:true}).click();
  await page.locator('#galleryConfirmAccept').click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===1);
  await page.locator('#back').click();
  await title('Frames').waitFor();
  await page.getByText('Новый альбом',{exact:true}).click();
  await page.getByRole('textbox',{name:'Название альбома'}).fill('Temporary');
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.getByRole('button',{name:/Temporary/}).waitFor();
  await page.getByLabel('Управление альбомом Temporary',{exact:true}).click();
  await page.getByRole('textbox',{name:'Название альбома'}).fill('Renamed temporary');
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await page.getByRole('button',{name:/Renamed temporary/}).waitFor();
  await page.getByLabel('Управление альбомом Renamed temporary',{exact:true}).click();
  await page.getByRole('button',{name:'Удалить пустой альбом',exact:true}).click();
  await page.locator('#galleryConfirmAccept').click();
  await page.getByRole('button',{name:/Renamed temporary/}).waitFor({state:'detached'});
  await context.close();

  const reader=await client(READER);
  await reader.page.getByRole('button',{name:/Fixture A/}).click();
  await reader.page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await reader.page.locator('[data-kind=gallery]').first().click();
  await reader.page.getByRole('button',{name:/Shared/}).waitFor();
  assert.equal(await reader.page.getByRole('button',{name:/Restricted/}).count(),0);
  assert.equal(await reader.page.getByRole('textbox',{name:'Название альбома'}).count(),0);
  await reader.page.getByRole('button',{name:/Shared/}).click();
  await reader.page.waitForFunction(()=>document.querySelectorAll('.tile').length===1);
  await reader.page.locator('.tile').first().click();
  await reader.page.getByLabel('Действия с фото',{exact:true}).click();
  assert.equal(await reader.page.getByRole('button',{name:'Удалить фото',exact:true}).count(),0);
  assert.equal(await reader.page.locator('#deletePhoto').isVisible(),false);
  for(const name of ['Даты','Обложка альбома','Перенести / копировать','На домашний экран','На экран блокировки','Установить аватар'])assert.equal(await reader.page.getByRole('button',{name,exact:true}).count(),0);
  assert.equal(await reader.page.getByRole('button',{name:'На фотовиджет',exact:true}).count(),1);
  assert.equal(await reader.page.locator('input[type=file]').count(),0);
  await reader.context.close();

  const outsider=await client(OUTSIDER);
  await outsider.page.getByRole('heading',{name:'Закрытый архив'}).waitFor();
  assert.equal(await outsider.page.getByRole('button',{name:/Fixture A/}).count(),0);
  await outsider.context.close();
  assert.deepEqual(errors,[]);
});


async function chooseAppearanceDate(page,name){
  await page.getByRole('button',{name:new RegExp(name)}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=settings]').first().click();
  await page.getByText('Версии оформления',{exact:true}).click();
  await enterHandsetDate(page,'Дата оформления в истории','2024-02-29');
  await page.getByRole('button',{name:'Выбрать дату',exact:true}).click();
  await page.getByRole('heading',{name:'Настройки',exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('#root').textContent.includes('2024-02-29'));
  // Back first closes the appearance-version settings section.
  for(let i=0;i<4;i++)await page.locator('#back').click();
}

test('date selection follows navigation between fictional phones', {timeout:60000}, async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  f.store.createPhone('Fixture C');f.store.createPhone('Fixture D');
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({
    contentType:'text/javascript',
    body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'
  }));
  await page.goto(f.origin);
  await chooseAppearanceDate(page,'Fixture C');
  await page.getByRole('button',{name:/Fixture C/}).click();
  await page.locator('.lock-date').waitFor();
  assert.match(await page.locator('.lock-date').textContent(),/29 февраля/);
  await page.locator('#back').click();
  await page.getByRole('button',{name:/Fixture D/}).click();
  await page.locator('.lock-date').waitFor();
  assert.match(await page.locator('.lock-date').textContent(),/29 февраля/);
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  assert.equal(await page.locator('.day-number').textContent(),'29.02');
  await page.locator('[data-kind=settings]').first().click();
  assert.match(await page.locator('#root').textContent(),/2024-02-29/);
  await page.getByRole('button',{name:'Кашемир',exact:true}).click();
  await page.waitForFunction(()=>document.body.dataset.phoneTheme==='champagne');
  await page.locator('#back').click();
  assert.equal(await page.locator('body').getAttribute('data-phone-theme'),'champagne');
  assert.equal(await page.locator('.launcher .app').first().evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  await page.locator('#back').click();
  assert.equal(await page.locator('.lock-unlock').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  await page.locator('#back').click();
  await page.getByRole('button',{name:/Fixture C/}).click();
  await page.locator('.lock-screen').waitFor();
  assert.equal(await page.locator('body').getAttribute('data-phone-theme'),'graphite');
});

test('four launcher profiles have distinct layouts and retain working apps', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture profiles');
  f.store.setBaseTheme(id,'velvet');
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await chooseAppearanceDate(page,'Fixture profiles');
  await page.getByRole('button',{name:/Fixture profiles/}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  const cases=[
    ['velvet','Аметист','calendar','mail','calendar-widget'],
    ['gunmetal','Олива','tasks','files','calendar-widget'],
    ['champagne','Кашемир','mail','notes','calendar-widget'],
    ['graphite','Титан','calendar','files','calendar-widget']
  ];
  for(const [theme,label,first,second,widget] of cases){
    await page.locator('[data-kind=settings]').first().click();
    await page.getByRole('button',{name:label,exact:true}).click();
    await page.waitForFunction(theme=>document.body.dataset.phoneTheme===theme,theme);
    await page.locator('#back').click();
    assert.equal(await page.locator('.apps .app').nth(0).getAttribute('data-kind'),first);
    assert.equal(await page.locator('.apps .app').nth(1).getAttribute('data-kind'),second);
    assert.equal(await page.locator('.widgets > *').first().evaluate((el,cls)=>el.classList.contains(cls),widget),true);
    assert.equal(await page.locator('.dock .app').count(),4);
    const keys=await page.locator('.launcher .app').evaluateAll(nodes=>nodes.map(n=>n.dataset.kind));assert.equal(new Set(keys).size,keys.length,'default launcher has no duplicates');
    for(const key of ['gallery','messenger','settings'])assert.equal(await page.locator('[data-kind='+key+']').first().isEnabled(),true);
    assert.equal(await page.locator('.apps .app').first().evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  }
});

test('fullscreen safe area, original sound cues and local preferences', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture controls');
  f.store.setBaseTheme(id,'gunmetal');
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.addInitScript(()=>{
    window.__audioEvents=[];
    const param=()=>({setValueAtTime(){},exponentialRampToValueAtTime(){}});
    window.AudioContext=class{
      state='running';currentTime=0;destination={};
      createOscillator(){return {frequency:{setValueAtTime(hz){window.__audioEvents.push(hz);}},connect(){},disconnect(){},start(){},stop(){}};}
      createGain(){return {gain:param(),connect(){},disconnect(){}};}
      resume(){return Promise.resolve();}
    };
  });
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},isFullscreen:true,isVersionAtLeast(){return true},safeAreaInset:{top:28},contentSafeAreaInset:{top:44},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:/Fixture controls/}).click();
  await page.locator('.lock-screen').waitFor();
  assert.equal(await page.locator('body').getAttribute('data-clock-style'),'gunmetal');
  assert.deepEqual(await page.evaluate(()=>window.__audioEvents),[]);
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__audioEvents),[240,360]);
  const widgets=await page.locator('.widgets').boundingBox();
  assert.ok(widgets.y>=78&&widgets.y<100);
  await page.locator('.launcher [data-kind=settings]').first().click();
  await page.locator('.settings-group').filter({has:page.getByText('Звуки',{exact:true})}).evaluate(e=>e.open=true);
  await page.getByRole('button',{name:'Послушать блокировку',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__audioEvents),[240,360,180,270,180,95]);
  await page.locator('.settings-group').filter({has:page.getByText('Часы и виджеты',{exact:true})}).evaluate(e=>e.open=true);
  await page.getByRole('group',{name:'Стиль часов',exact:true}).getByRole('radio',{name:'Курсив',exact:true}).check();
  await page.getByRole('group',{name:'Размер виджетов',exact:true}).getByRole('radio',{name:'Компактный',exact:true}).check();
  await page.locator('.settings-group').filter({has:page.getByText('Порядок и кадрирование',{exact:true})}).evaluate(e=>e.open=true);
  await page.getByText('Порядок приложений',{exact:true}).click();
  await page.getByRole('button',{name:'Иконки рабочего стола · Задачи вниз',exact:true}).click();
  await page.evaluate(()=>window.__back());
  await page.getByRole('heading',{name:'Настройки',exact:true}).waitFor();
  await page.getByText('Звуки',{exact:true}).click();
  await page.getByRole('checkbox',{name:'Все звуки телефона'}).uncheck();
  const mutedEvents=await page.evaluate(()=>window.__audioEvents.slice());
  await page.locator('.settings-group').filter({has:page.getByText('Звуки',{exact:true})}).evaluate(e=>e.open=true);
  await page.getByRole('button',{name:'Послушать блокировку',exact:true}).click();
  await page.getByRole('button',{name:'Заблокировать экран',exact:true}).click();
  assert.equal(await page.locator('body').getAttribute('data-clock-style'),'velvet');
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__audioEvents),mutedEvents);
  assert.equal(await page.locator('body').getAttribute('data-widget-size'),'compact');
  assert.equal(await page.locator('.apps .app').first().getAttribute('data-kind'),'files');
  assert.equal(await page.locator('.apps .app').nth(1).getAttribute('data-kind'),'tasks');
  await page.reload();
  await page.getByRole('button',{name:/Fixture controls/}).click();
  await page.locator('.lock-screen').waitFor();
  assert.equal(await page.locator('body').getAttribute('data-clock-style'),'velvet');
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__audioEvents),[]);
});

test('all four profiles have distinct interaction cues and separate local mute', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  for(const theme of ['graphite','velvet','champagne','gunmetal'])f.store.setBaseTheme(f.store.createPhone('Fixture '+theme),theme);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.addInitScript(()=>{
    window.__audioEvents=[];
    const param=()=>({setValueAtTime(){},exponentialRampToValueAtTime(){}});
    window.AudioContext=class{
      state='running';currentTime=0;destination={};
      createOscillator(){let hz;return {type:'sine',frequency:{setValueAtTime(v){hz=v;}},connect(){},disconnect(){},start(){window.__audioEvents.push([this.type,hz]);},stop(){}};}
      createGain(){return {gain:param(),connect(){},disconnect(){}};}
      resume(){return Promise.resolve();}
    };
  });
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  const signatures=new Map();
  for(const theme of ['graphite','velvet','champagne','gunmetal']){
    await page.getByRole('button',{name:new RegExp('Fixture '+theme)}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('.launcher [data-kind=settings]').first().click();
    await page.getByText('Звуки',{exact:true}).click();
    const cues=[];
    for(const label of ['Послушать блокировку','Послушать разблокировку','Послушать касание','Послушать переход','Послушать возврат']){
      await page.evaluate(()=>window.__audioEvents=[]);
      await page.getByRole('button',{name:label,exact:true}).click();
      const seq=await page.evaluate(()=>window.__audioEvents);
      assert.ok(seq.length>0);cues.push(JSON.stringify(seq));
    }
    signatures.set(theme,cues);
    await page.locator('.settings-group').filter({has:page.getByText('Звуки',{exact:true})}).evaluate(e=>e.open=true);
    await page.getByRole('checkbox',{name:'Звуки касаний и переходов'}).uncheck();
    await page.locator('#back').click();
    await page.evaluate(()=>window.__audioEvents=[]);
    await page.locator('#back').click();
    await page.locator('.launcher [data-kind=settings]').first().click();
    assert.deepEqual(await page.evaluate(()=>window.__audioEvents),[]);
    await page.locator('.settings-group').filter({has:page.getByText('Звуки',{exact:true})}).evaluate(e=>e.open=true);
    assert.equal(await page.getByRole('checkbox',{name:'Звуки касаний и переходов'}).isChecked(),false);
    await page.getByRole('button',{name:'Заблокировать экран',exact:true}).click();
    assert.ok((await page.evaluate(()=>window.__audioEvents)).length>0);
    await page.locator('#back').click();
  }
  for(let i=0;i<5;i++)assert.equal(new Set([...signatures.values()].map(x=>x[i])).size,4);
});

test('shared brand glyphs stay identical while tile materials and system marks vary', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  for(const theme of ['graphite','velvet','champagne','gunmetal'])f.store.setBaseTheme(f.store.createPhone('Fixture '+theme),theme);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  const brandMarks=new Map(),systemMarks=new Map(),brandMaterials=new Map();
  const mark=async key=>page.locator('.app[data-kind='+key+'] .app-icon').first().evaluate(tile=>{
    const css=getComputedStyle(tile),svg=tile.querySelector('svg'),sc=getComputedStyle(svg);
    return JSON.stringify([svg.innerHTML,css.backgroundImage,css.color,css.borderRadius,css.boxShadow,sc.strokeWidth,sc.strokeLinecap,sc.strokeLinejoin]);
  });
  for(const theme of ['graphite','velvet','champagne','gunmetal']){
    await page.getByRole('button',{name:new RegExp('Fixture '+theme)}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    if(theme==='champagne'||theme==='velvet')assert.ok(await page.locator('.launcher [data-kind=social]').count());
    if(theme==='gunmetal')assert.equal(await page.locator('.launcher [data-kind=social]').count(),0);
    const home=await mark('messenger');
    await page.getByRole('button',{name:'Все приложения',exact:true}).click();
    assert.equal(await page.locator('.library-grid [data-kind=social]').count(),theme==='gunmetal'?0:1);
    assert.equal(await page.locator('.library-grid [data-kind=music]').count(),1);
    assert.equal(await page.locator('.library-grid [data-kind=music]').isEnabled(),false);
    assert.equal(JSON.parse(await mark('messenger'))[0],JSON.parse(home)[0],'same glyph, lighter home material');
    for(const key of ['messenger','gallery','music',...(theme==='gunmetal'?[]:['social'])]){
      const signature=await mark(key);
      const [glyph,...material]=JSON.parse(signature);
      if(brandMarks.has(key))assert.equal(glyph,brandMarks.get(key));else brandMarks.set(key,glyph);
      if(!brandMaterials.has(key))brandMaterials.set(key,new Set());brandMaterials.get(key).add(JSON.stringify(material));
    }
    const calendar=await mark('calendar');assert.ok(![...systemMarks.values()].includes(calendar));systemMarks.set(theme,calendar);
    await page.locator('.library-grid [data-kind=messenger]').click();
    await page.getByRole('heading',{name:'Такт',exact:true}).waitFor();
    await page.locator('#back').click();
    await page.locator('.launcher [data-kind=gallery]').first().click();
    await page.getByRole('heading',{name:'Frames',exact:true}).waitFor();
    await page.locator('#back').click();
    await page.locator('#back').click();
    await page.locator('#back').click();
  }
  assert.equal(brandMarks.size,4);assert.equal(systemMarks.size,4);
  for(const [key,materials] of brandMaterials)assert.equal(materials.size,key==='social'?3:4);
});

test('entry portrait grid and unseen badges are reader-specific, not cleared by browsing', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture reader A');
  const other=f.store.createPhone('Fixture reader B');
  const shared=f.store.createAlbum(id,'Shared fixture',false);
  const hidden=f.store.createAlbum(id,'Hidden fixture',true);
  const {inspectImage}=await import('../server/store.mjs');
  const i=await inspectImage(f.image),j=await inspectImage(f.image2);
  const first=f.store.savePhoto(shared,f.image,i).id;
  f.store.savePhoto(shared,f.image2,j);
  f.store.savePhoto(hidden,f.image,i,{confirmedSha:i.sha});
  f.store.setAppearance(id,'avatar',first,null);
  browser=await chromium.launch({headless:true});
  async function client(reader){
    const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(reader))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);await page.locator('.phone-card').first().waitFor();return page;
  }
  const page=await client(READER),r2=await client(READER2);
  const card=p=>p.locator('.phone-card').filter({hasText:'Fixture reader A'});
  assert.equal(await card(page).locator('.unseen-badge').textContent(),'2');
  const marker=await card(page).locator('.unseen-badge').boundingBox();
  assert.equal(marker.height,23,'portrait update counter retains original size');
  assert.equal(await card(page).locator('.unseen-badge').evaluate(e=>getComputedStyle(e).opacity),'1');
  assert.equal(await card(page).locator('.unseen-badge').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(16, 21, 29, 0.91)');
  assert.ok(marker.width>=23,'portrait update counter retains original width');
  assert.equal(await card(page).locator('.unseen-badge').getAttribute('title'),'Непросмотренных обновлений: 2');
  assert.equal(await card(page).locator('.unseen-badge').evaluate(e=>getComputedStyle(e,'::before').width),'12px');
  const dossier=page.locator('.phone-card-shell').filter({hasText:'Fixture reader A'}).getByRole('button',{name:'Анкета персонажа'});
  const target=await dossier.boundingBox();assert.ok(target.width>=44&&target.height>=44);
  assert.equal(await dossier.locator('.symbol').evaluate(e=>getComputedStyle(e).width),'18px');
  const paint=await dossier.evaluate(e=>{const style=getComputedStyle(e);return {background:style.backgroundColor,border:style.borderTopWidth,blur:style.backdropFilter,overlay:getComputedStyle(e,'::before').content};});
  assert.deepEqual(paint,{background:'rgba(0, 0, 0, 0)',border:'0px',blur:'none',overlay:'none'});


  assert.equal(await card(r2).locator('.unseen-badge').textContent(),'2');
  assert.equal(await card(page).locator('img').count(),1);
  assert.equal(await page.locator('.phone-card').count(),2);
  assert.equal(await page.getByRole('button',{name:'Дата оформления в истории',exact:true}).count(),0);
  assert.equal(await page.getByText('+ Добавить персонажа',{exact:true}).count(),0);
  const cards=await page.locator('.phone-card').all();
  const a=await cards[0].boundingBox(),b=await cards[1].boundingBox();
  assert.equal(a.y,b.y);assert.ok(b.x>a.x);
  await card(page).click();await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=gallery] .unseen-badge').first().waitFor();
  assert.equal(await page.locator('[data-kind=gallery] .unseen-badge').first().textContent(),'2');
  await page.locator('[data-kind=gallery]').first().click();
  await page.getByRole('button',{name:/Shared fixture/}).click();
  await page.locator('.tile').first().waitFor();
  assert.equal(await page.locator('.tile .unseen-dot').count(),2);
  const ack=page.waitForResponse(r=>r.url().endsWith('/viewed')&&r.status()===200);
  await page.locator('.tile').first().click();await ack;
  await page.waitForFunction(()=>document.querySelector('#photo').complete&&document.querySelector('#photo').naturalWidth>0);
  await page.locator('#closeViewer').click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile .unseen-dot').length===1);
  for(let n=0;n<4;n++)await page.locator('#back').click();
  await card(page).waitFor();assert.equal(await card(page).locator('.unseen-badge').textContent(),'1');
  await page.reload();await card(page).waitFor();assert.equal(await card(page).locator('.unseen-badge').textContent(),'1');
  await r2.reload();await card(r2).waitFor();assert.equal(await card(r2).locator('.unseen-badge').textContent(),'2');
  const sharp=(await import('sharp')).default,bytes=await sharp({create:{width:11,height:11,channels:3,background:'blue'}}).png().toBuffer();
  f.store.savePhoto(shared,bytes,await inspectImage(bytes));
  await page.bringToFront();await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(()=>document.querySelector('.phone-card .unseen-badge')?.textContent==='2');

});

test('compact launcher, bottom swipe, long press editor and independent widget photo', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture home');
  f.store.setBaseTheme(id,'gunmetal');
  const album=f.store.createAlbum(id,'Shared fixture',false);
  const {inspectImage}=await import('../server/store.mjs');
  const i=await inspectImage(f.image),j=await inspectImage(f.image2);
  const wall=f.store.savePhoto(album,f.image,i).id;
  const widget=f.store.savePhoto(album,f.image2,j).id;
  f.store.setAppearance(id,'wallpaper',wall,null);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  const open=async()=>{await page.getByRole('button',{name:/Fixture home/}).click();await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();await page.locator('.launcher').waitFor();};
  await open();
  assert.equal(await page.locator('.app-library-link').count(),0);
  assert.equal(await page.locator('.launcher .widgets > *').count(),1);
  assert.equal(await page.locator('.launcher .apps .app').count(),4);
  const handle=await page.locator('.app-library-handle').boundingBox();
  await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);
  await page.mouse.down();await page.mouse.move(handle.x+handle.width/2,handle.y-90,{steps:5});await page.mouse.up();
  await page.getByRole('heading',{name:'Все приложения',exact:true}).waitFor();
  assert.equal(await page.locator('.library-grid [data-kind=music]').evaluate(e=>getComputedStyle(e).opacity),'1');
  await page.locator('#back').click();
  const b=await page.locator('.launcher .apps [data-kind=calendar]').boundingBox();
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
  await page.getByRole('heading',{name:'Рабочий стол',exact:true}).waitFor();
  await page.mouse.up();
  const source=await page.getByRole('button',{name:'Иконки рабочего стола · перетащить Календарь',exact:true}).boundingBox();
  const destination=await page.getByRole('button',{name:'Иконки рабочего стола · перетащить Задачи',exact:true}).boundingBox();
  await page.mouse.move(source.x+source.width/2,source.y+source.height/2);await page.mouse.down();
  await page.mouse.move(destination.x+destination.width/2,destination.y+destination.height/2,{steps:5});await page.mouse.up();
  assert.match(await page.locator('.home-edit-row[data-home-group=apps]').first().textContent(),/Календарь/);
  await page.getByRole('button',{name:'Иконки рабочего стола · убрать Файлы',exact:true}).click();
  await chooseHandset(page,'Иконки рабочего стола · добавить','notes');
  await page.getByRole('button',{name:'Количество колонок',exact:true}).click();
  assert.equal(await page.locator('dialog.handset-picker[open] .home-miniature').count(),2);
  assert.equal(await page.locator('dialog.handset-picker[open] .home-miniature[data-columns="3"]').count(),1);
  await page.keyboard.press('Escape');
  await chooseHandset(page,'Количество колонок','3');
  assert.equal(await page.locator('.home-editor-overview .home-miniature').getAttribute('data-columns'),'3');
  const mini=page.locator('.home-editor-overview .home-miniature');
  assert.equal(await mini.locator('.home-mini-grid [data-app=calendar] .home-mini-label').textContent(),'Календарь');
  assert.ok(await mini.locator('.home-mini-date .day-number').textContent());
  assert.equal(await mini.locator('.home-mini-photo').count(),0,'no configured photo means no widget in the real preview');
  assert.equal(await page.locator('.home-editor-overview .home-mini-grid [data-app=notes]').count(),1);
  assert.equal(await page.locator('.home-editor-overview .home-mini-grid [data-app=files]').count(),0);
  await chooseHandset(page,'Расположение виджетов','bottom');
  await chooseHandset(page,'Прозрачность интерфейса','solid');
  assert.equal(await page.locator('.home-editor-overview .home-miniature').getAttribute('data-material'),'solid');
  assert.equal(await page.locator('.home-editor-overview .home-miniature').getAttribute('data-widget-position'),'bottom');
  await page.getByRole('button',{name:'Восстановить стандартный рабочий стол',exact:true}).click();
  await page.locator('dialog.handset-picker[open]').getByRole('button',{name:'Отмена',exact:true}).click();
  assert.equal(await page.locator('.home-editor-overview .home-miniature').getAttribute('data-columns'),'3','cancel full reset preserves grid');
  await page.getByRole('button',{name:'Восстановить порядок',exact:true}).click();
  assert.equal(await page.locator('.home-editor-overview .home-miniature').getAttribute('data-columns'),'3','order reset leaves columns unchanged');
  assert.equal(await page.locator('.home-editor-overview .home-miniature').getAttribute('data-material'),'solid','order reset leaves material unchanged');
  await page.getByRole('button',{name:'Иконки рабочего стола · убрать Файлы',exact:true}).click();
  await chooseHandset(page,'Иконки рабочего стола · добавить','notes');
  await page.getByRole('checkbox',{name:'Фотография',exact:true}).check();
  await page.getByRole('button',{name:'Готово',exact:true}).click();
  assert.equal(await page.locator('.launcher').getAttribute('data-columns'),'3');
  assert.equal(await page.locator('.launcher').getAttribute('data-widget-position'),'bottom');
  assert.equal(await page.locator('.launcher').getAttribute('data-home-material'),'solid');
  assert.equal(await page.locator('.launcher .apps [data-kind=files]').count(),0);
  assert.equal(await page.locator('.launcher .apps [data-kind=notes]').count(),1);
  assert.equal(await page.locator('.launcher .photo-widget img').count(),0);
  assert.equal(await page.locator('.launcher .photo-widget').count(),0,'unconfigured widget hidden');
  await page.locator('.launcher .dock [data-kind=gallery]').click();
  await page.getByRole('button',{name:/Shared fixture/}).click();
  await page.locator('.tile').first().waitFor();
  // Match the exact fixture photo rather than assuming order.
  await page.locator('.tile').filter({has:page.locator('img[data-gallery-path*="/photos/'+widget+'/thumbnail"]')}).click();
  await page.getByLabel('Действия с фото',{exact:true}).click();
  await page.getByRole('button',{name:'На фотовиджет',exact:true}).click();
  await page.locator('#closeViewer').click();
  await page.locator('#back').click();await page.locator('#back').click();
  const img=page.locator('.launcher .photo-widget img');
  await img.waitFor();
  assert.match(await img.getAttribute('src'),new RegExp('/photos/'+widget+'/portrait'));
  assert.equal(await img.evaluate(e=>getComputedStyle(e).objectFit),'contain');
  assert.equal(await img.evaluate(e=>getComputedStyle(e).opacity),'1');
  assert.equal(await img.evaluate(e=>getComputedStyle(e.closest('.photo-widget')).opacity),'1');
  await page.waitForFunction(()=>document.querySelector('.launcher-wallpaper')?.dataset.wallpaperState==='ready');
  assert.match(await page.locator('.launcher-wallpaper').getAttribute('style'),/blob:/);
  assert.match(await page.locator('.launcher-wallpaper').getAttribute('data-appearance-path'),new RegExp('/photos/'+wall+'/screen'));
  await page.reload();await open();
  assert.equal(await page.locator('.launcher').getAttribute('data-columns'),'3');
  assert.equal(await page.locator('.launcher').getAttribute('data-widget-position'),'bottom');
  assert.equal(await page.locator('.launcher').getAttribute('data-home-material'),'solid');
  assert.equal(await page.locator('.launcher .apps [data-kind=notes]').count(),1);
  await page.locator('.launcher .photo-widget img').waitFor();
  assert.match(await page.locator('.launcher .photo-widget img').getAttribute('src'),new RegExp('/photos/'+widget+'/portrait'));
  await page.locator('.launcher .app[data-kind=settings]').first().click();
  await page.getByRole('button',{name:'Редактировать рабочий стол',exact:true}).click();
  await chooseHandset(page,'Кадрирование фотовиджета','cover');
  const preview=page.locator('.widget-edit-preview');await preview.locator('img').evaluate(e=>e.decode());
  const zoom=page.getByRole('slider',{name:'Масштаб фото',exact:true});await zoom.fill('2');
  assert.match(await preview.locator('img').getAttribute('style'),/scale\(2\)/);
  await preview.scrollIntoViewIfNeeded();
  const bounds=await preview.boundingBox();
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width/2+20,bounds.y+bounds.height/2+10,{steps:5});await page.mouse.up();
  assert.notEqual(await page.getByRole('slider',{name:'Горизонталь фото',exact:true}).inputValue(),'50');
  await page.getByRole('button',{name:'Готово',exact:true}).click();
  assert.match(await page.locator('.launcher .photo-widget img').getAttribute('style'),/scale\(2\)/);
  await page.locator('.launcher .app[data-kind=settings]').first().click();
  await page.getByRole('button',{name:'Редактировать рабочий стол',exact:true}).click();
  assert.equal(await page.getByRole('slider',{name:'Масштаб фото',exact:true}).inputValue(),'2');
  await page.getByRole('button',{name:'Сбросить положение фото',exact:true}).click();
  assert.equal(await page.getByRole('slider',{name:'Масштаб фото',exact:true}).inputValue(),'1');
  assert.equal(await page.getByRole('slider',{name:'Горизонталь фото',exact:true}).inputValue(),'50');
});

test('mobile touch swipes open the app library from wallpaper and dock', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  f.store.createPhone('Fixture mobile swipe');
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await adultFixturePage(context);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},isVersionAtLeast(){return true},isFullscreen:true,disableVerticalSwipes(){window.__swipes=false},enableVerticalSwipes(){window.__swipes=true},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:/Fixture mobile swipe/}).click();
  await page.locator('.lock-screen').waitFor();
  assert.equal(await page.evaluate(()=>window.__swipes),false);
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).tap();
  const cdp=await context.newCDPSession(page);
  async function swipe(x,y){x=Math.round(x);y=Math.round(y);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});for(let d=20;d<=100;d+=20)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-d,id:1}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
  const dock=await page.locator('.launcher .dock [data-kind=messenger]').boundingBox();
  await swipe(dock.x+dock.width/2,dock.y+dock.height/2);
  await page.getByRole('heading',{name:'Все приложения',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.__swipes),true);
  await page.evaluate(()=>window.__back());
  await page.locator('.launcher').waitFor();
  const handle=await page.locator('.launcher .app-library-handle').boundingBox();
  await swipe(handle.x+handle.width/2,handle.y+handle.height/2-70);
  await page.getByRole('heading',{name:'Все приложения',exact:true}).waitFor();
  await page.evaluate(()=>window.__back());await page.locator('.launcher').waitFor();
  await page.locator('.launcher .dock [data-kind=messenger]').tap();
  await page.getByRole('heading',{name:'Такт',exact:true}).waitFor();
});
test('hardware shortcuts request camera only after consent and stop on exit', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  f.store.createPhone('Fixture hardware');
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  page.setDefaultTimeout(15000);
  await page.addInitScript(()=>{
    window.__hardware={requests:[],stops:0,torch:false,mode:'supported',frame:false};
    const track={stop(){window.__hardware.stops++;window.__hardware.torch=false;},addEventListener(){},getCapabilities(){return {torch:window.__hardware.mode!=='unsupported'};},getSettings(){return {torch:window.__hardware.torch};},async applyConstraints(c){window.__hardware.torch=c.advanced[0].torch;}};
    const stream={getTracks:()=>[track],getVideoTracks:()=>[track]};
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{async getUserMedia(c){window.__hardware.requests.push(c);if(window.__hardware.mode==='denied')throw new DOMException('Denied','NotAllowedError');return stream;}}});
    Object.defineProperty(HTMLMediaElement.prototype,'srcObject',{configurable:true,get(){return this.__stream||null;},set(v){this.__stream=v;}});
    HTMLMediaElement.prototype.play=async()=>{};
    for(const [name,value] of [['readyState',2],['videoWidth',640],['videoHeight',480]])Object.defineProperty(HTMLVideoElement.prototype,name,{configurable:true,get(){return window.__hardware.frame?value:0;}});
  });
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  const res=await page.goto(f.origin);
  assert.match(res.headers()['permissions-policy'],/camera=\(self\), microphone=\(\), geolocation=\(\)/);
  await page.getByRole('button',{name:/Fixture hardware/}).click();
  await page.getByRole('button',{name:'Камера',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__hardware.requests),[]);
  assert.equal(await page.locator('.hardware-panel').getAttribute('data-state'),'off');
  assert.equal(await page.locator('.hardware-start').count(),1);
  assert.equal(await page.locator('.camera-stage .hardware-preview').evaluate(e=>getComputedStyle(e).visibility),'hidden');
  await page.getByRole('button',{name:'Фронтальная камера · зеркало',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.__hardware.requests),[]);
  assert.equal(await page.getByRole('button',{name:'Фронтальная камера · зеркало',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Разрешить доступ и включить камеру',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.hardware-panel')?.dataset.preview==='loading');
  assert.equal(await page.locator('.hardware-panel').getAttribute('data-state'),'pending');
  await page.evaluate(()=>{window.__hardware.frame=true;document.querySelector('.hardware-preview').dispatchEvent(new Event('loadeddata'));});
  await page.getByText('Камера включена.',{exact:true}).waitFor();
  assert.equal(await page.locator('.hardware-panel').getAttribute('data-state'),'on');
  assert.equal(await page.locator('.camera-stage .hardware-preview').evaluate(e=>getComputedStyle(e).visibility),'visible');
  assert.equal(await page.getByRole('button',{name:'Выключить',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>window.__hardware.requests[0].audio),false);
  assert.deepEqual(await page.evaluate(()=>window.__hardware.requests[0].video.facingMode),{exact:'user'});
  assert.equal(await page.locator('.hardware-panel').getAttribute('data-mirrored'),'true');
  assert.match(await page.locator('.hardware-preview').evaluate(e=>getComputedStyle(e).transform),/^matrix\(-1,/);
  assert.equal(await page.locator('.hardware-exit').count(),0);
  await page.locator('#back').click();
  assert.equal(await page.evaluate(()=>window.__hardware.stops),1);
  await page.getByRole('button',{name:'Фонарик',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__hardware.requests.length),1);
  assert.equal(await page.locator('.torch-stage .hardware-start').count(),1);
  assert.equal(await page.locator('.hardware-preview').count(),0);
  await page.getByRole('button',{name:'Разрешить доступ и включить фонарик',exact:true}).click();
  await page.getByText('Фонарик включён.',{exact:true}).waitFor();
  assert.equal(await page.locator('.hardware-panel').getAttribute('data-state'),'on');
  assert.equal(await page.evaluate(()=>window.__hardware.torch),true);
  await page.getByRole('button',{name:'Выключить',exact:true}).click();
  assert.equal(await page.locator('.hardware-panel').getAttribute('data-state'),'off');
  assert.equal(await page.locator('.hardware-start').getAttribute('aria-pressed'),'false');
  assert.equal(await page.evaluate(()=>window.__hardware.torch),false);
  await page.evaluate(()=>window.__hardware.mode='unsupported');
  await page.getByRole('button',{name:'Разрешить доступ и включить фонарик',exact:true}).click();
  await page.getByText('Фонарик не поддерживается этим устройством или Telegram.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.__hardware.stops),3);
  await page.evaluate(()=>window.__hardware.mode='denied');
  await page.getByRole('button',{name:'Разрешить доступ и включить фонарик',exact:true}).click();
  await page.getByText(/Доступ не разрешён/).waitFor();
  assert.equal(await page.evaluate(()=>window.__hardware.torch),false);
  await page.locator('#back').click();
  await page.getByRole('button',{name:'Камера',exact:true}).click();
  await page.evaluate(()=>{window.__hardware.mode='supported';window.__hardware.frame=false;});
  await page.getByRole('button',{name:'Разрешить доступ и включить камеру',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.hardware-panel')?.dataset.preview==='loading');
  await page.getByText('Камера не передала изображение. Попробуйте включить её снова.',{exact:true}).waitFor();
  assert.equal(await page.locator('.hardware-panel').getAttribute('data-state'),'error');
  assert.equal(await page.evaluate(()=>window.__hardware.stops),4);
});

test('hardware utility screens adapt to all phone themes and native navigation', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  for(const theme of ['graphite','velvet','champagne','gunmetal'])f.store.setBaseTheme(f.store.createPhone('Fixture utility '+theme),theme);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},isVersionAtLeast(){return true},isFullscreen:true,safeAreaInset:{top:28},contentSafeAreaInset:{top:44},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  await page.goto(f.origin);
  const colors=new Set();
  for(const theme of ['graphite','velvet','champagne','gunmetal']){
    await page.getByRole('button',{name:new RegExp('Fixture utility '+theme)}).click();
    await page.getByRole('button',{name:'Камера',exact:true}).click();
    assert.equal(await page.locator('#header').isVisible(),false);
    assert.equal(await page.locator('body').getAttribute('data-phone-theme'),theme);
    const top=await page.locator('.hardware-top').boundingBox();
    const finder=await page.locator('.camera-stage').boundingBox();
    const control=await page.locator('.hardware-start').boundingBox();
    assert.ok(top.y>=78);
    assert.ok(finder.height>300);
    assert.ok(control.y>=finder.y+finder.height);
    assert.ok(control.y+control.height<=852);
    assert.ok(control.height>=44);
    const info=page.locator('.hardware-info-trigger'),privacy=page.locator('dialog.handset-picker[open]');
    assert.equal(await privacy.count(),0);
    await info.click();
    assert.equal(await privacy.locator('.hardware-privacy').isVisible(),true);
    assert.equal(await privacy.locator('.hardware-host-notice').isVisible(),true);
    await privacy.getByRole('button',{name:'Закрыть',exact:true}).click();
    assert.equal(await privacy.count(),0);
    assert.equal(await page.locator('.viewfinder-corners').count(),0);
    assert.equal(await page.locator('.hardware-title h1').evaluate(e=>getComputedStyle(e).fontFamily.includes('Georgia')),true);
    await page.setViewportSize({width:320,height:540});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.ok((await page.locator('.hardware-start').boundingBox()).height>=44);
    await page.setViewportSize({width:393,height:852});
    colors.add(await page.locator('.hardware-start').evaluate(e=>getComputedStyle(e).color));
    await page.evaluate(()=>window.__back());
    await page.getByRole('button',{name:'Фонарик',exact:true}).click();
    const circle=await page.locator('.hardware-dial').boundingBox();
    assert.ok(Math.abs(circle.width-circle.height)<3);
    assert.ok(circle.width>=126&&circle.width<=174);
    assert.equal(await page.locator('.hardware-owner').count(),0);
    assert.doesNotMatch(await page.locator('.hardware-dial').evaluate(e=>getComputedStyle(e,'::before').backgroundImage),/conic-gradient/);
    assert.equal(await page.locator('.hardware-info-trigger').isVisible(),true);
    assert.equal(await page.locator('.hardware-start').getAttribute('aria-pressed'),'false');
    const contrast=await page.locator('.hardware-start').evaluate(e=>{
      const panel=e.closest('.hardware-panel');panel.dataset.state='on';
      const css=getComputedStyle(e),indicator=e.querySelector('.hardware-dial');
      const active=getComputedStyle(indicator,'::after').backgroundColor,highlight=css.webkitTapHighlightColor;
      panel.dataset.state='off';return {active,off:getComputedStyle(indicator,'::after').backgroundColor,highlight};
    });
    assert.notEqual(contrast.active,contrast.off);
    assert.equal(contrast.highlight,'rgba(0, 0, 0, 0)');
    assert.equal(await page.locator('.hardware-exit').count(),0);
    await page.evaluate(()=>window.__back());
    await page.evaluate(()=>window.__back());
    await page.locator('.phone-card').first().waitFor();
  }
  assert.equal(colors.size,4);
});

test('appearance variants prefetch, recover from transient errors and reuse only session memory', {timeout:60000},async t=>{
  const f=await makeFixture();
  let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture wallpaper');
  const album=f.store.createAlbum(id,'Fixture appearance',false);
  const {inspectImage}=await import('../server/store.mjs');
  const lockId=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id;
  const homeId=f.store.savePhoto(album,f.image2,await inspectImage(f.image2)).id;
  f.store.setAppearance(id,'lockscreen',lockId,null);
  f.store.setAppearance(id,'wallpaper',homeId,null);
  f.store.setAppearance(id,'avatar',homeId,null);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  page.setDefaultTimeout(10000);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  const counts={lock:0,home:0,portrait:0,original:0};
  await page.route('**/api/albums/**/photos/**',async r=>{
    const path=new URL(r.request().url()).pathname;
    if(path.endsWith('/'+lockId+'/screen')){
      counts.lock++;
      if(counts.lock===1){await r.fulfill({status:503,body:''});return;}
    }
    if(path.endsWith('/'+homeId+'/screen'))counts.home++;
    if(path.endsWith('/'+homeId+'/portrait'))counts.portrait++;
    if(path.endsWith('/original'))counts.original++;
    await r.continue();
  });
  const open=()=>page.getByRole('button',{name:/Fixture wallpaper/}).click();
  const ready=selector=>page.waitForFunction(v=>document.querySelector(v)?.dataset.wallpaperState==='ready',selector,{timeout:18000});
  const back=()=>page.locator('#back').click();
  await page.goto(f.origin);
  await page.locator('.picker-avatar').waitFor();
  await open();await ready('.lock-screen');
  assert.match(await page.locator('.lock-screen').getAttribute('style'),/blob:/);
  assert.equal(counts.lock,2);
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await ready('.launcher-wallpaper');
  assert.equal(await page.locator('.launcher-wallpaper').evaluate(e=>getComputedStyle(e).top),'0px');
  await back();await ready('.lock-screen');
  await back();await page.locator('.picker-avatar').waitFor();
  await open();await ready('.lock-screen');
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await ready('.launcher-wallpaper');
  assert.deepEqual(counts,{lock:2,home:1,portrait:1,original:0});
  // Leaving the document clears the protected image URLs, and resuming
  // obtains fresh authorization and re-fetches the current image.
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  assert.equal(await page.locator('.launcher-wallpaper').evaluate(e=>e.style.backgroundImage),'');
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await ready('.launcher-wallpaper');
  assert.equal(counts.home,2);
});

test('denied appearance never renders enlarged gallery thumbnails', {timeout:60000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture denied wallpaper'),album=f.store.createAlbum(id,'Fixture appearance',false);
  const {inspectImage}=await import('../server/store.mjs');
  const imageId=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id;
  f.store.setAppearance(id,'lockscreen',imageId,null);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  let requests=0;
  await page.route('**/photos/'+imageId+'/screen',r=>{requests++;return r.fulfill({status:403,body:''});});
  await page.goto(f.origin);await page.getByRole('button',{name:/Fixture denied wallpaper/}).click();
  await page.waitForFunction(()=>document.querySelector('.lock-screen')?.dataset.wallpaperState==='fallback',null,{timeout:18000});
  assert.equal(await page.locator('.lock-screen').evaluate(e=>e.style.backgroundImage),'');
  assert.equal(requests,1);
});

test('wallpaper-first placement and portrait overlay across phone themes', {timeout:90000},async t=>{
  const f=await makeFixture();
  let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const {inspectImage}=await import('../server/store.mjs');
  const info=await inspectImage(f.image);
  for(const theme of ['graphite','velvet','champagne','gunmetal']){
    const id=f.store.createPhone('Fixture placement '+theme);
    f.store.setBaseTheme(id,theme);
    const album=f.store.createAlbum(id,'Fixture appearance',false);
    const photo=f.store.savePhoto(album,f.image,info,{confirmedSha:info.sha}).id;
    assert.ok(photo);
    f.store.setAppearance(id,'avatar',photo,null);
    f.store.setAppearance(id,'wallpaper',photo,null);
  }
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},reducedMotion:'reduce'});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},isVersionAtLeast(){return true},isFullscreen:true,safeAreaInset:{top:28},contentSafeAreaInset:{top:44},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  await page.goto(f.origin);
  const back=()=>page.evaluate(()=>window.__back());
  const open=async theme=>{
    await page.getByRole('button',{name:new RegExp('Fixture placement '+theme)}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('.launcher').waitFor();
  };
  const geometry=async()=>{
    const [screen,widgets,apps,dock]=await Promise.all(['.launcher','.launcher .widgets','.launcher .apps','.launcher .dock'].map(q=>page.locator(q).boundingBox()));
    return {screen,widgets,apps,dock};
  };
  for(const theme of ['graphite','velvet','champagne','gunmetal']){
    const card=page.getByRole('button',{name:new RegExp('Fixture placement '+theme)});
    await card.locator('.picker-avatar').waitFor();
    const [outer,portrait,name]=await Promise.all([card.boundingBox(),card.locator('.phone-portrait').boundingBox(),card.locator('.portrait-name').boundingBox()]);
    assert.ok(name.y>=portrait.y&&name.y+name.height<=portrait.y+portrait.height+1);
    assert.ok(Math.abs(outer.height-portrait.height)<3);
    assert.match(await card.locator('.portrait-name').evaluate(e=>getComputedStyle(e).backgroundImage),/linear-gradient/);
    await open(theme);
    assert.equal(await page.locator('.launcher').getAttribute('data-app-placement'),'bottom');
    const material=await page.locator('.launcher .widgets > *').evaluateAll(nodes=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
      const ctx=canvas.getContext('2d');
      const alpha=color=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return ctx.getImageData(0,0,1,1).data[3]/255;};
      return nodes.map(node=>{
        const css=getComputedStyle(node);
        return {surface:alpha(css.backgroundColor),border:alpha(css.borderTopColor),opacity:css.opacity,blur:css.backdropFilter,foreground:[...node.querySelectorAll('.month-label,.day-number,.weekday,.widget-placeholder')].map(e=>({opacity:getComputedStyle(e).opacity,alpha:alpha(getComputedStyle(e).color)})),dock:alpha(getComputedStyle(document.querySelector('.launcher .dock')).backgroundColor)};
      });
    });
    for(const m of material){
      assert.ok(m.surface<=.36,'light date surface '+theme);
      assert.ok(m.border<=.22,'quiet date border '+theme);
      assert.equal(m.opacity,'1');
      assert.equal(m.blur,'none');
      assert.ok(m.foreground.length&&m.foreground.every(v=>v.opacity==='1'&&v.alpha===1));
      assert.ok(m.dock>=.50&&m.dock<=.54,'lighter dock material '+theme);
    }
    const dateBox=await page.locator('.home-date').boundingBox();assert.ok(dateBox.width<200,'date is compact '+theme);
    assert.equal(await page.locator('.home-date').getAttribute('data-home-date'),theme);
    for(const viewport of [{width:320,height:740},{width:393,height:540}]){
      await page.setViewportSize(viewport);
      const date=await page.locator('.home-date').boundingBox();assert.ok(date.width<viewport.width*.65&&date.height>=44);assert.ok(date.x>=0&&date.x+date.width<=viewport.width);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await page.setViewportSize({width:393,height:852});
    await page.getByRole('button',{name:'Открыть календарь',exact:true}).click();
    await page.getByRole('heading',{name:'Календарь',exact:true}).waitFor();await back();await page.locator('.launcher').waitFor();
    const {screen,widgets,apps,dock}=await geometry();
    assert.ok(apps.y-(widgets.y+widgets.height)>screen.height*.12,'clear central wallpaper '+theme);
    assert.ok(dock.y-(apps.y+apps.height)>=0&&dock.y-(apps.y+apps.height)<65,'apps near dock '+theme);
    assert.ok(dock.y+dock.height<=852,'dock fits '+theme);
    await back();await page.locator('.lock-screen').waitFor();
    await back();await page.locator('.phone-picker').waitFor();
  }
  await open('graphite');
  // The existing editor remains usable with the new bottom placement.
  await page.locator('.launcher .app[data-kind=settings]').first().click();
  await page.getByRole('button',{name:'Редактировать рабочий стол',exact:true}).click();
  await chooseHandset(page,'Расположение иконок','top');
  await page.getByRole('button',{name:'Готово',exact:true}).click();
  assert.equal(await page.locator('.launcher').getAttribute('data-app-placement'),'top');
  let g=await geometry();
  assert.ok(g.apps.y-(g.widgets.y+g.widgets.height)<30);
  await page.reload();await open('graphite');
  assert.equal(await page.locator('.launcher').getAttribute('data-app-placement'),'top');
  await page.locator('.launcher .app[data-kind=settings]').first().click();
  await page.getByRole('button',{name:'Редактировать рабочий стол',exact:true}).click();
  await page.getByRole('button',{name:'Восстановить стандартный рабочий стол',exact:true}).click();
  await page.locator('dialog.handset-picker[open]').getByRole('button',{name:'Восстановить',exact:true}).click();
  await page.getByRole('button',{name:'Готово',exact:true}).click();
  assert.equal(await page.locator('.launcher').getAttribute('data-app-placement'),'bottom');
  await page.setViewportSize({width:360,height:640});
  g=await geometry();
  assert.ok(g.apps.y>=g.widgets.y+g.widgets.height);
  assert.ok(g.dock.y>=g.apps.y+g.apps.height);
  assert.ok(g.dock.y+g.dock.height<=g.screen.y+g.screen.height);
});
