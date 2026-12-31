import {chooseHandset,enterHandsetDate} from './handset-picker-fixture.mjs';
import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';
import {makeOidcFixture} from './browser-login-fixture.mjs';

test('ordinary HTTPS browser can sign in through synthetic Telegram redirect, resume and log out', {timeout:60000},async t=>{
  const provider=await makeOidcFixture(),f=await makeFixture({https:true,browserLogin:provider.login});
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  f.store.createPhone('Fixture Browser');
  for(let i=0;i<11;i++)f.store.createPhone('Fixture '+i);
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  const page=await adultFixturePage(context),errors=[];
  page.on('pageerror',()=>errors.push('client error'));
  // No real Telegram request, account, credential or identity is used.
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({
    contentType:'text/javascript',body:"window.Telegram={WebApp:{platform:'unknown',initData:''}};"
  }));
  await page.route('https://oauth.telegram.org/auth?**',r=>{
    const params=provider.register(r.request().url(),AUTHOR);
    return r.fulfill({status:302,headers:{location:f.origin+'/api/browser-login/callback?'+params}});
  });
  await page.goto(f.origin);
  const login=page.getByRole('button',{name:'Войти через Telegram',exact:true});
  await login.waitFor();assert.equal(await page.locator('.phone-card').count(),0);
  await login.click();
  await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
  await page.getByRole('button',{name:'Fixture Browser',exact:true}).waitFor();
  assert.equal(await page.locator('#role').textContent(),'Автор');
  for(const [width,height] of [[320,640],[393,852],[767,900],[768,900],[1024,768],[1199,900],[1200,900],[1440,900],[1680,1000],[1920,1080]]){
    await page.setViewportSize({width,height});
    const layout=await page.evaluate(()=>{
      const box=s=>document.querySelector(s).getBoundingClientRect().toJSON();
      const pseudo=(s,p)=>getComputedStyle(document.querySelector(s),p).content;
      return {grid:box('.phone-picker'),brand:box('#header>span:first-of-type'),
        account:box('#header .browser-account-menu summary'),
        intro:box('#header'),heading:box('.archive-heading'),tabs:box('.workspace-segments'),
        cards:[...document.querySelectorAll('.phone-card')].map(e=>e.getBoundingClientRect().toJSON()),
        brandDiamond:pseudo('#header>span:first-of-type','::before'),
        tabDiamond:pseudo('.workspace-segments button[aria-current=page]','::before'),
        tabUnderline:pseudo('.workspace-segments button[aria-current=page]','::after'),
        tabsRadius:getComputedStyle(document.querySelector('.workspace-segments')).borderTopLeftRadius,
        font:getComputedStyle(document.querySelector('.portrait-name')).fontFamily,
        radius:getComputedStyle(document.querySelector('.phone-card')).borderTopLeftRadius,
        scroll:document.documentElement.scrollWidth};
    });
    const close=(a,b)=>Math.abs(a-b)<2;
    assert.equal(layout.scroll,width);
    assert.ok(layout.account.height>=44);
    assert.ok(close(layout.heading.left,layout.grid.left)&&layout.heading.bottom<=layout.grid.top+1);
    if(width>=1200){
      assert.ok(layout.intro.right<layout.grid.left&&layout.tabs.right<=layout.intro.right);
      assert.ok(layout.tabs.top>=layout.brand.bottom&&layout.account.top>=layout.tabs.bottom);
      assert.ok(layout.grid.width>width*.66,'catalog uses wide viewport');
    }else{
      assert.ok(close(layout.brand.left,layout.grid.left)&&close(layout.account.right,layout.grid.right),JSON.stringify({width,layout}));
      assert.ok(close(layout.brand.top+layout.brand.height/2,layout.account.top+layout.account.height/2));
      assert.ok(close(layout.tabs.left+layout.tabs.width/2,layout.grid.left+layout.grid.width/2),'space switch centered');
      if(width>=768)assert.ok(layout.brand.right<=layout.tabs.left&&layout.tabs.right<=layout.account.left);
      else assert.ok(layout.tabs.top>=layout.account.bottom-1);
      assert.ok(layout.intro.bottom<=layout.heading.top+1);
    }
    assert.ok([layout.brandDiamond,layout.tabDiamond].every(x=>x==='none'||x==='normal'),JSON.stringify(layout));
    assert.equal(layout.tabsRadius,'0px');
    assert.equal(layout.tabUnderline,'""');
    assert.equal(layout.radius,'11px');
    assert.ok(!layout.font.includes('Georgia'));
    assert.equal(layout.cards.filter(x=>close(x.top,layout.cards[0].top)).length,width>=1680?6:width>=1440?5:width>=1000?4:width>=768?3:2);
    assert.ok(layout.cards.every(x=>x.left>=0&&x.right<=width));
    assert.equal(layout.cards.length,12);
    if(width>=1680)assert.equal(new Set(layout.cards.map(x=>Math.round(x.top))).size,2,'two complete rows');
    const overlays=await page.locator('.phone-card-shell').evaluateAll(es=>es.map(e=>{
      const b=e.querySelector('.phone-card').getBoundingClientRect(),n=e.querySelector('.portrait-name').getBoundingClientRect(),i=e.querySelector('.phone-dossier-action').getBoundingClientRect();
      return n.bottom<=b.bottom+1&&n.left>=b.left-1&&i.right<=b.right+1&&i.bottom<=b.bottom+1&&i.width>=48&&i.height>=48;
    }));
    assert.ok(overlays.every(Boolean),'existing in-photo overlays retained');

  }
  const menu=page.getByLabel('Меню аккаунта'),logout=page.getByRole('button',{name:'Выйти из аккаунта'});
  assert.equal(await logout.isVisible(),false);
  await menu.click();assert.equal(await logout.isVisible(),true);assert.equal(await page.locator('.browser-account-role').textContent(),'Автор');
  await page.keyboard.press('Escape');assert.equal(await logout.isVisible(),false);assert.equal(await menu.evaluate(e=>document.activeElement===e),true);
  await menu.click();await page.locator('.archive-heading').click();assert.equal(await logout.isVisible(),false);
  const card=page.locator('.phone-card').first(),dossier=page.locator('.phone-dossier-action').first();
  const hoverStyle=()=>card.evaluate(e=>({
    border:getComputedStyle(e).borderColor,shadow:getComputedStyle(e).boxShadow,
    filter:getComputedStyle(e.querySelector('.phone-portrait')).filter,
    x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y
  }));
  await page.mouse.move(1,1);
  const idle=await hoverStyle();
  await card.hover();await page.waitForFunction(()=>getComputedStyle(document.querySelector('.phone-card .phone-portrait')).filter==='brightness(1.13)');
  const hovered=await hoverStyle();
  assert.notEqual(hovered.border,idle.border);assert.notEqual(hovered.shadow,idle.shadow);
  assert.equal(hovered.x,idle.x);assert.equal(hovered.y,idle.y);
  await dossier.hover();
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.phone-dossier-action')).backgroundColor==='rgba(0, 0, 0, 0)');
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.phone-card .phone-portrait')).filter==='none');
  const hit=await dossier.boundingBox();assert.ok(hit.width>=44&&hit.height>=44);
  await page.mouse.move(1,1);
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.phone-card .phone-portrait')).filter==='none');
  await page.keyboard.press('Tab');await card.focus();
  assert.equal(await card.evaluate(e=>getComputedStyle(e).outlineStyle),'solid');
  const accountBefore=await menu.boundingBox();
  await page.getByRole('button',{name:'Моё пространство',exact:true}).click();
  await page.getByRole('heading',{name:'Моё пространство',exact:true}).waitFor();
  const accountAfter=await menu.boundingBox();
  assert.ok(Math.abs(accountBefore.x-accountAfter.x)<2&&Math.abs(accountBefore.y-accountAfter.y)<2,'sidebar account stays in place');
  const sections=await page.locator('.workspace-section').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().toJSON()));
  assert.equal(sections.length,2);
  assert.ok(Math.abs(sections[0].top-sections[1].top)<2&&sections[0].right<sections[1].left,'personal sections side by side');
  await page.setViewportSize({width:393,height:852});
  const mobileSections=await page.locator('.workspace-section').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().toJSON()));
  assert.ok(mobileSections[0].bottom<=mobileSections[1].top,'personal sections stack on phone');
  await page.setViewportSize({width:1920,height:1080});
  assert.equal(await page.locator('#role').isVisible(),false);
  await menu.click();assert.equal(await logout.isVisible(),true);assert.equal(await page.locator('.browser-account-role').textContent(),'Личное пространство');
  await menu.click();
  assert.equal(await page.locator('#header .browser-session-actions').count(),1);
  await page.getByRole('button',{name:'Вселенная',exact:true}).click();
  await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
  assert.equal(await page.locator('#header .browser-session-actions').count(),1);
  await page.locator('.phone-dossier-action').first().click();
  await page.locator('.dossier-hero').waitFor();
  assert.equal(await page.getByRole('button',{name:'Выйти из аккаунта'}).isVisible(),false);
  await page.locator('#back').click();
  await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
  await page.reload();
  await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
  assert.equal(provider.exchanges(),1);
  // Real browser host: language is independent of the authenticated session.
  await menu.click();
  await page.getByRole('button',{name:'English',exact:true}).click();
  await page.getByRole('heading',{name:'Characters',exact:true}).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  assert.equal(await page.evaluate(()=>localStorage.getItem('velour.locale.v1')),'en');
  for(const [width,height] of [[320,640],[1440,900]]){
    await page.setViewportSize({width,height});
    await page.getByLabel('Account menu',{exact:true}).click();
    const box=await page.locator('.browser-account-panel').boundingBox();
    assert.ok(box.x>=0&&box.x+box.width<=width);
    assert.equal(await page.getByRole('button',{name:'English',exact:true}).getAttribute('aria-pressed'),'true');
    await page.keyboard.press('Escape');
  }
  await page.getByLabel('Account menu',{exact:true}).click();
  await page.getByRole('button',{name:'Русский',exact:true}).click();
  await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
  assert.equal(provider.exchanges(),1);
  await menu.click();await logout.click();
  await login.waitFor();assert.equal(await page.locator('.phone-card').count(),0);
  assert.ok(!(await context.cookies()).some(c=>c.name==='__Host-pu'));
  assert.deepEqual(errors,[]);
});

