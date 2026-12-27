import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('Space identities: owner settings, private CRUD, relationship editor and conflict on mobile and desktop',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const own=f.store.personalFor(String(AUTHOR)).store;
  own.createPhone('Fixture self','self');const target=own.createPhone('Fixture character','character');
  f.store.personalFor(String(READER)).store.createPhone('Reader self','self');
  browser=await chromium.launch({headless:true});
  async function client(user,viewport,capability){
    const context=await browser.newContext({viewport}),page=await adultFixturePage(context);
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    for(const path of ['session','me'])await page.route('**/api/'+path,async r=>{
      const response=await r.fetch(),data=await response.json();return r.fulfill({response,json:{...data,interlocutors:capability}});
    });
    return {context,page};
  }
  async function openSettings(page,name){
    await page.goto(f.origin+'?space=personal');
    await page.getByRole('button',{name:new RegExp(name)}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('[data-kind=settings]').first().click();
    await page.getByRole('heading',{name:'Настройки',exact:true}).waitFor();
  }
  for(const viewport of [{width:360,height:720},{width:1280,height:800}]){
    const {page,context}=await client(AUTHOR,viewport,true);
    const errors=[];page.on('pageerror',()=>errors.push('client error'));
    let profile=null,relationship=null,conflict=false,writes=0;
    await page.route('**/api/personal/phones/'+target+'/studio/draft',r=>r.fulfill({json:{draft:{phoneId:target,approvedVersion:1}}}));
    await page.route(/\/api\/personal\/interlocutors(?:\/[^?]*)?$/,r=>{
      const path=new URL(r.request().url()).pathname.split('/interlocutors')[1],method=r.request().method();
      const d=method==='POST'?r.request().postDataJSON():null;
      if(method==='POST'){writes++;if(conflict)return r.fulfill({status:409,json:{}});}
      if(!path&&method==='GET')return r.fulfill({json:{items:profile?[profile]:[]}});
      if(!path&&method==='POST'){assert.deepEqual(Object.keys(d),['definition']);profile={personaId:'fixture-persona',revision:1,definition:d.definition};return r.fulfill({status:201,json:{profile}});}
      if(path==='/fixture-persona'&&method==='GET')return r.fulfill({json:{profile}});
      if(path==='/fixture-persona'&&method==='POST'){assert.equal(d.expectedRevision,profile.revision);profile={...profile,revision:profile.revision+1,definition:d.definition};return r.fulfill({json:{profile}});}
      if(path==='/fixture-persona/relationships/'+target+'/1'){
        if(method==='POST'){assert.equal(d.expectedRevision,relationship?.revision??0);relationship={revision:1,definition:d.definition};}
        return r.fulfill({json:{relationship}});
      }
      if(path==='/fixture-persona/delete'&&method==='POST'){assert.equal(d.expectedRevision,profile.revision);profile=relationship=null;return r.fulfill({json:{deleted:true}});}
      return r.fulfill({status:404,json:{}});
    });
    try{
      await openSettings(page,'Fixture self');await page.getByRole('button',{name:'Мои личности',exact:true}).click();
      const dlg=page.getByRole('dialog',{name:'Мои личности'});await dlg.getByRole('button',{name:'Создать личность'}).click();
      await dlg.getByRole('button',{name:'Сохранить личность'}).click();
      await dlg.getByText('Укажите имя или псевдоним.',{exact:true}).waitFor();assert.equal(writes,0);
      await dlg.getByLabel('Режим личности',{exact:true}).selectOption('fictional');
      await dlg.getByLabel('Имя или псевдоним',{exact:true}).fill('Neutral alias');
      await dlg.getByLabel('Стиль общения',{exact:true}).fill('Short sentences');
      await dlg.getByRole('button',{name:'Сохранить личность'}).click();await dlg.getByText('Сохранено.',{exact:true}).waitFor();
      assert.equal(profile.definition.mode,'fictional');assert.equal(profile.definition.communication,'Short sentences');
      assert.equal(await dlg.getByLabel('Режим личности',{exact:true}).isDisabled(),true);
      await dlg.getByRole('button',{name:'Настроить отношения'}).click();
      await dlg.getByRole('button',{name:'Fixture character',exact:true}).click();
      await dlg.getByLabel('Характер отношений',{exact:true}).fill('Acquaintances');
      await dlg.getByLabel('Общая история',{exact:true}).fill('Neutral event');
      await dlg.getByRole('button',{name:'Сохранить отношения'}).click();
      await dlg.getByText('Сохранено.',{exact:true}).waitFor();
      assert.equal(relationship.definition.sharedHistory,'Neutral event');
      assert.ok(await dlg.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await dlg.getByRole('button',{name:'К анкете',exact:true}).click();
      await dlg.getByLabel('О себе',{exact:true}).fill('Unsaved text');conflict=true;
      await dlg.getByRole('button',{name:'Сохранить личность'}).click();await dlg.getByText(/изменились в другом редакторе/).waitFor();
      assert.equal(await dlg.getByLabel('О себе',{exact:true}).inputValue(),'Unsaved text');
      assert.equal(await dlg.getByRole('button',{name:'Сохранить личность'}).isDisabled(),true);
      await dlg.getByRole('button',{name:'Закрыть',exact:true}).click();await dlg.getByRole('button',{name:'Отмена',exact:true}).click();
      assert.equal(await dlg.isVisible(),true);conflict=false;
      await dlg.getByRole('button',{name:'Обновить',exact:true}).click();await dlg.getByRole('button',{name:'Продолжить',exact:true}).click();
      await dlg.getByRole('button',{name:'Удалить личность'}).click();await dlg.getByRole('button',{name:'Продолжить',exact:true}).click();
      await dlg.getByText(/Пока нет личностей/).waitFor();assert.equal(profile,null);assert.equal(writes,4);
      await dlg.getByRole('button',{name:'Закрыть',exact:true}).click();await dlg.waitFor({state:'detached'});
      assert.deepEqual(errors,[]);
    }finally{await context.close();}
  }
  for(const [user,name,cap] of [[AUTHOR,'Fixture self',false],[READER,'Reader self',true]]){
    const {page,context}=await client(user,{width:393,height:852},cap);
    try{await openSettings(page,name);assert.equal(await page.getByRole('button',{name:'Мои личности',exact:true}).count(),0);}finally{await context.close();}
  }
});
