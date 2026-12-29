import {chooseHandset} from './handset-picker-fixture.mjs';
import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('Studio: private editor, mobile/desktop layout, draft/version controls and conflict',{timeout:90000},async t=>{
  const f=await makeFixture();
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Studio fixture');
  assert.equal(f.store.saveDossier(id,null,{biography:'Нейтральная биография'},true,{expectedSource:null,fields:{biography:'Neutral biography'}}),true);
  browser=await chromium.launch({headless:true});
  for(const viewport of [{width:360,height:720},{width:1280,height:800}]){
    for(const locale of ['ru','en']){
    const context=await browser.newContext({viewport});
    const page=await adultFixturePage(context);const errors=[];page.on('pageerror',()=>errors.push('client error'));
    let state=null,versions=[],conflict=false,writes=0;
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    // UI test fixture; real HTTP admission and persistence are covered in PG CI.
    await page.route('**/api/phones/'+id+'/dossier*',async r=>{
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
      if(locale==='en'){await page.getByLabel('Меню аккаунта',{exact:true}).click();await page.getByRole('button',{name:'English',exact:true}).click();await page.getByRole('heading',{name:'Characters',exact:true}).waitFor();}
      await page.locator('.phone-dossier-action').first().click();
      await page.getByRole('button',{name:(locale==='en'?"Configure AI personality":'Настроить личность ИИ')}).click();
      const studio=page.getByRole('dialog',{name:(locale==='en'?"Velour Studio":'Студия Velour')});
      await studio.getByRole('button',{name:locale==='en'?'Fill empty fields from dossier':'Заполнить пустые поля из анкеты',exact:true}).click();
      assert.equal(await studio.getByLabel(locale==='en'?'Biography':'Биография',{exact:true}).inputValue(),'Нейтральная биография','Studio imports original, never the translated dossier');
      await studio.getByLabel((locale==='en'?"Name":'Имя'),{exact:true}).fill('Neutral persona');
      const ageLabel=locale==='en'?'Age category':'Возрастная категория';
      const age=studio.getByRole('button',{name:ageLabel,exact:true});
      await age.click();
      const picker=page.locator('dialog.handset-picker[open]');
      await picker.locator('[data-value=adult]').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await picker.count(),0);
      assert.equal(await age.getAttribute('data-value'),'unknown','cancel leaves original draft intact');
      assert.equal(await studio.isVisible(),true);
      await chooseHandset(page,ageLabel,'adult',studio);
      assert.equal(await age.getAttribute('data-value'),'adult');
      assert.equal(writes,0,'local choice makes no server writes');
      assert.equal(await studio.locator('.studio-tabs').evaluate(e=>e.scrollWidth>=e.clientWidth),true);
      assert.ok(await studio.locator('.studio-tabs button').evaluateAll(nodes=>nodes.every(n=>n.getBoundingClientRect().height>=44&&getComputedStyle(n).whiteSpace==='nowrap')));
      assert.ok(await studio.locator('.studio-footer').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight+1));
      await studio.getByRole('button',{name:(locale==='en'?"Personality":'Личность'),exact:true}).click();
      await studio.getByLabel((locale==='en'?"Character":'Характер'),{exact:true}).fill('Calm, precise');
      await studio.getByRole('button',{name:(locale==='en'?"Voice":'Речь'),exact:true}).click();
      await studio.getByLabel((locale==='en'?"Speaking style":'Манера речи'),{exact:true}).fill('Short sentences');
      await studio.getByRole('button',{name:(locale==='en'?"Examples":'Примеры'),exact:true}).click();
      await studio.getByRole('button',{name:(locale==='en'?"Add example":'Добавить пример')}).click();
      await studio.getByLabel((locale==='en'?"User message 1":'Реплика собеседника 1')).fill('Hello');
      await studio.getByLabel((locale==='en'?"Character reply 1":'Ответ персонажа 1')).fill('Good evening.');
      await studio.getByRole('button',{name:(locale==='en'?"Open Character Lab":'Открыть Character Lab')}).click();
      await studio.getByLabel((locale==='en'?"Test message":'Тестовая реплика'),{exact:true}).fill('How are you?');
      await studio.getByLabel((locale==='en'?"Reply to review":'Ответ для проверки'),{exact:true}).fill('Rejected candidate.');
      await chooseHandset(page,locale==='en'?'Reply assessment':'Оценка ответа','rejected',studio);
      await studio.getByRole('button',{name:(locale==='en'?"Add approved example":'Добавить одобренный пример')}).click();
      await studio.getByText((locale==='en'?"First approve the response or choose a corrected version.":'Сначала одобрите ответ или выберите исправленный вариант.'),{exact:true}).waitFor();
      assert.equal(writes,0);
      await chooseHandset(page,locale==='en'?'Reply assessment':'Оценка ответа','corrected',studio);
      await studio.getByLabel((locale==='en'?"Corrected reply (if needed)":'Исправленный ответ (если нужна правка)'),{exact:true}).fill('Quite well.');
      await studio.getByRole('button',{name:(locale==='en'?"Add approved example":'Добавить одобренный пример')}).click();
      await studio.getByText((locale==='en'?"Specify why the response needs correction.":'Укажите, почему ответ нуждается в исправлении.'),{exact:true}).waitFor();
      await chooseHandset(page,locale==='en'?'Reason for correction or rejection':'Причина правки или отклонения','voice',studio);
      assert.ok(await studio.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await studio.getByRole('button',{name:(locale==='en'?"Add approved example":'Добавить одобренный пример')}).click();
      await studio.getByText((locale==='en'?"Approved example added to the draft. Save the edits separately.":'Одобренный пример добавлен в черновик. Сохраните изменения отдельно.'),{exact:true}).waitFor();
      assert.equal(await studio.getByLabel((locale==='en'?"Character reply 2":'Ответ персонажа 2'),{exact:true}).inputValue(),'Quite well.');
      assert.equal(writes,0);
      await studio.getByRole('button',{name:(locale==='en'?"Open Character Lab":'Открыть Character Lab')}).click();
      await studio.getByLabel((locale==='en'?"Test message":'Тестовая реплика'),{exact:true}).fill('How are you?');
      await studio.getByLabel((locale==='en'?"Reply to review":'Ответ для проверки'),{exact:true}).fill('Quite well.');
      await chooseHandset(page,locale==='en'?'Reply assessment':'Оценка ответа','accepted',studio);
      await studio.getByRole('button',{name:(locale==='en'?"Add approved example":'Добавить одобренный пример')}).click();
      await studio.getByText((locale==='en'?"This example is already in the draft.":'Такой пример уже есть в черновике.'),{exact:true}).waitFor();
      await studio.getByRole('button',{name:(locale==='en'?"Clear review":'Очистить проверку')}).click();
      assert.equal(await studio.getByLabel((locale==='en'?"Test message":'Тестовая реплика'),{exact:true}).inputValue(),'');
      await studio.getByRole('button',{name:(locale==='en'?"Back to examples":'К списку примеров')}).click();
      assert.equal(writes,0);
      await studio.getByRole('button',{name:(locale==='en'?"Save draft":'Сохранить черновик')}).click();
      await studio.getByText((locale==='en'?"Draft saved.":'Черновик сохранён.'),{exact:true}).waitFor();
      assert.equal(state.definition.identity.name,'Neutral persona');
      assert.equal(state.definition.identity.adultStatus,'adult');
      assert.equal(state.definition.personality.description,'Calm, precise');
      assert.deepEqual(state.definition.examples,[{user:'Hello',character:'Good evening.'},{user:'How are you?',character:'Quite well.'}]);
      assert.ok(!JSON.stringify(state).includes('Rejected candidate.'));
      await studio.getByRole('button',{name:(locale==='en'?"Approve version":'Утвердить версию')}).click();
      await studio.getByText((locale==='en'?"Version approved. This does not publish it to readers.":'Версия утверждена. Это не публикация для читателей.')).waitFor();
      await studio.getByRole('button',{name:(locale==='en'?"Versions":'Версии'),exact:true}).click();
      await studio.getByRole('button',{name:(locale==='en'?"View":'Просмотреть')}).click();
      await studio.getByText('Neutral persona',{exact:true}).waitFor();
      assert.ok(await studio.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await studio.getByRole('button',{name:(locale==='en'?"Voice":'Речь'),exact:true}).click();
      await studio.getByLabel((locale==='en'?"Speaking style":'Манера речи'),{exact:true}).fill('Unsaved text');conflict=true;
      await studio.getByRole('button',{name:(locale==='en'?"Save draft":'Сохранить черновик')}).click();
      await studio.getByText((locale==='en'?/Draft changed in another editor/:/Черновик изменён в другом редакторе/)).waitFor();
      assert.equal(await studio.getByLabel((locale==='en'?"Speaking style":'Манера речи'),{exact:true}).inputValue(),'Unsaved text');
      assert.equal(await studio.getByRole('button',{name:(locale==='en'?"Save draft":'Сохранить черновик')}).isDisabled(),true);
      await studio.getByRole('button',{name:(locale==='en'?"Close":'Закрыть'),exact:true}).click();
      await studio.getByRole('button',{name:(locale==='en'?"Cancel":'Отмена'),exact:true}).click();
      assert.equal(await studio.isVisible(),true);
      await studio.getByRole('button',{name:(locale==='en'?"Close":'Закрыть'),exact:true}).click();
      await studio.getByRole('button',{name:(locale==='en'?"Continue":'Продолжить'),exact:true}).click();
      await studio.waitFor({state:'detached'});
      assert.equal(writes,3);assert.deepEqual(errors,[]);
    }finally{await context.close();}
  }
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
