import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR} from './fixtures.mjs';
import {makeOidcFixture} from './browser-login-fixture.mjs';

test('ordinary HTTPS browser can sign in through synthetic Telegram redirect, resume and log out', {timeout:60000},async t=>{
  const provider=await makeOidcFixture(),f=await makeFixture({https:true,browserLogin:provider.login});
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  f.store.createPhone('Fixture Browser');
  for(let i=0;i<3;i++)f.store.createPhone('Fixture '+i);
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}});
  const page=await context.newPage(),errors=[];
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
  await page.getByRole('heading',{name:'Phones',exact:true}).waitFor();
  await page.getByRole('button',{name:'Fixture Browser',exact:true}).waitFor();
  assert.equal(await page.locator('#role').textContent(),'Автор');
  for(const [width,height] of [[320,640],[393,852],[767,900],[768,900],[1024,768],[1199,900],[1200,900],[1440,900],[1920,1080]]){
    await page.setViewportSize({width,height});
    const layout=await page.evaluate(()=>{
      const box=s=>document.querySelector(s).getBoundingClientRect().toJSON();
      const pseudo=(s,p)=>getComputedStyle(document.querySelector(s),p).content;
      return {grid:box('.phone-picker'),brand:box('#header>span:first-of-type'),
        role:box('#role'),logout:box('#header .browser-session-actions button'),
        intro:box('.entry-intro'),heading:box('.entry-intro h1'),tabs:box('.workspace-segments'),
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
    assert.ok(close(layout.brand.left,layout.grid.left)&&close(layout.logout.right,layout.grid.right),JSON.stringify({width,layout}));
    assert.ok(close(layout.role.top+layout.role.height/2,layout.logout.top+layout.logout.height/2));
    assert.ok(layout.logout.height>=44&&layout.role.right<=layout.logout.left);
    assert.ok(close(layout.heading.left,layout.grid.left)&&close(layout.tabs.right,layout.grid.right));
    assert.ok(layout.intro.bottom<=layout.grid.top+1);
    assert.ok([layout.brandDiamond,layout.tabDiamond,layout.tabUnderline].every(x=>x==='none'||x==='normal'),JSON.stringify(layout));
    assert.equal(layout.tabsRadius,'10px');
    assert.equal(layout.radius,'11px');
    assert.ok(!layout.font.includes('Georgia'));
    assert.equal(layout.cards.filter(x=>close(x.top,layout.cards[0].top)).length,width>=1200?4:width>=768?3:2);
    assert.ok(layout.cards.every(x=>x.left>=0&&x.right<=width));
  }
  await page.getByRole('button',{name:'My Space',exact:true}).click();
  await page.getByRole('heading',{name:'My Space',exact:true}).waitFor();
  assert.equal(await page.locator('#role').isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'Выйти из аккаунта'}).isVisible(),true);
  assert.equal(await page.locator('#header .browser-session-actions').count(),1);
  await page.getByRole('button',{name:'Universe',exact:true}).click();
  await page.getByRole('heading',{name:'Phones',exact:true}).waitFor();
  assert.equal(await page.locator('#header .browser-session-actions').count(),1);
  await page.locator('.phone-dossier-action').first().click();
  await page.locator('.dossier-hero').waitFor();
  assert.equal(await page.getByRole('button',{name:'Выйти из аккаунта'}).isVisible(),false);
  await page.locator('#back').click();
  await page.getByRole('heading',{name:'Phones',exact:true}).waitFor();
  await page.reload();
  await page.getByRole('heading',{name:'Phones',exact:true}).waitFor();
  assert.equal(provider.exchanges(),1);
  await page.getByRole('button',{name:'Выйти из аккаунта'}).click();
  await login.waitFor();assert.equal(await page.locator('.phone-card').count(),0);
  assert.ok(!(await context.cookies()).some(c=>c.name==='__Host-pu'));
  assert.deepEqual(errors,[]);
});
