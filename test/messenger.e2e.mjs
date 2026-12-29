import {chooseHandset,enterHandsetDate} from './handset-picker-fixture.mjs';
import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER,READER2} from './fixtures.mjs';

test('mobile messenger creates shared chat and reverses bubbles for the other phone', {timeout:90000}, async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  f.store.createPhone('Fixture A');f.store.createPhone('Fixture B');
  browser=await chromium.launch({headless:true});
  const errors=[];
  async function client(user){
    const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    const page=await adultFixturePage(context);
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
  await page.locator('.tact-empty').getByText('Пока нет переписок.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Записная книжка',exact:true}).count(),0);
  await page.getByRole('button',{name:'Архив',exact:true}).click();
  await page.locator('.tact-empty').getByText('Архив пуст.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Начать переписку',exact:true}).count(),0);
  await page.getByRole('button',{name:'Чаты',exact:true}).click();
  await page.getByRole('button',{name:'Начать переписку',exact:true}).click();
  await page.getByRole('button',{name:'Записная книжка',exact:true}).waitFor();
  await page.getByLabel('Поиск в Такте').fill('Fixture B');
  const contact=page.getByRole('button',{name:'Написать: Fixture B',exact:true});
  await contact.waitFor();assert.equal(await contact.locator('.chat-avatar').count(),1);
  assert.equal(await contact.evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.ok((await contact.boundingBox()).height>=44);
  await contact.click();
  await page.waitForFunction(()=>document.querySelector('.chat-create input[name=participant]:checked'));
  assert.equal(await page.getByLabel('Fixture B',{exact:true}).isChecked(),true);
  assert.equal(await page.getByRole('button',{name:'Архив',exact:true}).isVisible(),false);
  assert.equal(await page.getByLabel('Название группы',{exact:true}).isVisible(),false);
  assert.ok(await page.locator('.tact-participant .chat-avatar').count()>0);
  await page.getByLabel('Поиск участников').fill('nonexistent');
  assert.equal(await page.getByLabel('Fixture B',{exact:true}).isVisible(),false);
  await page.getByLabel('Поиск участников').fill('');
  assert.equal(await page.getByLabel('Fixture B',{exact:true}).isChecked(),true);
  await page.getByLabel('Закрытый чат · только автор',{exact:true}).uncheck();
  await page.getByRole('button',{name:'Создать чат',exact:true}).click();
  await page.locator('.tact-author-context[open]').waitFor();
  if(!await page.locator('.tact-author-context').evaluate(e=>e.open))await page.getByLabel('Параметры сообщения',{exact:true}).click();
  await page.getByLabel('Сообщение',{exact:true}).fill('Synthetic first message');
  await page.getByRole('button',{name:'Добавить',exact:true}).click();
  await page.locator('dialog.handset-picker[open]').waitFor();
  assert.equal(await page.locator('.chat-message').count(),0,'required date cannot be skipped');
  await page.locator('dialog.handset-picker[open]').getByLabel('Дата (ГГГГ-ММ-ДД)',{exact:true}).fill('2026-01-02');
  await page.locator('dialog.handset-picker[open]').getByLabel('Время (ЧЧ:ММ)',{exact:true}).fill('25:00');
  await page.locator('dialog.handset-picker[open]').getByRole('button',{name:'Применить',exact:true}).click();
  await page.locator('dialog.handset-picker[open] [role=alert]').getByText('Укажите допустимую дату и время.').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('button',{name:'Сюжетные дата и время',exact:true}).getAttribute('data-value'),'');
  await enterHandsetDate(page,'Сюжетные дата и время','2026-01-02T09:10');
  await page.getByLabel('Сообщение',{exact:true}).fill('Synthetic first message');
  await page.getByRole('button',{name:'Добавить',exact:true}).click();
  await page.locator('.chat-message.outgoing').getByText('Synthetic first message').waitFor();
  assert.equal(await page.locator('.tact-author-context').evaluate(e=>e.open),false);
  assert.equal(await page.getByRole('button',{name:'Отправитель',exact:true}).isVisible(),false);
  assert.match(await page.locator('.tact-context-summary').textContent(),/Fixture A.*02\.01\.2026/);
  if(!await page.locator('.tact-author-context').evaluate(e=>e.open))await page.getByLabel('Параметры сообщения',{exact:true}).click();
  await chooseHandset(page,'Отправитель',{label:'Fixture B'});
  if(!await page.locator('.tact-author-context').evaluate(e=>e.open))await page.getByLabel('Параметры сообщения',{exact:true}).click();
  await enterHandsetDate(page,'Сюжетные дата и время','2026-01-02T09:11');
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

