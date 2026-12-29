import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,firefox,webkit} from 'playwright';
import {makeFixture,AUTHOR} from './fixtures.mjs';

const matrix=[
  {name:'narrow phone',width:320,height:568,touch:true},
  {name:'portrait phone',width:390,height:844,touch:true},
  {name:'landscape phone',width:844,height:390,touch:true},
  {name:'tablet',width:834,height:1194,touch:true},
  {name:'desktop popup',width:384,height:592,touch:false},
  {name:'desktop',width:1440,height:900,touch:false},
];
const engines={chromium,firefox,webkit};
for(const [engine,browserType] of Object.entries(engines)){
  test('Cross-device navigation, responsive geometry and input: '+engine,{timeout:120000},async t=>{
    const f=await makeFixture({https:engine==='webkit'});let browser;
    t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
    const id=f.store.createPhone('Fixture device'),album=f.store.createAlbum(id,'Fixture responsive album',false);
    const {inspectImage}=await import('../server/store.mjs');
    f.store.savePhoto(album,f.image,await inspectImage(f.image));
    f.store.savePhoto(album,f.image2,await inspectImage(f.image2));
    for(let i=0;i<5;i++)f.store.createPhone('Fixture extra '+i);
    for(let i=0;i<4;i++)f.store.createAlbum(id,'Fixture additional '+i,false);
    browser=await browserType.launch({headless:true});
    for(const device of matrix)await t.test(device.name,async()=>{
      const viewport={width:device.width,height:device.height};
      const context=await browser.newContext({ignoreHTTPSErrors:engine==='webkit',viewport,hasTouch:device.touch,deviceScaleFactor:1,reducedMotion:'reduce',...(engine!=='firefox'?{isMobile:device.touch}:{})});
      try{
        const page=await adultFixturePage(context);page.setDefaultTimeout(10000);
        const errors=[];page.on('pageerror',err=>errors.push(err.message));
        const platform=device.touch?(engine==='webkit'?'ios':'android'):'tdesktop';
        await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',
          body:`window.fullRequests=0;window.nativeBackVisible=false;window.Telegram={WebApp:{initData:${JSON.stringify(f.raw(AUTHOR))},platform:${JSON.stringify(platform)},isVersionAtLeast(){return true},isFullscreen:${device.touch},safeAreaInset:{top:${device.touch?20:0}},contentSafeAreaInset:{top:${device.touch?22:0}},ready(){},expand(){},requestFullscreen(){window.fullRequests++},BackButton:{show(){window.nativeBackVisible=true},hide(){window.nativeBackVisible=false},onClick(fn){window.hostBack=fn}}}};`}));
        await page.addInitScript(()=>Object.defineProperty(navigator,'mediaDevices',{value:undefined,configurable:true}));
        const back=async()=>{
          if(device.touch)await page.evaluate(()=>window.hostBack());
          else await page.locator('#back').click();
        };
        const fit=async(label)=>{
          const sizes=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth,root:document.querySelector('#root').scrollWidth,rootWidth:document.querySelector('#root').clientWidth}));
          assert.ok(sizes.document<=sizes.viewport+2&&sizes.body<=sizes.viewport+2&&sizes.root<=sizes.rootWidth+2,label+' '+JSON.stringify(sizes));
        };
        const target=async(selector,min=44)=>{
          const node=page.locator(selector).first();
          await node.scrollIntoViewIfNeeded();
          const box=await node.boundingBox();
          assert.ok(box&&box.width>=min-1&&box.height>=min-1&&box.x>=-1&&box.x+box.width<=device.width+1,selector+' '+JSON.stringify(box));
        };
        await page.goto(f.origin);await page.locator('.phone-card').first().waitFor();
        const cookie=(await context.cookies()).find(c=>c.name==='__Host-pu');assert.ok(cookie?.secure&&cookie.httpOnly&&cookie.sameSite==='Strict','secure session retained');
        await fit('entry');await target('.phone-dossier-action',44);
        assert.equal(await page.locator('.archive-heading').textContent(),'Персонажи');
        assert.equal(await page.locator('#header>span:first-of-type').textContent(),'VELOUR');
        const chrome=await page.locator('.workspace-segments button[aria-current=page]').evaluate(e=>{
          const active=getComputedStyle(e),line=getComputedStyle(e,'::after');
          return [active.backgroundColor,line.content,line.backgroundColor];
        });
        assert.deepEqual(chrome,['rgba(0, 0, 0, 0)','""','rgb(176, 203, 227)']);

        const columns=await page.locator('.phone-picker').first().evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length);
        assert.ok(device.width>=768?columns>=3:columns===2,'responsive card columns: '+columns);
        await page.locator('.phone-card[data-phone-id="'+id+'"]').click();await page.locator('.lock-screen').waitFor();
        await fit('lock');await target(device.touch?'.lock-accessible-unlock':'.lock-unlock');
        assert.equal(await page.locator('.handset-context-left').isVisible(),device.name==='desktop');
        if(device.name==='desktop'){
          await page.locator('.handset-context-left').getByRole('button',{name:'Анкета персонажа',exact:true}).click();
          await page.locator('.dossier-hero').waitFor();
          await back();await page.locator('.phone-card[data-phone-id="'+id+'"]').click();await page.locator('.lock-screen').waitFor();
          await page.locator('.handset-context-left').getByRole('button',{name:'Все персонажи',exact:true}).click();
          await page.locator('.phone-card[data-phone-id="'+id+'"]').click();await page.locator('.lock-screen').waitFor();
        }

        if(device.touch||device.name==='desktop popup'){
          assert.notEqual(await page.locator('.lock-screen').evaluate(e=>getComputedStyle(e).borderRadius),'28px','no wide desktop frame in native touch or popup');
        }

        assert.equal(await page.locator('.lock-unlock .home-indicator').isVisible(),false,'no duplicate home indicator');
        assert.equal(await page.locator('.lock-unlock .desktop-control-label').isVisible(),!device.touch,'mobile must not duplicate swipe with visible text');
        if(device.name==='desktop popup'){
          const box=await page.locator('.lock-screen').boundingBox();
          assert.ok(Math.abs(box.width-device.width)<2,'compact handset fills host width');
          const frame=await page.locator('#archive-viewport').boundingBox();
          assert.ok(Math.abs(frame.width-box.width)<1&&Math.abs(frame.x)<1&&Math.abs(frame.y)<1&&Math.abs(frame.height-device.height)<2);
        }
        if(!device.touch){
          assert.equal(await page.evaluate(()=>window.fullRequests),0,'desktop must not force native fullscreen');
          assert.equal(await page.evaluate(()=>window.nativeBackVisible),false);
          assert.equal(await page.locator('#back').isVisible(),true);
          assert.equal(await page.locator('.lock-unlock .desktop-control-label').isVisible(),true);
        }
        // No camera support is an explicit, recoverable state (not a fake permission).
        await page.getByRole('button',{name:'Камера',exact:true}).click();
        await page.locator('.hardware-start').click();
        await page.locator('.hardware-panel[data-state=error]').waitFor();await fit('camera without device');await target('.hardware-start');
        await back();await page.locator('.lock-screen').waitFor();
        if(device.touch){
          // Verify actual gesture handler independently of the accessible lock glyph.
          await page.locator('.lock-screen').evaluate(e=>{
            const start=new Event('touchstart',{bubbles:true});Object.defineProperty(start,'touches',{value:[{clientY:180}]});e.dispatchEvent(start);
            const end=new Event('touchend',{bubbles:true});Object.defineProperty(end,'changedTouches',{value:[{clientY:100}]});e.dispatchEvent(end);
          });
          await page.locator('.launcher').waitFor();
          await back();await page.locator('.lock-screen').waitFor();
          await page.getByRole('button',{name:'Открыть телефон',exact:true}).tap();
        }else{
          await page.getByRole('button',{name:'Открыть телефон',exact:true}).focus();
          await page.keyboard.press('Tab');
          await page.getByRole('button',{name:'Открыть телефон',exact:true}).focus();
          await page.keyboard.press('Enter');
        }
        await page.locator('.launcher').waitFor();await fit('launcher');
        if(device.name==='desktop'){
          await page.locator('.handset-context-right').getByRole('button',{name:'Настроить рабочий стол',exact:true}).click();
          await page.locator('.home-edit-row').first().waitFor();
          await back();await page.locator('.launcher').waitFor();
          await page.locator('.handset-context-right').getByRole('button',{name:'Экран блокировки',exact:true}).click();
          await page.locator('.lock-screen').waitFor();
          await page.locator('.handset-context-right').getByRole('button',{name:'Разблокировать',exact:true}).click();
          await page.locator('.launcher').waitFor();
        }

        if(device.touch)assert.equal(await page.locator('.launcher-grip').isVisible(),false,'no simulated mobile home indicator');
        if(device.width>=768){const box=await page.locator('.launcher').boundingBox();assert.ok(box.width<=521,'handset is not stretched');}
        await page.locator('.app-library-handle').click();await page.locator('.library-grid').first().waitFor();await fit('library');
        await page.locator('[data-kind=calendar]').first().click();await page.locator('.chronicle-calendar-grid').waitFor();await fit('calendar');await target('.chronicle-day');
        if(device.name==='portrait phone'){
          const selected=await page.locator('.chronicle-day[aria-pressed=true]').getAttribute('aria-label');
          await page.setViewportSize({width:device.height,height:device.width});await fit('calendar after rotation');
          assert.equal(await page.locator('.chronicle-day[aria-pressed=true]').getAttribute('aria-label'),selected);
          await page.setViewportSize(viewport);await fit('calendar after rotating back');
        }
        if(!device.touch)await page.keyboard.press('Escape');else await back();
        await page.locator('.launcher').waitFor();
        await page.locator('[data-kind=gallery]').first().click();await page.getByRole('button',{name:/Fixture responsive album/}).waitFor();await fit('albums');
        await page.getByRole('button',{name:/Fixture responsive album/}).click();await page.locator('.tile').first().waitFor();await fit('photos');
        await page.locator('.tile').first().click();await page.locator('#viewer[open]').waitFor();
        if(device.touch){assert.equal(await page.locator('#closeViewer').isVisible(),false);assert.equal(await page.evaluate(()=>window.nativeBackVisible),true);}else await target('#closeViewer');
        await target('#next');
        if(!device.touch){
          const first=await page.locator('#position').textContent();
          await page.keyboard.press('ArrowRight');
          await page.waitForFunction(old=>document.querySelector('#position').textContent!==old,first);
          await page.keyboard.press('Escape');await page.locator('#viewer').waitFor({state:'hidden'});
        }else{
          await page.getByLabel('Действия с фото',{exact:true}).click();
          await back();assert.equal(await page.locator('#viewerOptions').evaluate(e=>e.open),false);
          assert.equal(await page.locator('#viewer').isVisible(),true);
          await back();await page.locator('#viewer').waitFor({state:'hidden'});
        }
        await page.locator('.tile').first().waitFor();
        await back();await page.locator('.album-card').first().waitFor();await back();await page.locator('.launcher').waitFor();
        await page.locator('.app-library-handle').click();
        await page.locator('[data-kind=settings]').first().click();await page.getByRole('heading',{name:'Настройки',exact:true}).waitFor();
        await fit('settings');await page.getByRole('button',{name:'Редактировать рабочий стол',exact:true}).click();
        await fit('editor');await target('.home-edit-row button');
        if(platform==='android'){
          assert.equal(await page.locator('body').evaluate(e=>e.classList.contains('android-nav-fallback')),true);
          assert.ok(await page.locator('#root').evaluate(e=>parseFloat(getComputedStyle(e).paddingBottom)>=64),'scrolling editor reserves Android fallback plus breathing room');
          const done=page.getByRole('button',{name:'Готово',exact:true});
          await done.scrollIntoViewIfNeeded();
          await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
          const box=await done.boundingBox();
          assert.ok(box.y+box.height<=device.height-48+1,'editor action stays above native navigation');
        }
        await back();await page.getByRole('heading',{name:'Настройки',exact:true}).waitFor();
        assert.deepEqual(errors,[]);
      }finally{await context.close();}
    });
  });
}

