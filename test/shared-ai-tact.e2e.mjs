import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR,READER} from './fixtures.mjs';

test('shared AI in Tact: scoped catalog, explicit quote consent, persisted history, no replay',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  f.store.personalFor(String(AUTHOR)).store.createPhone('Author self','self');
  f.store.personalFor(String(READER)).store.createPhone('Reader self','self');
  browser=await chromium.launch({headless:true});
  const canonical={kind:'canonical',phoneId:7,version:1,profileId:'fixture',definitionSha256:'a'.repeat(64),policyRevision:1,name:'Approved canon',mode:'free',priceVL:0};
  const personal={...canonical,kind:'personal',definitionSha256:'b'.repeat(64),name:'Approved personal'};
  for(const [user,name,viewport,locale] of [
    [AUTHOR,'Author self',{width:1280,height:800},'ru'],
    [READER,'Reader self',{width:360,height:720},'en']
  ]){
    const l=(ru,en)=>locale==='en'?en:ru;
    const context=await browser.newContext({viewport}),page=await adultFixturePage(context);
    const chats=new Map(),catalog=user===AUTHOR?[canonical,personal]:[personal];let next=0,quotes=0,sends=0,offer=null,quoteBody=null,mode='success';
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    for(const path of ['session','me'])await page.route('**/api/'+path,async r=>{
      const response=await r.fetch(),data=await response.json();return r.fulfill({response,json:{...data,sharedAISessions:true,sharedAITurns:true}});
    });
    const audience={profileId:'fixture',provider:'WaveSpeed',operation:'chat-completions',model:'fixture-model'};
    await page.route(/\/api\/personal\/ai\/shared(?:\/[^?]*)?$/,async r=>{
      const path=new URL(r.request().url()).pathname.split('/shared')[1],method=r.request().method(),d=method==='POST'?r.request().postDataJSON():null;
      if(path==='/catalog')return r.fulfill({json:{items:catalog}});
      if(path==='/sessions'&&method==='GET')return r.fulfill({json:{items:[...chats.values()].map(({turns,...s})=>({...s,turnCount:turns.length}))}});
      if(path==='/sessions'&&method==='POST'){
        const expected=Object.fromEntries(['kind','phoneId','version','profileId','definitionSha256','policyRevision'].map(k=>[k,personal[k]]));
        assert.deepEqual(d,expected);const session={sessionId:'fixture-'+ ++next,kind:d.kind,phoneId:d.phoneId,version:d.version,profileId:d.profileId,revision:0,turns:[],pending:null};
        chats.set(session.sessionId,session);return r.fulfill({status:201,json:{session}});
      }
      const [,id,op]=/^\/sessions\/([^/]+)(?:\/([^/]+))?$/.exec(path)??[];
      const s=chats.get(id);if(!s)return r.fulfill({status:404,json:{}});
      if(!op&&method==='GET')return r.fulfill({json:{session:s}});
      if(op==='quote'){
        quotes++;assert.equal(d.expectedRevision,s.revision);assert.equal(d.definitionSha256,personal.definitionSha256);
        assert.equal(Object.hasOwn(d,'providerConsent'),false);quoteBody=d;
        const now=Math.floor(Date.now()/1000);
        offer={currency:'VL',priceVL:0,mode:'free',offer:{issuedAt:now,expiresAt:now+120,signature:'c'.repeat(64)},consent:{version:'shared-ai-dialogue-context-v1',audience,evidenceSha256:'d'.repeat(64)}};
        return r.fulfill({json:offer});
      }
      if(op==='send'){
        sends++;assert.deepEqual(d,{...quoteBody,providerConsent:true,offer:offer.offer,consent:offer.consent});
        if(mode==='uncertain'){s.revision++;s.pending={requestId:d.requestId};return r.fulfill({status:202,json:{sessionId:id,requestId:d.requestId,status:'recovery_required'}});}
        s.revision+=2;s.turns.push({requestId:d.requestId,user:d.text,assistant:'Persisted neutral reply.'});
        return r.fulfill({json:{sessionId:id,requestId:d.requestId,status:'reconciled',dialogue:'completed',revision:s.revision,assistant:'DO NOT SHOW'}});
      }
      if(op==='delete'){assert.equal(d.expectedRevision,s.revision);chats.delete(id);return r.fulfill({json:{deleted:true}});}
      return r.fulfill({status:404,json:{}});
    });
    try{
      await page.goto(f.origin+'?space=personal');
      if(locale==='en'){
        await page.getByLabel('Меню аккаунта',{exact:true}).click();
        await page.getByRole('button',{name:'English',exact:true}).click();
        await page.getByRole('heading',{name:'My Space',exact:true}).waitFor();
      }
      await page.getByRole('button',{name:new RegExp(name)}).click();
      await page.getByRole('button',{name:l('Открыть телефон','Open phone'),exact:true}).click();
      await page.locator('[data-kind=messenger]').first().click();
      await page.getByRole('button',{name:l('Диалоги с ИИ','AI chats'),exact:true}).click();
      const dlg=page.getByRole('dialog',{name:l('Диалоги с ИИ','AI chats')});
      const picker=dlg.getByRole('combobox',{name:l('Персонаж','Character'),exact:true});
      await picker.waitFor();assert.equal(await picker.locator('option').count(),catalog.length);
      await picker.selectOption({label:'Approved personal · '+l('Личный','Personal')+' · v1'});
      await dlg.getByRole('button',{name:l('Новый диалог с ИИ','New AI chat'),exact:true}).click();
      const input=dlg.getByLabel(l('Сообщение для ИИ','Message for AI'),{exact:true}),review=dlg.getByRole('button',{name:l('Проверить стоимость','Review cost'),exact:true});
      const send=dlg.getByRole('button',{name:l('Отправить','Send'),exact:true}),agree=dlg.getByLabel(l('Согласие на передачу контекста','Consent to send context'),{exact:true});
      await input.fill('First draft');await review.click();
      await agree.waitFor();assert.equal(await send.isDisabled(),true);assert.equal(sends,0);assert.equal(quotes,1);
      await dlg.getByText(l('Стоимость: 0 VL','Cost: 0 VL'),{exact:true}).waitFor();
      await dlg.getByText(/WaveSpeed · fixture-model/).waitFor();
      await input.fill('Final message');assert.equal(await agree.count(),0);assert.equal(sends,0);
      await review.click();await agree.check();await send.click();
      await dlg.getByText('Persisted neutral reply.',{exact:true}).waitFor();assert.equal(sends,1);assert.equal(quotes,2);
      assert.equal(await dlg.getByText('DO NOT SHOW',{exact:true}).count(),0);
      assert.ok(await dlg.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      mode='uncertain';await input.fill('Second message');await review.click();await agree.check();await send.click();
      await dlg.getByText(l('Требуется сверка. Автоматического повтора не будет.','Reconciliation required. There will be no automatic retry.'),{exact:true}).waitFor();
      assert.equal(sends,2);assert.equal(await review.isDisabled(),true);
      await dlg.getByRole('button',{name:l('Обновить','Refresh'),exact:true}).click();
      await dlg.getByText(l('Запрос ожидает завершения или сверки. Новая отправка заблокирована.','A request is awaiting completion or reconciliation. New sends are blocked.'),{exact:true}).waitFor();
      assert.equal(sends,2);assert.equal(await review.isDisabled(),true);
      await dlg.getByRole('button',{name:l('Удалить диалог','Delete AI chat'),exact:true}).click();
      await dlg.getByRole('button',{name:l('Подтвердить','Confirm'),exact:true}).click();
      await dlg.getByText(l('Пока нет диалогов с ИИ.','No AI chats yet.'),{exact:true}).waitFor();
      await dlg.getByRole('button',{name:l('Закрыть','Close'),exact:true}).click();assert.equal(await dlg.count(),0);
    }finally{await context.close();}
  }
});