test('native corner badges track only visible messages independently per reader and phone', {timeout:90000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const p=f.store.createPhone('Fixture A'),q=f.store.createPhone('Fixture B');
  const c=f.store.createConversation([p,q],'direct',null,false).id;
  for(let i=0;i<30;i++)f.store.addMessage(p,c,i%2?p:q,'Synthetic line '+i+' '+('text '.repeat(15)),'2026-01-01T10:00');
  browser=await chromium.launch({headless:true});
  async function client(user){
    const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);return page;
  }
  const page=await client(READER);
  await page.getByRole('button',{name:/Fixture A/}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  const badge=page.locator('.launcher [data-kind=messenger] .unseen-badge').first();
  await badge.waitFor();assert.equal(await badge.textContent(),'30');
  assert.equal(await badge.evaluate(e=>getComputedStyle(e).height),'19px');
  const bounds=await badge.boundingBox(),tile=await badge.locator('..').boundingBox();
  assert.ok(bounds.x+bounds.width>tile.x+tile.width&&bounds.y<tile.y);
  assert.equal(await page.locator('.app[data-kind=gallery] .unseen-badge').count(),0);
  await page.getByRole('button',{name:'Все приложения',exact:true}).click();
  await page.locator('.library-grid [data-kind=messenger] .unseen-badge').waitFor();
  await page.locator('.library-grid [data-kind=messenger]').click();
  const chat=page.getByRole('button',{name:'Fixture B',exact:true});
  await chat.waitFor();assert.equal(await chat.locator('.unseen-badge').textContent(),'30');
  const ack=page.waitForResponse(r=>r.url().endsWith('/viewed')&&r.status()===200);
  await chat.click();await ack;
  const cookie=(await f.login(READER)).cookie;
  const count=async(phone=p)=>(await (await f.request('/api/phones/'+phone+'/activity',{cookie})).json()).apps.messenger;
  let left=await count();assert.ok(left>0&&left<30);assert.equal(await count(q),30);
  // Walk the scroll viewport so only actually displayed bubbles are cleared.
  await page.locator('.chat-history').evaluate(async e=>{
    for(let y=0;y<e.scrollHeight;y+=Math.max(30,e.clientHeight/3)){
      e.scrollTop=y;await new Promise(r=>setTimeout(r,85));
    }
    e.scrollTop=e.scrollHeight;await new Promise(r=>setTimeout(r,100));
  });
  await page.waitForFunction(()=>document.querySelectorAll('.chat-message[data-unseen]').length===0);
  assert.equal(await count(),0);
  await page.locator('#back').click();await chat.waitFor();assert.equal(await chat.locator('.unseen-badge').count(),0);
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/activity')&&r.status()===200);
  await page.locator('#back').click();await page.locator('.launcher').waitFor();await refreshed;
  await page.waitForFunction(()=>!document.querySelector('.launcher [data-kind=messenger] .unseen-badge'));
  f.store.addMessage(p,c,q,'New fixture','2025-12-30T10:00');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await badge.waitFor();assert.equal(await badge.textContent(),'1');
  const other=await client(READER2);await other.getByRole('button',{name:/Fixture A/}).click();
  await other.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  const otherBadge=other.locator('.launcher [data-kind=messenger] .unseen-badge').first();
  await otherBadge.waitFor();assert.equal(await otherBadge.textContent(),'31');
});


