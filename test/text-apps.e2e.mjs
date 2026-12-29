import {chooseHandset,enterHandsetDate} from './handset-picker-fixture.mjs';
import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('twelve text-first apps: themed editors, reader access, date scope and chronology',{timeout:90000},async t=>{
  const f=await makeFixture();
  let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const cases=[
    ['graphite',['mail','news','notes','tasks','files','security','reports','contacts']],
    ['velvet',['diary']],
    ['champagne',['documents','collection']],
    ['gunmetal',['routes']]
  ];
  for(const [theme] of cases)f.store.setBaseTheme(f.store.createPhone('Fixture text '+theme),theme);
  browser=await chromium.launch();
  async function client(user){
    const page=await adultFixturePage(browser,{viewport:{width:320,height:740},isMobile:true,hasTouch:true});
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',
      body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);await page.locator('.phone-card').first().waitFor();return page;
  }
  async function phone(page,theme){
    await page.getByRole('button',{name:new RegExp('Fixture text '+theme)}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  }
  async function open(page,kind){
    await page.locator('.app-library-handle').click();
    await page.locator('[data-kind='+(kind==='contacts'?'messenger':kind)+']').click();
    if(kind==='notes')await page.getByRole('button',{name:'Личные заметки',exact:true}).click();
    if(kind==='contacts'){
      await page.getByRole('button',{name:'Контакты',exact:true}).click();
      await page.getByRole('button',{name:'Записная книжка',exact:true}).click();
    }
    await page.locator('.text-app-list .velour-empty').or(page.locator('.text-app-record').first()).waitFor();
    const filters=page.locator('.text-filter-disclosure');
    if(await filters.count())await filters.locator('summary').click();
    const controls=await page.locator('.text-app-browser :is(.handset-choice-trigger,input[type=search])').evaluateAll(nodes=>nodes.map(e=>{const style=getComputedStyle(e);return {background:style.backgroundColor,radius:style.borderRadius,height:e.getBoundingClientRect().height,appearance:style.appearance,tag:e.tagName};}));
    assert.ok(controls.length>=2);
    for(const c of controls){assert.equal(c.radius,'11px');assert.ok(c.height>=44);assert.notEqual(c.background,'rgb(128, 128, 128)');if(c.tag==='SELECT')assert.equal(c.appearance,'none');}
    if(await filters.count())await filters.locator('summary').click();

  }
  const author=await client(AUTHOR);
  for(const [theme,kinds] of cases){
    await phone(author,theme);
    for(const kind of kinds){
      await open(author,kind);
      await author.getByText(({mail:'Создать письмо',news:'Добавить новость',contacts:'Добавить контакт'})[kind]||'Добавить запись',{exact:true}).click();
      const form=author.locator('#root > details form');
      if(['mail','news','contacts'].includes(kind))assert.equal(await author.locator('.text-app-browser').isVisible(),false);
      await form.locator('input[type=text]').first().fill('Fixture '+kind);
      await form.locator('textarea').fill('Neutral synthetic record '+kind);
      await form.locator('input[type=text]').nth(1).fill('Synthetic counterpart');
      await enterHandsetDate(author,'Сюжетная дата и время','2030-01-02T09:30',form);
      if(kind==='mail')await form.getByLabel('Только автор',{exact:true}).uncheck();
      if(kind==='tasks')await form.getByLabel('Выполнено',{exact:true}).check();
      await form.getByRole('button',{name:'Сохранить',exact:true}).click();
      const record=author.locator('.text-app-record');
      await record.getByText('Fixture '+kind,{exact:true}).waitFor();
      assert.equal(await record.locator('.text-record-body').textContent(),'Neutral synthetic record '+kind);
      if(['mail','news','contacts'].includes(kind)){
        await record.getByRole('button',{name:'Открыть: Fixture '+kind,exact:true}).click();
        await author.locator('.text-app-record[data-reading=true]').waitFor();
        assert.equal(await author.locator('.text-app-record[data-reading=true] .text-record-body').textContent(),'Neutral synthetic record '+kind);
        await author.locator('#back').click();
        await record.getByRole('button',{name:'Открыть: Fixture '+kind,exact:true}).waitFor();
      }
      assert.equal(await author.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      if(kind==='tasks'){
        assert.equal(await record.getByText('Выполнено',{exact:true}).filter({visible:true}).count(),1);
        await chooseHandset(author,'Статус задач','done');
        await record.getByText('Fixture tasks',{exact:true}).waitFor();
        await record.getByRole('button',{name:'Вернуть в работу'}).click();
        await author.getByText('Ничего не найдено',{exact:true}).waitFor();
        await chooseHandset(author,'Статус задач','open');
        await record.getByText('Fixture tasks',{exact:true}).waitFor();
        await record.getByRole('button',{name:'Отметить выполненной'}).click();
        await author.getByText('Ничего не найдено',{exact:true}).waitFor();
        await author.getByRole('button',{name:'Сбросить фильтры'}).click();
        await record.getByText('Fixture tasks',{exact:true}).waitFor();
        assert.equal(await record.getAttribute('data-task-state'),'done');
        assert.equal(await record.locator('.text-record-body').textContent(),'Neutral synthetic record tasks');
      }
      if(kind==='mail'){
        await record.getByText('Редактировать',{exact:true}).click();
        await record.locator('textarea').fill('Updated synthetic mail');
        await record.getByRole('button',{name:'Сохранить',exact:true}).click();
        await record.getByText('Updated synthetic mail',{exact:true}).waitFor();
        await author.getByLabel('Поиск по записям',{exact:true}).fill('UPDATED');
        await author.getByText('Найдено: 1',{exact:true}).waitFor();
        await record.getByText('Updated synthetic mail',{exact:true}).waitFor();
        await author.locator('.text-filter-disclosure > summary').click();
        await chooseHandset(author,'Доступ','private');
        await author.getByText('Найдено: 0',{exact:true}).waitFor();
        await chooseHandset(author,'Доступ','shared');
        await record.getByText('Updated synthetic mail',{exact:true}).waitFor();
        await enterHandsetDate(author,'До сюжетной даты','2030-01-01');
        await author.locator('.text-app-list .velour-empty').waitFor();
        await author.getByRole('button',{name:'Все даты',exact:true}).click();
        await record.getByText('Fixture mail',{exact:true}).waitFor();
        assert.equal(await author.getByLabel('Поиск по записям',{exact:true}).inputValue(),'UPDATED');
        await author.getByRole('button',{name:'Сбросить фильтры'}).click();
      }
      if(kind==='collection'){
        await record.getByText('Удалить',{exact:true}).click();
        await record.getByLabel('Подтвердить удаление',{exact:true}).check();
        await record.getByRole('button',{name:'Удалить запись',exact:true}).click();
        await author.locator('.text-app-list .velour-empty').waitFor();
      }
      await author.locator('#back').click();
      if(['notes','contacts'].includes(kind))await author.locator('#back').click();
      await author.locator('.launcher').waitFor();
    }
    await author.locator('#back').click();await author.locator('#back').click();
    await author.locator('.phone-picker').waitFor();
  }
  const reader=await client(READER);await phone(reader,'graphite');
  await open(reader,'mail');
  await reader.getByText('Updated synthetic mail',{exact:true}).waitFor();
  assert.equal(await reader.locator('.still-editor').count(),0);
  assert.equal(await reader.getByLabel('Доступ',{exact:true}).count(),0);
  await reader.locator('#back').click();await open(reader,'news');
  assert.equal(await reader.locator('.text-app-record').count(),0);
  await reader.locator('#back').click();
  await reader.locator('.app-library-handle').click();
  await reader.locator('[data-kind=notes]').click();
  await reader.getByRole('button',{name:'Записи',exact:true}).click();
  await reader.locator('.chronicle-event').filter({hasText:'Fixture mail'}).click();
  await reader.getByText('Updated synthetic mail',{exact:true}).waitFor();
  assert.equal(await reader.locator('.text-app-record').count(),1);
  // A record that becomes private while Telegram is suspended cannot be
  // restored from stale DOM or a stale response.
  await reader.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  assert.equal(await reader.locator('.text-app-record').count(),0);
  const canonical=f.store.phones('author').find(p=>p.name==='Fixture text graphite');
  const shared=f.store.textApps.list(canonical.id,'mail','author',null).items[0];
  f.store.textApps.save(canonical.id,'mail',shared.id,{title:shared.title,body:shared.body,counterpart:shared.counterpart,status:shared.status,storyAt:shared.story_at,restricted:true});
  await reader.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await reader.getByText('Не удалось загрузить записи.',{exact:true}).waitFor();
  assert.equal(await reader.locator('.text-app-record').count(),0);
  await reader.locator('#back').click();
  await reader.getByRole('heading',{name:'Хроника',exact:true}).waitFor();
});

test('record search ignores late responses and preserves filter while suspended',{timeout:45000},async t=>{
  const f=await makeFixture();
  let browser,release,delayed;
  t.after(async()=>{release?.();try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture Search');
  const record={title:'Slow fixture',body:'Neutral',counterpart:'A',storyAt:'2030-01-02T09:30',restricted:false,status:'open'};
  f.store.textApps.save(id,'mail',null,record);
  f.store.textApps.save(id,'mail',null,{...record,title:'Fast fixture'});
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:320,height:740},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',
    body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:/Fixture Search/}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.app-library-handle').click();
  await page.locator('[data-kind=mail]').click();
  await page.locator('.text-app-record').getByText('Fast fixture',{exact:true}).waitFor();
  assert.equal(await page.locator('.text-app-record').count(),2);
  assert.equal(await page.locator('.text-result-status').textContent(),'','unfiltered inbox does not show a database-style result count');
  const gate=new Promise(resolve=>{release=resolve;});
  let captured;
  const seen=new Promise(resolve=>{captured=resolve;});
  await page.route('**/api/phones/*/text-apps/mail?*',async route=>{
    if(new URL(route.request().url()).searchParams.get('q')!=='Slow')return route.continue();
    const response=await route.fetch();captured();await gate;
    try{await route.fulfill({response});}finally{delayed=true;}
  });
  const search=page.getByLabel('Поиск по записям',{exact:true});
  await search.fill('Slow');await seen;
  await search.fill('Fast');
  await page.locator('.text-app-record').getByText('Fast fixture',{exact:true}).waitFor();
  release();await page.waitForFunction(()=>document.querySelector('.text-result-status')?.textContent==='Найдено: 1');
  for(let i=0;i<30&&!delayed;i++)await new Promise(r=>setTimeout(r,20));
  assert.equal(delayed,true);
  assert.equal(await page.locator('.text-app-record').getByText('Slow fixture',{exact:true}).count(),0);
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  assert.equal(await page.locator('.text-app-record').count(),0);
  assert.equal(await page.locator('.text-result-status').textContent(),'');
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await page.locator('.text-app-record').getByText('Fast fixture',{exact:true}).waitFor();
  assert.equal(await search.inputValue(),'Fast');
  assert.equal(await page.locator('.text-app-record').count(),1);
});
