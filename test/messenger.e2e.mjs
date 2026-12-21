import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('mobile messenger creates shared chat and reverses bubbles for the other phone', {timeout:90000}, async t=>{
  const f=await makeFixture();t.after(()=>f.close());
  f.store.createPhone('Fixture A');f.store.createPhone('Fixture B');
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const errors=[];
  async function client(user){
    const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    const page=await context.newPage();
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    page.on('pageerror',()=>errors.push('client error'));
    await page.goto(f.origin);return {page,context};
  }
  async function openPhone(page,name){
    await page.getByRole('button',{name:new RegExp(name)}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('[data-kind=messenger]').first().click();
  }
  const {page,context}=await client(AUTHOR);
  await openPhone(page,'Fixture A');
  await page.getByText('Новый чат',{exact:true}).click();
  await page.getByLabel('Fixture B',{exact:true}).check();
  await page.getByLabel('Закрытый чат · только автор',{exact:true}).uncheck();
  await page.getByRole('button',{name:'Создать чат',exact:true}).click();
  await page.getByLabel('Сюжетные дата и время').fill('2026-01-02T09:10');
  await page.getByLabel('Сообщение',{exact:true}).fill('Synthetic first message');
  await page.getByRole('button',{name:'Добавить',exact:true}).click();
  await page.locator('.chat-message.outgoing').getByText('Synthetic first message').waitFor();
  await page.getByLabel('Отправитель').selectOption({label:'Fixture B'});
  await page.getByLabel('Сюжетные дата и время').fill('2026-01-02T09:11');
  await page.getByLabel('Сообщение',{exact:true}).fill('Synthetic response');
  await page.getByRole('button',{name:'Добавить',exact:true}).click();
  await page.locator('.chat-message.incoming').getByText('Synthetic response').waitFor();
  await page.locator('#back').click();
  await page.getByRole('button',{name:'Fixture B',exact:true}).waitFor();
  await page.locator('#back').click();
  await page.locator('.launcher').waitFor();
  await page.locator('#back').click();
  await page.locator('.lock-screen').waitFor();
  await page.locator('#back').click();
  await openPhone(page,'Fixture B');
  await page.getByRole('button',{name:'Fixture A',exact:true}).click();
  await page.locator('.chat-message.incoming').getByText('Synthetic first message').waitFor();
  await page.locator('.chat-message.outgoing').getByText('Synthetic response').waitFor();
  assert.equal(await page.locator('.chat-message').count(),2);
  await context.close();
  const reader=await client(READER);
  await openPhone(reader.page,'Fixture B');
  await reader.page.getByRole('button',{name:'Fixture A',exact:true}).click();
  await reader.page.getByText('Synthetic response',{exact:true}).waitFor();
  assert.equal(await reader.page.locator('.chat-compose').count(),0);
  await reader.context.close();
  assert.deepEqual(errors,[]);
});