test('desktop gallery bounds thumbnail fan-out, retries transient failures and zooms only image content',{timeout:90000},async t=>{
  const provider=await makeOidcFixture(),f=await makeFixture({https:true,browserLogin:provider.login});
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture desktop gallery'),album=f.store.createAlbum(id,'Fixture album',false);
  const {inspectImage}=await import('../server/store.mjs'),sharp=(await import('sharp')).default,ids=[];
  for(let i=0;i<26;i++){
    const bytes=await sharp({create:{width:96,height:160,channels:3,background:{r:25+i*7,g:75,b:120}}}).png().toBuffer();
    ids.push(f.store.savePhoto(album,bytes,await inspectImage(bytes)).id);
  }
  browser=await chromium.launch();
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  const page=await adultFixturePage(context),errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:"window.Telegram={WebApp:{platform:'unknown',initData:''}};"}));
  await page.route('https://oauth.telegram.org/auth?**',r=>r.fulfill({status:302,headers:{location:f.origin+'/api/browser-login/callback?'+provider.register(r.request().url(),AUTHOR)}}));
  await page.goto(f.origin);await page.getByRole('button',{name:'Войти через Telegram',exact:true}).click();
  await page.locator('.phone-card[data-phone-id="'+id+'"]').click();
  await page.locator('.lock-screen').waitFor();
  const close=(a,b)=>Math.abs(a-b)<2;
  for(const [width,height] of [[1024,768],[1440,900],[1920,1080]]){
    await page.setViewportSize({width,height});
    const layout=await page.evaluate(()=>{
      const a=document.querySelector('#header').getBoundingClientRect(),b=document.querySelector('#root').getBoundingClientRect();
      const screen=document.querySelector('.lock-screen'),r=screen.getBoundingClientRect(),style=getComputedStyle(screen);
      return {ax:a.x,aw:a.width,bx:b.x,bw:b.width,scroll:document.documentElement.scrollWidth,
        screen:r.toJSON(),frame:document.querySelector('#archive-viewport').getBoundingClientRect().toJSON(),bar:document.querySelector('.system-navigation').getBoundingClientRect().toJSON(),barRadius:getComputedStyle(document.querySelector('.system-navigation')).borderRadius,
        radius:style.borderRadius,shadow:getComputedStyle(document.querySelector('#archive-viewport')).boxShadow,headerRight:a.right,
        bg:getComputedStyle(document.body).backgroundImage,headerBg:getComputedStyle(a===null?document.body:document.querySelector('#header')).backgroundColor};
    });
    assert.ok(close(layout.frame.x,layout.bx)&&close(layout.frame.width,layout.bw)&&layout.bw<=520&&layout.headerRight<=layout.frame.left,JSON.stringify({width,layout}));
    assert.ok(layout.scroll<=width);
    assert.equal(layout.headerBg,'rgba(0, 0, 0, 0)');
    assert.equal(layout.radius,'28px 28px 0px 0px');assert.equal(layout.barRadius,'0px 0px 28px 28px');assert.notEqual(layout.shadow,'none');
    assert.ok(layout.bg.includes('radial-gradient'));
    assert.ok(close(layout.screen.top,layout.frame.top)&&close(layout.screen.bottom,layout.bar.top)&&close(layout.bar.bottom,layout.frame.bottom)&&layout.bar.height>=44&&layout.frame.bottom<=height-12,JSON.stringify(layout));
    assert.equal(await page.locator('#header>span:visible').count(),0);
    assert.ok(await page.locator('#back').isVisible());
    assert.ok(Math.abs(layout.frame.width/layout.frame.height-.5625)<.015);
    assert.equal(await page.locator('#header').isVisible(),false);
    assert.equal(await page.locator('.handset-context-left').isVisible(),width>=1200);
    if(width>=1200){const l=await page.locator('.handset-context-left').boundingBox(),r=await page.locator('.handset-context-right').boundingBox();assert.ok(l.x>=0&&l.x+l.width<layout.screen.left&&r.x>layout.screen.right&&r.x+r.width<=width);assert.equal(l.width,48);assert.equal(r.width,48);assert.equal(await page.locator('.handset-context h2,.handset-context-kicker').count(),0);}

  }
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.launcher').waitFor();
  assert.ok(close((await page.locator('#archive-viewport').boundingBox()).width,(await page.locator('.launcher').boundingBox()).width));
  const launcher=await page.locator('.launcher').evaluate(e=>({
    radius:getComputedStyle(e).borderRadius,shadow:getComputedStyle(document.querySelector('#archive-viewport')).boxShadow,
    rect:e.getBoundingClientRect().toJSON()
  }));
  assert.equal(launcher.radius,'28px 28px 0px 0px');
  assert.equal(await page.locator('.handset-context-left').isVisible(),true);
  assert.equal(await page.locator('.handset-context-right').isVisible(),true);assert.notEqual(launcher.shadow,'none');assert.ok(launcher.rect.bottom<=1080-12);

  await page.locator('[data-kind=gallery]').first().click();
  await page.locator('.album-card[data-album-key=all]').waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('.album-cover img')].every(e=>e.dataset.thumbState==='ready'));
  await page.setViewportSize({width:1440,height:900});
  const counts=new Map();let active=0,peak=0,recover=false,expire=false;
  await page.route(/\/api\/albums\/\d+\/photos\/\d+\/thumbnail$/,async r=>{
    const photoId=Number(new URL(r.request().url()).pathname.split('/').at(-2));
    counts.set(photoId,(counts.get(photoId)||0)+1);active++;peak=Math.max(peak,active);
    try{
      await new Promise(resolve=>setTimeout(resolve,35));
      if(photoId===ids[1])return await r.fulfill({status:expire?401:403,body:'{}',contentType:'application/json'});
      if(photoId===ids[2])return await r.fulfill({status:404,body:'{}',contentType:'application/json'});
      if(photoId===ids[3]&&!recover)return await r.fulfill({status:503,body:'{}',contentType:'application/json'});
      if(photoId===ids[0]&&counts.get(photoId)===1)return await r.fulfill({status:429,headers:{'Retry-After':'0'},body:'{}',contentType:'application/json'});
      if(photoId===ids[4]&&counts.get(photoId)===1)return await r.fulfill({status:502,body:'{}',contentType:'application/json'});
      if(photoId===ids[5]&&counts.get(photoId)===1)return await r.abort('failed');
      await r.fulfill({response:await r.fetch()});
    }finally{active--;}
  });
  await page.locator('.album-card[data-album-key=all]').click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile').length===26&&[...document.querySelectorAll('.tile img')].every(e=>['ready','error','denied'].includes(e.dataset.thumbState)));
  assert.equal(await page.locator('.tile img[data-thumb-state=ready]').count(),23);
  assert.equal(await page.locator('.tile img[data-thumb-state=denied]').count(),2);
  assert.equal(await page.locator('.tile img[data-thumb-state=error]').count(),1);
  assert.equal(counts.get(ids[0]),2);assert.equal(counts.get(ids[4]),2);assert.equal(counts.get(ids[5]),2);
  assert.equal(counts.get(ids[1]),1);assert.equal(counts.get(ids[2]),1);assert.equal(counts.get(ids[3]),3);
  assert.ok(peak<=4,'bounded thumbnail fan-out: '+peak);
  const retry=page.getByRole('button',{name:'Повторить миниатюры',exact:true});assert.equal(await retry.isVisible(),true);
  recover=true;await retry.click();
  await page.waitForFunction(()=>document.querySelectorAll('.tile img[data-thumb-state=ready]').length===24&&document.querySelectorAll('.tile img[data-thumb-state=denied]').length===2);
  assert.equal(await retry.isVisible(),false);
  assert.equal(await page.locator('.tile img[data-thumb-state=denied][src]').count(),0);
  const root=await page.locator('#root').boundingBox(),bar=await page.locator('.system-navigation').boundingBox();
  assert.ok(close(root.x,bar.x)&&close(root.width,bar.width)&&close(root.y+root.height,bar.y),'gallery content aligns with system bar');
  assert.equal(await page.locator('#header').isVisible(),false);
  // Use a ready tile that was not subject to authorization denial.
  await page.locator('.tile').filter({has:page.locator('img[data-thumb-state=ready]')}).first().click();
  await page.waitForFunction(()=>document.querySelector('#photo').dataset.mediaState==='original');
  const metrics=()=>page.evaluate(()=>{
    const p=document.querySelector('#photo'),v=document.querySelector('#viewer'),b=document.querySelector('#closeViewer').getBoundingClientRect();
    const m=new DOMMatrix(getComputedStyle(p).transform);
    return {scale:m.a,x:m.e,y:m.f,buttonWidth:b.width,buttonHeight:b.height,viewport:innerWidth,ratio:devicePixelRatio,
      pageScale:visualViewport?.scale||1,scroll:window.scrollY,dialogHeight:v.clientHeight,dialogScroll:v.scrollHeight};
  });
  for(const [width,height] of [[1024,768],[1440,900],[1920,1080]]){
    await page.setViewportSize({width,height});await page.keyboard.press('0');
    const before=await metrics();
    const stage=await page.locator('#stage').boundingBox();
    const info=page.locator('#details'),summary=info.locator('summary');
    assert.equal(await info.evaluate(e=>e.open),false);
    const frame=await page.locator('#archive-viewport').boundingBox(),dialog=await page.locator('#viewer').boundingBox();
    for(const k of ['x','y','width','height'])assert.ok(close(frame[k],dialog[k]),'viewer shares handset '+k);
    const bezel=await page.locator('#archive-viewport').evaluate(e=>({shadow:getComputedStyle(e).boxShadow,radius:getComputedStyle(e).borderRadius}));
    const viewerBezel=()=>page.locator('#viewer').evaluate(e=>({shadow:getComputedStyle(e).boxShadow,radius:getComputedStyle(e).borderRadius}));
    assert.notEqual(bezel.shadow,'none','handset has physical outline');
    assert.deepEqual(await viewerBezel(),bezel,'ordinary viewer retains handset bezel and radius');
    assert.ok(stage.height>dialog.height*.66,'collapsed stage uses available handset height');
    await summary.click();
    assert.equal(await info.evaluate(e=>e.open),true);
    const inspector=await info.boundingBox(),expanded=await page.locator('#stage').boundingBox();
    assert.ok(inspector.width<=dialog.width&&inspector.width>=dialog.width-24);
    assert.ok(expanded.y+expanded.height<=inspector.y+1,'metadata below image inside handset');
    assert.ok(expanded.height>80&&inspector.height<=dialog.height*.42+1,'bounded metadata sheet preserves image stage');
    assert.ok(inspector.x>=dialog.x&&inspector.y>=dialog.y&&inspector.y+inspector.height<=dialog.y+dialog.height);
    assert.equal(await page.locator('#photoMetadata .photo-date-list dt').count(),3);
    assert.equal(await page.locator('#photoMetadata>button').count(),0,'metadata is read-only until an editor is selected');
    await page.getByLabel('Действия с фото',{exact:true}).click();
    const menu=await page.locator('.viewer-option-panel').boundingBox();
    assert.ok(menu.x>=dialog.x&&menu.x+menu.width<=dialog.x+dialog.width+1&&menu.y+menu.height<=dialog.y+dialog.height+1);
    const actions=await page.locator('#viewerPhotoActions>button').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().toJSON()));
    assert.equal(actions.length,7);
    assert.ok(actions.every(b=>b.height>=44&&b.left>=menu.x&&b.right<=menu.x+menu.width));
    await page.getByRole('button',{name:'Даты',exact:true}).click();
    assert.equal(await page.locator('#viewerOptions').evaluate(e=>e.open),false);
    await page.locator('#photoMetadata .date-editor').waitFor();
    assert.equal(await page.getByRole('button',{name:'Сохранить даты'}).isVisible(),true);
    await page.locator('#photoMetadata').getByRole('button',{name:'Отмена',exact:true}).click();
    await summary.click();
    assert.equal(await info.evaluate(e=>e.open),false);
    const closed=await page.locator('#stage').boundingBox();
    assert.ok(Math.abs(closed.width-stage.width)<2&&Math.abs(closed.height-stage.height)<2);
    const strip=await page.locator('#filmstrip').boundingBox(),controls=await page.locator('.viewer-controls').boundingBox();
    assert.ok(Math.abs(strip.x+strip.width/2-stage.x-stage.width/2)<2);
    assert.ok(Math.abs(controls.x+controls.width/2-stage.x-stage.width/2)<2);

    await page.mouse.move(stage.x+stage.width/2,stage.y+stage.height/2);
    await page.mouse.wheel(0,-500);
    await page.waitForFunction(()=>new DOMMatrix(getComputedStyle(document.querySelector('#photo')).transform).a>1);
    const after=await metrics();
    assert.ok(after.scale>1&&after.scale<=4);assert.equal(after.buttonWidth,44);assert.equal(after.buttonHeight,44);
    for(const k of ['viewport','ratio','pageScale','scroll','dialogHeight'])assert.equal(after[k],before[k],k);
    assert.ok(after.dialogScroll<=after.dialogHeight+1);
    await page.keyboard.press('Control+Equal');assert.ok((await metrics()).scale>=after.scale);
    assert.equal((await metrics()).viewport,before.viewport);
    await page.keyboard.press('0');assert.equal((await metrics()).scale,1);
    await page.keyboard.press('=');assert.ok((await metrics()).scale>1);
    await page.keyboard.press('-');assert.equal((await metrics()).scale,1);
    for(let i=0;i<8;i++)await page.keyboard.press('=');
    assert.equal((await metrics()).scale,4,'zoom is bounded');
    const drag=await page.locator('#stage').boundingBox();
    await page.mouse.move(drag.x+drag.width/2,drag.y+drag.height/2);
    await page.mouse.down();await page.mouse.move(drag.x+drag.width/2,drag.y+drag.height*.85,{steps:5});await page.mouse.up();
    assert.ok((await metrics()).y>0,'drag pans zoomed image');
    await page.keyboard.press('0');
    const reset=await metrics();assert.equal(reset.scale,1);assert.equal(reset.x,0);assert.equal(reset.y,0);
    await page.locator('#toggleViewerChrome').click();
    const immersive=await metrics();assert.equal(immersive.buttonWidth,44);assert.equal(immersive.buttonHeight,44);
    assert.ok(immersive.dialogScroll<=immersive.dialogHeight+1);
    const full=await page.locator('#viewer').boundingBox(),fullStage=await page.locator('#stage').boundingBox();
    assert.ok(close(full.x,0)&&close(full.y,0)&&close(full.width,width)&&close(full.height,height),'expanded viewer uses full desktop viewport');
    assert.ok(close(fullStage.width,width)&&close(fullStage.height,height),'image stage uses full viewport');
    assert.deepEqual(await viewerBezel(),{shadow:'none',radius:'0px'},'expanded viewer has no handset frame');
    assert.equal(await page.locator('#toggleViewerChrome').getAttribute('aria-label'),'Вернуться в телефон');
    await page.locator('#toggleViewerChrome').click();
    const restored=await page.locator('#viewer').boundingBox();
    for(const k of ['x','y','width','height'])assert.ok(close(restored[k],frame[k]),'restore handset '+k);
    assert.deepEqual(await viewerBezel(),bezel,'collapse restores physical frame');
  }
  await page.keyboard.press('=');assert.ok((await metrics()).scale>1);
  await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>new DOMMatrix(getComputedStyle(document.querySelector('#photo')).transform).a===1);
  await page.keyboard.press('Escape');await page.locator('#viewer').waitFor({state:'hidden'});
  // A fresh denied thumbnail returning 401 expires the browser session rather
  // than retrying or showing a cached image from the other workspace.
  expire=true;
  await page.locator('#back').click();await page.locator('.album-card[data-album-key=all]').click();
  await page.getByRole('button',{name:'Войти через Telegram',exact:true}).waitFor();
  assert.equal(await page.locator('.tile').count(),0);
  assert.deepEqual(errors,[]);
});