test('activity markers inherit each phone palette across entry, launcher, library and content', {timeout:90000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const palettes=[
    ['graphite','rgb(208, 216, 224)','rgb(12, 14, 17)','rgb(21, 25, 30)'],
    ['velvet','rgb(201, 190, 216)','rgb(13, 12, 16)','rgb(23, 20, 29)'],
    ['champagne','rgb(216, 201, 185)','rgb(20, 18, 16)','rgb(33, 30, 27)'],
    ['gunmetal','rgb(189, 202, 184)','rgb(16, 19, 16)','rgb(25, 32, 26)']
  ];
  const ids=palettes.map(([theme])=>{
    const id=f.store.createPhone('Fixture '+theme);
    f.store.setBaseTheme(id,theme);
    return id;
  });
  const chat=f.store.createConversation(ids,'group','Fixture group',false).id;
  f.store.addMessage(ids[0],chat,ids[0],'Fixture message','2026-01-01T10:00');
  const {inspectImage}=await import('../server/store.mjs');
  const info=await inspectImage(f.image);
  for(const id of ids){
    const album=f.store.createAlbum(id,'Fixture album',false);
    f.store.savePhoto(album,f.image,info,id===ids[0]?{}:{confirmedSha:info.sha});
  }
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  const check=async(locator,bg,ink)=>{
    await locator.waitFor();
    assert.deepEqual(await locator.evaluate(e=>{const c=getComputedStyle(e);return [c.backgroundColor,c.color];}),[bg,ink]);
  };
  for(const [theme,bg,ink,dark] of palettes){
    const card=page.locator('.phone-card[data-profile='+theme+']');
    await check(card.locator('.unseen-badge'),'rgba(16, 21, 29, 0.91)',bg);
    const ratio=await card.locator('.unseen-badge').evaluate(e=>{
      const c=getComputedStyle(e),rgb=s=>s.match(/[\d.]+/g).slice(0,3).map(Number),lum=a=>a.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
      const alpha=Number(c.backgroundColor.match(/[\d.]+/g)[3]??1),worst=rgb(c.backgroundColor).map(v=>v*alpha+255*(1-alpha));
      return (lum(rgb(c.color))+.05)/(lum(worst)+.05);
    });
    assert.ok(ratio>=4.5,theme+' portrait badge contrast over white '+ratio);
    await card.click();await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    const badges=page.locator('.launcher .app[data-kind=messenger] .unseen-badge');
    await check(badges.first(),dark,bg);
    for(const badge of await badges.all())await check(badge,dark,bg);
    await page.getByRole('button',{name:'Все приложения',exact:true}).click();
    await check(page.locator('.library-grid [data-kind=messenger] .unseen-badge'),bg,ink);
    await check(page.locator('.library-grid [data-kind=gallery] .unseen-badge'),bg,ink);
    await page.locator('.library-grid [data-kind=messenger]').click();
    await check(page.getByRole('button',{name:'Fixture group',exact:true}).locator('.unseen-badge'),dark,bg);
    await page.locator('#back').click();
    await page.locator('.launcher [data-kind=gallery]').first().click();
    await check(page.locator('.album-card .unseen-badge').first(),bg,ink);
    assert.equal(await page.locator('.frames-title h1').textContent(),'Frames');
    assert.equal(await page.locator('.frames-create,.album-editor').count(),0);
    assert.equal(await page.getByRole('button',{name:'Недавно удалённые',exact:true}).count(),0);
    assert.equal(await page.locator('.smart-collections button').count(),4);
    await page.locator('#back').click();await page.locator('#back').click();await page.locator('#back').click();
    await page.locator('.phone-card').first().waitFor();
  }
});

