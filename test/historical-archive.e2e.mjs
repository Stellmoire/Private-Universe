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
      assert.ok(await visible('#cover'));
      assert.ok(!(await visible('#desk')));
      await fit();
      await page.locator('#open').focus();
      await page.keyboard.press('Enter');
      assert.ok(await visible('#desk'));
      assert.equal(await page.locator('.object').count(),19);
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
        assert.equal(await target.evaluate(el=>el===document.activeElement),true);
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
      await page.keyboard.press('Escape');
      await page.locator('#close').click();
      assert.ok(await visible('#cover'));
      assert.equal(await page.locator('#open').evaluate(el=>el===document.activeElement),true);
      assert.deepEqual(network,[]);
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  }
});
