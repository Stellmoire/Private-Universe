import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {makeFixture,AUTHOR} from './fixtures.mjs';

const selectors=['.hardware-top','.hardware-stage','.hardware-lenses','.hardware-start',
  '.hardware-power-glyph','.hardware-toggle-label','.hardware-state','.hardware-info-trigger'];

async function geometry(page){
  return page.evaluate(selectors=>{
    const origin=document.querySelector('.hardware-panel').getBoundingClientRect();
    return Object.fromEntries(selectors.flatMap(selector=>{
      const element=document.querySelector(selector);
      if(!element)return [];
      const r=element.getBoundingClientRect();
      return [[selector,[r.x-origin.x,r.y-origin.y,r.width,r.height]]];
    }));
  },selectors);
}
async function unchanged(page,expected,description){
  const actual=await geometry(page);
  assert.deepEqual(Object.keys(actual),Object.keys(expected));
  for(const [selector,coords] of Object.entries(expected)){
    for(let i=0;i<4;i++)assert.ok(Math.abs(actual[selector][i]-coords[i])<=1,
      description+' '+selector+' coordinate '+i+': '+coords[i]+' -> '+actual[selector][i]);
  }
}
test('hardware controls retain geometry through permission, preview, lens and torch states', {timeout:90000},async t=>{
  const f=await makeFixture();
  let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const themes=['graphite','velvet','champagne','gunmetal','walnut'];
  for(const theme of themes)f.store.setBaseTheme(f.store.createPhone('Fixture layout '+theme),theme);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.addInitScript(()=>{
    const state=window.__layoutHardware={requests:0,stops:0,frame:false,mode:'supported',switchMode:'supported',release:null,torch:false,switches:0};
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia(constraints){
      state.requests++;
      return new Promise((resolve,reject)=>{state.release=()=>{
        state.release=null;
        if(state.mode==='denied')return reject(new DOMException('Denied','NotAllowedError'));
        let facing=constraints.video.facingMode.exact||constraints.video.facingMode.ideal;
        const track={readyState:'live',stop(){this.readyState='ended';state.stops++;state.torch=false;},addEventListener(){},removeEventListener(){},
          getCapabilities(){return {torch:state.mode!=='unsupported'};},
          getSettings(){return {torch:state.torch,facingMode:facing};},
          async applyConstraints(c){
            if(c.facingMode){
              state.switches++;
              if(state.switchMode==='unsupported')throw new DOMException('Unavailable','OverconstrainedError');
              if(state.switchMode==='ignored')return;
              if(state.switchMode==='delayed')await new Promise(r=>{state.releaseSwitch=r;});
              facing=c.facingMode.exact;return;
            }
            state.torch=c.advanced[0].torch;
          }};
        resolve({getTracks:()=>[track],getVideoTracks:()=>[track]});
      };});
    }}});
    Object.defineProperty(HTMLMediaElement.prototype,'srcObject',{configurable:true,get(){return this.__stream||null;},set(v){this.__stream=v;}});
    HTMLMediaElement.prototype.play=async()=>{};
    for(const [name,value] of [['readyState',2],['videoWidth',640],['videoHeight',480]])
      Object.defineProperty(HTMLVideoElement.prototype,name,{configurable:true,get(){return state.frame?value:0;}});
  });
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',
    body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},isVersionAtLeast(){return true},isFullscreen:true,safeAreaInset:{top:28},contentSafeAreaInset:{top:44},onEvent(name,fn){const events=(window.__hostEvents??={}),previous=events[name];events[name]=(...args)=>{previous?.(...args);fn(...args)}},disableVerticalSwipes(){window.__swipes=false},enableVerticalSwipes(){window.__swipes=true},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  await page.goto(f.origin);
  const panel=page.locator('.hardware-panel'),power=page.locator('.hardware-start');
  async function waitState(state){await page.waitForFunction(state=>document.querySelector('.hardware-panel')?.dataset.state===state,state);}
  async function request(){
    const before=await page.evaluate(()=>window.__layoutHardware.requests);
    await power.click();await waitState('pending');
    assert.equal(await power.isDisabled(),true);
    await power.evaluate(e=>{e.click();e.click();});
    assert.equal(await page.evaluate(()=>window.__layoutHardware.requests),before+1);
  }
  async function release(){await page.evaluate(()=>window.__layoutHardware.release());}
  async function mode(value){await page.evaluate(value=>{window.__layoutHardware.mode=value;window.__layoutHardware.frame=false;},value);}
  async function frame(){await page.waitForFunction(()=>document.querySelector('.hardware-panel')?.dataset.preview==='loading');await page.evaluate(()=>{window.__layoutHardware.frame=true;document.querySelector('.hardware-preview').dispatchEvent(new Event('loadeddata'));});}
  for(const viewport of [{width:393,height:852},{width:320,height:540}]){
    await page.setViewportSize(viewport);
    for(const theme of themes){
      const label=theme+' '+viewport.width;
      await page.getByRole('button',{name:new RegExp('Fixture layout '+theme)}).click();
      await page.getByRole('button',{name:'Камера',exact:true}).click();
      await mode('supported');
      const camera=await geometry(page);
      await request();await unchanged(page,camera,label+' camera pending');
      assert.equal(await page.evaluate(()=>window.__swipes),false);
      if(theme==='graphite'&&viewport.width===393){
        const nativeHeight=await page.evaluate(()=>innerHeight);
        await page.evaluate(h=>{Telegram.WebApp.viewportStableHeight=h;window.__hostEvents.viewportChanged({isStateStable:true});},nativeHeight);
        const settled=await geometry(page);
        await page.evaluate(h=>{Telegram.WebApp.viewportStableHeight=h-100;window.__hostEvents.viewportChanged({isStateStable:false});},nativeHeight);
        await unchanged(page,settled,'transient Telegram viewport event');
        await page.evaluate(h=>{Telegram.WebApp.viewportStableHeight=h-40;window.__hostEvents.viewportChanged({isStateStable:true});},nativeHeight);
        assert.equal(await page.locator('#root').evaluate(e=>e.style.getPropertyValue('--hardware-stable-height')),(nativeHeight-40)+'px');
        await page.evaluate(()=>{delete Telegram.WebApp.viewportStableHeight;window.__hostEvents.viewportChanged({isStateStable:true});});
        await unchanged(page,camera,'fallback to responsive viewport');
        const beforeStops=await page.evaluate(()=>window.__layoutHardware.stops);
        await page.evaluate(()=>window.__hostEvents.deactivated());
        await waitState('off');await release();
        await page.waitForFunction(n=>window.__layoutHardware.stops===n+1,beforeStops);
        assert.equal(await panel.getAttribute('data-state'),'off');
        await page.evaluate(()=>window.__hostEvents.activated());
        await request();await unchanged(page,camera,'late permission release and fresh explicit consent');
      }
      await release();await frame();await waitState('on');await unchanged(page,camera,label+' camera on');
      const beforeSwitch=await page.evaluate(()=>({requests:window.__layoutHardware.requests,stops:window.__layoutHardware.stops}));
      await page.getByRole('button',{name:'Фронтальная камера · зеркало',exact:true}).click();
      await waitState('on');await unchanged(page,camera,label+' mirror on');
      assert.equal(await panel.getAttribute('data-mirrored'),'true');
      assert.deepEqual(await page.evaluate(()=>({requests:window.__layoutHardware.requests,stops:window.__layoutHardware.stops})),beforeSwitch,'verified in-place lens switch');
      if(theme==='graphite'&&viewport.width===393){
        for(const mode of ['unsupported','ignored']){
          const before=await page.evaluate(()=>window.__layoutHardware.requests);
          await page.evaluate(m=>window.__layoutHardware.switchMode=m,mode);
          const next=(await panel.getAttribute('data-facing'))==='user'?'Задняя камера':'Фронтальная камера · зеркало';
          await page.getByRole('button',{name:next,exact:true}).click();await waitState('off');
          assert.equal(await page.evaluate(()=>window.__layoutHardware.requests),before,'fallback must not request permission on its own');
          await unchanged(page,camera,label+' explicit fallback');
          await request();await release();await waitState('on');
        }
        await page.evaluate(()=>window.__layoutHardware.switchMode='delayed');
        const next=(await panel.getAttribute('data-facing'))==='user'?'Задняя камера':'Фронтальная камера · зеркало';
        await page.getByRole('button',{name:next,exact:true}).click();await waitState('pending');
        await page.waitForFunction(()=>typeof window.__layoutHardware.releaseSwitch==='function');
        await page.evaluate(()=>window.__hostEvents.deactivated());await waitState('off');
        await page.evaluate(()=>window.__layoutHardware.releaseSwitch());
        await page.evaluate(()=>{window.__layoutHardware.switchMode='supported';window.__hostEvents.activated();});
        await request();await release();await waitState('on');
      }
      await power.click();await waitState('off');await unchanged(page,camera,label+' camera off');
      await panel.locator('.hardware-info-trigger').click();
      await page.locator('dialog.handset-picker[open] .hardware-privacy').waitFor();
      await unchanged(page,camera,label+' camera privacy modal');
      await page.evaluate(()=>window.__back());
      assert.equal(await page.locator('dialog.handset-picker[open]').count(),0);
      await mode('denied');await request();await unchanged(page,camera,label+' pending');
      await release();await waitState('error');await unchanged(page,camera,label+' denied');
      await unchanged(page,camera,label+' camera error collapsed');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await page.evaluate(()=>window.__back());
      await page.getByRole('button',{name:'Фонарик',exact:true}).click();
      await mode('supported');const torch=await geometry(page);
      await panel.locator('.hardware-info-trigger').click();
      await unchanged(page,torch,label+' torch privacy expansion');
      await page.locator('dialog.handset-picker[open]').getByRole('button',{name:'Закрыть',exact:true}).click();
      const dialPaint=()=>panel.locator('.hardware-dial').evaluate(d=>({
        face:getComputedStyle(d,'::before').backgroundImage,
        edge:getComputedStyle(d).borderColor,
        line:getComputedStyle(d).borderStyle,
        icon:getComputedStyle(d.querySelector('.hardware-power-glyph')).color,
        metal:getComputedStyle(document.body).getPropertyValue('--utility-metal').trim()
      }));
      const offPaint=await dialPaint();
      assert.ok(offPaint.metal,'every theme supplies utility palette');
      assert.ok((await panel.locator('.hardware-top').boundingBox()).y>=88,'torch header clears native chrome');
      await request();await unchanged(page,torch,label+' torch pending');
      if(theme==='walnut')assert.equal((await dialPaint()).line,'dashed');
      await release();await waitState('on');await unchanged(page,torch,label+' torch on');
      if(theme==='walnut'){
        const active=await dialPaint();
        assert.equal(active.icon,'rgb(33, 23, 15)');
        assert.notEqual(active.face,offPaint.face,'active face visibly changes');
        assert.notEqual(active.edge,offPaint.edge,'active border visibly changes');
        assert.equal(offPaint.icon,'rgb(230, 196, 140)');
        assert.equal(await panel.locator('.hardware-toggle-label').textContent(),'Выключить фонарик');
      }
      assert.equal(await page.evaluate(()=>window.__layoutHardware.torch),true);
      await power.click();await waitState('off');await unchanged(page,torch,label+' torch off');
      assert.equal(await page.evaluate(()=>window.__layoutHardware.torch),false);
      if(theme==='walnut')assert.deepEqual(await dialPaint(),offPaint,'off appearance is restored');
      if(theme==='graphite'&&viewport.width===393){
        await request();await release();await waitState('on');
        await page.evaluate(()=>window.__hostEvents.deactivated());
        await waitState('off');
        assert.equal(await page.evaluate(()=>window.__layoutHardware.torch),false);
        await page.evaluate(()=>window.__hostEvents.activated());
        await unchanged(page,torch,'torch stopped during deactivation');
      }
      await mode('unsupported');await request();await release();await waitState('error');
      await unchanged(page,torch,label+' unsupported torch');
      await page.evaluate(()=>window.__back());await page.evaluate(()=>window.__back());
      await page.locator('.phone-card').first().waitFor();
    }
  }
});
