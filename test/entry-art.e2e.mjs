import {chooseHandset,enterHandsetDate} from './handset-picker-fixture.mjs';
import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('Phones: responsive decorative layer and navigation', async t=>{
  const f=await makeFixture();
  let browser;
  t.after(async()=>{await browser?.close();f.server.closeAllConnections();await f.close();});
  for(let i=0;i<12;i++)f.store.createPhone(i===1?'Fixture with a longer name':'Fixture '+i);
  const hasBundle=(await (await f.request('/')).text()).includes('data-entry-art');
  assert.equal((await f.request('/api/entry-art/ink.mp4')).status,401);
  if(hasBundle){
    const {cookie}=await f.login(READER);
    const res=await f.request('/api/entry-art/ink.mp4',{cookie,headers:{Range:'bytes=0-15'}});
    assert.equal(res.status,206);
    assert.equal((await res.arrayBuffer()).byteLength,16);
    assert.equal((await f.request('/api/entry-art/other.mp4',{cookie})).status,404);
  }
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  page.setDefaultTimeout(6000);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({
    contentType:'text/javascript',
    body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'
  }));
  if(!hasBundle){
    // Exercise motion preferences and layout without distributing private media.
    await page.route(f.origin+'/',async r=>{
      const response=await r.fetch();
      await r.fulfill({response,body:(await response.text()).replace('<body>','<body data-entry-art>')});
    });
    await page.route('**/api/entry-art/*',r=>r.fulfill({status:204}));
  }
  // Stall the grid: the correct poster must already be requested after login.
  let releaseList;
  const gate=new Promise(resolve=>{releaseList=resolve;});
  await page.route(/\/api\/phones(?:\?.*)?$/,async route=>{await gate;await route.continue();},{times:1});
  await page.addInitScript(()=>{
    Object.defineProperty(navigator.connection,'saveData',{value:true,configurable:true});
  });
  const firstPoster=page.waitForRequest('**/api/entry-art/ink-mobile.webp');
  try{
    await page.goto(f.origin,{waitUntil:'domcontentloaded'});
    await firstPoster;
    assert.equal(await page.locator('body').getAttribute('data-screen'),'entry-loading');
    assert.equal(await page.locator('.entry-art video').getAttribute('src'),null);
    assert.equal(await page.locator('.entry-art img').evaluate(img=>img.fetchPriority),'high');
  }finally{releaseList();}
  const video=page.locator('.entry-art video');
  await page.locator('.phone-card').first().waitFor();
  assert.equal(await video.getAttribute('src'),null);
  await page.evaluate(()=>{
    delete navigator.connection.saveData;
    navigator.connection.dispatchEvent(new Event('change'));
  });
  for(const [width,height] of [[393,852],[767,900],[768,900],[899,900],[900,900],[1024,768],[1199,900],[1200,900],[1440,900],[1680,1000],[1920,1080],[320,640],[844,390]]){
    await page.setViewportSize({width,height});
    const path='/api/entry-art/ink'+(width<=height?'-mobile':'')+'.mp4';
    await page.waitForFunction(src=>document.querySelector('.entry-art video')?.getAttribute('src')===src,path);
    if(hasBundle)await page.waitForFunction(()=>document.querySelector('.entry-art video').currentTime>0);
    assert.equal(await video.evaluate(v=>getComputedStyle(v).objectFit),'cover');
    const boxes=await page.locator('.phone-card').evaluateAll(list=>list.map(el=>el.getBoundingClientRect().toJSON()));
    assert.equal(boxes.length,12);
    const columns=width>=1680?6:width>=1440?5:width>=1000?4:width>=768?3:2;
    const firstRow=boxes.filter(b=>Math.abs(b.top-boxes[0].top)<2);
    assert.equal(firstRow.length,columns);
    if(width<1200)assert.ok(Math.abs(firstRow[0].x+firstRow.at(-1).right-width)<2,'first complete row is centered');
    else assert.ok(firstRow[0].x>=180&&firstRow.at(-1).right>=width-80,'catalog occupies right side');
    assert.ok(boxes.every(b=>b.x>=0&&b.right<=width));
    const masthead=await page.evaluate(()=>{
      const grid=document.querySelector('.phone-picker').getBoundingClientRect();
      const brand=document.querySelector('#header>span:first-of-type');
      const role=document.querySelector('#header .browser-account-menu summary').getBoundingClientRect();
      const active=document.querySelector('.workspace-segments button[aria-current=page]');
      return {left:Math.abs(brand.getBoundingClientRect().left-grid.left),
        right:Math.abs(role.right-grid.right),brand:getComputedStyle(brand,'::before').content,
        tab:getComputedStyle(active,'::before').content,underline:getComputedStyle(active,'::after').content,
        logout:document.querySelectorAll('#header .account-logout').length};
    });
    if(width<1200)assert.ok(masthead.left<2&&masthead.right<2,JSON.stringify({width,masthead}));
    else assert.ok(masthead.left>160&&masthead.right>160,JSON.stringify({width,masthead}));
    assert.ok([masthead.brand,masthead.tab].every(x=>x==='normal'||x==='none'));
    assert.equal(masthead.underline,'\"\"');
    assert.equal(await page.locator('#header>span:first-of-type').textContent(),'VELOUR');
    assert.equal(await page.locator('.archive-heading').textContent(),'Персонажи');
    assert.equal(masthead.logout,0);
    const footers=await page.locator('.phone-card-shell').evaluateAll(shells=>shells.map(shell=>{
      const label=shell.querySelector('.portrait-name').getBoundingClientRect();
      const action=shell.querySelector('.phone-dossier-action').getBoundingClientRect();
      const text=shell.querySelector('.portrait-name-text').getBoundingClientRect();
      return {delta:Math.abs(label.top+label.height/2-action.top-action.height/2),gap:action.left-text.right,width:action.width,height:action.height};
    }));
    assert.ok(footers.every(f=>f.delta<=1&&f.gap>=0&&f.width>=48&&f.height>=48),JSON.stringify(footers));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await video.evaluate(v=>v.muted&&v.loop&&v.playsInline),true);
    await video.evaluate(v=>{
      window.entryPlayer=v;
      window.entryStart=v.currentTime;
      window.entryResets=0;
      v.addEventListener('emptied',()=>window.entryResets++);
    });
    await page.locator('.phone-dossier-action').first().click();
    await page.locator('.dossier-hero').waitFor();
    assert.equal(await page.locator('#header').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    assert.equal(await page.locator('#header').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
    await page.locator('.dossier-tabs button').nth(1).click();
    await page.locator('#back').click();
    await page.locator('.phone-card').first().waitFor();
    assert.ok(await video.evaluate(v=>v===window.entryPlayer && !window.entryResets));
    if(hasBundle)assert.ok(await video.evaluate(v=>!v.paused && v.currentTime>=window.entryStart));
  }
  // The desktop-only effect must stop and discard its old offset when
  // save-data/reduced-motion changes, including while the archive is open.
  const layer=page.locator('.entry-art');
  await page.mouse.move(20,20);
  assert.notEqual(await layer.evaluate(e=>e.style.getPropertyValue('--art-x')),'');
  await page.evaluate(()=>{
    Object.defineProperty(navigator.connection,'saveData',{value:true,configurable:true});
    navigator.connection.dispatchEvent(new Event('change'));
  });
  assert.equal(await layer.getAttribute('data-parallax'),null);
  assert.equal(await layer.evaluate(e=>e.style.getPropertyValue('--art-x')),'');
  assert.equal(await video.getAttribute('src'),null);
  assert.equal(await video.evaluate(v=>getComputedStyle(v).transform),'none');
  await page.mouse.move(40,40);
  assert.equal(await layer.evaluate(e=>e.style.getPropertyValue('--art-x')),'');
  await page.evaluate(()=>{
    delete navigator.connection.saveData;
    navigator.connection.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(()=>document.querySelector('.entry-art').hasAttribute('data-parallax'));
  await page.mouse.move(60,60);
  assert.notEqual(await layer.evaluate(e=>e.style.getPropertyValue('--art-x')),'');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(()=>!document.querySelector('.entry-art').hasAttribute('data-parallax'));
  assert.equal(await layer.evaluate(e=>e.style.getPropertyValue('--art-x')),'');
  await page.waitForFunction(()=>!document.querySelector('.entry-art video').hasAttribute('src'));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.waitForFunction(()=>document.querySelector('.entry-art video').hasAttribute('src'));
  await page.locator('.phone-card').first().click();
  await page.locator('body[data-screen="lock"]').waitFor();
  assert.equal(await video.getAttribute('src'),null);
  assert.ok(await page.locator('.entry-art').isHidden());
});

test('fullscreen clips scrolling content to live Telegram insets without clipping the background',{timeout:40000},async t=>{
  const f=await makeFixture();
  const browser=await chromium.launch();
  t.after(async()=>{await browser.close();f.server.closeAllConnections();await f.close();});
  const phone=f.store.createPhone('Safe area');
  f.store.saveDossier(phone,null,{hobbies:'Long fixture text '.repeat(60),personality:'Synthetic character text '.repeat(48),traits:'Synthetic trait text '.repeat(40),biography:'Fixture biography '.repeat(80)},true);
  for(let i=0;i<12;i++){
    f.store.createPhone('Extra '+i);
    f.store.createAlbum(phone,'Collection '+i,false);
  }
  const page=await adultFixturePage(browser,{viewport:{width:360,height:808},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(5000);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({
    contentType:'text/javascript',
    body:`window.events={};window.Telegram={WebApp:{
      initData:${JSON.stringify(f.raw(READER))},platform:'android',isFullscreen:true,
      safeAreaInset:{top:34,bottom:48},contentSafeAreaInset:{top:62,bottom:0},
      onEvent(name,fn){events[name]=fn},ready(){},expand(){},isVersionAtLeast(){return true},
      BackButton:{show(){},hide(){},onClick(fn){window.backAction=fn}}
    }}`
  }));
  await page.goto(f.origin);
  const viewport=page.locator('#archive-viewport');
  async function checkBounds(top,bottom){
    const bounds=await viewport.boundingBox();
    assert.equal(bounds.y,top);
    assert.equal(bounds.y+bounds.height,page.viewportSize().height-bottom);
    assert.ok(await page.evaluate(([a,b])=>{
      const container=document.querySelector('#archive-viewport');
      return window.scrollY===0&&[a-1,innerHeight-b+1].every(y=>
        !document.elementsFromPoint(60,y).some(node=>container.contains(node)));
    },[top,bottom]));
  }
  await page.locator('.phone-card').first().waitFor();
  await checkBounds(104,48);
  await viewport.evaluate(el=>el.scrollTop=70);
  await page.locator('.phone-dossier-action').first().click();
  await page.locator('.dossier-tabs').waitFor();
  for(const [width,height] of [[360,808],[808,360],[320,640]]){
    await page.setViewportSize({width,height});
    await viewport.evaluate(el=>{document.activeElement?.blur();el.scrollTop=0;});
    await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='inline');
    await viewport.evaluate(el=>el.scrollTop=530);
    await checkBounds(104,48);
    const rail=page.locator('.dossier-tabs');
    await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='hidden'&&getComputedStyle(document.querySelector('.dossier-tabs')).opacity==='0');
    assert.equal(await rail.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
    await viewport.evaluate(el=>el.scrollTop-=32);
    await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='floating'&&getComputedStyle(document.querySelector('.dossier-tabs')).opacity==='1');
    assert.equal((await rail.boundingBox()).y,112);
    assert.equal(await rail.evaluate(el=>getComputedStyle(el).top),'8px');
    assert.equal(await rail.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(20, 28, 37, 0.78)');
    assert.match(await rail.evaluate(el=>getComputedStyle(el).backdropFilter),/blur\(28px\) brightness\(0\.48\)/);
    assert.deepEqual(await rail.evaluate(el=>{const selected=el.querySelector('[aria-pressed=true]');const marker=getComputedStyle(selected,'::after');return [getComputedStyle(el).boxShadow,marker.height,marker.backgroundColor];}),['none','2px','rgb(176, 203, 227)']);
    assert.ok(await page.evaluate(()=>{
      const tabs=document.querySelector('.dossier-tabs');
      const box=tabs.getBoundingClientRect();
      return tabs.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    }),'sticky tabs remain hit-testable inside the scrollport');
    if(await page.locator('.entry-art').count()){
      assert.deepEqual(await page.locator('.entry-art').boundingBox(),{x:0,y:0,width,height});
    }
  }
  await page.evaluate(()=>{
    Telegram.WebApp.safeAreaInset={top:48,bottom:52};
    events.safeAreaChanged();
  });
  await checkBounds(118,52);
  await page.getByRole('button',{name:'Биография',exact:true}).click();
  assert.ok((await page.locator('.dossier-content').boundingBox()).y>=162);
  await page.evaluate(()=>window.backAction());
  await page.locator('.phone-card').first().waitFor();
  assert.equal(await viewport.evaluate(el=>el.scrollTop),70);
  await page.locator('.phone-card').first().click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=gallery]').first().click();
  await page.locator('.album-card').first().waitFor();
  await viewport.evaluate(el=>el.scrollTop=420);
  await checkBounds(118,52);
  await page.locator('.album-card').first().click();
  await page.locator('.filter-panel').waitFor();
  await checkBounds(118,52);
  await page.evaluate(()=>{Telegram.WebApp.safeAreaInset.bottom=0;events.safeAreaChanged();});
  await checkBounds(118,48);
  await page.evaluate(()=>{Telegram.WebApp.isFullscreen=false;events.fullscreenChanged();});
  assert.equal(await viewport.evaluate(el=>getComputedStyle(el).display),'contents');
});


test('expanded native back and foreground portraits take precedence over decorative media',{timeout:45000},async t=>{
  const f=await makeFixture();
  const browser=await chromium.launch();
  let releasePortraits;
  const gate=new Promise(resolve=>{releasePortraits=resolve;});
  t.after(async()=>{releasePortraits();await browser.close();f.server.closeAllConnections();await f.close();});
  const sharp=(await import('sharp')).default,{inspectImage}=await import('../server/store.mjs');
  const ids=[];
  for(let n=0;n<5;n++){
    const phone=f.store.createPhone('Priority fixture '+n);
    const album=f.store.createAlbum(phone,'Synthetic media',false);
    const bytes=await sharp({create:{width:24,height:16,channels:3,background:{r:30+n*40,g:80,b:90}}}).png().toBuffer();
    const id=f.store.savePhoto(album,bytes,await inspectImage(bytes)).id;
    ids.push(id);f.store.setAppearance(phone,'avatar',id,null);
    if(n===0){
      const lockBytes=await sharp({create:{width:16,height:24,channels:3,background:'#667788'}}).png().toBuffer();
      const lock=f.store.savePhoto(album,lockBytes,await inspectImage(lockBytes)).id;
      f.store.setAppearance(phone,'lockscreen',lock,null);
    }
  }
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(6000);
  await page.addInitScript(()=>{
    if(navigator.connection){
      Object.defineProperty(navigator.connection,'saveData',{value:false,configurable:true});
      Object.defineProperty(navigator.connection,'effectiveType',{value:'4g',configurable:true});
    }
  });
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({
    contentType:'text/javascript',
    body:`window.fullscreenRequests=0;window.nativeBackVisible=false;window.Telegram={WebApp:{
      initData:${JSON.stringify(f.raw(READER))},platform:'android',isFullscreen:false,
      ready(){},expand(){},isVersionAtLeast(){return true},requestFullscreen(){window.fullscreenRequests++},
      BackButton:{show(){window.nativeBackVisible=true},hide(){window.nativeBackVisible=false},onClick(fn){window.backAction=fn}}
    }}`
  }));
  const hasBundle=(await (await f.request('/')).text()).includes('data-entry-art');
  if(!hasBundle)await page.route(f.origin+'/',async r=>{
    const response=await r.fetch();
    await r.fulfill({response,body:(await response.text()).replace('<body>','<body data-entry-art>')});
  });
  let motion=0,warm=0;const portraits=[];
  await page.route('**/api/entry-art/*',async r=>{
    if(r.request().url().endsWith('.mp4'))motion++;
    await r.fulfill({status:204});
  });
  await page.route('**/api/albums/**/photos/**',async r=>{
    const path=new URL(r.request().url()).pathname;
    if(path.endsWith('/portrait')){
      portraits.push(path);
      if(!path.endsWith('/'+ids[4]+'/portrait'))await gate;
    }else if(path.endsWith('/screen'))warm++;
    await r.continue().catch(()=>{});
  });
  await page.goto(f.origin);
  await page.locator('.phone-card').last().waitFor();
  for(let n=0;n<60&&portraits.length<4;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(portraits.length,4,'four bounded portrait slots on a fast network');
  assert.equal(warm,0,'speculative wallpaper is deferred');
  assert.equal(motion,0);
  assert.equal(await page.locator('.entry-art video').getAttribute('src'),null);
  assert.equal(await page.evaluate(()=>window.fullscreenRequests),1,'request fullscreen once after login');
  const selected=page.locator('.phone-card-shell').filter({hasText:'Priority fixture 4'});
  await selected.getByRole('button',{name:'Анкета персонажа'}).click();
  await page.locator('.dossier-portrait img').waitFor({state:'visible',timeout:4000});
  assert.equal(portraits.length,5,'selected dossier gets its reserved slot while other portraits are held');
  assert.ok(portraits[4].endsWith('/'+ids[4]+'/portrait'));
  assert.equal(await page.locator('#back').isVisible(),false,'expanded native client must not duplicate back');
  assert.equal(await page.evaluate(()=>window.nativeBackVisible),true);
  assert.equal(await page.locator('body').evaluate(el=>el.classList.contains('telegram-fullscreen')),false);
  assert.equal(warm,0);
  await page.waitForFunction(()=>document.querySelector('.entry-art video').hasAttribute('src'));
  releasePortraits();
  await page.evaluate(()=>window.backAction());
  await page.locator('.phone-card').last().waitFor();
  assert.equal(await page.evaluate(()=>window.nativeBackVisible),false);
  await page.waitForFunction(()=>[...document.querySelectorAll('.picker-avatar')].every(img=>!img.hidden));
});


test('dossier resumes the authorized dated portrait without resetting reading or draft state',{timeout:60000},async t=>{
  const f=await makeFixture();
  const browser=await chromium.launch();
  let releaseResume;
  const gate=new Promise(resolve=>{releaseResume=resolve;});
  t.after(async()=>{releaseResume();await browser.close();f.server.closeAllConnections();await f.close();});
  const {inspectImage}=await import('../server/store.mjs');
  const id=f.store.createPhone('Resume fixture');
  const baseAlbum=f.store.createAlbum(id,'Base synthetic',false),datedAlbum=f.store.createAlbum(id,'Dated synthetic',false);
  const base=f.store.savePhoto(baseAlbum,f.image,await inspectImage(f.image)).id;
  const dated=f.store.savePhoto(datedAlbum,f.image2,await inspectImage(f.image2)).id;
  const day='2026-01-03';
  assert.equal(f.store.setAppearance(id,'avatar',base,null),true);
  assert.equal(f.store.setAppearance(id,'avatar',dated,day),true);
  f.store.saveDossier(id,null,{age:'Base age'},true);
  f.store.saveDossier(id,day,{age:'Dated age',habits:'Synthetic reading text',biography:'Synthetic biography'},true);
  async function client(user){
    const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(6000);
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({
      contentType:'text/javascript',
      body:`window.events={};window.Telegram={WebApp:{
        initData:${JSON.stringify(f.raw(user))},ready(){},expand(){},
        onEvent(name,fn){const previous=events[name];events[name]=(...args)=>{previous?.(...args);fn(...args)}} ,
        BackButton:{show(){},hide(){},onClick(fn){window.backAction=fn}}
      }}`
    }));
    await page.goto(f.origin);
    await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
    assert.equal(await page.locator('.entry-intro .entry-kicker').count(),0);
    await page.getByRole('button',{name:'Вселенная',exact:true}).waitFor();
    await page.getByRole('button',{name:'Моё пространство',exact:true}).waitFor();
    await page.locator('.phone-dossier-action').click();
    await page.locator('.dossier-portrait img').waitFor({state:'visible'});
    assert.equal(await page.locator('.dossier-portrait img').getAttribute('data-appearance-path'),'/api/albums/'+baseAlbum+'/photos/'+base+'/portrait');
    await page.locator('.dossier-version-row').click();
    await enterHandsetDate(page,'Сюжетная дата',day);
    await page.getByText('Dated age',{exact:true}).waitFor();
    await page.waitForFunction(path=>{const img=document.querySelector('.dossier-portrait img');return img&&!img.hidden&&img.dataset.appearancePath===path;},'/api/albums/'+datedAlbum+'/photos/'+dated+'/portrait');
    return page;
  }
  const reader=await client(READER);
  await reader.getByText('Образ жизни и привычки',{exact:true}).click();
  assert.equal(await reader.getByText('Synthetic reading text',{exact:true}).isVisible(),true);
  const portraitPath='/api/albums/'+datedAlbum+'/photos/'+dated+'/portrait';
  const avatarTrigger=reader.getByRole('button',{name:'Посмотреть аватар',exact:true});
  await avatarTrigger.click();
  const preview=reader.getByRole('dialog',{name:'Аватар: Resume fixture'});
  await preview.locator('img').waitFor({state:'visible'});
  assert.equal(await preview.locator('img').getAttribute('data-appearance-path'),portraitPath);
  assert.equal(await preview.locator('img').evaluate(e=>getComputedStyle(e).objectFit),'contain');
  assert.equal(await avatarTrigger.innerText(),'');
  assert.equal(await avatarTrigger.locator('span').count(),0);
  const cdp=await reader.context().newCDPSession(reader);
  const box=await preview.locator('img').boundingBox(),cx=box.x+box.width/2,cy=box.y+box.height/2;
  const fingers=d=>[{x:cx-d,y:cy,id:1},{x:cx+d,y:cy,id:2}];
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:fingers(35)});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:fingers(95)});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await reader.waitForFunction(()=>Number(document.querySelector('.dossier-avatar-dialog').dataset.zoom)>1.5);
  await reader.keyboard.press('0');
  assert.equal(await preview.getAttribute('data-zoom'),'1');
  await cdp.detach();

  await reader.keyboard.press('Escape');
  await preview.waitFor({state:'detached'});
  assert.equal(await avatarTrigger.evaluate(e=>e===document.activeElement),true);
  await avatarTrigger.click();
  await preview.locator('img').waitFor({state:'visible'});
  await reader.evaluate(()=>window.events.deactivated());
  await preview.waitFor({state:'detached'});
  await reader.evaluate(()=>window.events.activated());
  await reader.locator('.dossier-portrait img').waitFor({state:'visible'});
  let resumes=0;
  await reader.route('**/api/phones/'+id+'/dossier?storyDate='+day,async r=>{
    if(++resumes===1)await gate;
    await r.continue().catch(()=>{});
  });
  await reader.evaluate(()=>window.events.deactivated());
  assert.equal(await reader.locator('.dossier-portrait img').isVisible(),false);
  assert.equal(await reader.locator('.dossier-portrait .portrait-initial').isVisible(),true);
  await reader.evaluate(()=>window.events.activated());
  for(let n=0;n<60&&!resumes;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(resumes,1);
  assert.equal(await reader.locator('.dossier-portrait img').isVisible(),false,'no stale portrait before fresh authorization');
  releaseResume();
  await reader.locator('.dossier-portrait img').waitFor({state:'visible'});
  assert.equal(await reader.locator('.dossier-portrait img').getAttribute('data-appearance-path'),portraitPath);
  assert.equal(await reader.getByText('Synthetic reading text',{exact:true}).isVisible(),true);
  await reader.getByRole('button',{name:'Биография',exact:true}).click();
  await reader.getByText('Synthetic biography',{exact:true}).waitFor();
  await reader.evaluate(()=>window.events.deactivated());
  await reader.evaluate(()=>window.events.activated());
  await reader.locator('.dossier-portrait img').waitFor({state:'visible'});
  assert.equal(await reader.getByRole('button',{name:'Биография',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await reader.getByText('Synthetic biography',{exact:true}).isVisible(),true);
  assert.equal(f.store.updateAlbum(datedAlbum,{restricted:true}),'ok');
  await reader.evaluate(()=>window.events.deactivated());
  await reader.evaluate(()=>window.events.activated());
  await reader.waitForFunction(()=>!document.querySelector('.dossier-portrait img'));
  assert.equal(await reader.locator('.dossier-portrait .portrait-initial').isVisible(),true);
  assert.equal(await reader.getByRole('button',{name:'Биография',exact:true}).getAttribute('aria-pressed'),'true');
  const author=await client(AUTHOR);
  await author.getByRole('button',{name:'Редактировать анкету'}).click();
  await author.getByRole('textbox',{name:'Возраст',exact:true}).fill('Unsaved draft');
  await author.evaluate(()=>window.events.deactivated());
  await author.evaluate(()=>window.events.activated());
  await author.locator('.dossier-portrait img').waitFor({state:'visible'});
  assert.equal(await author.getByRole('textbox',{name:'Возраст',exact:true}).inputValue(),'Unsaved draft');
});


test('desktop dossier portrait opens without a badge and zooms only image content',{timeout:30000},async t=>{
  const f=await makeFixture(),browser=await chromium.launch();
  t.after(async()=>{await browser.close();f.server.closeAllConnections();await f.close();});
  const {inspectImage}=await import('../server/store.mjs');
  const id=f.store.createPhone('Neutral portrait fixture'),album=f.store.createAlbum(id,'Neutral album',false);
  const image=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id;
  assert.equal(f.store.setAppearance(id,'avatar',image,null),true);
  f.store.saveDossier(id,null,{age:'24'},true);
  const page=await adultFixturePage(browser,{viewport:{width:1440,height:900}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:`window.Telegram={WebApp:{initData:${JSON.stringify(f.raw(READER))},platform:'tdesktop',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};`}));
  await page.goto(f.origin);await page.locator('.phone-dossier-action').click();
  const trigger=page.getByRole('button',{name:'Посмотреть аватар',exact:true});await trigger.waitFor();
  assert.equal(await trigger.innerText(),'');
  await trigger.click();
  const dialog=page.locator('.dossier-avatar-dialog'),img=dialog.locator('img'),close=dialog.getByRole('button',{name:'Закрыть',exact:true});
  await img.waitFor({state:'visible'});
  const before=await close.boundingBox();
  await img.hover();await page.mouse.wheel(0,-600);
  await page.waitForFunction(()=>Number(document.querySelector('.dossier-avatar-dialog').dataset.zoom)>1);
  assert.notEqual(await img.evaluate(e=>getComputedStyle(e).transform),'none');
  assert.deepEqual(await close.boundingBox(),before);
  await page.keyboard.press('0');assert.equal(await dialog.getAttribute('data-zoom'),'1');
  await img.dblclick();assert.equal(await dialog.getAttribute('data-zoom'),'2');
  await page.keyboard.press('0');
  await page.keyboard.press('+');assert.equal(await dialog.getAttribute('data-zoom'),'1.25');
  await close.click();await dialog.waitFor({state:'detached'});
  assert.equal(await trigger.evaluate(e=>e===document.activeElement),true);
});
