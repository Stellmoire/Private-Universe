import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const url=new URL('../prototypes/historical-archive.html',import.meta.url).href;
test('Historical archive: isolated responsive folio and reader navigation',async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  for(const [width,height] of [[320,640],[390,844],[768,1024],[1440,900]]){
    const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
    try{
      const errors=[],network=[];
      page.on('pageerror',error=>errors.push(String(error)));
      await page.route(/https?:.*/,route=>{network.push(route.request().url());return route.abort()});
      await page.goto(url);
      const visible=selector=>page.locator(selector).isVisible();
      const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page fits viewport');
      const labelsFit=async()=>assert.deepEqual(await page.locator('.object-title').evaluateAll(nodes=>nodes.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent)),[]);
      const visibleFocus=async target=>assert.ok(await target.evaluate(e=>{const r=e.getBoundingClientRect();return e===document.activeElement&&r.bottom>0&&r.top<innerHeight}),'return focus is visible');
      assert.ok(await visible('#cover'));
      assert.ok(!(await visible('#desk')));
      await fit();
      await page.locator('#open').focus();
      await page.keyboard.press('Enter');
      assert.ok(await visible('#desk'));
      assert.equal(await page.locator('.object').count(),19);
      await labelsFit();
      await fit();
      for(const key of ["letters","album","gazette","music","calendar","mail","news","notes","files","tasks","security","reports","map","documents","diary","collection","contacts","dossier","settings"]){
        const target=page.locator('[data-section="'+key+'"]');
        await target.click();
        assert.ok(await visible('#reader'));
        assert.ok(!(await visible('#desk')));
        assert.equal(await page.locator('#entries button[aria-current="true"]').count(),1);
        await fit();
        const entries=page.locator('#entries button');
        for(let i=0;i<await entries.count();i++){
          await entries.nth(i).click();
          assert.equal(await entries.nth(i).getAttribute('aria-current'),'true');
          assert.ok((await page.locator('#record-body').textContent()).trim().length>0);
        }
        if(key==='album')assert.ok(await page.locator('.placeholder-photo').isVisible());
        if(key==='map')assert.ok(await page.locator('.sample-map').isVisible());
        await page.keyboard.press('Escape');
        assert.ok(await visible('#desk'));
        await visibleFocus(target);
      }
      await page.locator('#next-date').click();
      await page.locator('#next-date').click();
      assert.equal(await page.locator('#story-date').inputValue(),'1878-05-16');
      await page.locator('[data-section="letters"]').click();
      assert.equal(await page.locator('#entries button').count(),3);
      await page.keyboard.press('Escape');
      await page.locator('#prev-date').click();
      await page.locator('#prev-date').click();
      await page.locator('[data-section="letters"]').click();
      assert.equal(await page.locator('#entries button').count(),2);
      await page.keyboard.press('Escape');
      await page.locator('[data-section="tasks"]').click();
      await page.getByRole('button',{name:'Отметить выполненным'}).click();
      assert.equal(await page.getByRole('button',{name:'Выполнено',exact:true}).getAttribute('aria-pressed'),'true');
      assert.ok(await page.getByRole('button',{name:'Выполнено',exact:true}).evaluate(e=>e===document.activeElement));
      await page.keyboard.press('Escape');
      await page.locator('[data-section="gazette"]').click();
      await page.getByRole('button',{name:'Оставить отклик'}).click();
      const reaction=page.getByRole('button',{name:'Отклик оставлен'});
      assert.equal(await reaction.getAttribute('aria-pressed'),'true');
      assert.ok(await reaction.evaluate(e=>e===document.activeElement));
      await page.keyboard.press('Escape');
      await page.locator('[data-section="album"]').click();
      const flip=page.getByRole('button',{name:'Перевернуть карточку'});
      await flip.click();
      assert.equal(await flip.getAttribute('aria-pressed'),'true');
      assert.ok(!(await visible('.placeholder-photo')));
      await flip.click();
      assert.equal(await flip.getAttribute('aria-pressed'),'false');
      assert.ok(await visible('.placeholder-photo'));
      await page.keyboard.press('Escape');
      await page.locator('[data-section="settings"]').click();
      await page.getByRole('button',{name:'Светлый архив'}).click();
      assert.equal(await page.getByRole('button',{name:'Светлый архив'}).getAttribute('aria-pressed'),'true');
      await page.keyboard.press('Escape');
      await labelsFit();
      assert.equal(await page.locator('.object-title').first().evaluate(e=>getComputedStyle(e).color),'rgb(232, 223, 209)');
      await visibleFocus(page.locator('[data-section="settings"]'));
      await page.locator('[data-section="settings"]').click();
      await page.getByRole('button',{name:'Тёмный архив'}).click();
      assert.equal(await page.getByRole('button',{name:'Тёмный архив'}).getAttribute('aria-pressed'),'true');
      await page.keyboard.press('Escape');
      await page.locator('#close').click();
      assert.ok(await visible('#cover'));
      assert.equal(await page.locator('#open').evaluate(el=>el===document.activeElement),true);
      assert.deepEqual(network,[]);
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  }
});

test('Historical archive: original demo audio progresses and stops on navigation',async t=>{
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const faults=[],network=[];
  page.on('pageerror',e=>faults.push(e.message));
  await page.route(/https?:.*/,r=>{network.push(r.request().url());return r.abort()});
  await page.goto(url);
  await page.locator('#open').click();
  await page.locator('[data-section="music"]').click();
  await page.getByRole('button',{name:'Воспроизвести'}).click();
  await page.getByRole('button',{name:'Остановить'}).waitFor();
  await page.waitForFunction(()=>document.querySelector('progress').value>0);
  await page.getByRole('button',{name:'Остановить'}).click();
  assert.equal(await page.locator('progress').evaluate(e=>e.value),0);
  await page.getByRole('button',{name:'Воспроизвести'}).click();
  await page.getByRole('button',{name:'Остановить'}).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-section="music"]').click();
  await page.getByRole('button',{name:'Воспроизвести'}).waitFor();
  assert.equal(await page.locator('progress').evaluate(e=>e.value),0);
  assert.deepEqual(network,[]);
  assert.deepEqual(faults,[]);
});
