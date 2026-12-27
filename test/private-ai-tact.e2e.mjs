import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('private AI Tact: owner capability, explicit send, memory and no auto replay',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const own=f.store.personalFor(String(AUTHOR)).store;
  own.createPhone('Fixture self','self');const target=own.createPhone('Fixture character','character');own.createPhone('Other fixture','character');
  f.store.personalFor(String(READER)).store.createPhone('Reader self','self');
  browser=await chromium.launch({headless:true});
  async function client(user,viewport,capability){
    const context=await browser.newContext({viewport});
    const page=await adultFixturePage(context);
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    for(const path of ['session','me'])await page.route('**/api/'+path,async r=>{
      const response=await r.fetch(),data=await response.json();return r.fulfill({response,json:{...data,privateAI:capability}});
    });
    return {context,page};
  }
  async function openPhone(page,name,locale='ru'){
    await page.goto(f.origin+'?space=personal');
    if(locale==='en'){
      await page.getByLabel('Меню аккаунта',{exact:true}).click();
      await page.getByRole('button',{name:'English',exact:true}).click();
      await page.getByRole('heading',{name:'My Space',exact:true}).waitFor();
    }
    await page.getByRole('button',{name:new RegExp(name)}).click();
    await page.getByRole('button',{name:locale==='en'?'Open phone':'Открыть телефон',exact:true}).click();
    await page.locator('[data-kind=messenger]').first().click();
  }
  for(const viewport of [{width:360,height:720},{width:1280,height:800}]){
    for(const locale of ['ru','en']){
    const {page,context}=await client(AUTHOR,viewport,true);
    let session=null,memory={consent:false,revision:0,records:[]},sends=0,uncertain=false;
    const pilot={phoneId:target,version:1,available:true,provider:'WaveSpeed'};
    await page.route(/\/api\/personal\/ai\/sessions(?:\/[^?]*)?$/,async r=>{
      const path=new URL(r.request().url()).pathname.split('/sessions')[1],method=r.request().method(),d=method==='POST'?r.request().postDataJSON():null;
      if(!path&&method==='GET')return r.fulfill({json:{items:session?[{sessionId:session.sessionId,phoneId:target,version:1,revision:session.revision,pending:false,turnCount:session.turns.length}]:[],pilot}});
      if(!path&&method==='POST'){assert.deepEqual(d,{phoneId:target});session={sessionId:'fixture-session',phoneId:target,version:1,profileId:'fixture',revision:0,pending:null,turns:[]};return r.fulfill({status:201,json:{session}});}
      if(path==='/fixture-session'&&method==='GET')return r.fulfill({json:{session,pilot}});
      if(path==='/fixture-session/send'){sends++;assert.equal(d.consent,true);assert.equal(d.expectedRevision,session.revision);
        if(uncertain)return r.fulfill({status:503,json:{}});
        session={...session,revision:session.revision+2,turns:[...session.turns,{requestId:d.requestId,user:d.text,assistant:'Neutral reply.'}]};return r.fulfill({json:{session,turn:session.turns.at(-1),replayed:false}});
      }
      if(path.endsWith('/memory'))return r.fulfill({json:{memory}});
      if(path.endsWith('/memory/consent')){assert.equal(d.expectedRevision,memory.revision);memory={consent:d.consent,revision:memory.revision+1,records:d.consent?memory.records:[]};return r.fulfill({json:{memory}});}
      if(path.endsWith('/memory/confirm')){assert.equal(d.expectedRevision,memory.revision);memory={...memory,revision:memory.revision+1,records:[{...d.input,confirmedRevision:memory.revision+1}]};return r.fulfill({json:{memory}});}
      if(path.endsWith('/delete')){assert.equal(d.expectedRevision,session.revision);session=null;memory={consent:false,revision:0,records:[]};return r.fulfill({json:{deleted:true}});}
      return r.fulfill({status:404,json:{}});
    });
    try{
      await openPhone(page,'Fixture self',locale);await page.getByRole('button',{name:(locale==='en'?"Private AI chats":'Личные диалоги с ИИ')}).click();
      const dlg=page.getByRole('dialog',{name:(locale==='en'?"AI chats":'Диалоги с ИИ')});
      await dlg.waitFor();
      try{await dlg.getByRole('combobox',{name:(locale==='en'?"Character":'Персонаж'),exact:true}).selectOption(String(target),{timeout:10000});}
      catch(error){throw new Error('Character picker unavailable: '+(await dlg.textContent()||'').slice(0,800),{cause:error});}
      assert.equal(await dlg.getByRole('combobox',{name:(locale==='en'?"Character":'Персонаж'),exact:true}).locator('option').count(),1);
      await dlg.getByRole('button',{name:(locale==='en'?"New AI chat":'Новый диалог с ИИ')}).click();
      const input=dlg.getByLabel((locale==='en'?"Message for AI":'Сообщение для ИИ'),{exact:true}),send=dlg.getByRole('button',{name:(locale==='en'?"Send":'Отправить'),exact:true});
      await input.fill('I like apples.');assert.equal(await send.isDisabled(),true);
      await dlg.getByText((locale==='en'?/I allow this message.*WaveSpeed/:/Разрешаю отправить эту реплику.*WaveSpeed/)).waitFor();
      await dlg.getByLabel((locale==='en'?/I allow this message/:/Разрешаю отправить эту реплику/)).check();await send.click();
      await dlg.getByText('Neutral reply.',{exact:true}).waitFor();assert.equal(sends,1);
      await dlg.getByText((locale==='en'?"Character memory":'Память персонажа'),{exact:true}).click();await dlg.getByRole('button',{name:(locale==='en'?"Allow memory":'Разрешить запоминание')}).click();
      await dlg.getByRole('button',{name:(locale==='en'?"Confirm":'Подтвердить'),exact:true}).click();
      await dlg.getByText((locale==='en'?"Character memory":'Память персонажа'),{exact:true}).click();
      await dlg.getByLabel((locale==='en'?"Memory type":'Тип воспоминания')).selectOption('preference');await dlg.getByLabel((locale==='en'?"Exact quote from your message":'Точная цитата из вашей реплики')).fill('like apples');
      await dlg.getByRole('button',{name:(locale==='en'?"Remember quote":'Запомнить цитату')}).click();
      await dlg.getByText((locale==='en'?"Character memory":'Память персонажа'),{exact:true}).click();await dlg.getByText('like apples',{exact:true}).waitFor();
      uncertain=true;await input.fill('Second message');await dlg.getByLabel((locale==='en'?/I allow this message/:/Разрешаю отправить эту реплику/)).check();await send.click();
      await dlg.getByText((locale==='en'?/Reply not confirmed/:/Ответ не подтверждён/)).waitFor();assert.equal(sends,2);assert.equal(await send.isDisabled(),true);
      await dlg.getByRole('button',{name:(locale==='en'?"Refresh":'Обновить'),exact:true}).click();await dlg.getByRole('button',{name:(locale==='en'?"Refresh":'Обновить'),exact:true}).isEnabled();
      await dlg.getByText('Neutral reply.',{exact:true}).waitFor();
      assert.equal(sends,2);assert.ok(await dlg.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      await dlg.getByRole('button',{name:(locale==='en'?"Delete AI chat":'Удалить диалог')}).click();await dlg.getByRole('button',{name:(locale==='en'?"Confirm":'Подтвердить'),exact:true}).click();
      await dlg.getByText((locale==='en'?"No AI chats yet.":'Пока нет диалогов с ИИ.'),{exact:true}).waitFor();
      await dlg.getByRole('button',{name:(locale==='en'?"Close":'Закрыть'),exact:true}).click();assert.equal(await dlg.count(),0);
    }finally{await context.close();}
  }
    }
  for(const [user,name,cap] of [[AUTHOR,'Fixture self',false],[READER,'Reader self',true]]){
    const {page,context}=await client(user,{width:393,height:852},cap);
    try{await openPhone(page,name);await page.getByRole('heading',{name:'Tact',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Личные диалоги с ИИ'}).count(),0);}finally{await context.close();}
  }
});
