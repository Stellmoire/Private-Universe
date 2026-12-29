import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR} from './fixtures.mjs';

test('Tact identity: explicit field consent, stale revisions, revoke and anonymous choice',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const own=f.store.personalFor(String(AUTHOR)).store;
  own.createPhone('Fixture self','self');const target=own.createPhone('Fixture character','character');own.createPhone('Other fixture','character');
  browser=await chromium.launch({headless:true});
  for(const viewport of [{width:360,height:720},{width:1280,height:800}]){
    for(const locale of ['ru','en']){
    const context=await browser.newContext({viewport}),page=await adultFixturePage(context);
    let session=null,grant=null,profile={personaId:'fixture-persona',revision:1,definition:{mode:'self',displayName:'Synthetic alias',interests:'Music',description:'Unshared fixture'}},
      relationship={personaId:'fixture-persona',phoneId:target,version:1,revision:1,definition:{relationship:'Acquaintances',sharedHistory:'Private event'}},writes=[],sends=[],count=0;
    const pilot={phoneId:target,version:1,available:true,provider:'WaveSpeed'};
    const memory={consent:false,revision:0,records:[]},errors=[];page.on('pageerror',()=>errors.push('client error'));
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    for(const path of ['session','me'])await page.route('**/api/'+path,async r=>{
      const response=await r.fetch(),data=await response.json();return r.fulfill({response,json:{...data,privateAI:true,interlocutors:true}});
    });
    await page.route(/\/api\/personal\/ai\/sessions(?:\/[^?]*)?$/,r=>{
      const path=new URL(r.request().url()).pathname.split('/sessions')[1],method=r.request().method(),d=method==='POST'?r.request().postDataJSON():null;
      if(!path&&method==='GET')return r.fulfill({json:{items:session?[{sessionId:session.sessionId,phoneId:target,version:1,revision:session.revision,pending:false,turnCount:session.turns.length}]:[],pilot}});
      if(!path&&method==='POST'){assert.deepEqual(d,{phoneId:target});grant=null;session={sessionId:'fixture-session-'+(++count),phoneId:target,version:1,revision:0,pending:null,turns:[]};return r.fulfill({status:201,json:{session}});}
      if(path==='/'+session?.sessionId&&method==='GET')return r.fulfill({json:{session,pilot}});
      if(path.endsWith('/memory'))return r.fulfill({json:{memory}});
      if(path.endsWith('/send')){
        assert.equal(d.consent,true);assert.equal(d.expectedRevision,session.revision);assert.equal(d.expectedInterlocutorRevision,grant?.revision??0);
        assert.deepEqual(Object.keys(d).sort(),['consent','expectedInterlocutorRevision','expectedRevision','requestId','text']);
        sends.push(d);session={...session,revision:session.revision+2,turns:[...session.turns,{requestId:d.requestId,user:d.text,assistant:'Fixture reply '+sends.length}]};
        return r.fulfill({json:{session,turn:session.turns.at(-1),replayed:false}});
      }
      return r.fulfill({status:404,json:{}});
    });
    await page.route(/\/api\/personal\/interlocutors(?:\/[^?]*)?$/,r=>{
      const path=new URL(r.request().url()).pathname.split('/interlocutors')[1],method=r.request().method();
      if(!path&&method==='GET')return r.fulfill({json:{items:[profile]}});
      if(path==='/fixture-persona'&&method==='GET')return r.fulfill({json:{profile}});
      if(path==='/fixture-persona/relationships/'+target+'/1'&&method==='GET')return r.fulfill({json:{relationship}});
      if(path==='/sessions/'+session?.sessionId+'/grant'){
        if(method==='GET')return r.fulfill({json:{grant:grant&&{...grant,status:grant.enabled?(grant.profileRevision!==profile.revision||grant.relationshipFields.length&&grant.relationshipRevision!==relationship.revision?'stale':'current'):'revoked'}}});
        const d=r.request().postDataJSON();writes.push(d);assert.equal(d.expectedRevision,grant?.revision??0);
        if(d.enabled){
          assert.equal(d.expectedProfileRevision,profile.revision);assert.equal(d.expectedRelationshipRevision,d.relationshipFields.length?relationship.revision:0);
          grant={sessionId:session.sessionId,personaId:profile.personaId,phoneId:target,version:1,revision:d.expectedRevision+1,enabled:true,
            profileRevision:d.expectedProfileRevision,relationshipRevision:d.expectedRelationshipRevision,profileFields:d.profileFields,relationshipFields:d.relationshipFields,status:'current'};
        }else grant={...grant,revision:grant.revision+1,enabled:false,profileRevision:0,relationshipRevision:0,profileFields:[],relationshipFields:[],status:'revoked'};
        return r.fulfill({json:{grant}});
      }
      return r.fulfill({status:404,json:{}});
    });
    try{
      await page.goto(f.origin+'?space=personal');
      if(locale==='en'){
        await page.getByLabel('Меню аккаунта',{exact:true}).click();
        await page.getByRole('button',{name:'English',exact:true}).click();
        await page.getByRole('heading',{name:'My Space',exact:true}).waitFor();
      }
      await page.getByRole('button',{name:/Fixture self/}).click();
      await page.getByRole('button',{name:(locale==='en'?"Open phone":'Открыть телефон'),exact:true}).click();await page.locator('[data-kind=messenger]').first().click();
      await page.getByRole('button',{name:(locale==='en'?"Private AI chats":'Личные диалоги с ИИ')}).click();const dlg=page.getByRole('dialog',{name:(locale==='en'?"AI chats":'Диалоги с ИИ')});
      await dlg.getByLabel((locale==='en'?"Character":'Персонаж'),{exact:true}).selectOption(String(target));assert.equal(await dlg.getByLabel((locale==='en'?"Character":'Персонаж'),{exact:true}).locator('option').count(),1);await dlg.getByRole('button',{name:(locale==='en'?"New AI chat":'Новый диалог с ИИ')}).click();
      const send=dlg.getByRole('button',{name:(locale==='en'?"Send":'Отправить'),exact:true}),input=dlg.getByLabel((locale==='en'?"Message for AI":'Сообщение для ИИ'),{exact:true}),consent=dlg.getByLabel((locale==='en'?/I allow this message/:/Разрешаю отправить эту реплику/));
      await dlg.getByText((locale==='en'?/I allow this message.*WaveSpeed/:/Разрешаю отправить эту реплику.*WaveSpeed/)).waitFor();
      await input.fill('Hello');await consent.check();assert.equal(await send.isDisabled(),true);
      await dlg.getByLabel((locale==='en'?"Your identity":'Ваша личность'),{exact:true}).selectOption(profile.personaId);await dlg.getByRole('button',{name:(locale==='en'?"Review information":'Просмотреть сведения')}).click();
      const alias=dlg.getByLabel((locale==='en'?"Allow: Name or alias":'Разрешить: Имя или псевдоним'),{exact:true}),rel=dlg.getByLabel((locale==='en'?"Allow: Relationship type":'Разрешить: Характер отношений'),{exact:true});
      await alias.waitFor();assert.equal(await alias.isChecked(),false);assert.equal(await rel.isChecked(),false);
      await dlg.getByRole('button',{name:(locale==='en'?"Allow selected information":'Разрешить выбранные сведения')}).click();await dlg.getByText((locale==='en'?"Select at least one field or cancel.":'Выберите хотя бы одно поле или отмените настройку.')).waitFor();
      assert.equal(writes.length,0);await alias.check();await rel.check();await dlg.getByRole('button',{name:(locale==='en'?"Allow selected information":'Разрешить выбранные сведения')}).click();
      await dlg.getByText((locale==='en'?"Permission is active.":'Разрешение действует.'),{exact:true}).waitFor();assert.equal(writes.length,1);
      assert.deepEqual(writes[0].profileFields,['displayName']);assert.deepEqual(writes[0].relationshipFields,['relationship']);
      assert.equal(await dlg.getByText('Unshared fixture',{exact:true}).count(),0);
      await dlg.getByText((locale==='en'?"Information available to the character":'Доступные персонажу сведения'),{exact:true}).click();await dlg.getByText('Acquaintances',{exact:true}).waitFor();
      await input.fill('Hello');assert.equal(await send.isDisabled(),true);await consent.check();await send.click();
      await dlg.getByText('Fixture reply 1',{exact:true}).waitFor();assert.equal(sends.length,1);assert.equal(sends[0].expectedInterlocutorRevision,1);
      profile={...profile,revision:2,definition:{...profile.definition,displayName:'Updated alias'}};
      await dlg.getByRole('button',{name:(locale==='en'?"Refresh":'Обновить'),exact:true}).click();await dlg.getByText((locale==='en'?/Profile or relationship changed/:/Анкета или отношения изменились/)).waitFor();
      await input.fill('Next');await consent.check();assert.equal(await send.isDisabled(),true);
      await dlg.getByRole('button',{name:(locale==='en'?"Review permission":'Пересмотреть разрешение')}).click();
      await alias.waitFor();assert.equal(await alias.isChecked(),false);await alias.check();
      await dlg.getByRole('button',{name:(locale==='en'?"Allow selected information":'Разрешить выбранные сведения')}).click();await dlg.getByText((locale==='en'?"Permission is active.":'Разрешение действует.'),{exact:true}).waitFor();
      assert.equal(writes[1].expectedProfileRevision,2);assert.equal(writes[1].expectedRelationshipRevision,0);
      await dlg.getByRole('button',{name:(locale==='en'?"Revoke profile access":'Отозвать доступ к анкете')}).click();await dlg.getByRole('button',{name:(locale==='en'?"Confirm":'Подтвердить'),exact:true}).click();
      await dlg.getByText((locale==='en'?/Permission revoked/:/Разрешение отозвано/)).waitFor();assert.equal(writes[2].enabled,false);
      await input.fill('Without profile');await consent.check();await send.click();await dlg.getByText('Fixture reply 2',{exact:true}).waitFor();
      assert.equal(sends[1].expectedInterlocutorRevision,3);
      await dlg.getByRole('button',{name:(locale==='en'?"Back to list":'К списку'),exact:true}).click();await dlg.getByRole('button',{name:(locale==='en'?"New AI chat":'Новый диалог с ИИ')}).click();
      await dlg.getByRole('button',{name:(locale==='en'?"Continue without profile":'Продолжить без анкеты')}).click();await input.fill('Anonymous');await consent.check();await send.click();
      await dlg.getByText('Fixture reply 3',{exact:true}).waitFor();assert.equal(sends[2].expectedInterlocutorRevision,0);
      assert.equal(writes.length,3);assert.ok(await dlg.evaluate(n=>n.scrollWidth<=n.clientWidth+1));assert.deepEqual(errors,[]);
    }finally{await context.close();}
    }
  }
});