test('First-launch 18+ notice blocks startup until affirmative confirmation',{timeout:60000},async t=>{
  const f=await makeFixture();
  const id=f.store.createPhone('Fixture adult notice');
  const browser=await chromium.launch();
  t.after(async()=>{await browser.close();f.server.closeAllConnections();await f.close();});
  for(const native of [true,false]){
    const context=await browser.newContext({viewport:{width:320,height:620},hasTouch:native,isMobile:native});
    try{
      // Do not seed adult acknowledgement: exercise genuine first launch.
      const page=await context.newPage();
      const requests=[];page.on('request',r=>{if(r.url().startsWith(f.origin+'/api/'))requests.push(new URL(r.url()).pathname);});
      const sdk=native?'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',platform:"android",ready(){},expand(){},close(){window.closedByNotice=true},BackButton:{show(){},hide(){},onClick(){}}}};':'window.Telegram={WebApp:{platform:"unknown",initData:""}};';
      await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:sdk}));
      await page.goto(f.origin);
      await page.getByRole('button',{name:'Русский',exact:true}).click();
      await page.getByRole('heading',{name:'Только для взрослых',exact:true}).waitFor();
      assert.equal(await page.locator('.phone-card').count(),0);
      assert.deepEqual(requests,[]);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await page.keyboard.press('Escape');
      assert.equal(await page.getByRole('heading',{name:'Только для взрослых'}).isVisible(),true);
      await page.getByRole('button',{name:'Мне нет 18 лет',exact:true}).click();
      await page.getByRole('heading',{name:'Доступ закрыт',exact:true}).waitFor();
      assert.deepEqual(requests,[]);
      assert.equal(await page.evaluate(()=>localStorage.getItem('velour.adult-notice.v1')),null);
      if(native)assert.equal(await page.evaluate(()=>window.closedByNotice),true);
      await page.reload();
      await page.getByRole('button',{name:'Мне есть 18 лет',exact:true}).click();
      if(native){
        await page.locator('.phone-card[data-phone-id="'+id+'"]').waitFor();
        await page.getByRole('button',{name:'Вселенная',exact:true}).waitFor();
        await page.getByRole('button',{name:'Моё пространство',exact:true}).waitFor();
      }else await page.locator('.browser-login').waitFor();
      assert.ok(requests.length>0);
      assert.equal(await page.evaluate(()=>localStorage.getItem('velour.adult-notice.v1')),'accepted');
      await page.reload();
      if(native)await page.locator('.phone-card[data-phone-id="'+id+'"]').waitFor();
      else await page.locator('.browser-login').waitFor();
      assert.equal(await page.locator('.adult-notice').count(),0);
    }finally{await context.close();}
  }
});

