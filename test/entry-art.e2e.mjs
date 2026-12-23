import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,READER} from './fixtures.mjs';

test('Phones: responsive decorative layer and navigation', async t=>{
  const f=await makeFixture();
  let browser;
  t.after(async()=>{await browser?.close();f.server.closeAllConnections();await f.close();});
  for(let i=0;i<4;i++)f.store.createPhone('Fixture '+i);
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
  const page=await browser.newPage({viewport:{width:393,height:852}});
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
  for(const [width,height] of [[393,852],[1440,900],[320,640],[844,390]]){
    await page.setViewportSize({width,height});
    const path='/api/entry-art/ink'+(width<height?'-mobile':'')+'.mp4';
    await page.waitForFunction(src=>document.querySelector('.entry-art video')?.getAttribute('src')===src,path);
    if(hasBundle)await page.waitForFunction(()=>document.querySelector('.entry-art video').currentTime>0);
    const boxes=await page.locator('.phone-card').evaluateAll(list=>list.map(el=>el.getBoundingClientRect().toJSON()));
    assert.equal(boxes.length,4);
    assert.equal(boxes[0].top,boxes[1].top);
    assert.ok(Math.abs(boxes[0].x+boxes[1].right-width)<2);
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
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(()=>!document.querySelector('.entry-art video').hasAttribute('src'));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.waitForFunction(()=>document.querySelector('.entry-art video').hasAttribute('src'));
  await page.locator('.phone-card').first().click();
  await page.locator('body[data-screen="lock"]').waitFor();
  assert.equal(await video.getAttribute('src'),null);
  assert.ok(await page.locator('.entry-art').isHidden());
});
