import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR} from './fixtures.mjs';
import {makeOidcFixture} from './browser-login-fixture.mjs';

test('ordinary HTTPS browser can sign in through synthetic Telegram redirect, resume and log out', {timeout:60000},async t=>{
  const provider=await makeOidcFixture(),f=await makeFixture({https:true,browserLogin:provider.login});
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  f.store.createPhone('Fixture Browser');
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
  await page.reload();
  await page.getByRole('heading',{name:'Phones',exact:true}).waitFor();
  assert.equal(provider.exchanges(),1);
  await page.getByRole('button',{name:'Выйти из аккаунта'}).click();
  await login.waitFor();assert.equal(await page.locator('.phone-card').count(),0);
  assert.ok(!(await context.cookies()).some(c=>c.name==='__Host-pu'));
  assert.deepEqual(errors,[]);
});