test('locale before adult notice and account menu on native and browser hosts',{timeout:60000},async t=>{
  const f=await makeFixture();
  const browser=await chromium.launch();
  t.after(async()=>{await browser.close();f.server.closeAllConnections();await f.close();});
  for(const [platform,width,height] of [['android',320,640],['tdesktop',1440,900]]){
    const id=f.store.createPhone('Neutral locale fixture '+platform);
    const context=await browser.newContext({viewport:{width,height},hasTouch:platform==='android',isMobile:platform==='android'});
    try{
      const page=await context.newPage(),requests=[];page.setDefaultTimeout(5000);
      page.on('request',r=>{if(r.url().startsWith(f.origin+'/api/'))requests.push(new URL(r.url()).pathname);});
      const sdk='window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',platform:'+JSON.stringify(platform)+',ready(){},expand(){},close(){window.closedByNotice=true},BackButton:{show(){},hide(){},onClick(){}}}};';
      await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:sdk}));
      await page.goto(f.origin);
      await page.getByRole('heading',{name:'Выберите язык',exact:true}).waitFor();
      assert.deepEqual(requests,[]);
      await page.getByRole('button',{name:'English',exact:true}).click();
      await page.getByRole('heading',{name:'Adults only',exact:true}).waitFor();
      assert.equal(await page.locator('html').getAttribute('lang'),'en');
      assert.deepEqual(requests,[]);
      await page.getByRole('button',{name:'I am under 18',exact:true}).click();
      await page.getByRole('heading',{name:'Access denied',exact:true}).waitFor();
      assert.deepEqual(requests,[]);
      await page.reload();
      await page.getByRole('button',{name:'I am 18 or older',exact:true}).click();
      await page.getByRole('heading',{name:'Characters',exact:true}).waitFor();
      await page.getByRole('button',{name:'Universe',exact:true}).waitFor();
      await page.getByRole('button',{name:'My Space',exact:true}).waitFor();
      const menu=page.getByLabel('Account menu',{exact:true});
      await menu.click();
      assert.equal(await page.locator('.browser-account-menu summary').innerText(),'Author');
      assert.equal(await page.getByRole('button',{name:'English',exact:true}).getAttribute('aria-pressed'),'true');
      await page.getByRole('button',{name:'Русский',exact:true}).click();
      await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
      assert.equal(await page.locator('html').getAttribute('lang'),'ru');
      assert.equal(await page.locator('#zoomOut .viewer-tool-label').textContent(),'Мельче');
      assert.equal(await page.locator('#zoomIn .viewer-tool-label').textContent(),'Крупнее');
      assert.equal(await page.locator('.adult-notice').count(),0);
      assert.equal(await page.evaluate(()=>localStorage.getItem('velour.adult-notice.v1')),'accepted');
      assert.equal(await page.evaluate(()=>localStorage.getItem('velour.locale.v1')),'ru');
      await page.reload();
      await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
      assert.equal(await page.locator('.adult-notice').count(),0);
      await page.locator('.phone-card[data-phone-id="'+id+'"]').waitFor();
      await page.getByLabel('Меню аккаунта',{exact:true}).click();
      const box=await page.locator('.browser-account-panel').boundingBox();
      assert.ok(box.x>=0&&box.x+box.width<=width,'account menu stays in viewport');
      await page.getByRole('button',{name:'English',exact:true}).click();
      await page.getByRole('heading',{name:'Characters',exact:true}).waitFor();
      await page.locator('.phone-card-shell').filter({has:page.locator('.phone-card[data-phone-id='+JSON.stringify(String(id))+']')}).getByRole('button',{name:'Character dossier',exact:true}).click();
      await page.getByText('This dossier is not available.',{exact:true}).waitFor();
      const fields={age:'24',biography:'Нейтральное описание',status:'Нейтральный статус (предположение)'},translation={age:'24',biography:'Neutral biography',status:'Neutral status (speculation)'};
      assert.equal(f.store.saveDossier(id,null,fields,true,{expectedSource:null,fields:translation}),true);
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('.phone-card-shell').filter({has:page.locator('.phone-card[data-phone-id='+JSON.stringify(String(id))+']')}).getByRole('button',{name:'Character dossier',exact:true}).click();
      await page.getByText('Age',{exact:true}).waitFor();
      await page.getByText('Published to readers',{exact:true}).waitFor();
      assert.equal(await page.locator('.dossier-identity').getByText('Neutral status',{exact:true}).count(),0);
      await page.getByRole('button',{name:'Neutral status — speculation',exact:true}).click();
      const provenance=page.getByRole('dialog',{name:'Speculation',exact:true});
      await provenance.getByText('This value is marked as speculation, not an established fact.',{exact:true}).waitFor();
      assert.equal(await provenance.getByRole('link').count(),0);
      await provenance.getByRole('button',{name:'Close',exact:true}).click();
      await page.getByRole('button',{name:'Biography',exact:true}).click();
      await page.getByText('Neutral biography',{exact:true}).waitFor();
      assert.equal(await page.getByText('Нейтральное описание',{exact:true}).count(),0);
      await page.getByRole('button',{name:'Edit dossier',exact:true}).click();
      await page.getByRole('heading',{name:'Dossier editor',exact:true}).waitFor();
      await page.getByText('Editing the Russian original.',{exact:false}).waitFor();
      const editor=page.locator('.dossier-editor');
      assert.equal(await editor.getByLabel('Character history',{exact:true}).inputValue(),'Нейтральное описание');
      assert.equal(await editor.getByLabel('Age',{exact:true}).inputValue(),'24');
      assert.equal(await editor.getByLabel('Publish this version to readers',{exact:true}).isChecked(),true);
      await editor.getByLabel('Age',{exact:true}).fill('25');
      const [write]=await Promise.all([
        page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/phones/'+id+'/dossier'),
        editor.getByRole('button',{name:'Save dossier',exact:true}).click()
      ]);
      assert.equal(new URL(write.url()).searchParams.has('locale'),false);
      assert.equal(write.postDataJSON().fields.biography,'Нейтральное описание');
      assert.equal(Object.hasOwn(write.postDataJSON(),'translation'),false);
      await page.getByText('The English translation needs updating.',{exact:true}).waitFor();
      assert.equal(f.store.dossier(id,'author').dossier.fields.age,'25');
      assert.equal(f.store.dossier(id,'author').dossier.fields.biography,'Нейтральное описание');
      assert.equal(await page.getByText('Neutral biography',{exact:true}).count(),0);
      assert.equal(await page.locator('.adult-notice').count(),0);
      await page.getByRole('button',{name:'Open phone',exact:true}).click();
      await page.locator('.lock-screen').waitFor();
      assert.match(await page.locator('.lock-date').innerText(),/^[A-Za-z]/);
      await page.getByRole('button',{name:'Camera',exact:true}).click();
      await page.getByRole('heading',{name:'Camera',exact:true}).waitFor();
      await page.getByRole('button',{name:'Allow access and turn on camera',exact:true}).waitFor();
      assert.equal(await page.getByText('Camera is off.',{exact:true}).isVisible(),true);
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('.lock-screen').waitFor();
      await page.getByRole('button',{name:'Open phone',exact:true}).click();
      await page.locator('.launcher').waitFor();
      await page.locator('.app-library-handle').click();
      await page.getByRole('heading',{name:'All apps',exact:true}).waitFor();
      for(const name of ['Tact','Still','Gallery','Echo','Calendar','Settings']){
        assert.ok(await page.locator('.library-grid').getByText(name,{exact:true}).count()>0,name);
      }
      await page.getByRole('button',{name:'Calendar',exact:true}).click();
      await page.getByRole('heading',{name:'Calendar',exact:true}).waitFor();
      assert.deepEqual(await page.locator('.calendar-weekday').allTextContents(),['Mon','Tue','Wed','Thu','Fri','Sat','Sun']);
      await page.getByText('No events',{exact:true}).waitFor();
      const beforeMonth=await page.locator('.calendar-month-label').innerText();
      await page.getByRole('button',{name:'Previous month',exact:true}).click();
      await page.getByText('No events',{exact:true}).waitFor();
      assert.notEqual(await page.locator('.calendar-month-label').innerText(),beforeMonth);
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('.app-library-handle').click();
      await page.getByRole('button',{name:'Still',exact:true}).click();
      await page.getByRole('heading',{name:'Still',exact:true}).waitFor();
      await page.getByLabel('Handle',{exact:true}).fill('fixture_'+platform);
      await page.getByLabel('Profile bio',{exact:true}).fill('Нейтральное описание');
      await page.getByRole('button',{name:'Save profile',exact:true}).click();
      await page.getByText('Нейтральное описание',{exact:true}).waitFor();
      await page.getByText('Public account',{exact:true}).waitFor();
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('.app-library-handle').click();
      await page.getByRole('button',{name:'Mail',exact:true}).click();
      await page.getByText('Compose letter',{exact:true}).click();
      const form=page.locator('#root > details form');
      await form.getByLabel('Subject',{exact:true}).fill('Neutral subject');
      await form.getByLabel('Message',{exact:true}).fill('Нейтральный текст');
      await form.getByRole('button',{name:'Save',exact:true}).click();
      await page.locator('.text-app-record').getByText('Нейтральный текст',{exact:true}).waitFor();
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('.app-library-handle').click();
      const peer=f.store.createPhone('Neutral peer '+platform);
      const conversation=f.store.createConversation([id,peer],'direct',null,false).id;
      f.store.addMessage(id,conversation,id,'Нейтральное сообщение','2026-01-02T09:10');
      await page.getByRole('button',{name:'Tact',exact:true}).click();
      await page.getByRole('button',{name:'Neutral peer '+platform,exact:true}).click();
      await page.locator('.chat-text').getByText('Нейтральное сообщение',{exact:true}).waitFor();
      await page.locator('.chat-bubble').click();
      await page.getByRole('button',{name:'Delete message',exact:true}).click();
      await page.getByText('Delete this message for all participants? It cannot be recovered.',{exact:true}).waitFor();
      await page.locator('#galleryConfirm').getByRole('button',{name:'Cancel',exact:true}).click();
      assert.equal(await page.locator('.chat-text').innerText(),'Нейтральное сообщение');
      await page.getByRole('button',{name:'Back',exact:true}).click();
      if(await page.locator('.chat-message-actions[open]').count())throw Error('message actions did not close');
      if(await page.locator('.chat-history').count())await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.getByRole('heading',{name:'Tact',exact:true}).waitFor();
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('.app-library-handle').click();
      const albumId=f.store.createAlbum(id,'Нейтральный альбом',false);
      const {inspectImage}=await import('../server/store.mjs');
      const sharp=(await import('sharp')).default;
      const bytes=await sharp({create:{width:96,height:160,channels:3,background:{r:platform==='android'?42:84,g:75,b:120}}}).png().toBuffer();
      assert.ok(f.store.savePhoto(albumId,bytes,await inspectImage(bytes)).id);
      await page.getByRole('button',{name:'Gallery',exact:true}).click();
      await page.getByText('Нейтральный альбом',{exact:true}).click();
      await page.getByRole('button',{name:'Open photo 1',exact:true}).click();
      const viewer=page.getByRole('dialog',{name:'Photo viewer',exact:true});
      await viewer.waitFor();
      await viewer.getByRole('button',{name:'Photo actions',exact:true}).or(viewer.locator('#viewerOptions summary')).click();
      assert.equal(await viewer.locator('#zoomOut .viewer-tool-label').innerText(),'Zoom out');
      assert.equal(await viewer.locator('#zoomIn .viewer-tool-label').innerText(),'Zoom in');
      await viewer.getByRole('button',{name:'Zoom in',exact:true}).click();
      await viewer.locator('#viewerOptions summary').click();
      await viewer.getByText('Photo information',{exact:true}).click();
      await viewer.getByText('Story date',{exact:true}).waitFor();
      assert.equal(await viewer.locator('.photo-date-list dd').first().innerText(),'Not specified');
      await viewer.getByRole('button',{name:'Close',exact:true}).click();
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.getByRole('heading',{name:'Frames',exact:true}).waitFor();
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('.app-library-handle').click();
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      await page.getByRole('heading',{name:'Settings',exact:true}).waitFor();
      await page.getByRole('button',{name:'Amethyst',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.settings-theme-grid [data-theme=velvet]')?.getAttribute('aria-pressed')==='true');
      await page.getByText('Clock and widgets',{exact:true}).click();
      await page.getByRole('group',{name:'Clock style',exact:true}).getByRole('radio',{name:'Serif',exact:true}).check();
      await page.getByRole('group',{name:'Widget size',exact:true}).getByRole('radio',{name:'Compact',exact:true}).check();
      await page.getByText('Clock and widgets',{exact:true}).click();
      await page.getByText('Sounds',{exact:true}).click();
      await page.getByLabel('All phone sounds',{exact:true}).uncheck();
      const saved=await page.evaluate(id=>JSON.parse(localStorage.getItem('velour.display.v1.'+id)),id);
      assert.equal(saved.clock,'champagne');assert.equal(saved.widgetSize,'compact');assert.equal(saved.sound,false);
      await page.getByText('Sounds',{exact:true}).click();
      await page.getByText('Wallpaper and avatar',{exact:true}).click();
      await page.getByRole('button',{name:'Choose from gallery',exact:true}).first().click();
      await page.getByRole('heading',{name:'Frames',exact:true}).waitFor();
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await page.locator('.app-library-handle').click();
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      await page.getByRole('heading',{name:'Settings',exact:true}).waitFor();
      await page.getByText('Clock and widgets',{exact:true}).click();
      assert.equal(await page.getByRole('group',{name:'Clock style',exact:true}).getByRole('radio',{name:'Serif',exact:true}).isChecked(),true);
      assert.equal(await page.getByRole('group',{name:'Widget size',exact:true}).getByRole('radio',{name:'Compact',exact:true}).isChecked(),true);
      await page.getByText('Clock and widgets',{exact:true}).click();
      await page.getByRole('button',{name:'Edit home screen',exact:true}).click();
      await page.getByRole('heading',{name:'Home screen',exact:true}).waitFor();
      await page.getByRole('heading',{name:'Home screen icons',exact:true}).waitFor();
      await chooseHandset(page,'Number of columns','4');
      await page.getByRole('heading',{name:'Home screen',exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Number of columns',exact:true}).getAttribute('data-value'),'4');
      await page.getByRole('button',{name:'Done',exact:true}).click();
      await page.locator('.launcher').waitFor();
      assert.equal(await page.locator('.launcher').getAttribute('data-columns'),'4');
      await page.reload();
      await page.getByRole('heading',{name:'Characters',exact:true}).waitFor();
      const create=page.locator('.entry-create').filter({hasText:'+ Add character'});
      await create.locator('summary').click();
      await create.getByLabel('Character name',{exact:true}).fill('Neutral created '+platform);
      await create.getByRole('button',{name:'Create',exact:true}).click();
      await page.getByRole('button',{name:'Neutral created '+platform,exact:true}).waitFor();
      await page.getByRole('button',{name:'My Space',exact:true}).click();
      await page.getByRole('heading',{name:'My Space',exact:true}).waitFor();
      const own=page.locator('.entry-create').filter({hasText:'+ Create your phone'});
      // One shared synthetic author may already have a self phone from the first device.
      if(await own.count()){
        await own.locator('summary').click();
        await own.getByLabel('Phone owner name',{exact:true}).fill('Neutral self');
        await own.getByRole('button',{name:'Create',exact:true}).click();
        await page.getByRole('button',{name:'Neutral self',exact:true}).waitFor();
      }
      const character=page.locator('.entry-create').filter({hasText:'+ Create character'});
      await character.locator('summary').click();
      await character.getByLabel('Character name',{exact:true}).fill('Neutral private '+platform);
      await character.getByRole('button',{name:'Create',exact:true}).click();
      await page.getByRole('button',{name:'Neutral private '+platform,exact:true}).waitFor();
      await page.getByRole('button',{name:'Universe',exact:true}).click();
      await page.getByRole('heading',{name:'Characters',exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Neutral private '+platform,exact:true}).count(),0);


    }finally{await context.close();}
  }
});


test('English shared archive reader cannot edit or see a stale canonical dossier',{timeout:30000},async t=>{
  const f=await makeFixture(),browser=await chromium.launch();
  t.after(async()=>{await browser.close();f.server.closeAllConnections();await f.close();});
  const id=f.store.createPhone('Neutral reader fixture');
  assert.equal(f.store.saveDossier(id,null,{age:'24',biography:'Нейтральный оригинал'},true,{expectedSource:null,fields:{age:'24',biography:'Neutral translation'}}),true);
  assert.equal(f.store.saveDossier(id,null,{age:'25',biography:'Нейтральный оригинал'},true),true);
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  const writes=[];
  page.on('request',r=>{if(r.method()==='POST'&&/\/dossier(?:\?|$)/.test(r.url()))writes.push(r.url());});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',platform:"android",ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.getByLabel('Меню аккаунта',{exact:true}).click();
  await page.getByRole('button',{name:'English',exact:true}).click();
  await page.getByRole('heading',{name:'Characters',exact:true}).waitFor();
  assert.equal(await page.locator('.entry-create').count(),0);
  await page.getByRole('button',{name:'Character dossier',exact:true}).click();
  await page.getByText('The English translation needs updating.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Edit dossier',exact:true}).count(),0);
  assert.equal(await page.getByText('Нейтральный оригинал',{exact:true}).count(),0);
  assert.equal(await page.getByText('Neutral translation',{exact:true}).count(),0);
  assert.deepEqual(writes,[]);
});