test('Cross-device desktop handset all implemented apps: chromium',{timeout:120000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture handset'),other=f.store.createPhone('Fixture contact');
  f.store.setBaseTheme(id,'walnut');
  const chat=f.store.createConversation([id,other],'direct',null,false).id;
  for(let i=0;i<16;i++)f.store.addMessage(id,chat,i%2?id:other,'Neutral fixture '+i,'2026-01-01T10:00');
  browser=await chromium.launch();
  for(const viewport of [{width:1440,height:900},{width:384,height:592}]){
    const context=await browser.newContext({viewport,reducedMotion:'reduce'});
    try{
      const page=await adultFixturePage(context);page.setDefaultTimeout(10000);
      const errors=[];page.on('pageerror',err=>errors.push(err.message));
      await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',
        body:`window.Telegram={WebApp:{initData:${JSON.stringify(f.raw(AUTHOR))},platform:'tdesktop',isVersionAtLeast(){return true},ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};`}));
      await page.goto(f.origin);await page.locator('.phone-card[data-phone-id="'+id+'"]').click();
      await page.locator('.lock-screen').waitFor();
      const frame=await page.locator('#archive-viewport').boundingBox();
      const near=(a,b)=>Math.abs(a-b)<2;
      const check=async route=>{
        await page.waitForFunction(r=>document.body.dataset.screen===r,route);
        const g=await page.evaluate(()=>{
          const f=document.querySelector('#archive-viewport'),r=document.querySelector('#root'),h=document.querySelector('#header');
          return {frame:f.getBoundingClientRect().toJSON(),root:r.getBoundingClientRect().toJSON(),header:h.getBoundingClientRect().toJSON(),
            x:r.scrollWidth,w:r.clientWidth,outer:document.documentElement.scrollWidth,window:innerWidth,scrollY:window.scrollY,overflow:getComputedStyle(r).overflowY,
            labels:[...h.querySelectorAll(':scope>span')].map(e=>getComputedStyle(e).display),active:document.body.classList.contains('desktop-handset-active')};
        });
        assert.ok(g.active&&g.labels.every(x=>x==='none'),route+' external labels');
        for(const k of ['x','y','width','height'])assert.ok(near(frame[k],g.frame[k]),route+' same frame '+k+' '+JSON.stringify(g));
        assert.ok(g.root.left>=g.frame.left-1&&g.root.right<=g.frame.right+1&&g.root.top>=g.frame.top-1&&g.root.bottom<=g.frame.bottom+1,route+' inside frame');
        assert.ok(g.x<=g.w+2&&g.outer<=g.window+2&&g.scrollY===0,route+' no horizontal/page overflow '+JSON.stringify(g));
        const bar=await page.locator('.system-navigation').boundingBox();
        assert.ok(near(bar.x,frame.x)&&near(bar.width,frame.width)&&near(bar.y+bar.height,frame.y+frame.height)&&bar.height>=44,route+' bottom navigation');
        assert.ok(near(g.root.top,frame.y)&&near(g.root.bottom,bar.y),route+' usable content between screen top and nav');
        assert.equal(await page.locator('#header').isVisible(),false);
        if(!['lock','phone'].includes(route)){
          assert.equal(g.overflow,'auto',route+' internal scrollport');
          assert.equal(await page.locator('#header').isVisible(),false,route+' no upper service strip');
          const scroll=await page.locator('#root').evaluate(e=>{
            e.scrollTop=e.scrollHeight;const value={top:e.scrollTop,max:e.scrollHeight-e.clientHeight,outer:window.scrollY};e.scrollTop=0;return value;
          });
          assert.ok(scroll.outer===0&&Math.abs(scroll.top-scroll.max)<2,route+' reach bottom within handset');
        }
      };
      const back=async()=>{await page.locator('#back').click();};
      await check('lock');
      await page.getByRole('button',{name:'Недавние приложения',exact:true}).click();
      await page.getByRole('dialog',{name:'Недавние приложения'}).waitFor();
      assert.equal(await page.locator('.system-recent-item').count(),0);
      await page.getByRole('button',{name:'Закрыть недавние приложения'}).click();
      await page.getByRole('button',{name:'Домой',exact:true}).click();
      await page.locator('.launcher').waitFor();await check('phone');
      const open=async key=>{
        await page.locator('.app-library-handle').click();await page.locator('.library-grid').first().waitFor();await check('app-library');
        await page.locator('.library-grid [data-kind='+key+']').click();
      };
      for(const key of ['mail','news','tasks','files','documents','collection','diary','reports','routes','security']){
        await open(key);
        await page.locator('.text-app-list .velour-empty').or(page.locator('.text-app-record').first()).waitFor();
        await check('text-app');
        await back();await page.locator('.launcher').waitFor();await check('phone');
      }
      await open('notes');await page.locator('.chronicle-content').waitFor();await check('chronicle');
      await page.getByRole('button',{name:'Личные заметки',exact:true}).click();await page.locator('.text-app-list').waitFor();await check('text-app');
      await back();await page.locator('.chronicle-content').waitFor();await back();await page.locator('.launcher').waitFor();
      await open('calendar');await page.locator('.calendar-surface').waitFor();await check('calendar');
      const calendar=await page.locator('.calendar-surface').boundingBox(),timeline=await page.locator('.chronicle-content').boundingBox();
      assert.ok(timeline.y>=calendar.y+calendar.height-1,'calendar timeline stacks within handset');
      await back();await page.locator('.launcher').waitFor();
      await open('social');await page.locator('.still-nav').waitFor();await check('still');
      await back();await page.locator('.launcher').waitFor();
      await open('messenger');await page.locator('.chat-list').waitFor();await check('messenger');
      await page.getByRole('button',{name:'Контакты',exact:true}).click();
      await page.getByRole('button',{name:'Записная книжка',exact:true}).click();await page.locator('.text-app-list').waitFor();await check('text-app');
      await back();await page.locator('.chat-list').waitFor();
      await page.getByRole('button',{name:'Fixture contact',exact:true}).click();await page.locator('.chat-compose').waitFor();await check('chat');
      const composer=await page.locator('.chat-compose').boundingBox();assert.ok(composer.y>=frame.y&&composer.y+composer.height<=frame.y+frame.height+1,'composer remains in frame');
      await back();await page.locator('.chat-list').waitFor();await back();await page.locator('.launcher').waitFor();
      await open('settings');await page.locator('.settings-theme-grid').first().waitFor();await check('settings');
      await page.getByRole('button',{name:'Домой',exact:true}).click();await page.locator('.launcher').waitFor();
      await page.getByRole('button',{name:'Недавние приложения',exact:true}).click();
      await page.getByRole('dialog',{name:'Недавние приложения'}).waitFor();
      assert.equal(await page.locator('.system-recent-item').first().innerText(),'Настройки\n›');
      assert.ok(await page.locator('.system-recent-item').count()<=8);
      await page.locator('.system-recent-item').filter({hasText:'Настройки'}).click();
      await page.locator('.settings-theme-grid').first().waitFor();await check('settings');
      await page.getByRole('button',{name:'Редактировать рабочий стол',exact:true}).click();await page.locator('.home-edit-row').first().waitFor();await check('home-editor');
      await back();await page.locator('.settings-theme-grid').first().waitFor();await back();await page.locator('.launcher').waitFor();
      await back();await page.locator('.lock-screen').waitFor();
      await page.getByRole('button',{name:'Недавние приложения',exact:true}).click();
      assert.equal(await page.locator('.system-recent-item').count(),0,'locked phone cannot reopen apps');
      await page.getByRole('dialog',{name:'Недавние приложения'}).getByRole('button',{name:'Все персонажи',exact:true}).click();
      await page.locator('.phone-picker').waitFor();
      assert.equal(await page.locator('.system-navigation').count(),0);
      await page.locator('.phone-card[data-phone-id="'+id+'"]').click();await page.locator('.lock-screen').waitFor();
      await page.getByRole('button',{name:'Домой',exact:true}).click();await page.locator('.launcher').waitFor();
      await page.getByRole('button',{name:'Недавние приложения',exact:true}).click();
      assert.equal(await page.locator('.system-recent-item').count(),0,'no recents after leaving handset');
      await page.getByRole('dialog',{name:'Недавние приложения'}).getByRole('button',{name:'Все персонажи',exact:true}).click();await page.locator('.phone-picker').waitFor();
      assert.equal(await page.locator('body').evaluate(e=>e.classList.contains('desktop-handset-active')),false);
      await page.locator('.phone-dossier-action').first().click();await page.locator('.dossier-hero').waitFor();
      assert.equal(await page.locator('body').evaluate(e=>e.classList.contains('desktop-handset-active')),false);
      assert.deepEqual(errors,[]);
    }finally{await context.close();}
  }
});
