import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('Studio: private editor, mobile/desktop layout, draft/version controls and conflict',{timeout:90000},async t=>{
  const f=await makeFixture();
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Studio fixture');
  browser=await chromium.launch({headless:true});
  for(const viewport of [{width:360,height:720},{width:1280,height:800}]){
    const context=await browser.newContext({viewport});
    const page=await adultFixturePage(context);const errors=[];page.on('pageerror',()=>errors.push('client error'));
    let state=null,versions=[],conflict=false,writes=0;
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    // UI test fixture; real HTTP admission and persistence are covered in PG CI.
    await page.route('**/api/phones/'+id+'/dossier',async r=>{
      const response=await r.fetch(),data=await response.json();
      return r.fulfill({response,json:{...data,studio:{canApprove:true}}});
    });
    await page.route('**/api/phones/'+id+'/studio/**',async r=>{
      const resource=new URL(r.request().url()).pathname.split('/studio/')[1];
      if(r.request().method()==='POST'){
        const data=r.request().postDataJSON();writes++;
        if(conflict)return r.fulfill({status:409,json:{error:'Request rejected'}});
        if(resource==='draft'){state={phoneId:id,revision:(state?.revision||0)+1,approvedVersion:state?.approvedVersion||0,definition:data.definition};return r.fulfill({json:{draft:state,canApprove:true}});}
        if(resource==='approve'){const version={phoneId:id,version:versions.length+1,sourceRevision:state.revision,definition:state.definition};versions.push(version);state={...state,revision:state.revision+1,approvedVersion:version.version};return r.fulfill({status:201,json:{version}});}
      }
      if(resource==='draft')return r.fulfill({json:{draft:state,canApprove:true}});
      if(resource==='versions')return r.fulfill({json:{items:versions.map(({version,sourceRevision})=>({version,sourceRevision}))}});
      if(resource==='versions/1')return r.fulfill({json:{version:versions[0]}});
      return r.fulfill({status:404,json:{}});
    });
    try{
      await page.goto(f.origin);await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
      await page.locator('.phone-dossier-action').first().click();
      await page.getByRole('button',{name:'Настроить личность ИИ'}).click();
      const studio=page.getByRole('dialog',{name:'Студия Velour'});
      await studio.getByLabel('Имя',{exact:true}).fill('Neutral persona');
      await studio.getByRole('button',{name:'Личность',exact:true}).click();
      await studio.getByLabel('Характер',{exact:true}).fill('Calm, precise');
      await studio.getByRole('button',{name:'Речь',exact:true}).click();
      await studio.getByLabel('Манера речи',{exact:true}).fill('Short sentences');
      await studio.getByRole('button',{name:'Примеры',exact:true}).click();
      await studio.getByRole('button',{name:'Добавить пример'}).click();
      await studio.getByLabel('Реплика собеседника 1').fill('Hello');
      await studio.getByLabel('Ответ персонажа 1').fill('Good evening.');
      await studio.getByRole('button',{name:'Открыть Character Lab'}).click();
      await studio.getByLabel('Тестовая реплика',{exact:true}).fill('How are you?');
      await studio.getByLabel('Ответ для проверки',{exact:true}).fill('Rejected candidate.');
      await studio.getByLabel('Оценка ответа',{exact:true}).selectOption('rejected');
      await studio.getByRole('button',{name:'Добавить одобренный пример'}).click();
      await studio.getByText('Сначала одобрите ответ или выберите исправленный вариант.',{exact:true}).waitFor();
      assert.equal(writes,0);
      await studio.getByLabel('Оценка ответа',{exact:true}).selectOption('corrected');
      await studio.getByLabel('Исправленный ответ (если нужна правка)',{exact:true}).fill('Quite well.');
      await studio.getByRole('button',{name:'Добавить одобренный пример'}).click();
      await studio.getByText('Укажите, почему ответ нуждается в исправлении.',{exact:true}).waitFor();
      await studio.getByLabel('Причина правки или отклонения',{exact:true}).selectOption('voice');
      assert.ok(await studio.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await studio.getByRole('button',{name:'Добавить одобренный пример'}).click();
      await studio.getByText('Одобренный пример добавлен в черновик. Сохраните изменения отдельно.',{exact:true}).waitFor();
      assert.equal(await studio.getByLabel('Ответ персонажа 2',{exact:true}).inputValue(),'Quite well.');
      assert.equal(writes,0);
      await studio.getByRole('button',{name:'Открыть Character Lab'}).click();
      await studio.getByLabel('Тестовая реплика',{exact:true}).fill('How are you?');
      await studio.getByLabel('Ответ для проверки',{exact:true}).fill('Quite well.');
      await studio.getByLabel('Оценка ответа',{exact:true}).selectOption('accepted');
      await studio.getByRole('button',{name:'Добавить одобренный пример'}).click();
      await studio.getByText('Такой пример уже есть в черновике.',{exact:true}).waitFor();
      await studio.getByRole('button',{name:'Очистить проверку'}).click();
      assert.equal(await studio.getByLabel('Тестовая реплика',{exact:true}).inputValue(),'');
      await studio.getByRole('button',{name:'К списку примеров'}).click();
      assert.equal(writes,0);
      await studio.getByRole('button',{name:'Сохранить черновик'}).click();
      await studio.getByText('Черновик сохранён.',{exact:true}).waitFor();
      assert.equal(state.definition.identity.name,'Neutral persona');
      assert.equal(state.definition.personality.description,'Calm, precise');
      assert.deepEqual(state.definition.examples,[{user:'Hello',character:'Good evening.'},{user:'How are you?',character:'Quite well.'}]);
      assert.ok(!JSON.stringify(state).includes('Rejected candidate.'));
      await studio.getByRole('button',{name:'Утвердить версию'}).click();
      await studio.getByText('Версия утверждена. Это не публикация для читателей.').waitFor();
      await studio.getByRole('button',{name:'Версии',exact:true}).click();
      await studio.getByRole('button',{name:'Просмотреть'}).click();
      await studio.getByText('Neutral persona',{exact:true}).waitFor();
      assert.ok(await studio.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await studio.getByRole('button',{name:'Речь',exact:true}).click();
      await studio.getByLabel('Манера речи',{exact:true}).fill('Unsaved text');conflict=true;
      await studio.getByRole('button',{name:'Сохранить черновик'}).click();
      await studio.getByText(/Черновик изменён в другом редакторе/).waitFor();
      assert.equal(await studio.getByLabel('Манера речи',{exact:true}).inputValue(),'Unsaved text');
      assert.equal(await studio.getByRole('button',{name:'Сохранить черновик'}).isDisabled(),true);
      await studio.getByRole('button',{name:'Закрыть',exact:true}).click();
      await studio.getByRole('button',{name:'Отмена',exact:true}).click();
      assert.equal(await studio.isVisible(),true);
      await studio.getByRole('button',{name:'Закрыть',exact:true}).click();
      await studio.getByRole('button',{name:'Продолжить',exact:true}).click();
      await studio.waitFor({state:'detached'});
      assert.equal(writes,3);assert.deepEqual(errors,[]);
    }finally{await context.close();}
  }
  const reader=await browser.newContext({viewport:{width:393,height:852}});
  try{
    const page=await adultFixturePage(reader);
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
    await page.locator('.phone-dossier-action').first().click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Настроить личность ИИ'}).count(),0);
  }finally{await reader.close();}
});