test('mobile Tact reply, edit, reaction and archive controls are author-only and shared correctly', {timeout:90000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const p=f.store.createPhone('Fixture A'),q=f.store.createPhone('Fixture B');
  const c=f.store.createConversation([p,q],'direct',null,false).id;
  f.store.addMessage(p,c,p,'Original fixture','2026-01-02T09:10');
  browser=await chromium.launch({headless:true});
  async function client(user){
    const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
    page.setDefaultTimeout(15000);
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);return page;
  }
  async function openPhone(page,name){
    await page.getByRole('button',{name:new RegExp(name)}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('[data-kind=messenger]').first().click();
  }
  const page=await client(AUTHOR);
  await openPhone(page,'Fixture A');
  await page.getByRole('button',{name:'Fixture B',exact:true}).click();
  const first=page.locator('.chat-message').first();
  const bubble=first.locator('.chat-bubble');
  const menu=first.locator('.chat-message-actions');
  assert.equal(await menu.isVisible(),false);
  assert.equal(await bubble.getAttribute('aria-expanded'),'false');
  await bubble.focus();await bubble.press('Enter');
  assert.equal(await menu.getAttribute('open'),'');
  await page.keyboard.press('Escape');
  assert.equal(await menu.isVisible(),false);
  assert.equal(await bubble.evaluate(e=>document.activeElement===e),true);
  await bubble.dispatchEvent('pointerdown',{button:0,isPrimary:true,clientX:10,clientY:10});
  await bubble.dispatchEvent('pointermove',{isPrimary:true,clientX:10,clientY:40});
  await page.waitForTimeout(600);
  assert.equal(await menu.isVisible(),false,'scroll movement cancels hold');
  await bubble.dispatchEvent('pointerdown',{button:0,isPrimary:true,clientX:10,clientY:10});
  await menu.waitFor({state:'visible'});
  await bubble.dispatchEvent('pointerup',{button:0,isPrimary:true});
  await page.locator('#back').click();
  assert.equal(await menu.isVisible(),false,'Back closes actions before leaving chat');
  assert.equal(await page.locator('.chat-history').isVisible(),true);
  await bubble.click({button:'right'});
  assert.equal(await menu.getAttribute('open'),'');
  await first.getByRole('button',{name:'Ответить',exact:true}).click();
  await page.locator('.chat-compose-reply').waitFor();
  if(!await page.locator('.tact-author-context').evaluate(e=>e.open))await page.getByLabel('Параметры сообщения',{exact:true}).click();
  await chooseHandset(page,'Отправитель',String(q));
  if(!await page.locator('.tact-author-context').evaluate(e=>e.open))await page.getByLabel('Параметры сообщения',{exact:true}).click();
  await enterHandsetDate(page,'Сюжетные дата и время','2026-01-02T09:11');
  await page.getByLabel('Сообщение',{exact:true}).fill('Reply fixture');
  await page.getByRole('button',{name:'Добавить',exact:true}).click();
  await page.locator('.chat-reply-preview').getByText('Original fixture',{exact:true}).waitFor();
  await first.locator('.chat-bubble').click();
  await first.getByText('Редактировать',{exact:true}).click();
  await first.getByLabel('Новый текст сообщения').fill('Edited fixture');
  await first.getByRole('button',{name:'Сохранить текст',exact:true}).click();
  await first.locator('.chat-text').getByText('Edited fixture',{exact:true}).waitFor();
  assert.match(await first.locator('.chat-time').textContent(),/изменено/);
  const last=page.locator('.chat-message').last();
  await first.locator('.chat-bubble').click();
  await last.locator('.chat-bubble').click();
  assert.equal(await page.locator('.chat-message-actions[open]').count(),1);
  assert.equal(await last.locator('.chat-message-actions').getAttribute('open'),'');
  await page.getByLabel('Сообщение',{exact:true}).click();
  assert.equal(await page.locator('.chat-message-actions[open]').count(),0);
  await last.locator('.chat-bubble').click();
  await last.getByText('Реакция',{exact:true}).click();
  await last.getByLabel('Кто реагирует',{exact:true}).selectOption(String(p));
  await last.getByRole('button',{name:'❤️',exact:true}).click();
  await last.locator('.chat-reaction').getByText('❤️ 1',{exact:true}).waitFor();
  await page.getByLabel('Сообщение',{exact:true}).fill('Preserved draft');
  await page.getByText('Настроить чат',{exact:true}).click();
  await page.getByRole('button',{name:'Переименовать переписку',exact:true}).click();
  await page.getByLabel('Имя чата на этом телефоне').fill('Fixture alias');
  await page.getByRole('button',{name:'Сохранить имя',exact:true}).click();
  await page.locator('.chat-heading').getByText('Fixture alias',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Сообщение',{exact:true}).inputValue(),'Preserved draft');
  await page.getByText('Настроить чат',{exact:true}).click();
  await page.getByRole('button',{name:'Закрепить',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('.chat-organization').open);
  assert.equal(await page.getByLabel('Сообщение',{exact:true}).inputValue(),'Preserved draft');
  await page.getByText('Настроить чат',{exact:true}).click();
  await page.getByRole('button',{name:'Переместить в архив',exact:true}).click();
  await page.getByRole('button',{name:'Архив',exact:true}).click();
  const archived=page.getByRole('button',{name:'Fixture alias',exact:true});
  await archived.waitFor();
  assert.match(await archived.textContent(),/⌖/);
  const reader=await client(READER);
  await openPhone(reader,'Fixture B');
  await reader.getByRole('button',{name:'Fixture A',exact:true}).click();
  await reader.locator('.chat-message.incoming .chat-text').getByText('Edited fixture',{exact:true}).waitFor();
  await reader.locator('.chat-message.outgoing .chat-reply-preview').getByText('Edited fixture',{exact:true}).waitFor();
  await reader.locator('.chat-reaction').waitFor();
  assert.equal(await reader.locator('.chat-message-actions,.chat-organization,.chat-compose').count(),0);
});

test('editorial Tact and Frames preserve five themed mobile screens and author controls', {timeout:150000},async t=>{
  const f=await makeFixture();let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const themes=['graphite','velvet','champagne','gunmetal','walnut'];
  const ids=themes.map(theme=>{const id=f.store.createPhone('Fixture '+theme);f.store.setBaseTheme(id,theme);return id;});
  for(const id of ids){f.store.createAlbum(id,'Fixture private album',true);f.store.createAlbum(id,'Fixture public album',false);}
  const conversation=f.store.createConversation(ids,'group','Fixture restricted',true).id;
  for(let n=0;n<12;n++)f.store.addMessage(ids[0],conversation,ids[n%themes.length],'Synthetic compact message '+n,'2026-01-02T09:10');
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},reducedMotion:'reduce'});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},platform:\'android\',isFullscreen:true,isVersionAtLeast(){return true},safeAreaInset:{top:28},contentSafeAreaInset:{top:44},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  await page.goto(f.origin);
  const back=()=>page.evaluate(()=>window.__back());
  const listMaterials=new Set(),historyMaterials=new Set();
  const readBackground=selector=>page.locator(selector).evaluate(e=>getComputedStyle(e).backgroundImage);
  for(const theme of themes){
    await page.locator('.phone-card[data-profile='+theme+']').click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('.launcher [data-kind=messenger]').first().click();
    const row=page.getByRole('button',{name:'Fixture restricted',exact:true});
    await row.waitFor();
    assert.equal(await row.locator('.chat-access-mark').count(),1);
    assert.match(await row.getAttribute('aria-description'),/Только автор/);
    assert.equal(await row.getByText('Только автор',{exact:true}).count(),0);
    assert.equal(await row.evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
    if(theme==='gunmetal'){const material=await page.locator('body').evaluate(e=>getComputedStyle(e).getPropertyValue('--tact-material'));assert.match(material,/radial-gradient/);assert.doesNotMatch(material,/linear-gradient/);}
    assert.equal(await page.locator('#header>span').first().isVisible(),false);
    await page.getByLabel('Поиск в Такте').fill('nonexistent fixture query');assert.equal(await row.count(),0);
    await page.getByLabel('Поиск в Такте').fill('');await row.waitFor();
    const listMaterial=await readBackground('body');
    if(theme==='walnut')assert.equal(listMaterial,'none');else assert.match(listMaterial,/gradient\(/,theme+' list material');assert.doesNotMatch(listMaterial,/url\(/);listMaterials.add(listMaterial);
    const create=page.locator('.tact-create');assert.equal(await create.evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
    await page.getByRole('button',{name:'Новый чат',exact:true}).click();assert.equal(await create.getAttribute('open'),'');
    await page.getByRole('button',{name:'Новый чат',exact:true}).click();assert.equal(await create.getAttribute('open'),null);
    await page.emulateMedia({contrast:'more'});assert.equal(await readBackground('body'),'none');await page.emulateMedia({contrast:'no-preference'});
    await row.click();
    await page.locator('.chat-history .chat-message').last().waitFor();
    const historyMaterial=await readBackground('.chat-history');if(theme==='walnut')assert.equal(historyMaterial,'none');else assert.match(historyMaterial,/gradient\(/,theme+' chat material');assert.doesNotMatch(historyMaterial,/url\(/);historyMaterials.add(historyMaterial);
    if(theme!=='walnut')assert.notEqual(historyMaterial,listMaterial);
    assert.equal(await readBackground('body'),'none');
    const bubbleContrast=await page.locator('.chat-bubble').evaluateAll(elements=>elements.map(e=>{const style=getComputedStyle(e),text=getComputedStyle(e.querySelector('.chat-text'));const lum=color=>color.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);return (lum(text.color)+.05)/(lum(style.backgroundColor)+.05);}));assert.ok(bubbleContrast.every(r=>r>=4.5),theme+' message contrast');
    await page.emulateMedia({contrast:'more'});assert.equal(await readBackground('.chat-history'),'none');await page.emulateMedia({contrast:'no-preference'});
    for(const viewport of [{width:320,height:740},{width:393,height:852}]){
      await page.setViewportSize(viewport);
      const boxes=await page.evaluate(()=>{
        const rect=q=>{const r=document.querySelector(q).getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom};};
        const last=document.querySelector('.chat-message:last-child');
        const menu=last.querySelector('.chat-message-actions');
        return {heading:rect('.chat-heading'),compose:rect('.chat-compose'),history:rect('.chat-history'),input:rect('.chat-compose textarea'),submit:rect('.tact-send'),menuHidden:getComputedStyle(menu).display==='none',bubbleWidth:getComputedStyle(last.querySelector('.chat-bubble')).maxWidth,overflow:document.documentElement.scrollWidth>innerWidth};
      });
      assert.ok(boxes.heading.h<=70,theme+' compact heading');
      assert.ok(boxes.compose.h<=115,theme+' compact composer');
      assert.ok(boxes.history.h>viewport.height*.4,theme+' reading area');
      assert.ok(boxes.compose.b<=viewport.height-48+1,theme+' compose inside safe viewport');
      assert.equal(boxes.menuHidden,true,theme+' closed action menu occupies no space');
      assert.equal(boxes.bubbleWidth,'86%');
      assert.ok(Math.abs(boxes.input.y-boxes.submit.y)<2&&boxes.submit.w>=44&&boxes.submit.h>=44);
      assert.equal(boxes.overflow,false);
    }
    await page.getByText('Настроить чат',{exact:true}).click();
    await page.getByRole('button',{name:'Переименовать переписку',exact:true}).waitFor();
    await page.getByText('Настроить чат',{exact:true}).click();
    if(!await page.locator('.tact-author-context').evaluate(e=>e.open))await page.getByLabel('Параметры сообщения',{exact:true}).click();
    await chooseHandset(page,'Отправитель',{label:'Fixture graphite'});
    if(!await page.locator('.tact-author-context').evaluate(e=>e.open))await page.getByLabel('Параметры сообщения',{exact:true}).click();
    await enterHandsetDate(page,'Сюжетные дата и время','2026-01-02T09:11');
    await page.getByLabel('Сообщение',{exact:true}).fill('Draft fixture');
    assert.equal(await page.getByRole('button',{name:'Добавить',exact:true}).isEnabled(),true);
    await back();await row.waitFor();await back();await page.locator('.launcher').waitFor();assert.equal(await readBackground('body'),'none');
    await page.locator('.launcher [data-kind=gallery]').first().click();
    await page.locator('.album-card').last().waitFor();
    assert.equal(await page.locator('.frames-title h1').textContent(),'Frames');
    if(theme==='walnut')assert.equal(await readBackground('body'),'none');else assert.match(await readBackground('body'),/gradient\(/);
    assert.equal(await page.locator('#header>span').first().isVisible(),false);
    const privateAlbum=page.locator('.album-card').filter({hasText:'Fixture private album'});assert.equal(await privateAlbum.locator('.frames-count-lock').textContent(),'Закрытый');
    const menu=page.getByLabel('Управление альбомом Fixture private album',{exact:true});
    const createAlbum=page.locator('.frames-create');
    assert.equal(await createAlbum.evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
    for(const viewport of [{width:320,height:740},{width:393,height:852}]){
      await page.setViewportSize(viewport);
      const geometry=await page.evaluate(()=>{const grid=document.querySelector('.album-grid'),cards=[...grid.querySelectorAll('.album-card')],first=cards[0].getBoundingClientRect(),last=cards.at(-1).getBoundingClientRect(),menu=document.querySelector('.album-editor summary').getBoundingClientRect(),filters=[...document.querySelectorAll('.smart-collections button')];return {cols:getComputedStyle(grid).gridTemplateColumns.split(' ').length,first:first.width,last:last.width,menuW:menu.width,menuH:menu.height,filters:filters.map(e=>({h:e.getBoundingClientRect().height,bg:getComputedStyle(e).backgroundColor})),overflow:document.documentElement.scrollWidth>innerWidth||document.querySelector('#archive-viewport').scrollWidth>document.querySelector('#archive-viewport').clientWidth};});
      assert.equal(geometry.cols,theme==='gunmetal'?1:2);if(theme==='velvet')assert.ok(geometry.first>geometry.last*1.5);
      assert.ok(geometry.menuW>=44&&geometry.menuH>=44);
      const paint=await privateAlbum.evaluate(e=>({radius:getComputedStyle(e).borderRadius,ratio:getComputedStyle(e.querySelector('.album-cover')).aspectRatio,direction:getComputedStyle(e).flexDirection}));
      assert.equal(paint.radius,({graphite:'8px',velvet:'18px',champagne:'9px',gunmetal:'0px',walnut:'12px'})[theme]);
      assert.equal(paint.ratio,({graphite:'1.35 / 1',velvet:'1.1 / 1',champagne:'0.86 / 1',gunmetal:'1 / 1',walnut:'1.1 / 1'})[theme]);
      assert.equal(paint.direction,theme==='gunmetal'?'row':'column');
      const menuBox=await menu.boundingBox(),albumBox=await privateAlbum.boundingBox();
      assert.ok(menuBox.x>=albumBox.x+albumBox.width-50&&menuBox.x+menuBox.width<=albumBox.x+albumBox.width+1);
      assert.equal(await page.locator('.smart-collections').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),1);
      assert.equal(await page.locator('.smart-collections button>.symbol').count(),5);
      assert.ok(geometry.filters.every(x=>x.h>=44&&x.bg==='rgba(0, 0, 0, 0)'));assert.equal(geometry.overflow,false);
    }
    await menu.click();await page.locator('.album-editor[open]').getByLabel('Название альбома',{exact:true}).waitFor();await menu.click();
    await createAlbum.getByText('Новый альбом',{exact:true}).click();await createAlbum.getByLabel('Название альбома',{exact:true}).waitFor();await createAlbum.getByText('Новый альбом',{exact:true}).click();
    await page.emulateMedia({contrast:'more'});assert.equal(await readBackground('body'),'none');await page.emulateMedia({contrast:'no-preference'});
    await page.getByRole('button',{name:'Видео',exact:true}).click();await page.getByRole('heading',{name:'Видео',exact:true}).waitFor();await back();await page.locator('.album-card').last().waitFor();await back();await page.locator('.launcher').waitFor();assert.equal(await readBackground('body'),'none');
    await back();await page.locator('.lock-screen').waitFor();await back();await page.locator('.phone-picker').waitFor();
  }
  assert.equal(listMaterials.size,5);assert.equal(historyMaterials.size,5);
});

test('Tact delete controls confirm, cancel, remove both perspectives and keep other chats', {timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const a=f.store.createPhone('Fixture Delete A'),b=f.store.createPhone('Fixture Delete B'),c=f.store.createPhone('Fixture Keep');
  const chat=f.store.createConversation([a,b],'direct',null,false).id;
  const keep=f.store.createConversation([a,c],'direct',null,false).id;
  const at='2026-01-02T10:00';
  f.store.addMessage(a,chat,a,'Synthetic remove',at);
  f.store.addMessage(a,chat,b,'Synthetic remain',at);
  browser=await chromium.launch({headless:true});
  async function client(user){
    const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);
    await page.getByRole('button',{name:/Fixture Delete A/}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('[data-kind=messenger]').first().click();
    await page.getByRole('button',{name:'Fixture Delete B',exact:true}).click();
    return page;
  }
  const page=await client(AUTHOR);
  const target=page.locator('.chat-bubble').filter({hasText:'Synthetic remove'});
  const confirm=page.locator('#galleryConfirm');
  await target.click();await page.getByRole('button',{name:'Удалить сообщение',exact:true}).click();
  await confirm.waitFor();await confirm.getByRole('button',{name:'Отмена',exact:true}).click();
  await target.waitFor();
  await target.click();await page.getByRole('button',{name:'Удалить сообщение',exact:true}).click();
  await confirm.getByRole('button',{name:'Удалить сообщение',exact:true}).click();
  await target.waitFor({state:'detached'});
  await page.getByText('Synthetic remain',{exact:true}).waitFor();
  const reader=await client(READER);
  await reader.getByText('Synthetic remain',{exact:true}).waitFor();
  assert.equal(await reader.getByText('Synthetic remove',{exact:true}).count(),0);
  assert.equal(await reader.getByRole('button',{name:'Удалить сообщение',exact:true}).count(),0);
  assert.equal(await reader.locator('.chat-organization').count(),0);
  await reader.close();
  await page.getByLabel('Настроить чат',{exact:true}).click();
  await page.getByRole('button',{name:'Удалить переписку',exact:true}).click();
  await confirm.waitFor();
  await confirm.getByRole('button',{name:'Отмена',exact:true}).click();
  await page.getByText('Synthetic remain',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Удалить переписку',exact:true}).click();
  await confirm.getByRole('button',{name:'Удалить переписку',exact:true}).click();
  await page.getByRole('button',{name:'Fixture Keep',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Fixture Delete B',exact:true}).count(),0);
  assert.equal(f.store.conversation(b,chat,'author'),null);
  assert.ok(f.store.conversation(c,keep,'author'));
});