test('English startup authorization failure retains localized archive status',{timeout:30000},async t=>{
  const f=await makeFixture(),browser=await chromium.launch();
  t.after(async()=>{await browser.close();f.server.closeAllConnections();await f.close();});
  const page=await browser.newPage({viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{platform:"android",initData:"invalid-fixture",ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.route('**/api/session',r=>r.fulfill({status:403,contentType:'application/json',body:'{}'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:'English',exact:true}).click();
  await page.getByRole('button',{name:'I am 18 or older',exact:true}).click();
  await page.getByRole('heading',{name:'Private archive',exact:true}).waitFor();
  await page.getByText('Access denied.',{exact:true}).waitFor();
  assert.equal(await page.locator('.phone-card').count(),0);
  assert.equal(await page.getByLabel('Account menu',{exact:true}).count(),0);
});

test('author prepares a translation without rewriting canonical fields or publication; concurrent edit fails closed',{timeout:45000},async t=>{
  const f=await makeFixture(),browser=await chromium.launch();
  t.after(async()=>{await browser.close();f.server.closeAllConnections();await f.close();});
  const id=f.store.createPhone('Neutral translation fixture'),target=f.store.createPhone('Neutral relationship fixture');
  const source={age:'24',biography:'Нейтральное описание.[^1]',mbti:'INTJ',mbtiExplanation:'Нейтральный пример.[^1]',mbtiProvenance:'interpretation',
    sources:'1 | Источник | https://example.com/record | Документ',relationships:'Персонаж — Друг\nОписание.',relationshipLinks:JSON.stringify([['Персонаж — Друг',target]])};
  assert.equal(f.store.saveDossier(id,null,source,false),true);
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{platform:"android",initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  const card=page.locator('.phone-card-shell').filter({has:page.locator('.phone-card[data-phone-id='+JSON.stringify(String(id))+']')});
  await card.getByRole('button',{name:'Анкета персонажа',exact:true}).click();
  await page.getByRole('button',{name:'Английский перевод',exact:true}).click();
  const form=page.locator('.dossier-translation-editor');await form.waitFor();
  assert.equal(await form.locator('.translation-source-value').getByText(source.biography,{exact:true}).count(),1);
  assert.equal(await form.locator('textarea').count(),6);
  for(const [name,value] of [
    ['Возраст','24'],['История персонажа','Neutral description.[^1]'],['Тип личности','INTJ'],['Пояснение: Тип личности','Neutral example.[^1]'],
    ['Каталог источников','1 | Source | https://example.com/record | Document'],['Отношения и связи','Character — Friend\nDescription.']
  ])await form.getByLabel('Перевод на английский · '+name,{exact:true}).fill(value);
  const [write]=await Promise.all([
    page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/phones/'+id+'/dossier'),
    form.getByRole('button',{name:'Сохранить перевод',exact:true}).click()
  ]);
  assert.equal(write.postDataJSON().translationOnly,true);
  assert.deepEqual(write.postDataJSON().fields,source);
  await page.getByRole('button',{name:'Английский перевод',exact:true}).waitFor();
  assert.deepEqual(f.store.dossier(id,'author').dossier.fields,source);
  assert.equal(f.store.dossier(id,'author').dossier.published,false);
  assert.equal(f.store.dossier(id,'author',null,'en').translationStatus,'current');
  assert.equal(f.store.dossier(id,'reader',null,'en').dossier,null);
  assert.equal(f.store.dossier(id,'author',null,'en').dossier.fields.relationshipLinks,JSON.stringify([['Character — Friend',target]]));
  await page.getByRole('button',{name:'Английский перевод',exact:true}).click();
  await form.waitFor();
  assert.equal(await form.getByLabel('Перевод на английский · Возраст',{exact:true}).inputValue(),'24');
  assert.equal(f.store.saveDossier(id,null,{...source,age:'25'},false),true);
  await form.getByRole('button',{name:'Сохранить перевод',exact:true}).click();
  await page.getByText('Оригинал изменился. Откройте редактор заново, чтобы сверить перевод.',{exact:true}).waitFor();
  assert.equal(f.store.dossier(id,'author').dossier.fields.age,'25');
  assert.equal(f.store.dossier(id,'author',null,'en').translationStatus,'stale');
  await form.getByRole('button',{name:'Отмена',exact:true}).click();
  await page.getByRole('button',{name:'Назад',exact:true}).click();
  await page.getByLabel('Меню аккаунта',{exact:true}).click();
  await page.getByRole('button',{name:'English',exact:true}).click();
  await card.getByRole('button',{name:'Character dossier',exact:true}).click();
  await page.getByText('The English translation needs updating.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'English translation',exact:true}).click();
  await page.getByRole('heading',{name:'English translation editor',exact:true}).waitFor();
  assert.equal(await form.getByLabel('English translation · Age',{exact:true}).inputValue(),'');
  assert.deepEqual(errors,[]);
});
