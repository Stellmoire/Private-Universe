import {chooseHandset,enterHandsetDate} from './handset-picker-fixture.mjs';
import {adultFixturePage} from './adult-notice-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeFixture,AUTHOR,READER,READER2,OUTSIDER} from './fixtures.mjs';

test('Галерея video: synthetic MP4 uploads and opens in native controls', {timeout:90000}, async t=>{
  const dir=mkdtempSync(join(tmpdir(),'pu-browser-video-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'fixture.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=gray:s=64x96:r=10','-t','1','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart','-threads','1',file],{timeout:15000});
  const f=await makeFixture();t.after(()=>f.close());
  const id=f.store.createPhone('Fixture video');f.store.createAlbum(id,'Fixture media',false);
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:/Fixture video/}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=gallery]').first().click();
  await page.getByRole('button',{name:/Fixture media/}).click();
  await page.getByText('Добавить фотографии',{exact:true}).click();
  await page.locator('input[type=file]').setInputFiles({name:'fixture.mp4',mimeType:'video/mp4',buffer:readFileSync(file)});
  await page.getByRole('button',{name:'Загрузить',exact:true}).click();
  await page.locator('.tile .video-mark').waitFor();
  await page.locator('.tile').first().click();
  await page.locator('#video').waitFor({state:'visible'});
  assert.equal(await page.locator('#photo').isVisible(),false);
  assert.equal(await page.locator('#video').evaluate(v=>v.controls&&v.playsInline),true);
  assert.equal(await page.locator('#zoomIn').isDisabled(),true);
  await page.waitForFunction(()=>document.querySelector('#video').readyState>=1);
  await page.locator('#video').evaluate(v=>{v.muted=true;return v.play();});
  await page.waitForFunction(()=>document.querySelector('#video').currentTime>0);
  await page.getByLabel('Действия с фото',{exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Установить аватар',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'На домашний экран',exact:true}).count(),0);
  await page.locator('#closeViewer').click();
  assert.equal(await page.locator('#video').getAttribute('src'),null);
  await page.locator('#back').click();
  await page.getByRole('button',{name:'Видео',exact:true}).click();
  await page.locator('.tile .video-mark').waitFor();
  await page.close();
});

test('Phones: independent character dossier action, author editor and reader visibility', {timeout:90000}, async t=>{
  const f=await makeFixture();
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const one=f.store.createPhone('Fixture Dossier'),two=f.store.createPhone('Fixture Other');
  async function client(user){
    const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    const page=await adultFixturePage(context);
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();return page;
  }
  const page=await client(AUTHOR);
  const info=p=>p.locator('.phone-card-shell').filter({hasText:'Fixture Dossier'}).getByRole('button',{name:'Анкета персонажа'});
  assert.equal(await page.locator('.phone-card-shell').count(),2);
  assert.equal(await page.locator('.phone-card button').count(),0);
  await info(page).click();
  await page.getByRole('heading',{name:'Fixture Dossier',exact:true}).waitFor();
  assert.equal(await page.locator('.lock-screen').count(),0);
  await page.getByRole('button',{name:'Редактировать анкету'}).click();
  await page.getByRole('textbox',{name:'Возраст',exact:true}).fill('23');
  await page.getByRole('textbox',{name:'Вес',exact:true}).fill('80 кг (фанатское предположение)');
  await page.getByRole('textbox',{name:'Тип личности',exact:true}).fill('INTJ');
  await page.locator('.dossier-psychology-editor summary').filter({hasText:'Пояснение: Тип личности'}).click();
  await page.getByRole('textbox',{name:'Обоснование: Тип личности',exact:true}).fill('Fixture reasoning.[^1]');
  await chooseHandset(page,'Достоверность: Тип личности','interpretation');
  await page.getByRole('textbox',{name:'Эннеаграмма',exact:true}).fill('Fixture E (фанатская интерпретация)');
  await page.getByRole('textbox',{name:'Темперамент',exact:true}).fill('Fixture temperament (фанатская интерпретация)');
  await page.getByRole('textbox',{name:'Хронотип',exact:true}).fill('Fixture schedule (предположение)');
  await page.getByRole('textbox',{name:'Тактильность',exact:true}).fill('Fixture preference (не подтверждено автором)');
  await page.getByRole('textbox',{name:'Характер',exact:true}).fill('Fixture documented trait[^1].\n\nФанатская интерпретация (не подтверждено автором): фиктивная черта.');
  await page.getByRole('textbox',{name:'Особенности личности',exact:true}).fill('Fixture mixed trait[^1] (фанатская интерпретация)');
  await page.getByRole('textbox',{name:'Сильные стороны',exact:true}).fill('Fixture strength');
  await page.getByRole('textbox',{name:'Слабые стороны',exact:true}).fill('Fixture weakness');
  await page.getByRole('textbox',{name:'Чувство юмора',exact:true}).fill('Fixture humour (ordinary aside)');
  await page.getByRole('textbox',{name:'Статус',exact:true}).fill('Fixture status (предположение)[^1]');
  await page.getByRole('textbox',{name:'Любимое блюдо',exact:true}).fill('Fixture dish[^2]');
  await page.getByRole('textbox',{name:'Индивидуальный аромат',exact:true}).fill('Association: [[Fixture fragrance]][^2]. Synthetic aromatic notes.');
  await page.getByRole('textbox',{name:'Животные',exact:true}).fill('Fixture animal');
  const longLegacy='A single long synthetic statement without punctuation that should preserve the full claim rather than invent a semantic link label';
  await page.getByRole('textbox',{name:'Привычки и интересы',exact:true}).fill(longLegacy+'[^1]');
  await page.getByRole('textbox',{name:'Литература',exact:true}).fill('[[Fixture books]][^1][^3] and journals.');
  await page.getByRole('textbox',{name:'Владение языками',exact:true}).fill('Fixture language — C1');
  await page.getByRole('textbox',{name:'Страхи и уязвимости',exact:true}).fill('Fixture concern');
  const longHabits='Synthetic habit description. '.repeat(24).trim()+'\n\nSecond paragraph.';
  await page.getByRole('textbox',{name:'Образ жизни и привычки',exact:true}).fill(longHabits);
  await page.getByRole('textbox',{name:'История персонажа',exact:true}).fill('Fixture history.[^1][^3]');
  await page.getByRole('textbox',{name:'Каталог источников',exact:true}).fill('1 | Fixture evidence | https://example.com/record | Primary record\n2 | <b>Fixture food</b> | https://example.com/food | Second record\n3 | Fixture evidence — Context | https://example.com/record | 01.02.2020 · Third record');

  await page.getByRole('button',{name:'Сохранить анкету'}).click();
  await page.getByText('23',{exact:true}).waitFor();
  await page.getByText('INTJ',{exact:true}).waitFor();
  const infoTrigger=page.getByRole('button',{name:'Пояснение: Тип личности',exact:true});
  await infoTrigger.click();
  const explanationDialog=page.getByRole('dialog',{name:'Тип личности · INTJ'});
  await explanationDialog.getByText('Что означает',{exact:true}).waitFor();
  await explanationDialog.getByText(/I — интроверсия/).waitFor();
  await explanationDialog.getByText('Fixture reasoning.',{exact:true}).waitFor();
  await explanationDialog.getByText('Психологическая интерпретация',{exact:true}).waitFor();
  assert.equal(await explanationDialog.getByRole('link').count(),1);
  await explanationDialog.getByRole('button',{name:'Закрыть'}).click();
  assert.equal(await infoTrigger.evaluate(e=>e===document.activeElement),true);
  await page.getByRole('button',{name:'Пояснение: Темперамент',exact:true}).click();
  await page.getByRole('dialog').getByText('Индивидуальное объяснение пока не заполнено.',{exact:true}).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'Закрыть'}).click();
  const provenance=page.getByRole('button',{name:'80 кг — фанатское предположение',exact:true});
  assert.equal(await provenance.textContent(),'80\u00a0кг');
  assert.equal(await provenance.locator('..').textContent(),'80\u00a0кг');
  assert.equal(await provenance.evaluate(e=>getComputedStyle(e).fontSize===getComputedStyle(e.parentElement).fontSize),true);
  assert.equal(await provenance.evaluate(e=>getComputedStyle(e).textDecorationStyle),'dotted');
  await provenance.click();
  const assumptionDialog=page.getByRole('dialog',{name:'Фанатское предположение',exact:true});
  await assumptionDialog.waitFor();
  assert.equal(await assumptionDialog.getByRole('link').count(),0,'no invented source');
  await assumptionDialog.getByText('Это фанатское предположение; каноническое подтверждение не указано.',{exact:true}).waitFor();
  await assumptionDialog.getByRole('button',{name:'Закрыть'}).click();
  await assumptionDialog.waitFor({state:'detached'});
  assert.equal(await provenance.evaluate(e=>e===document.activeElement),true);
  assert.equal(await page.locator('.dossier-status').count(),0,'uncertain status is not promoted into the header');
  const status=page.locator('.dossier-editorial-fact').filter({has:page.getByText('Статус',{exact:true})});
  assert.equal(await status.locator('a.dossier-citation').count(),1);
  assert.equal(await status.getByRole('button',{name:'Предположение',exact:true}).count(),1);
  assert.equal((await status.textContent()).includes('(предположение)'),false);
  const inferred=page.getByRole('button',{name:'Fixture E — фанатская интерпретация',exact:true});
  assert.equal(await inferred.textContent(),'Fixture E');
  assert.equal(await inferred.locator('xpath=../..').evaluate(e=>e.classList.contains('dossier-editorial-long')),false,'qualifier does not force a full-width fact');
  await inferred.click();
  const interpretation=page.getByRole('dialog',{name:'Фанатская интерпретация',exact:true});
  await interpretation.waitFor();
  assert.equal(await interpretation.getByRole('link').count(),0);
  await interpretation.getByRole('button',{name:'Закрыть'}).click();
  await interpretation.waitFor({state:'detached'});
  for(const [label,caption] of [['Fixture temperament','фанатская интерпретация'],['Fixture schedule','предположение'],['Fixture preference','не подтверждено автором']]){
    const disclosure=page.getByRole('button',{name:label+' — '+caption,exact:true});
    assert.equal(await disclosure.textContent(),label);
    await disclosure.click();
    const modal=page.getByRole('dialog');
    assert.equal(await modal.getByRole('link').count(),0);
    await modal.getByRole('button',{name:'Закрыть'}).click();
    await modal.waitFor({state:'detached'});
  }
  const narrative=page.locator('.dossier-editorial-detail').filter({has:page.getByText('Характер',{exact:true})});
  assert.equal(await narrative.evaluate(e=>e.open),false);
  await narrative.locator('summary').click();
  assert.ok((await narrative.locator('.dossier-editorial-copy').textContent()).includes('Фиктивная черта.'));
  const mixed=page.locator('.dossier-editorial-detail').filter({has:page.getByText('Особенности личности',{exact:true})});
  for(const [label,value] of [['Сильные стороны','Fixture strength'],['Слабые стороны','Fixture weakness']]){
    const block=page.locator('.dossier-editorial-detail').filter({has:page.getByText(label,{exact:true})});
    assert.equal(await block.evaluate(e=>e.open),false);
    assert.equal(await block.locator('.dossier-editorial-copy').isVisible(),false);
    await block.locator('summary').click();
    assert.equal(await block.locator('.dossier-editorial-copy').textContent(),value);
    await block.locator('summary').click();
  }
  assert.equal(await mixed.evaluate(e=>e.open),false);
  await mixed.locator('summary').click();
  for(const field of [narrative,mixed]){
    assert.equal(await field.locator('a.dossier-citation').count(),1);
    assert.equal(await field.getByRole('button',{name:'Фанатская интерпретация',exact:true}).count(),1);
    assert.equal((await field.locator('dd,.dossier-editorial-copy').textContent()).includes('(не подтверждено автором)'),false);
  }
  await narrative.getByRole('button',{name:'Фанатская интерпретация',exact:true}).click();
  await page.getByRole('dialog').getByText(/Не подтверждено автором/).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'Закрыть'}).click();
  await page.getByRole('dialog').waitFor({state:'detached'});
  await narrative.locator('summary').click();
  await mixed.locator('summary').click();
  assert.equal(await narrative.locator('.dossier-editorial-copy').isVisible(),false);
  assert.equal(await mixed.locator('.dossier-editorial-copy').isVisible(),false);
  await page.getByText('Fixture humour (ordinary aside)',{exact:true}).waitFor();
  const scent=page.getByRole('link',{name:'Fixture fragrance — открыть источник',exact:true});
  assert.equal(await scent.textContent(),'Fixture fragrance');
  assert.equal(await scent.locator('..').textContent(),'Association: Fixture fragrance. Synthetic aromatic notes.');
  await scent.click();
  await page.getByRole('dialog',{name:'<b>Fixture food</b>'}).getByRole('button',{name:'Закрыть'}).click();
  const legacy=page.locator('.dossier-editorial-fact').filter({has:page.getByText('Привычки и интересы',{exact:true})});
  assert.equal(await legacy.locator('dd').textContent(),longLegacy+'↗');
  assert.equal(await legacy.getByRole('link',{name:'Открыть источник',exact:true}).count(),1);
  const books=page.getByRole('link',{name:'Fixture books — открыть источники',exact:true});
  assert.equal(await books.textContent(),'Fixture books');
  assert.equal(await books.locator('..').textContent(),'Fixture books and journals.');
  await books.click();
  const combined=page.getByRole('dialog',{name:'Источники'});
  assert.equal(await combined.getByRole('link').count(),2);
  await combined.getByRole('button',{name:'Закрыть'}).click();
  await combined.waitFor({state:'detached'});
  await page.getByText('Fixture dish',{exact:false}).waitFor();
  await page.getByRole('link',{name:'Fixture dish — открыть источник',exact:true}).click();
  const foodDialog=page.getByRole('dialog',{name:'<b>Fixture food</b>'});
  await foodDialog.waitFor();
  assert.equal(await foodDialog.locator('b').count(),0);
  await foodDialog.getByRole('button',{name:'Закрыть'}).click();
  await page.getByText('Fixture language',{exact:true}).waitFor();
  for(const width of [320,393]){
    await page.setViewportSize({width,height:852});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await infoTrigger.click();
    assert.ok(await explanationDialog.evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;}));
    if(process.env.VELOUR_DOSSIER_SCREENSHOTS)await page.screenshot({path:process.env.VELOUR_DOSSIER_SCREENSHOTS+'/psychology-'+width+'.png'});
    await explanationDialog.getByRole('button',{name:'Закрыть'}).click();
    const hierarchy=await page.locator('.dossier-editorial-fact:not(.dossier-editorial-long)').first().evaluate(e=>{
      const label=getComputedStyle(e.querySelector('dt')),value=getComputedStyle(e.querySelector('dd'));
      return {labelSize:label.fontSize,valueSize:value.fontSize,labelWeight:label.fontWeight,valueWeight:value.fontWeight,labelColor:label.color,valueColor:value.color};
    });
    assert.deepEqual(hierarchy,{labelSize:'12px',valueSize:'16px',labelWeight:'500',valueWeight:'400',labelColor:'rgb(171, 185, 200)',valueColor:'rgb(242, 231, 216)'});
    assert.equal(await page.locator('.dossier-editorial-kicker').first().evaluate(e=>getComputedStyle(e).fontSize),'14px');
    assert.equal(await page.locator('.dossier-editorial-kicker').first().evaluate(e=>getComputedStyle(e).fontWeight),'650');
    assert.equal(await page.locator('.dossier-editorial-detail summary').first().evaluate(e=>getComputedStyle(e).fontSize),'13px');
    assert.equal(await page.locator('.dossier-editorial-kicker').first().evaluate(e=>getComputedStyle(e).color),'rgb(176, 203, 227)');
    assert.equal(await page.locator('.dossier-identity h1').evaluate(e=>getComputedStyle(e).color),hierarchy.valueColor);
    assert.equal(await page.locator('.dossier-tabs button[aria-pressed=true]').evaluate(e=>getComputedStyle(e).color),'rgb(176, 203, 227)');
    for(const tab of await page.locator('.dossier-tabs button').all())assert.ok((await tab.boundingBox()).height>=44);
    assert.equal(await page.locator('.dossier-tabs button[aria-pressed=true]').evaluate(e=>getComputedStyle(e).fontWeight),'600');
    assert.equal(await page.locator('.dossier-tabs button[aria-pressed=false]').first().evaluate(e=>getComputedStyle(e).fontWeight),'400');
    assert.equal(await page.locator('.dossier-editorial-emphasis dd').first().evaluate(e=>getComputedStyle(e).fontSize),'16px');
    const factStyles=await page.locator('.dossier-editorial-fact:not(.dossier-editorial-prose)').evaluateAll(rows=>rows.map(e=>{
      const a=getComputedStyle(e.querySelector('dt')),b=getComputedStyle(e.querySelector('dd'));
      return [a.fontSize,a.fontWeight,b.fontSize,b.fontWeight].join('/');
    }));
    assert.deepEqual([...new Set(factStyles)],['12px/500/16px/400']);
    const rows=await page.locator('.dossier-editorial-facts').evaluateAll(grids=>grids.map(grid=>{
      const g=grid.getBoundingClientRect(),facts=[...grid.children].map(e=>e.getBoundingClientRect());
      const byTop=new Map();
      for(const r of facts){const row=byTop.get(r.top)||[];row.push(r);byTop.set(r.top,row);}
      return [...byTop.values()].every(row=>row.length===2||Math.abs(row[0].width-g.width)<1);
    }));
    assert.ok(rows.every(Boolean),'no orphan half-width facts');
    assert.equal(await page.locator('.dossier-editorial-language').first().evaluate(e=>getComputedStyle(e).borderBottomWidth),'0px');
    assert.equal(await page.locator('.dossier-editorial-language dd').first().evaluate(e=>getComputedStyle(e).color),'rgb(228, 218, 206)');
    const language=await page.locator('.dossier-editorial-language').first().boundingBox();
    assert.ok(language.height<40,'language row remains compact at narrow width');
    assert.equal(await page.locator('.dossier-editorial-detail summary').first().evaluate(e=>getComputedStyle(e,'::after').borderRightStyle),'solid');
  }
  // Desktop uses the available reading area, while tablet and mobile retain the narrow layout.
  for(const [width,height] of [[768,1024],[900,768],[1440,900]]){
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const reading=await page.locator('.dossier-reading').boundingBox();
    const sidebar=await page.locator('.dossier-sidebar').boundingBox();
    if(width>=900){
      assert.ok(reading.width>=Math.min(width,1080)-56-270-44-2,'reading column not constrained by inherited main width');
      assert.ok(reading.x>=sidebar.x+sidebar.width);
      if(width===1440)assert.ok(reading.width>=650,'desktop reading column uses the available space');
    }
  }
  for(const [width,height] of [[393,852],[834,1194]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0)});
    const rail=page.locator('.dossier-tabs');
    await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='inline');
    await page.evaluate(()=>window.scrollTo(0,Math.min(document.documentElement.scrollHeight-innerHeight,document.querySelector('.dossier-reading').getBoundingClientRect().top+scrollY+180)));
    await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='hidden'&&getComputedStyle(document.querySelector('.dossier-tabs')).opacity==='0');
    assert.equal(await rail.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
    const before=await page.locator('.dossier-content').evaluate(e=>e.getBoundingClientRect().top+scrollY);
    await page.evaluate(()=>window.scrollBy(0,-32));
    await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='floating'&&getComputedStyle(document.querySelector('.dossier-tabs')).opacity==='1');
    assert.equal(await rail.evaluate(e=>getComputedStyle(e).pointerEvents),'auto');
    assert.deepEqual(await rail.evaluate(e=>{const c=getComputedStyle(e);const active=e.querySelector('[aria-pressed=true]');return [c.backgroundColor,c.boxShadow,getComputedStyle(active,'::after').height];}),['rgba(20, 28, 37, 0.78)','none','2px']);
    assert.ok((await rail.boundingBox()).width<=560);
    assert.ok(Math.abs((await page.locator('.dossier-content').evaluate(e=>e.getBoundingClientRect().top+scrollY))-before)<1,'no content shift when revealed');
    await page.evaluate(()=>window.scrollBy(0,32));
    await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='hidden');
    await page.keyboard.press('Tab');await rail.locator('button').first().focus();
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('.dossier-tabs')).opacity==='1');
    await page.evaluate(()=>document.activeElement?.blur());
  }
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0)});
  const desktopRail=page.locator('.dossier-navigation'),desktopContent=page.locator('.dossier-content'),desktopIdentity=page.locator('.dossier-sidebar');
  await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='sidebar');
  const g=await Promise.all([desktopIdentity.boundingBox(),desktopContent.boundingBox(),desktopRail.boundingBox()]);
  assert.ok(g[0].x+g[0].width<g[1].x&&g[1].x+g[1].width<g[2].x,'three independent columns');
  assert.equal(await desktopRail.evaluate(e=>getComputedStyle(e).position),'sticky');
  await page.evaluate(()=>window.scrollTo(0,900));
  await page.waitForFunction(()=>document.querySelector('.dossier-navigation').getBoundingClientRect().top<=17);
  const pinned=await desktopRail.boundingBox();
  await page.evaluate(()=>window.scrollBy(0,150));
  assert.ok(Math.abs((await desktopRail.boundingBox()).y-pinned.y)<2,'sidebar stays pinned');
  assert.equal(await page.locator('.dossier-tabs').evaluate(e=>getComputedStyle(e).opacity),'1');
  assert.equal(await page.locator('.dossier-tabs').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  await page.getByRole('navigation',{name:'В этом разделе'}).getByRole('button',{name:'Психология',exact:true}).click();
  assert.equal(await page.getByRole('heading',{name:'03 / Психология',exact:true}).evaluate(e=>e===document.activeElement),true);
  assert.ok(await page.getByRole('heading',{name:'03 / Психология',exact:true}).evaluate(e=>e.getBoundingClientRect().top>=0&&e.getBoundingClientRect().top<innerHeight));
  await page.getByRole('button',{name:'Биография',exact:true}).click();
  assert.equal(await page.locator('.dossier-outline').isVisible(),false);
  await page.getByRole('button',{name:'Профиль',exact:true}).click();
  assert.equal(await page.locator('.dossier-outline').isVisible(),true);
  await page.setViewportSize({width:393,height:852});
  const section=page.locator('.dossier-editorial-section').filter({has:page.getByRole('heading',{name:'03 / Психология',exact:true})});
  await section.evaluate(e=>e.scrollIntoView({block:'start'}));
  assert.ok(await section.evaluate(e=>e.getBoundingClientRect().top>=document.querySelector('.dossier-tabs').getBoundingClientRect().bottom),'section heading clears sticky tabs');
  assert.equal(await page.getByText('Fixture concern',{exact:true}).isVisible(),false);
  await page.getByText('Страхи и уязвимости',{exact:true}).click();
  await page.getByText('Fixture concern',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const habits=page.locator('.dossier-editorial-detail').filter({has:page.getByText('Образ жизни и привычки',{exact:true})});
  // A scroll target below the sticky navigation remains readable and hit-testable.
  await habits.locator('summary').evaluate(e=>e.scrollIntoView({block:'start'}));
  assert.ok(await habits.locator('summary').evaluate(e=>{
    const tabs=document.querySelector('.dossier-tabs').getBoundingClientRect();
    const target=e.getBoundingClientRect();
    return target.top>=tabs.bottom&&e.contains(document.elementFromPoint(target.left+12,target.top+target.height/2));
  }));
  assert.equal(await page.locator('#header').evaluate(e=>getComputedStyle(e).position),'relative');
  await habits.locator('summary').click();
  const copy=habits.locator('.dossier-editorial-copy');
  assert.equal(await copy.textContent(),longHabits);
  assert.equal(await copy.locator('.dossier-paragraph').count(),2);
  assert.equal(await copy.locator('.dossier-paragraph-separator').isVisible(),false);
  for(const width of [320,393]){
    await page.setViewportSize({width,height:852});
    assert.equal(await copy.isVisible(),true);
    assert.equal(await copy.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    assert.equal(await copy.evaluate(el=>getComputedStyle(el).whiteSpace),'pre-wrap');
    assert.ok(await copy.evaluate(el=>{const c=getComputedStyle(el),ratio=parseFloat(c.lineHeight)/parseFloat(c.fontSize);return ratio>=1.64&&ratio<=1.66&&parseFloat(c.marginBottom)>=20;}));
  }
  await habits.locator('summary').click();
  assert.equal(await copy.isVisible(),false);
  await page.getByRole('button',{name:'Биография',exact:true}).click();
  await page.getByText('Fixture history',{exact:false}).waitFor();
  const citation=page.getByRole('link',{name:'Fixture history — открыть источники',exact:true});
  assert.equal(await citation.textContent(),'Fixture history');
  assert.equal(await citation.locator('..').textContent(),'Fixture history.');
  assert.equal(await citation.getAttribute('href'),'https://example.com/record');
  assert.equal(await citation.evaluate(e=>getComputedStyle(e).textDecorationLine),'underline');
  assert.equal(await citation.evaluate(e=>getComputedStyle(e).fontSize===getComputedStyle(e.parentElement).fontSize),true);
  for(const [width,height] of [[320,568],[393,852],[1024,768],[640,360]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>{
      document.body.classList.add('telegram-fullscreen');
      document.body.style.setProperty('--velour-native-top','88px');
      document.body.style.setProperty('--velour-native-bottom','32px');
      document.body.style.setProperty('--velour-native-left','8px');
      document.body.style.setProperty('--velour-native-right','12px');
    });
    await citation.click();
    const dialog=page.getByRole('dialog',{name:'Источники'});
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('link',{name:'Открыть источник'}).count(),2);
    assert.equal(await dialog.getByRole('link').first().getAttribute('href'),'https://example.com/record');
    assert.equal(await dialog.getByRole('link').first().getAttribute('rel'),'noopener noreferrer');
    assert.equal(await dialog.getByRole('link').first().evaluate(e=>getComputedStyle(e).textShadow),'none');
    assert.equal(await dialog.getByRole('button',{name:'Закрыть'}).count(),1);
    assert.equal(await dialog.getByRole('heading',{name:'Fixture evidence — Context',exact:true}).count(),1);
    const box=await dialog.boundingBox();
    assert.ok(box.x>=20&&box.x+box.width<=width-24,'dialog respects horizontal safe areas');
    assert.ok(box.y>=108&&box.y+box.height<=height-44,'dialog respects Telegram chrome');
    assert.ok(Math.abs((box.x+box.width/2)-(width/2-2))<=2,'dialog is horizontally centered');
    assert.ok(box.height<height*.8,'dialog is content-sized, not a fullscreen viewer');
    await dialog.getByRole('button',{name:'Закрыть'}).click();
    await dialog.waitFor({state:'detached'});
  }
  await page.evaluate(()=>{
    document.body.classList.remove('telegram-fullscreen');
    for(const side of ['top','bottom','left','right'])document.body.style.removeProperty('--velour-native-'+side);
  });
  await page.setViewportSize({width:393,height:852});
  await citation.click();
  const dialog=page.getByRole('dialog',{name:'Источники'});
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await citation.evaluate(e=>e===document.activeElement),true);
  await citation.click();
  await dialog.waitFor();
  await page.mouse.click(2,2);
  await dialog.waitFor({state:'detached'});
  assert.equal(await page.locator('.dossier-hero').count(),1);
  const catalogue=page.locator('.dossier-source-catalogue');
  assert.equal(await catalogue.evaluate(e=>e.open),false);
  assert.equal(await catalogue.locator(':scope > summary').textContent(),'Источники · 2 материала');
  await catalogue.locator(':scope > summary').click();
  assert.equal(await catalogue.getByRole('link').count(),2);
  assert.equal(await catalogue.getByRole('link').first().getAttribute('href'),'https://example.com/record');
  assert.equal(await catalogue.locator('.dossier-source-item').count(),2);
  const group=catalogue.locator('.dossier-source-group');
  assert.equal(await group.evaluate(e=>e.open),false);
  assert.equal(await group.locator('.dossier-source-topic').first().isVisible(),false);
  await group.locator('summary').click();
  assert.equal(await group.locator('.dossier-source-topic').count(),2);
  assert.equal(await group.locator('.dossier-source-topic-title').first().textContent(),'Context');
  assert.equal(await group.getByText('Third record',{exact:true}).isVisible(),true);
  assert.equal(await group.locator('.dossier-source-date').textContent(),'01.02.2020');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);

  const reader=await client(READER);await info(reader).click();
  await reader.getByText('Информация пока не опубликована.',{exact:true}).waitFor();
  assert.equal(await reader.getByRole('button',{name:'Редактировать анкету'}).count(),0);
  await page.getByRole('button',{name:'Редактировать анкету'}).click();
  assert.equal(await page.getByRole('textbox',{name:'Эннеаграмма',exact:true}).inputValue(),'Fixture E (фанатская интерпретация)');
  await page.locator('.dossier-psychology-editor summary').filter({hasText:'Пояснение: Тип личности'}).click();
  assert.equal(await page.getByRole('textbox',{name:'Обоснование: Тип личности',exact:true}).inputValue(),'Fixture reasoning.[^1]');
  assert.equal(await page.getByRole('button',{name:'Достоверность: Тип личности',exact:true}).getAttribute('data-value'),'interpretation');
  assert.equal(await page.getByRole('textbox',{name:'Особенности личности',exact:true}).inputValue(),'Fixture mixed trait[^1] (фанатская интерпретация)');
  assert.equal(await page.getByRole('textbox',{name:'Статус',exact:true}).inputValue(),'Fixture status (предположение)[^1]');
  assert.equal(await page.getByRole('textbox',{name:'Индивидуальный аромат',exact:true}).inputValue(),'Association: [[Fixture fragrance]][^2]. Synthetic aromatic notes.');
  await page.getByRole('checkbox',{name:'Опубликовать эту версию для читателей'}).check();
  await page.getByRole('button',{name:'Сохранить анкету'}).click();
  await page.getByText('Опубликовано для читателей',{exact:true}).waitFor();
  await reader.locator('#back').click();await info(reader).click();
  await reader.getByText('23',{exact:true}).waitFor();
  await reader.getByRole('button',{name:'Пояснение: Тип личности',exact:true}).click();
  await reader.getByRole('dialog').getByText('Fixture reasoning.',{exact:true}).waitFor();
  await reader.getByRole('dialog').getByRole('button',{name:'Закрыть'}).click();
  await reader.getByRole('button',{name:'Биография',exact:true}).click();
  await reader.getByRole('link',{name:'Fixture history — открыть источники',exact:true}).click();
  const readerDialog=reader.getByRole('dialog',{name:'Источники'});
  await readerDialog.waitFor();
  assert.equal(await readerDialog.getByRole('link').count(),2);
  assert.equal(await readerDialog.getByRole('link').last().getAttribute('href'),'https://example.com/record');
  await readerDialog.getByRole('button',{name:'Закрыть'}).click();
  await readerDialog.waitFor({state:'detached'});
  await reader.locator('#back').click();
  await reader.getByRole('button',{name:'Fixture Other',exact:true}).click();
  await reader.locator('.lock-screen').waitFor();
  assert.equal(await reader.locator('.dossier-hero').count(),0);
});

test('Хроника: dossier and Notes share real activity and day-scoped chat links',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const p=f.store.createPhone('Fixture Timeline'),q=f.store.createPhone('Fixture Contact');
  const c=f.store.createConversation([p,q],'direct',null,false).id;
  f.store.addMessage(p,c,p,'Fixture first day','2026-01-01T10:00');
  f.store.addMessage(p,c,q,'Fixture later day','2026-01-03T10:00');
  const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await adultFixturePage(context);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  const info=page.locator('.phone-card-shell').filter({hasText:'Fixture Timeline'}).getByRole('button',{name:'Анкета персонажа'});
  await info.click();
  await page.getByRole('button',{name:'Активность',exact:true}).click();
  await page.locator('.chronicle-event').filter({hasText:'2026-01-01'}).click();
  await page.getByText('Fixture first day',{exact:true}).waitFor();
  assert.equal(await page.getByText('Fixture later day',{exact:true}).count(),0);
  await page.locator('#back').click();
  await page.getByRole('button',{name:'Активность',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Активность',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.app-library-handle').click();
  await page.locator('[data-kind=notes]').click();
  await page.getByRole('heading',{name:'Хроника',exact:true}).waitFor();
  await enterHandsetDate(page,'До сюжетной даты','2026-01-01');
  await page.locator('.chronicle-event').filter({hasText:'2026-01-01'}).waitFor();
  assert.equal(await page.locator('.chronicle-event').count(),1);
  await page.locator('#back').click();
  await page.locator('.app-library-handle').click();
  await page.locator('[data-kind=calendar]').click();
  await page.getByRole('heading',{name:'Календарь',exact:true}).waitFor();
  await page.getByLabel('Месяц хроники',{exact:true}).click();
  await page.getByLabel('Год хроники',{exact:true}).fill('2026');
  await page.getByRole('button',{name:'Месяц 1',exact:true}).click();
  await page.locator('.chronicle-day.has-events').first().waitFor();
  assert.equal(await page.locator('.chronicle-day.has-events').count(),2);
  // A slow previous-month response must not block or overwrite the next month.
  let releaseMonth;const stalledMonth=new Promise(resolve=>{releaseMonth=resolve;});
  t.after(releaseMonth);
  await page.route(/chronicle\?month=2025-12/,async r=>{await stalledMonth;await r.continue().catch(()=>{});});
  await page.getByRole('button',{name:'Предыдущий месяц',exact:true}).click();
  await page.getByRole('button',{name:'2025-12-01',exact:true}).waitFor();
  assert.equal(await page.locator('.chronicle-calendar-grid').getAttribute('aria-busy'),'true');
  assert.match(await page.locator('.calendar-legend').textContent(),/Точки показывают/);
  await page.getByRole('button',{name:'Следующий месяц',exact:true}).click();
  await page.locator('.chronicle-day.has-events').first().waitFor();
  releaseMonth();
  assert.equal(await page.locator('.chronicle-day.has-events').count(),2);
  assert.equal(await page.locator('#header>span').first().isVisible(),false);
  assert.equal(await page.locator('.calendar-surface').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.equal(await page.locator('.chronicle-title p').isVisible(),false);
  assert.equal(await page.locator('.chronicle-title h1').evaluate(e=>getComputedStyle(e).fontFamily.includes('Georgia')),true);
  await page.setViewportSize({width:320,height:640});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.ok((await page.getByRole('button',{name:'2026-01-03',exact:true}).boundingBox()).height>=44);
  await page.getByRole('button',{name:'2026-01-03',exact:true}).click();
  await page.locator('.chronicle-event').filter({hasText:'2026-01-03'}).waitFor();
  assert.equal(await page.locator('.chronicle-event').count(),1);
  await page.locator('.chronicle-event').click();
  await page.getByText('Fixture later day',{exact:true}).waitFor();
  assert.equal(await page.getByText('Fixture first day',{exact:true}).count(),0);
  await page.locator('#back').click();
  await page.getByRole('heading',{name:'Календарь',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'2026-01-03',exact:true}).getAttribute('aria-pressed'),'true');
  const shared=f.store.createAlbum(p,'Visible media fixture',false),closed=f.store.createAlbum(p,'Hidden media fixture',true);
  const {inspectImage}=await import('../server/store.mjs');const infoImage=await inspectImage(f.image);
  const visible=f.store.savePhoto(shared,f.image,infoImage,{storyDate:'2026-01-01'}).id;
  f.store.savePhoto(closed,f.image,infoImage,{storyDate:'2026-01-01',confirmedSha:infoImage.sha});
  await page.goto(f.origin);await info.click();await page.getByRole('button',{name:'Активность',exact:true}).click();
  const filter=page.locator('.chronicle-filters').getByRole('button',{name:'Галерея',exact:true});
  await filter.click();
  const event=page.locator('.chronicle-event').filter({hasText:'Visible media fixture'});
  await event.waitFor();await event.scrollIntoViewIfNeeded();
  await event.locator('img[data-appearance-state=ready]').waitFor();
  assert.match(await event.locator('img').getAttribute('data-appearance-path'),new RegExp('/photos/'+visible+'/thumbnail$'));
  assert.equal(await page.getByText('Hidden media fixture',{exact:true}).count(),0);
  await event.click();await page.locator('.tile').first().waitFor();
  await page.locator('#back').click();await filter.waitFor();
  assert.equal(await filter.getAttribute('aria-pressed'),'true');
  await event.waitFor();await event.scrollIntoViewIfNeeded();
  await event.locator('img[data-appearance-state=ready]').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  assert.equal(await event.locator('img').getAttribute('src'),null);
  assert.equal(f.store.updateAlbum(shared,{restricted:true}),'ok');
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await page.getByText('Нет событий',{exact:true}).waitFor();
  assert.equal(await event.count(),0);
  assert.equal(await page.locator('.chronicle-preview img[src]').count(),0);
});

test('Моё пространство: reader creates own phone and character, edits home and uses isolated Галерея',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  f.store.createPhone('Fixture Canon');
  async function client(user){
    const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    const page=await adultFixturePage(context);
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();return page;
  }
  const page=await client(READER);
  await page.evaluate(()=>window.entryDocumentSentinel='same-document');
  let releaseContext;const gate=new Promise(r=>releaseContext=r);t.after(()=>releaseContext());
  let contextRequested=false;
  await page.route('**/api/personal/context',async r=>{contextRequested=true;await gate;await r.continue().catch(()=>{});});
  await page.getByRole('button',{name:'Моё пространство',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.entry-intro')?.getAttribute('aria-busy')==='true');
  for(let n=0;n<100&&!contextRequested;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(contextRequested,true);
  assert.equal(await page.getByRole('heading',{name:'Персонажи',exact:true}).isVisible(),true);
  assert.equal(await page.getByRole('heading',{name:'Моё пространство',exact:true}).count(),0);
  assert.equal(await page.locator('.entry-intro button:disabled').count(),2);
  releaseContext();
  await page.getByRole('heading',{name:'Мой телефон',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.entryDocumentSentinel),'same-document');
  await page.getByRole('button',{name:'Вселенная',exact:true}).click();
  await page.getByRole('button',{name:'Fixture Canon',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.entryDocumentSentinel),'same-document');
  await page.getByRole('button',{name:'Моё пространство',exact:true}).click();
  await page.getByRole('heading',{name:'Мой телефон',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Fixture Canon',exact:true}).count(),0);
  await page.getByRole('heading',{name:'Моё пространство',exact:true}).waitFor();
  assert.equal(await page.locator('.entry-create').count(),2);
  assert.equal(await page.locator('.workspace-privacy').count(),0);
  assert.equal(await page.locator('#role').isVisible(),false);
  assert.equal(await page.locator('.workspace-section .phone-picker').count(),0);
  await page.setViewportSize({width:320,height:740});
  for(const control of await page.locator('.entry-create-summary').all()){
    const rect=await control.boundingBox();assert.ok(rect.height>=64&&rect.width>=250);
    assert.ok(rect.x>=0&&rect.x+rect.width<=320);
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('.entry-create-summary').first().focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.entry-create').first().getAttribute('open'),'');
  await page.setViewportSize({width:393,height:852});
  await page.getByRole('textbox',{name:'Имя владельца телефона'}).fill('Fixture Owner');
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.getByRole('button',{name:'Fixture Owner',exact:true}).waitFor();
  await page.getByText('+ Создать персонажа',{exact:true}).click();
  await page.locator('dialog.entry-create-dialog[open]').waitFor();
  assert.equal(await page.locator('.workspace-own .phone-card').first().isVisible(),true,'catalogue stays rendered behind modal');
  await page.getByRole('textbox',{name:'Имя персонажа'}).fill('Discarded fixture');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog.entry-create-dialog[open]').count(),0);
  assert.equal(await page.locator('.entry-create[open]').count(),0);
  await page.getByText('+ Создать персонажа',{exact:true}).click();
  assert.equal(await page.getByRole('textbox',{name:'Имя персонажа'}).inputValue(),'');
  await page.getByRole('textbox',{name:'Имя персонажа'}).fill('Fixture Original');
  await page.getByLabel('Обложка персонажа (необязательно)').setInputFiles({name:'fixture-cover.jpg',mimeType:'image/jpeg',buffer:f.image2});
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.locator('.phone-card-shell').filter({hasText:'Fixture Original'}).locator('img.picker-avatar[data-appearance-state=ready]').waitFor();
  assert.equal(await page.getByText('+ Создать свой телефон',{exact:true}).count(),0);
  assert.equal(await page.locator('.workspace-section .phone-card').count(),2);
  assert.equal(await page.locator('.entry-create').count(),1);
  await page.getByRole('button',{name:'Fixture Owner',exact:true}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=settings]').first().click();
  await page.getByRole('button',{name:'Редактировать рабочий стол',exact:true}).click();
  await page.getByRole('button',{name:'Иконки рабочего стола · убрать Файлы',exact:true}).click();
  await page.getByRole('button',{name:'Готово',exact:true}).click();
  assert.equal(await page.locator('.launcher .apps [data-kind=files]').count(),0);
  await page.locator('[data-kind=gallery]').first().click();
  await page.getByText('Новый альбом',{exact:true}).click();
  await page.getByRole('textbox',{name:'Название альбома'}).fill('Fixture Private album');
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.getByRole('button',{name:/Fixture Private album/}).click();
  await page.getByText('Добавить фотографии',{exact:true}).click();
  await page.locator('input[type=file]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:f.image});
  await page.getByRole('button',{name:'Загрузить',exact:true}).click();
  await page.locator('.tile').first().waitFor();
  await page.locator('.tile img[data-thumb-state=ready]').first().waitFor();
  assert.match(await page.locator('.tile img').first().getAttribute('data-gallery-path'),/^\/api\/personal\/albums\//);
  assert.match(await page.locator('.tile img').first().getAttribute('src'),/^blob:/);
  await page.locator('.tile').first().click();
  await page.waitForFunction(()=>document.querySelector('#photo').naturalWidth>0);
  assert.match(await page.locator('#photo').getAttribute('data-original-path'),/^\/api\/personal\/albums\//);
  await page.waitForFunction(()=>document.querySelector('#photo').dataset.mediaState==='original');
  assert.match(await page.locator('#photo').getAttribute('src'),/^blob:/);
  await page.locator('#closeViewer').click();
  for(let i=0;i<4;i++)await page.locator('#back').click();
  await page.getByRole('heading',{name:'Мой телефон',exact:true}).waitFor();
  await page.getByRole('button',{name:'Вселенная',exact:true}).click();
  await page.getByRole('button',{name:'Fixture Canon',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Fixture Owner',exact:true}).count(),0);
  const other=await client(READER2);
  await other.getByRole('button',{name:'Моё пространство',exact:true}).click();
  await other.getByRole('heading',{name:'Мой телефон',exact:true}).waitFor();
  assert.equal(await other.getByRole('button',{name:'Fixture Owner',exact:true}).count(),0);
  assert.equal(await other.locator('.phone-card-shell').filter({hasText:'Fixture Original'}).count(),0);
});

test('Velour compact mobile surfaces respect Telegram safe area, theme choice and calendar',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture UI');f.store.setBaseTheme(id,'champagne');
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},isVersionAtLeast(){return true},isFullscreen:true,safeAreaInset:{top:28,bottom:12},contentSafeAreaInset:{top:44,bottom:12},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:'Fixture UI',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Вселенная',exact:true}).getAttribute('aria-current'),'page');
  assert.equal(await page.getByRole('button',{name:'Моё пространство',exact:true}).getAttribute('aria-current'),'false');
  for(const width of [320,393,600]){
    await page.setViewportSize({width,height:852});
    const tabs=await page.locator('.workspace-segments').boundingBox(),grid=await page.locator('.phone-picker').first().boundingBox();
    assert.ok(tabs.height<60);
    assert.ok(Math.abs(tabs.x+tabs.width/2-grid.x-grid.width/2)<1,'workspace switcher centered on card grid');
    assert.ok(tabs.x>=grid.x-1&&tabs.x+tabs.width<=grid.x+grid.width+1,'workspace switcher stays within catalog');
    assert.ok(Math.abs(tabs.width-Math.min(grid.width,300))<2,'compact switcher fills narrow available width, capped at 300px');
    for(const button of await page.locator('.workspace-segments button').all()){
      const box=await button.boundingBox();
      assert.ok(box.width>=44&&box.height>=44,'accessible workspace switch target');
    }
  }
  await page.setViewportSize({width:393,height:852});
  await page.getByRole('button',{name:'Fixture UI',exact:true}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.app-library-handle').click();
  await page.locator('[data-kind=settings]').click();
  await page.getByRole('heading',{name:'Настройки',exact:true}).waitFor();
  assert.equal(await page.locator('#back').isVisible(),false);
  assert.equal(await page.locator('#role').isVisible(),false,'handset app has no archive branding');
  assert.ok((await page.getByRole('heading',{name:'Настройки',exact:true}).boundingBox()).y>=72,'content respects Telegram top safe area');
  assert.equal(await page.locator('.settings-theme-card .theme-option').count(),5);
  const samples=await page.locator('.settings-theme-card .home-miniature').evaluateAll(nodes=>nodes.map(n=>({
    theme:n.dataset.theme,columns:n.dataset.columns,widgets:n.querySelector('.home-mini-widgets')?.childElementCount||0,
    apps:[...n.querySelectorAll('.home-mini-grid [data-app]')].map(e=>e.dataset.app),dock:[...n.querySelectorAll('.home-mini-dock [data-app]')].map(e=>e.dataset.app),
    colour:getComputedStyle(n).backgroundColor,images:n.querySelectorAll('img,[data-appearance-path]').length,
    visible:n.querySelector('.home-mini-dock').getBoundingClientRect().bottom<=n.getBoundingClientRect().bottom+1
  })));
  assert.equal(new Set(samples.map(s=>s.colour)).size,5);
  assert.equal(new Set(samples.map(s=>JSON.stringify([s.columns,s.widgets,s.apps,s.dock]))).size,5);
  assert.ok(samples.every(s=>s.images===0&&s.dock.length===4&&s.visible),'theme samples show real layout without private media requests or clipped dock');
  assert.equal(samples.find(s=>s.theme==='walnut').widgets,0);
  assert.equal(samples.find(s=>s.theme==='gunmetal').widgets,1);
  assert.equal(await page.locator('.settings-theme-card .theme-option[data-theme=champagne]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.settings-group[open]').count(),0);
  await page.getByText('Постоянная тема',{exact:true}).click();
  await page.getByRole('button',{name:'Базовая: Кашемир',exact:true}).waitFor();
  assert.equal(await page.locator('.settings-theme-card').isVisible(),false);
  await page.getByText('Постоянная тема',{exact:true}).click();
  await page.getByRole('button',{name:'Титан',exact:true}).click();
  await page.waitForFunction(()=>document.body.dataset.phoneTheme==='graphite');
  assert.equal(f.store.phoneAppearance(id,'author').baseTheme,'champagne');
  await page.getByText('Версии оформления',{exact:true}).click();
  const dateTrigger=page.getByRole('button',{name:'Дата оформления в истории',exact:true});
  await dateTrigger.click();
  const picker=page.locator('dialog.handset-picker[open]');
  await picker.getByLabel('Дата (ГГГГ-ММ-ДД)',{exact:true}).fill('2025-02-29');
  await picker.getByRole('button',{name:'Применить',exact:true}).click();
  await picker.getByRole('alert').getByText('Укажите допустимую дату и время.').waitFor();
  await page.evaluate(()=>window.__back());
  assert.equal(await dateTrigger.getAttribute('data-value'),'','Back discards invalid draft');
  assert.equal(await picker.count(),0);
  assert.equal(await page.locator('.settings-group[open]').count(),1);
  await dateTrigger.click();
  await picker.getByLabel('Дата (ГГГГ-ММ-ДД)',{exact:true}).fill('2024-02-29');
  await page.keyboard.press('Escape');
  assert.equal(await picker.count(),0);
  assert.equal(await dateTrigger.getAttribute('data-value'),'','Escape discards valid unsaved draft');
  await enterHandsetDate(page,'Дата оформления в истории','2024-02-29');
  assert.equal(await dateTrigger.getAttribute('data-value'),'2024-02-29');
  await dateTrigger.click();
  await picker.getByRole('button',{name:'Выбрать месяц',exact:true}).click();
  await picker.locator('.handset-month-grid [data-month="3"]').click();
  await picker.getByRole('button',{name:'2024-03-01',exact:true}).waitFor();
  await picker.getByRole('button',{name:'Выбрать месяц',exact:true}).click();
  await picker.locator('.handset-month-grid [data-month="2"]').click();
  assert.equal(await picker.getByRole('button',{name:'2024-02-29',exact:true}).getAttribute('aria-pressed'),'true');
  await picker.getByRole('button',{name:'2024-02-28',exact:true}).click();
  await picker.getByRole('button',{name:'Применить',exact:true}).click();
  assert.equal(await dateTrigger.getAttribute('data-value'),'2024-02-28','calendar day selection uses the same draft');
  await dateTrigger.click();
  await picker.getByRole('button',{name:'Очистить дату',exact:true}).click();
  assert.equal(await dateTrigger.getAttribute('data-value'),'');
  await page.evaluate(()=>window.__back());
  await page.evaluate(()=>window.__back());await page.locator('.app-library-handle').click();
  await page.locator('[data-kind=calendar]').click();
  await page.getByRole('heading',{name:'Календарь',exact:true}).waitFor();
  assert.equal(await page.locator('input[type=month]').count(),0);
  await page.getByLabel('Месяц хроники',{exact:true}).click();
  await page.evaluate(()=>window.__back());
  assert.equal(await page.locator('.calendar-month-picker').evaluate(e=>e.open),false,'native Back closes month picker before exiting');
  await page.getByLabel('Месяц хроники',{exact:true}).click();
  await page.getByLabel('Год хроники',{exact:true}).fill('2026');
  await page.getByRole('button',{name:'Месяц 1',exact:true}).click();
  await page.getByRole('button',{name:'2026-01-03',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'2026-01-03',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByText('Нет событий',{exact:true}).waitFor();
  assert.equal(await page.locator('.velour-empty p').count(),0);
  assert.equal(await page.locator('.calendar-weekday.calendar-weekend').count(),2);
  assert.equal(await page.getByRole('button',{name:'2026-01-03',exact:true}).evaluate(e=>e.classList.contains('calendar-weekend')),true);
  assert.equal(await page.getByRole('button',{name:'2026-01-05',exact:true}).evaluate(e=>e.classList.contains('calendar-weekend')),false);
  assert.equal(await page.locator('.chronicle-day:not([aria-pressed=true])').first().evaluate(e=>getComputedStyle(e).borderTopColor),'rgba(0, 0, 0, 0)');
  await page.setViewportSize({width:320,height:640});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
});

test('Primary controls retain readable contrast across all character themes',{timeout:60000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  for(const theme of ['graphite','velvet','champagne','gunmetal'])f.store.setBaseTheme(f.store.createPhone('Fixture contrast '+theme),theme);
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  for(const theme of ['graphite','velvet','champagne','gunmetal']){
    await page.locator('.phone-card-shell').filter({hasText:'Fixture contrast '+theme}).getByRole('button',{name:'Анкета персонажа'}).click();
    const button=page.getByRole('button',{name:'Редактировать анкету',exact:true});await button.waitFor();
    const contrast=await button.evaluate(e=>{
      const luminance=color=>{
        const values=color.match(/[\d.]+/g).slice(0,3).map(n=>Number(n)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
        return .2126*values[0]+.7152*values[1]+.0722*values[2];
      };
      const css=getComputedStyle(e),a=luminance(css.backgroundColor),b=luminance(css.color);
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    });
    assert.ok(contrast>=4.5,theme+' contrast '+contrast);
    await page.locator('#back').click();
  }
});

test('Lock screen keeps compact clocks, readable dates and glass shortcuts in every theme',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const themes=['graphite','velvet','champagne','gunmetal'];
  for(const theme of themes){const id=f.store.createPhone('Fixture '+theme);f.store.setBaseTheme(id,theme);}
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},isVersionAtLeast(){return true},isFullscreen:true,safeAreaInset:{top:28,bottom:12},contentSafeAreaInset:{top:44,bottom:12},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  await page.goto(f.origin);
  for(const theme of themes){
    await page.getByRole('button',{name:'Fixture '+theme,exact:true}).click();
    await page.locator('.lock-screen').waitFor();
    assert.equal(await page.locator('body').getAttribute('data-clock-style'),theme);
    for(const viewport of [{width:320,height:640},{width:393,height:852}]){
      await page.setViewportSize(viewport);
      const clock=page.locator('.lock-time'),box=await clock.boundingBox();
      assert.ok(box.y>=72 && box.y+box.height<viewport.height*.30,theme+' clock inside upper safe region');
      assert.ok(parseFloat(await clock.evaluate(e=>getComputedStyle(e).fontSize))<=viewport.width*.161);
      const date=await page.locator('.lock-date').textContent();
      if(theme!=='gunmetal'){
        assert.equal(date,date[0].toLocaleUpperCase('ru-RU')+date.slice(1).toLocaleLowerCase('ru-RU'));
        assert.equal(await page.locator('.lock-date').evaluate(e=>getComputedStyle(e).textTransform),'none');
      }
      for(const button of await page.locator('.lock-shortcut').all()){
        const rect=await button.boundingBox();
        assert.ok(rect.width>=44&&rect.height>=44);
        assert.equal(await button.evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(16, 19, 24, 0.35)');
        assert.equal(await button.locator('svg').evaluate(e=>getComputedStyle(e).strokeWidth),'1.6px');
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await page.evaluate(()=>window.__back());
    await page.locator('.phone-picker').waitFor();
  }
});

test('Dossier uses a neutral archive canvas, compact version selector and readable facts',{timeout:60000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture Editorial');f.store.setBaseTheme(id,'velvet');
  f.store.saveDossier(id,null,{age:'27',occupation:'Fixture occupation',biography:'Fixture biography'},true);
  f.store.saveDossier(id,'2026-01-03',{age:'28',occupation:'Fixture dated occupation'},true);
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:320,height:680},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},setHeaderColor(c){window.headerColor=c},setBackgroundColor(c){window.bgColor=c},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);await page.locator('.phone-card').waitFor();
  assert.equal(await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundImage),'none');
  await page.getByRole('button',{name:'Анкета персонажа'}).click();
  await page.getByText('Fixture occupation',{exact:true}).waitFor();
  assert.equal(await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(9, 10, 13)');
  assert.equal(await page.evaluate(()=>window.bgColor),'#090a0d');
  assert.equal(await page.locator('.dossier-content').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  const portrait=await page.locator('.dossier-portrait').boundingBox();
  assert.ok(portrait.width>=104);
  assert.match(await page.locator('.dossier-identity h1').evaluate(e=>getComputedStyle(e).fontFamily),/Georgia/);
  const primary=await page.locator('.dossier-open-phone').evaluate(e=>getComputedStyle(e).backgroundColor);
  const secondary=await page.locator('.dossier-edit').evaluate(e=>getComputedStyle(e).backgroundColor);
  assert.notEqual(primary,secondary);
  for(const control of await page.locator('.dossier-actions button,.dossier-tabs button,.dossier-version-row').all()){
    assert.ok((await control.boundingBox()).height>=44);
  }
  for(const width of [320,393]){
    await page.setViewportSize({width,height:680});
    const textFits=await page.locator('.dossier-actions button,.dossier-tabs button').evaluateAll(nodes=>nodes.every(node=>{
      const r=node.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(node);
      const text=range.getBoundingClientRect();
      return text.left>=r.left-1&&text.right<=r.right+1&&text.top>=r.top-1&&text.bottom<=r.bottom+1;
    }));
    assert.equal(textFits,true,'all dossier action and tab labels remain visible at '+width);
    assert.ok(await page.locator('.dossier-tabs button').evaluateAll(nodes=>nodes.every(n=>getComputedStyle(n).whiteSpace==='nowrap')));
  }
  await page.setViewportSize({width:320,height:680});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.locator('.dossier-versions').evaluate(e=>e.open),false);
  assert.equal(await page.getByLabel('Сюжетная дата',{exact:true}).isVisible(),false);
  await page.getByText('Сюжетная версия',{exact:true}).click();
  await enterHandsetDate(page,'Сюжетная дата','2026-01-03');
  await page.getByText('Fixture dated occupation',{exact:true}).waitFor();
  assert.equal(await page.locator('.dossier-version-value').innerText(),'03.01.2026\n›');
  await page.getByText('Сюжетная версия',{exact:true}).click();
  await page.getByRole('button',{name:'Без даты',exact:true}).click();
  await page.getByText('Fixture occupation',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Биография',exact:true}).click();
  await page.getByText('Fixture biography',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Редактировать анкету',exact:true}).click();
  await page.getByRole('textbox',{name:'Возраст',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});

test('navigation stays responsive with two stalled portraits, slow wallpapers and a transient gateway failure',{timeout:60000},async t=>{
  const f=await makeFixture();
  let browser,releasePortraits,releaseLock,releaseHome;
  const portraitsGate=new Promise(r=>releasePortraits=r),lockGate=new Promise(r=>releaseLock=r),homeGate=new Promise(r=>releaseHome=r);
  t.after(async()=>{releasePortraits();releaseLock();releaseHome();try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const {inspectImage}=await import('../server/store.mjs');
  const sharp=(await import('sharp')).default;
  const makeImage=async (id,color,kind)=>{
    const a=f.store.createAlbum(id,'Fixture media '+kind,false);
    const bytes=await sharp({create:{width:24,height:16,channels:3,background:color}}).png().toBuffer();
    const image=f.store.savePhoto(a,bytes,await inspectImage(bytes)).id;
    f.store.setAppearance(id,kind,image,null);
    return image;
  };
  const a=f.store.createPhone('Fixture background A'),b=f.store.createPhone('Fixture background B'),id=f.store.createPhone('Fixture foreground');
  const portraitIds=[await makeImage(a,'#999999','avatar'),await makeImage(b,'#888888','avatar')];
  const lock=await makeImage(id,'#777777','lockscreen'),home=await makeImage(id,'#666666','wallpaper');
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  let portraits=0,lockRequests=0,homeRequests=0,appearanceRequests=0,writeRequests=0;
  await page.route('**/api/albums/**/photos/**',async r=>{
    const path=new URL(r.request().url()).pathname;
    if(portraitIds.some(n=>path.endsWith('/'+n+'/portrait'))){portraits++;await portraitsGate;}
    else if(path.endsWith('/'+lock+'/screen')){lockRequests++;await lockGate;}
    else if(path.endsWith('/'+home+'/screen')){homeRequests++;await homeGate;}
    await r.continue().catch(()=>{});
  });
  await page.route('**/api/phones/'+id+'/appearance',async r=>{
    if(++appearanceRequests===1){await r.fulfill({status:502,body:''});return;}
    await r.continue();
  });
  await page.route('**/api/phones',async r=>{
    if(r.request().method()==='POST'){writeRequests++;await r.fulfill({status:502,body:''});return;}
    await r.continue();
  });
  await page.goto(f.origin);
  const target=page.getByRole('button',{name:/Fixture foreground/});
  await target.waitFor();
  assert.equal(await page.locator('.phone-card:has(.picker-avatar[hidden]) .portrait-initial:visible').count(),2);
  await target.click();
  await page.locator('.lock-screen').waitFor({timeout:800});
  assert.equal(appearanceRequests,2,'one retry of the safe read');
  assert.equal(portraits,2,'two background requests still held');
  await page.waitForFunction(()=>document.querySelector('.lock-screen')?.dataset.wallpaperState==='loading');
  for(let n=0;n<30&&!lockRequests;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(lockRequests,1,'active lock image uses reserved slot');
  assert.match(await page.locator('.lock-screen').evaluate(el=>getComputedStyle(el,'::after').backgroundImage),/radial-gradient/);
  assert.equal(await page.locator('.lock-screen').getAttribute('data-wallpaper-state'),'loading');
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.launcher').waitFor({timeout:650});
  assert.equal(await page.locator('.launcher-wallpaper').getAttribute('data-wallpaper-state'),'loading');
  assert.equal(await page.locator('.launcher-wallpaper').evaluate(e=>getComputedStyle(e,'::before').opacity),'1');
  for(let n=0;n<50&&!homeRequests;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(homeRequests,1,'home image starts while both portraits and the abandoned lock response remain held');
  releaseLock();
  releaseHome();
  await page.waitForFunction(()=>document.querySelector('.launcher-wallpaper')?.dataset.wallpaperState==='ready');
  releasePortraits();
  await page.locator('#back').click();
  await page.locator('#back').click();
  await page.getByText('+ Добавить персонажа',{exact:true}).click();
  await page.getByRole('textbox',{name:'Имя персонажа'}).fill('Fixture not replayed');
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.getByText('Не удалось выполнить запрос (502).',{exact:true}).waitFor();
  assert.equal(writeRequests,1,'mutations are never retried');
});

test('personal startup overlaps authorized reads and Tact loads participants only on demand',{timeout:60000},async t=>{
  const f=await makeFixture();
  let browser,releaseContext;
  const gate=new Promise(r=>releaseContext=r);
  t.after(async()=>{releaseContext();try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const space=f.store.personalFor(String(AUTHOR)).store;
  space.createPhone('Fixture own phone','self');
  space.createPhone('Fixture personal character','character');
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  let contextRequests=0,listRequests=0;
  await page.route('**/api/personal/context',async r=>{contextRequests++;await gate;await r.continue().catch(()=>{});});
  await page.route('**/api/personal/phones',async r=>{if(r.request().method()==='GET')listRequests++;await r.continue();});
  await page.goto(f.origin+'/?space=personal');
  for(let n=0;n<100&&(!contextRequests||!listRequests);n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(contextRequests,1);
  assert.equal(listRequests,1,'list request does not wait for context response');
  assert.equal(await page.locator('.phone-card').count(),0,'no personal data rendered before scope is ready');
  releaseContext();
  await page.getByRole('heading',{name:'Моё пространство',exact:true}).waitFor();
  await page.getByRole('button',{name:'Fixture own phone',exact:true}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=messenger]').first().click();
  await page.locator('.chat-list').waitFor();
  const panel=page.getByRole('button',{name:'Новый чат',exact:true});
  await panel.waitFor();
  assert.equal(listRequests,1,'opening Tact does not fetch the participant directory');
  await panel.click();
  await page.getByRole('checkbox',{name:'Fixture personal character',exact:true}).waitFor();
  assert.equal(listRequests,2,'fresh participant directory requested on demand');
  assert.equal(await page.getByRole('button',{name:'Создать чат',exact:true}).isEnabled(),true);
});

test('Still: author creates profile and Галерея publication; reader cannot author interactions',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const p=f.store.createPhone('Fixture Social'),album=f.store.createAlbum(p,'Fixture media',false);
  const a=(await f.login(AUTHOR)).cookie;
  const uploaded=await f.request('/api/albums/'+album+'/photos',{cookie:a,method:'POST',bytes:f.image});
  assert.equal(uploaded.status,201);
  async function client(user){
    const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    const page=await adultFixturePage(context);
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);
    await page.getByRole('button',{name:/Fixture Social/}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('.app-library-handle').click();
    await page.locator('[data-kind=social]').click();
    return page;
  }
  const page=await client(AUTHOR);
  const nonexistent=await f.request('/api/phones/'+p+'/still/posts/'+p,{cookie:a});
  assert.equal(nonexistent.status,404,'the missing-profile feed intentionally returns 404');
  const ownFeedRequests=[];
  page.on('request',request=>{if(/\/still\/posts\/\d+(?:\?|$)/.test(request.url()))ownFeedRequests.push(request.url());});
  await page.getByRole('button',{name:'Мой профиль',exact:true}).click();
  await page.getByText('Профиль ещё не создан',{exact:true}).waitFor();
  await page.getByLabel('Никнейм',{exact:true}).waitFor();
  assert.deepEqual(ownFeedRequests,[],'uncreated own profile must not request a nonexistent profile feed');
  assert.equal(await page.locator('#header>span:visible').count(),0);
  await page.getByText('Найти профиль',{exact:true}).click();
  await page.getByRole('searchbox',{name:'Профили Still'}).fill('missing');
  await page.getByText('Ничего не найдено.',{exact:true}).waitFor();
  await page.locator('#back').click();
  assert.equal(await page.locator('.still-directory').evaluate(e=>e.open),false);
  await page.getByLabel('Никнейм',{exact:true}).fill('fixture_social');
  await page.getByLabel('Описание профиля').fill('Fixture bio');
  await page.getByRole('button',{name:'Сохранить профиль',exact:true}).click();
  await page.getByRole('heading',{name:'@fixture_social',exact:true}).waitFor();
  await page.getByText('Новая публикация',{exact:true}).click();
  await page.getByLabel('Подпись',{exact:true}).fill('Fixture Still post');
  await enterHandsetDate(page,'Дата и время публикации','2026-01-02T10:00');
  await page.getByRole('checkbox',{name:'Только автор',exact:true}).uncheck();
  await page.locator('.still-media-choice').first().click();
  await page.getByRole('button',{name:'Опубликовать',exact:true}).click();
  await page.getByText('Fixture Still post',{exact:true}).waitFor();
  const image=page.locator('.still-carousel img').first();
  await image.waitFor();
  assert.match(await image.getAttribute('src'),/\/screen$/);
  await image.evaluate(e=>e.decode());
  const reader=await client(READER);
  await reader.getByText('Fixture Still post',{exact:true}).waitFor();
  assert.equal(await reader.getByText('Новая публикация',{exact:true}).count(),0);
  assert.equal(await reader.locator('.still-post .still-editor').count(),0);
  await reader.locator('#back').click();
  await reader.locator('.app-library-handle').click();
  await reader.locator('[data-kind=notes]').click();
  await reader.getByRole('button',{name:'Still',exact:true}).click();
  await reader.locator('.chronicle-event').filter({hasText:'@fixture_social'}).click();
  await reader.getByText('Fixture Still post',{exact:true}).waitFor();
});

test('Моё пространство Tact: start a labeled private scenario with a universe character',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const canon=f.store.createPhone('Fixture Вселенная Hero');
  const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await adultFixturePage(context);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:'Моё пространство',exact:true}).click();
  await page.getByText('+ Создать свой телефон',{exact:true}).click();
  await page.getByRole('textbox',{name:'Имя владельца телефона'}).fill('Fixture Self');
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.getByRole('button',{name:'Fixture Self',exact:true}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=messenger]').first().click();
  assert.equal(await page.locator('.tact-guest-create').isVisible(),false);
  await page.getByRole('button',{name:'Архив',exact:true}).click();
  assert.equal(await page.locator('.tact-guest-create').isVisible(),false);
  await page.getByRole('button',{name:'Новый чат',exact:true}).click();
  await page.getByRole('button',{name:'Новый чат с персонажем вселенной',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Архив',exact:true}).isVisible(),false);
  await page.getByLabel('Поиск персонажей вселенной').fill('Fixture');
  await page.getByRole('radio',{name:'Fixture Вселенная Hero',exact:true}).check();
  await page.getByRole('button',{name:'Начать личный сценарий',exact:true}).click();
  await page.getByText('Вне канона · ручной сценарий',{exact:true}).waitFor();
  await page.getByLabel('Сообщение',{exact:true}).fill('Fixture hello');
  await page.getByRole('button',{name:'Добавить',exact:true}).click();
  await page.getByText('Fixture hello',{exact:true}).waitFor();
  if(!await page.locator('.tact-author-context').evaluate(e=>e.open))await page.getByLabel('Параметры сообщения',{exact:true}).click();
  await chooseHandset(page,'Отправитель',{label:'Fixture Вселенная Hero · роль персонажа'});
  await page.getByLabel('Сообщение',{exact:true}).fill('Fixture authored response');
  await page.getByRole('button',{name:'Добавить',exact:true}).click();
  await page.getByText('Fixture authored response',{exact:true}).waitFor();
  assert.equal(await page.locator('.chat-message.incoming').count(),1);
  assert.equal(await page.locator('.chat-message.outgoing').count(),1);
  await page.locator('#back').click();
  await page.getByText('Вне канона · личный сценарий',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Fixture Вселенная Hero',exact:true}).click();
  await page.getByText('Fixture authored response',{exact:true}).waitFor();
  assert.equal(f.store.conversations(canon,'author').length,0);
});

test('Галерея: three visible previews count before originals, even on a late acknowledgement', {timeout:30000},async t=>{
  const f=await makeFixture();
  let browser,release,releaseAck;
  const originals=new Promise(resolve=>{release=resolve;});
  const pending=new Promise(resolve=>{releaseAck=resolve;});
  t.after(async()=>{release();releaseAck();await browser?.close();f.server.closeAllConnections();await f.close();});
  const id=f.store.createPhone('Preview fixture');
  const album=f.store.createAlbum(id,'Preview album',true);
  const {inspectImage}=await import('../server/store.mjs');
  const {default:sharp}=await import('sharp');
  for(const image of [f.image,f.image2,await sharp(f.image).resize(50,50).png().toBuffer()]){
    f.store.savePhoto(album,image,await inspectImage(image));
  }
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:360,height:800}});
  page.setDefaultTimeout(5000);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({
    contentType:'text/javascript',
    body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'
  }));
  const marks=[];
  await page.route('**/original',async route=>{await originals;await route.continue().catch(()=>{});});
  await page.route('**/viewed',async route=>{
    marks.push(route.request().url());
    if(marks.length===3)await pending;
    await route.continue();
  });
  await page.goto(f.origin);
  await page.locator('.phone-card').click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=gallery]').first().click();
  await page.getByRole('button',{name:/Preview album/}).click();
  await page.locator('.tile').first().waitFor();
  assert.equal(await page.locator('.unseen-dot').count(),3);
  assert.equal(marks.length,0);
  for(let i=0;i<3;i++){
    const seen=page.waitForRequest(r=>r.url().endsWith('/viewed'));
    if(!i)await page.locator('.tile').first().click();
    else await page.locator('.film-frame').nth(i).click();
    await seen;
    assert.equal(await page.locator('#photo').getAttribute('data-media-state'),'preview');
    assert.ok(await page.locator('#photo').evaluate(e=>e.naturalWidth>0));
    if(i<2)await page.waitForFunction(n=>document.querySelectorAll('.unseen-dot').length===n,2-i);
  }
  assert.equal(new Set(marks).size,3);
  await page.locator('#closeViewer').click();
  await page.locator('#back').click();
  await page.locator('.album-card').first().waitFor();
  assert.deepEqual(await page.locator('.album-card .unseen-badge').allTextContents(),['1','1']);
  releaseAck();
  await page.waitForFunction(()=>!document.querySelector('.album-card .unseen-badge'));
  release();
  assert.equal(marks.length,3);
  await page.reload();
  await page.locator('.phone-card').waitFor();
  assert.equal(await page.locator('.phone-card .unseen-badge').count(),0);
});

test('public reader opens assigned private appearance but never its source album', {timeout:30000},async t=>{
  const f=await makeFixture({publicReaders:true});
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const {inspectImage}=await import('../server/store.mjs');
  const id=f.store.createPhone('Fixture public appearance'),album=f.store.createAlbum(id,'Fixture private album',true);
  const photo=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id;
  for(const kind of ['avatar','wallpaper','lockscreen'])f.store.setAppearance(id,kind,photo);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(OUTSIDER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.locator('.picker-avatar[data-appearance-state=ready]').waitFor();
  await page.getByRole('button',{name:/Fixture public appearance/}).click();
  await page.locator('.lock-screen[data-wallpaper-state=ready]').waitFor();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.launcher-wallpaper[data-wallpaper-state=ready]').waitFor();
  await page.locator('.launcher [data-kind=gallery]').first().click();
  await page.locator('.album-card').first().waitFor();
  assert.equal(await page.getByText('Fixture private album',{exact:true}).count(),0);
});

test('gallery transfers: single, selected, whole album and late response preserve current route',{timeout:45000},async t=>{
  const f=await makeFixture();let browser,release;
  const gate=new Promise(r=>release=r);
  t.after(async()=>{release();try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture transfer phone'),a=f.store.createAlbum(id,'Fixture source',false),b=f.store.createAlbum(id,'Fixture target',false),c=f.store.createAlbum(id,'Fixture final',false);
  const {inspectImage}=await import('../server/store.mjs');
  const first=f.store.savePhoto(a,f.image,await inspectImage(f.image)).id,second=f.store.savePhoto(a,f.image2,await inspectImage(f.image2)).id;
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:/Fixture transfer phone/}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.launcher [data-kind=gallery]').first().click();
  const openAlbum=name=>page.locator('.album-card').filter({hasText:name}).click();
  const ids=album=>f.store.photos(album,Number.MAX_SAFE_INTEGER).map(p=>p.id).sort((a,b)=>a-b);
  async function move(target){
    const form=page.locator('.album-transfer:visible');
    await chooseHandset(page,'Целевой альбом',String(target),form);
    await form.getByRole('button',{name:'Выполнить',exact:true}).click();
    await page.locator('#galleryConfirmAccept').click();
  }
  const thumbnailReads=[];
  await page.route('**/api/albums/**/photos/**/thumbnail',r=>{thumbnailReads.push(new URL(r.request().url()).pathname);return r.continue();});
  await openAlbum('Fixture source');
  await page.waitForFunction(()=>document.querySelectorAll('.tile img[data-thumb-state=ready]').length===2);
  const oldThumbs=await page.locator('.tile').evaluateAll(nodes=>Object.fromEntries(nodes.map(e=>[e.dataset.photoId,e.querySelector('img').src])));
  await page.locator('.tile[data-photo-id="'+first+'"]').click();
  await page.getByLabel('Действия с фото',{exact:true}).click();
  await page.getByRole('button',{name:'Перенести / копировать',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('#filmstrip img[data-thumb-state=ready]').length===2);
  const initialReads=thumbnailReads.filter(path=>path.endsWith('/'+second+'/thumbnail')).length;
  let appearanceHeld,allowAppearance,listStarted;
  const appearanceGate=new Promise(r=>allowAppearance=r),held=new Promise(r=>appearanceHeld=r),listed=new Promise(r=>listStarted=r);
  t.after(()=>allowAppearance());
  let afterMove=false;
  await page.route('**/api/phones/'+id+'/appearance',async r=>{
    if(afterMove){appearanceHeld();await appearanceGate;}return r.continue();
  });
  await page.route('**/api/albums/'+a+'/photos',r=>{if(afterMove)listStarted();return r.continue();});
  afterMove=true;
  await move(b);
  await held;
  let timer;
  try{await Promise.race([listed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Album listing blocked by appearance request')),3000);})]);}
  finally{clearTimeout(timer);allowAppearance();}
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Обработано фотографий: 1');afterMove=false;
  assert.deepEqual(ids(a),[second]);assert.deepEqual(ids(b),[first]);
  assert.equal(await page.locator('#viewer').evaluate(e=>e.open),false);
  assert.equal(await page.locator('.tile').count(),1);
  assert.equal(await page.locator('.tile img').getAttribute('src'),oldThumbs[second],'unchanged source tile reuses decoded thumbnail');
  assert.equal(thumbnailReads.filter(path=>path.endsWith('/'+second+'/thumbnail')).length,initialReads,'unchanged source photo is not downloaded again');
  await page.locator('#back').click();
  await openAlbum('Fixture target');
  await page.locator('.tile img').waitFor();
  assert.equal(await page.locator('.tile img').getAttribute('src'),oldThumbs[first],'moved tile reuses decoded thumbnail after fresh target listing');
  await page.locator('#back').click();
  await openAlbum('Fixture source');
  await page.getByRole('button',{name:'Выбрать',exact:true}).click();
  await page.getByRole('button',{name:'Выбрать загруженные',exact:true}).click();
  await page.getByRole('button',{name:'Перенести / копировать выбранные',exact:true}).click();
  await move(b);
  await page.waitForFunction(()=>document.querySelector('body').dataset.screen==='photos'&&!document.querySelector('#root .album-transfer')&&!document.querySelector('.tile')&&!!document.querySelector('#root .grid'));
  assert.deepEqual(ids(a),[]);assert.deepEqual(ids(b),[first,second].sort((a,b)=>a-b));
  await page.locator('#back').click();
  await page.getByLabel('Управление альбомом Fixture target',{exact:true}).click();
  await move(c);
  await page.waitForFunction(()=>document.querySelector('body').dataset.screen==='albums'&&!document.querySelector('.album-editor[open]'));
  assert.deepEqual(ids(b),[]);assert.deepEqual(ids(c),[first,second].sort((a,b)=>a-b));
  // Delay a committed transfer response while leaving the entire phone.
  let arrived,finished;const started=new Promise(r=>arrived=r),done=new Promise(r=>finished=r);
  await page.route('**/api/albums/'+c+'/transfer',async r=>{
    const response=await r.fetch();arrived();await gate;
    try{await r.fulfill({response});}finally{finished();}
  });
  await page.getByLabel('Управление альбомом Fixture final',{exact:true}).click();
  await move(a);await started;
  await page.locator('#back').click();await page.locator('.launcher').waitFor();
  await page.locator('#back').click();await page.locator('.lock-screen').waitFor();
  await page.locator('#back').click();await page.locator('.phone-card').first().waitFor();
  release();await done;await page.waitForTimeout(100);
  assert.equal(await page.locator('body').getAttribute('data-screen'),'phones');
  assert.deepEqual(ids(c),[]);assert.deepEqual(ids(a),[first,second].sort((a,b)=>a-b));
  assert.doesNotMatch(await page.locator('#status').textContent(),/Cannot read properties of null/);
  assert.deepEqual(errors,[]);
});

test('gallery: late date save must not reopen an album after navigation',{timeout:30000},async t=>{
  const f=await makeFixture();let browser,release;
  const gate=new Promise(r=>release=r);
  t.after(async()=>{release();try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture stale gallery'),album=f.store.createAlbum(id,'Fixture dated album',false);
  const {inspectImage}=await import('../server/store.mjs');
  f.store.savePhoto(album,f.image,await inspectImage(f.image));
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  let arrived,finished;const started=new Promise(r=>arrived=r),done=new Promise(r=>finished=r);
  await page.route('**/api/albums/**/photos/**/dates',async r=>{
    const response=await r.fetch();arrived();await gate;
    try{await r.fulfill({response});}finally{finished();}
  });
  await page.goto(f.origin);
  await page.getByRole('button',{name:/Fixture stale gallery/}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.launcher [data-kind=gallery]').first().click();
  await page.getByRole('button',{name:/Fixture dated album/}).click();
  await page.locator('.tile').first().click();
  await page.getByLabel('Действия с фото',{exact:true}).click();
  await page.getByRole('button',{name:'Даты',exact:true}).click();
  await enterHandsetDate(page,'Дата в истории','2026-01-03',page.locator('#viewer'));
  await page.getByRole('button',{name:'Сохранить даты',exact:true}).click();await started;
  await page.locator('#closeViewer').click();await page.locator('#back').click();
  await page.locator('.album-card').first().waitFor();
  release();await done;await page.waitForTimeout(100);
  assert.equal(await page.locator('body').getAttribute('data-screen'),'albums');
  assert.equal(await page.locator('#viewer').evaluate(e=>e.open),false);
  assert.doesNotMatch(await page.locator('#status').textContent(),/Cannot read properties of null/);
  assert.deepEqual(errors,[]);
});

test('appearance settings defer closed previews and retain stable loading and denial feedback',{timeout:30000},async t=>{
  const f=await makeFixture();let browser,release;
  const gate=new Promise(r=>release=r);
  t.after(async()=>{release();try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture preview feedback'),album=f.store.createAlbum(id,'Fixture appearance',false);
  const {inspectImage}=await import('../server/store.mjs');
  const lock=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id;
  const home=f.store.savePhoto(album,f.image2,await inspectImage(f.image2)).id;
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  const requests=[];
  await page.route('**/api/albums/**/photos/**',async r=>{
    const path=new URL(r.request().url()).pathname;requests.push(path);
    await gate;
    if(path.endsWith('/'+home+'/screen'))return r.fulfill({status:403,body:''});
    await r.continue().catch(()=>{});
  });
  await page.goto(f.origin);await page.getByRole('button',{name:/Fixture preview feedback/}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=settings]').first().click();
  const group=page.locator('details.settings-group').filter({has:page.getByText('Обои и аватар',{exact:true})});
  await group.locator('summary').click();
  assert.equal(await group.getByText('Не выбрано',{exact:true}).count(),3);
  await group.locator('summary').click();
  f.store.setAppearance(id,'lockscreen',lock,null);f.store.setAppearance(id,'wallpaper',home,null);
  await page.evaluate(()=>{document.querySelector('.appearance-settings').dataset.testBeforeResume='true';window.dispatchEvent(new Event('pagehide'));window.dispatchEvent(new Event('pageshow'));});
  await page.waitForFunction(()=>document.querySelector('.appearance-settings')&&!document.querySelector('.appearance-settings').dataset.testBeforeResume);
  assert.equal(await group.locator('summary').evaluate(e=>e.parentElement.open),false);
  assert.deepEqual(requests,[],'closed settings must not fetch assigned media');
  assert.equal(await group.locator('[data-appearance-path]').count(),0);
  const advanced=page.locator('details.settings-group').filter({has:page.getByText('Порядок и кадрирование',{exact:true})});
  await advanced.locator(':scope > summary').click();
  assert.equal(await advanced.locator('.crop-preview[data-appearance-path]').count(),0);
  await advanced.locator(':scope > summary').click();
  await group.locator('summary').click();
  const frames=group.locator('.appearance-preview-frame');
  const before=await frames.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height));
  const ratios=await frames.evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return r.height/r.width;}));
  assert.equal(ratios.length,3);
  assert.ok(ratios.slice(0,2).every(r=>Math.abs(r-16/9)<0.04));
  assert.ok(Math.abs(ratios[2]-1)<0.04);
  await page.waitForFunction(()=>document.querySelectorAll('.appearance-preview[data-appearance-state=pending]').length===2);
  assert.equal(await group.getByText('Загрузка…',{exact:true}).filter({visible:true}).count(),2);
  await page.waitForTimeout(100);
  release();
  await group.locator('.appearance-preview[data-appearance-state=ready]').waitFor();
  await group.locator('.appearance-preview[data-appearance-state=fallback]').waitFor({state:'attached'});
  assert.equal(await group.getByText('Изображение недоступно',{exact:true}).filter({visible:true}).count(),1);
  assert.deepEqual(await frames.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height)),before);
  assert.equal(requests.filter(path=>path.endsWith('/'+home+'/screen')).length,1,'denial is not retried');
  assert.equal(await group.getByText('Назначено',{exact:true}).count(),2);
  await page.evaluate(()=>{document.querySelector('.appearance-settings').dataset.testBeforeResume='true';window.dispatchEvent(new Event('pagehide'));window.dispatchEvent(new Event('pageshow'));});
  await page.waitForFunction(()=>document.querySelector('.appearance-settings')&&!document.querySelector('.appearance-settings').dataset.testBeforeResume);
  assert.equal(await group.locator(':scope > summary').evaluate(e=>e.parentElement.open),true,'opened settings remain open after fresh authorization');
  await group.locator('.appearance-preview[data-appearance-state=ready]').waitFor();
  await group.getByRole('button',{name:'Сбросить: Экран блокировки',exact:true}).click();
  await group.getByText('Не выбрано',{exact:true}).filter({visible:true}).nth(1).waitFor();
  assert.equal(await group.locator(':scope > summary').evaluate(e=>e.parentElement.open),true);
  assert.equal(await group.getByText('Назначено',{exact:true}).count(),1);
  await group.locator('[data-appearance-kind=wallpaper]').getByRole('button',{name:'Кадрировать',exact:true}).click();
  const crop=advanced.locator('.crop-editor').filter({has:page.getByText('Кадрирование рабочего стола',{exact:true})});
  await crop.locator('.crop-preview[data-appearance-state=fallback]').waitFor();
  assert.equal(await crop.getByText('Изображение недоступно',{exact:true}).isVisible(),true);
  assert.equal(await crop.getByRole('button',{name:'Сохранить кадрирование'}).isDisabled(),true);
  await crop.getByRole('button',{name:'Отмена',exact:true}).click();
  assert.equal(await page.evaluate(id=>JSON.parse(localStorage.getItem('velour.display.v1.'+id)||'{}').homeCrop??null,id),null);
  await page.locator('#back').click();
  await page.locator('#back').click();
  await page.locator('.launcher').waitFor();
});

test('bright wallpaper contrast adapts without altering saved launcher layout',{timeout:45000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const sharp=(await import('sharp')).default,{inspectImage}=await import('../server/store.mjs');
  for(const [name,theme,lockColor,homeColor] of [['Light','velvet','#ffffff','#080808'],['Dark','gunmetal','#080808','#ffffff']]){
    const id=f.store.createPhone('Fixture contrast '+name),album=f.store.createAlbum(id,'Fixture contrast',false);
    f.store.setBaseTheme(id,theme);
    for(const [kind,color] of [['lockscreen',lockColor],['wallpaper',homeColor]]){
      const bytes=await sharp({create:{width:64,height:112,channels:3,background:color}}).png().toBuffer();
      const info=await inspectImage(bytes);
      const photo=f.store.savePhoto(album,bytes,info,{confirmedSha:info.sha}).id;
      assert.ok(photo);f.store.setAppearance(id,kind,photo,null);
    }
  }
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},reducedMotion:'reduce'});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  const shadows={};
  for(const [name,expectedLock,expectedHome] of [['Light','strong','standard'],['Dark','standard','strong']]){
    const card=page.locator('.phone-card').filter({hasText:'Fixture contrast '+name});
    await card.click({timeout:5000});
    const lock=page.locator('.lock-screen');
    await lock.locator('.lock-time').waitFor();
    await page.waitForFunction(()=>document.querySelector('.lock-screen')?.dataset.wallpaperState==='ready');
    assert.equal(await lock.getAttribute('data-wallpaper-contrast'),expectedLock);
    shadows[expectedLock]=await lock.locator('.lock-time').evaluate(e=>getComputedStyle(e).textShadow);
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    const wall=page.locator('.launcher-wallpaper');
    await page.waitForFunction(()=>document.querySelector('.launcher-wallpaper')?.dataset.wallpaperState==='ready');
    assert.equal(await wall.getAttribute('data-wallpaper-contrast'),expectedHome);
    const launcher=page.locator('.launcher'),keys=await launcher.locator('.app').evaluateAll(nodes=>nodes.map(n=>n.dataset.kind));
    const chevron=page.locator('.library-chevron');assert.equal(await chevron.evaluate(e=>getComputedStyle(e).opacity),'1');
    assert.equal(await chevron.evaluate(e=>getComputedStyle(e).width),'10px');
    await page.setViewportSize({width:320,height:640});
    assert.deepEqual(await launcher.locator('.app').evaluateAll(nodes=>nodes.map(n=>n.dataset.kind)),keys);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    assert.equal(await wall.getAttribute('data-wallpaper-contrast'),null);
    await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
    await page.waitForFunction(()=>document.querySelector('.launcher-wallpaper')?.dataset.wallpaperState==='ready');
    assert.equal(await page.locator('.launcher-wallpaper').getAttribute('data-wallpaper-contrast'),expectedHome);
    await page.locator('#back').click();
    await page.locator('#back').click();await page.locator('.phone-picker').waitFor();
    const hit=await page.locator('.phone-dossier-action').first().boundingBox();assert.ok(hit.width>=48&&hit.height>=48);
    await page.setViewportSize({width:393,height:852});
  }
  assert.notEqual(shadows.strong,shadows.standard);
});

test('late appearance selection cannot navigate after native deactivation',{timeout:30000},async t=>{
  const f=await makeFixture();let browser,release;
  const gate=new Promise(r=>release=r);
  t.after(async()=>{release();try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture stale selection'),other=f.store.createPhone('Fixture current selection');
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},onEvent(name,fn){const events=(window.__events??={}),previous=events[name];events[name]=(...args)=>{previous?.(...args);fn(...args)}},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  let requested=false,responded=false;
  await page.route('**/api/phones/'+id+'/appearance',async r=>{
    requested=true;await gate;
    await r.continue().catch(()=>{});
  });
  page.on('response',r=>{if(new URL(r.url()).pathname==='/api/phones/'+id+'/appearance')responded=true;});
  await page.goto(f.origin);
  await page.getByRole('button',{name:/Fixture stale selection/}).click();
  for(let n=0;n<50&&!requested;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(requested,true);
  await page.evaluate(()=>{window.__events.deactivated();window.dispatchEvent(new Event('focus'));});
  release();
  for(let n=0;n<50&&!responded;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(responded,true);
  await page.waitForFunction(()=>!document.querySelector('.phone-card[aria-busy=true]'));
  assert.equal(await page.locator('body').getAttribute('data-screen'),'phones');
  await page.evaluate(()=>{document.querySelector('.phone-picker').dataset.oldEntry='true';window.__events.activated();});
  await page.waitForFunction(()=>document.querySelector('.phone-picker')&&!document.querySelector('.phone-picker').dataset.oldEntry);
  await page.getByRole('button',{name:/Fixture current selection/}).click();
  await page.locator('.lock-screen').waitFor();
  assert.equal(await page.locator('body').getAttribute('data-screen'),'lock');
  assert.equal(await page.locator('.lock-screen').count(),1);
  await page.evaluate(()=>window.__back());
  await page.locator('.phone-picker').waitFor();
  assert.ok(other);
});

test('scoped coauthor gets editing controls only inside an assigned canonical phone',{timeout:45000},async t=>{
  let grants=[];
  const f=await makeFixture({editablePhonesFor:id=>id===String(READER)?grants:[]});
  let browser;t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const own=f.store.createPhone('Scoped Fixture'),other=f.store.createPhone('Other Fixture');
  f.store.createAlbum(own,'Scoped private',true);f.store.createAlbum(other,'Other private',true);
  grants=[own];
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await adultFixturePage(context);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  async function gallery(name){
    await page.goto(f.origin);
    await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
    assert.equal(await page.getByText('+ Добавить персонажа',{exact:true}).count(),0);
    await page.getByRole('button',{name:new RegExp(name)}).click();
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
    await page.locator('[data-kind=gallery]').first().click();
    await page.getByRole('heading',{name:'Frames',exact:true}).waitFor();
  }
  await gallery('Scoped Fixture');
  await page.getByRole('button',{name:/Scoped private/}).waitFor();
  assert.equal(await page.getByText('Новый альбом',{exact:true}).count(),1);
  await page.getByRole('button',{name:/Scoped private/}).click();
  await page.getByText('Добавить фотографии',{exact:true}).waitFor();
  await gallery('Other Fixture');
  assert.equal(await page.getByRole('button',{name:/Other private/}).count(),0);
  assert.equal(await page.getByText('Новый альбом',{exact:true}).count(),0);
});

test('walnut theme keeps a brass four-column wallpaper-first home and serif clock',{timeout:60000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture walnut');f.store.setBaseTheme(id,'walnut');
  const other=f.store.createPhone('Fixture untouched');f.store.setBaseTheme(other,'graphite');
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.getByRole('button',{name:'Fixture walnut',exact:true}).click();
  await page.locator('.lock-screen').waitFor();
  assert.equal(await page.locator('body').getAttribute('data-clock-style'),'walnut');
  assert.match(await page.locator('.lock-time').evaluate(e=>getComputedStyle(e).fontFamily),/Times New Roman/);
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  const launcher=page.locator('.launcher');await launcher.waitFor();
  assert.equal(await launcher.getAttribute('data-columns'),'4');
  assert.equal(await launcher.getAttribute('data-app-placement'),'bottom');
  assert.equal(await launcher.getAttribute('data-home-material'),'glass');
  assert.equal(await launcher.locator('.apps .app').count(),8);
  assert.equal(await launcher.locator('.dock .app').count(),4);
  assert.equal(await launcher.locator('.widgets').count(),0);
  assert.equal(await launcher.locator('.apps .app-icon').first().evaluate(e=>getComputedStyle(e).color),'rgb(224, 187, 128)');
  assert.equal(await launcher.locator('[data-kind=calendar] .app-icon').evaluate(e=>getComputedStyle(e).color),'rgb(243, 217, 174)');
  for(const viewport of [{width:320,height:640},{width:393,height:852}]){
    await page.setViewportSize(viewport);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const apps=await launcher.locator('.apps').boundingBox(),dock=await launcher.locator('.dock').boundingBox();
    assert.ok(apps.y+apps.height<=dock.y && dock.y+dock.height<=viewport.height+1);
  }
  await launcher.locator('[data-kind=settings]').click();
  await page.getByRole('button',{name:'Орех',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Орех',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(f.store.phoneAppearance(other,'author').theme,'graphite');
});

test('Галерея reuses decoded thumbnails only after a fresh authorized album read',{timeout:30000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture cache'),album=f.store.createAlbum(id,'Fixture visible',false);
  const {inspectImage}=await import('../server/store.mjs');
  f.store.savePhoto(album,f.image,await inspectImage(f.image));
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',
    body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  let reads=0;
  await page.route('**/api/albums/'+album+'/photos',r=>{reads++;return r.continue();});
  await page.goto(f.origin);
  await page.locator('.phone-card').click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=gallery]').first().click();
  const card=page.getByRole('button',{name:/Fixture visible/});
  await card.click();
  const tile=page.locator('.tile img');
  await tile.waitFor();
  await tile.evaluate(async e=>{await e.decode();window.__firstThumbnail=e;});
  await page.waitForFunction(()=>window.__firstThumbnail?.complete);
  await page.locator('#back').click();
  await card.click();
  await tile.waitFor();
  assert.equal(await tile.evaluate(e=>e===window.__firstThumbnail),true);
  assert.equal(reads,2);
  assert.equal(f.store.updateAlbum(album,{restricted:true}),'ok');
  await page.locator('#back').click();
  await page.locator('.album-card').first().waitFor();
  assert.equal(await card.count(),0);
  assert.equal(await page.locator('img[data-gallery-path*="/albums/'+album+'/"]').count(),0);
});

test('native archive navigation restores entry and album scroll, and calendar selection is phone scoped',{timeout:45000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture navigation A'),other=f.store.createPhone('Fixture navigation B');
  for(let i=0;i<8;i++){f.store.createPhone('Fixture extra '+i);f.store.createAlbum(id,'Fixture album '+i,false);}
  browser=await chromium.launch();
  const page=await adultFixturePage(browser,{viewport:{width:320,height:640},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',
    body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},isVersionAtLeast(){return true},isFullscreen:true,disableVerticalSwipes(){window.__swipes=false},enableVerticalSwipes(){window.__swipes=true},BackButton:{show(){},hide(){},onClick(fn){window.__back=fn}}}};'}));
  const back=()=>page.evaluate(()=>window.__back());
  const scroll=()=>page.locator('#archive-viewport').evaluate(e=>e.scrollTop);
  await page.goto(f.origin);await page.locator('.phone-card').first().waitFor();
  assert.equal(await page.evaluate(()=>window.__swipes),false);
  await page.locator('.phone-card').last().click();await page.locator('.lock-screen').waitFor();
  await back();await page.locator('.phone-picker').waitFor();
  assert.ok(await scroll()>0,'return retains entry position');
  await page.getByRole('button',{name:'Fixture navigation A',exact:true}).click();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=calendar]').first().click();
  assert.equal(await page.evaluate(()=>window.__swipes),false,'calendar must not collapse native Mini App');
  const currentMonth=async()=>(await page.locator('.chronicle-day[aria-pressed=true]').getAttribute('aria-label')).slice(0,7);
  const initialMonth=await currentMonth();
  const monthAfter=delta=>{
    const d=new Date(initialMonth+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+delta);
    return d.toISOString().slice(0,7);
  };
  const cdp=await page.context().newCDPSession(page);
  async function swipeMonth(dx,dy){
    const box=await page.locator('.chronicle-calendar-grid').boundingBox();
    assert.ok(box);
    const x=Math.round(box.x+box.width/2-dx/2),y=Math.round(box.y+Math.min(box.height/2,115)-dy/2);
    const event=async(type,xx,yy)=>cdp.send('Input.dispatchTouchEvent',{
      type,touchPoints:type==='touchEnd'?[]:[{x:Math.round(xx),y:Math.round(yy),id:1}]
    });
    await event('touchStart',x,y);
    for(let i=1;i<=5;i++)await event('touchMove',x+dx*i/5,y+dy*i/5);
    await event('touchEnd',x+dx,y+dy);
  }
  await swipeMonth(-120,0);
  assert.equal(await currentMonth(),monthAfter(1),'left swipe advances exactly one month');
  await swipeMonth(120,0);
  assert.equal(await currentMonth(),initialMonth,'right swipe returns one month');
  await swipeMonth(0,-70);
  assert.equal(await currentMonth(),initialMonth,'vertical scrolling does not change month');
  const day=page.locator('.chronicle-day:not([aria-pressed=true]):not(:disabled)').first();
  const tapped=await day.getAttribute('aria-label');await day.tap();
  assert.equal(await page.locator('.chronicle-day[aria-pressed=true]').getAttribute('aria-label'),tapped,'tap still selects date');
  await page.getByRole('button',{name:'Следующий месяц',exact:true}).click();
  const chosen=await page.locator('.chronicle-day[aria-pressed=true]').getAttribute('aria-label');
  await back();await page.locator('.launcher').waitFor();
  await page.locator('[data-kind=calendar]').first().click();
  assert.equal(await page.locator('.chronicle-day[aria-pressed=true]').getAttribute('aria-label'),chosen);
  await back();await page.locator('.launcher').waitFor();
  await page.locator('[data-kind=gallery]').first().click();
  await page.getByRole('button',{name:/Fixture album 7/}).click();
  await page.getByText('В этом альбоме пока нет фотографий.',{exact:true}).waitFor();await back();
  await page.locator('.album-card').first().waitFor();
  assert.ok(await scroll()>0,'return retains album list position');
  assert.equal(await page.evaluate(()=>window.__swipes),false);
  await back();await page.locator('.launcher').waitFor();await back();await page.locator('.lock-screen').waitFor();await back();await page.locator('.phone-picker').waitFor();
  await page.getByRole('button',{name:'Fixture navigation B',exact:true}).click();await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('[data-kind=calendar]').first().click();
  assert.notEqual(await page.locator('.chronicle-day[aria-pressed=true]').getAttribute('aria-label'),chosen);
  assert.ok(other);
});


test('Dossier relationships: authorized exact targets, glass tabs and return to reading', {timeout:90000}, async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const source=f.store.createPhone('Fixture Source'),target=f.store.createPhone('Fixture Target');
  f.store.createPhone('Fixture Duplicate');f.store.createPhone('Fixture Duplicate');
  const alias=f.store.createPhone('Fixture Alias');
  const text=['Fixture Target — Fixture ally.\nFixture description.[^1]','Fixture Missing — Fixture acquaintance.\nUnlinked text.','Fixture Duplicate — Fixture ambiguous.','Fixture Source — Fixture self.','Fixture Full Name — Fixture linked.','Unstructured legacy text.',...Array.from({length:6},(_,i)=>'Fixture unknown '+i+' — Fixture status.\n'+('Neutral prose. '.repeat(5)))].join('\n\n');
  f.store.saveDossier(source,null,{relationships:text,relationshipLinks:JSON.stringify([['Fixture Full Name — Fixture linked.',alias]]),sources:'1 | Fixture evidence | https://example.com/record | Fixture note'},true);
  f.store.saveDossier(target,null,{age:'29'},true);
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(10000);
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.locator('.phone-card-shell').filter({hasText:'Fixture Source'}).getByRole('button',{name:'Анкета персонажа'}).click();
  await page.getByRole('button',{name:'Связи',exact:true}).click();
  const profile=page.getByRole('button',{name:'Анкета: Fixture Target'});
  const device=page.getByRole('button',{name:'Телефон: Fixture Target'});
  await profile.waitFor();
  assert.equal(await page.locator('button.dossier-relation-profile').count(),2);
  assert.equal(await page.locator('button.dossier-relation-phone').count(),2);
  assert.equal(await page.getByText('Unstructured legacy text.',{exact:true}).count(),1);
  await page.getByRole('link',{name:'Fixture description — открыть источник'}).click();
  await page.getByRole('dialog',{name:'Fixture evidence'}).getByRole('button',{name:'Закрыть'}).click();
  for(const width of [320,393,1440]){
    await page.setViewportSize({width,height:852});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const css=await page.locator('.dossier-tabs').evaluate(e=>{const c=getComputedStyle(e);return {background:c.backgroundColor,blur:c.backdropFilter,radius:c.borderRadius};});
    assert.ok(['rgba(0, 0, 0, 0)','rgba(20, 28, 37, 0.78)'].includes(css.background));
    assert.equal(css.radius,'14px');
    assert.ok((await device.boundingBox()).width>=44);
  }
  await page.setViewportSize({width:393,height:852});
  await profile.scrollIntoViewIfNeeded();
  await profile.click();
  await page.getByRole('heading',{name:'Fixture Target',exact:true}).waitFor();
  await page.locator('#back').click();
  await profile.waitFor();
  assert.equal(await page.getByRole('button',{name:'Связи',exact:true}).getAttribute('aria-pressed'),'true');
  await device.click();
  await page.locator('.lock-screen').waitFor();
  await page.getByRole('button',{name:'Открыть телефон',exact:true}).click();
  await page.locator('.launcher').waitFor();
  await page.locator('#back').click();
  await page.locator('.lock-screen').waitFor();
  await page.locator('#back').click();
  await profile.waitFor();
  assert.equal(await page.getByRole('heading',{name:'Fixture Source',exact:true}).count(),1);
  assert.equal(await page.getByRole('button',{name:'Связи',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Анкета: Fixture Full Name'}).click();
  await page.getByRole('heading',{name:'Fixture Alias',exact:true}).waitFor();
  await page.locator('#back').click();
  await profile.waitFor();
  const authorPage=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await authorPage.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await authorPage.goto(f.origin);
  await authorPage.locator('.phone-card-shell').filter({hasText:'Fixture Source'}).getByRole('button',{name:'Анкета персонажа'}).click();
  await authorPage.getByRole('button',{name:'Редактировать анкету'}).click();
  await authorPage.getByText('Привязки персонажей',{exact:true}).click();
  const choice=authorPage.getByRole('button',{name:'Привязка: Fixture Full Name',exact:true});
  await choice.waitFor();assert.equal(await choice.getAttribute('data-value'),String(alias));
  await chooseHandset(authorPage,'Привязка: Fixture Full Name',String(target));
  await authorPage.getByRole('button',{name:'Сохранить анкету'}).click();
  await authorPage.getByRole('button',{name:'Связи',exact:true}).click();
  await authorPage.getByRole('button',{name:'Анкета: Fixture Full Name'}).click();
  await authorPage.getByRole('heading',{name:'Fixture Target',exact:true}).waitFor();
});


test('Dossier header: compact plain status and species, full evidence stays in profile',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const normal=f.store.createPhone('Fixture Compact'),empty=f.store.createPhone('Fixture Empty'),long=f.store.createPhone('Fixture Long'),duplicate=f.store.createPhone('Fixture Duplicate');
  const fields={status:'Fixture status[^1]',species:'Fixture species · Fixture lineage[^1]',clan:'Fixture organization[^1]',sources:'1 | Fixture evidence | https://example.com/record | Fixture note'};
  f.store.saveDossier(normal,null,fields,true);
  f.store.saveDossier(empty,null,{clan:'Fixture organization'},true);
  f.store.saveDossier(long,null,{status:'Fixture long narrative statement that should stay only in the full dossier',species:'Предположение: Fixture uncertain species'},true);
  f.store.saveDossier(duplicate,null,{status:'Fixture same',species:'Fixture same · Fixture lineage'},true);
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  const open=async name=>{
    await page.locator('.phone-card-shell').filter({hasText:name}).getByRole('button',{name:'Анкета персонажа'}).click();
    await page.getByRole('heading',{name,exact:true}).waitFor();
  };
  const status=page.locator('.dossier-status');
  await open('Fixture Compact');
  assert.equal(await status.textContent(),'Fixture status · Fixture species');
  assert.equal(await status.locator('a,button').count(),0);
  assert.equal(await page.locator('.dossier-editorial-fact').filter({has:page.getByText('Клан / организация',{exact:true})}).locator('a.dossier-citation').count(),1);
  assert.equal(await page.locator('.dossier-editorial-fact').filter({has:page.getByText('Раса',{exact:true})}).locator('a.dossier-citation').count(),1);
  for(const width of [320,393,1440]){
    await page.setViewportSize({width,height:852});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok(await status.evaluate(e=>e.scrollWidth<=e.clientWidth));
  }
  await page.getByRole('button',{name:'Редактировать анкету'}).click();
  for(const [label,key] of [['Статус','status'],['Раса','species'],['Клан / организация','clan']]){
    assert.equal(await page.getByRole('textbox',{name:label,exact:true}).inputValue(),fields[key]);
  }
  await page.getByRole('button',{name:'Отмена',exact:true}).click();
  await status.waitFor();
  await page.locator('#back').click();
  for(const name of ['Fixture Empty','Fixture Long']){
    await open(name);assert.equal(await status.count(),0);await page.locator('#back').click();
  }
  await open('Fixture Duplicate');assert.equal(await status.textContent(),'Fixture same');
});

test('Dossier psychology info buttons keep neutral archive paint in every phone theme',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const themes=['graphite','velvet','champagne','gunmetal','walnut'];
  const fields={mbti:'ISTP',enneagram:'6w5',chronotype:'Fixture morning',temperament:'Fixture temperament',tactility:'Fixture touch',sociality:'Fixture sociality',selfEsteem:'Fixture esteem',humor:'Fixture humor'};
  for(const theme of themes){
    const id=f.store.createPhone('Fixture '+theme);
    assert.ok(f.store.setBaseTheme(id,theme));
    f.store.saveDossier(id,null,fields,true);
  }
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  for(const theme of themes){
    await page.locator('.phone-card-shell').filter({hasText:'Fixture '+theme}).getByRole('button',{name:'Анкета персонажа'}).click();
    await page.getByRole('heading',{name:'Fixture '+theme,exact:true}).waitFor();
    assert.equal(await page.locator('body').getAttribute('data-phone-theme'),theme);
    const controls=page.locator('.dossier-psychology-info');
    assert.equal(await controls.count(),8);
    const paint=await controls.evaluateAll(nodes=>nodes.map(node=>{
      const s=getComputedStyle(node);return [s.backgroundColor,s.borderColor,s.color,s.width,s.height];
    }));
    for(const style of paint)assert.deepEqual(style,['rgba(0, 0, 0, 0)','rgba(83, 97, 115, 0.533)','rgb(186, 196, 206)','28px','28px'],theme);
    const trigger=page.getByRole('button',{name:'Пояснение: Тип личности',exact:true});
    await trigger.click();
    const dialog=page.getByRole('dialog',{name:'Тип личности · ISTP'});
    await dialog.getByText('Что означает',{exact:true}).waitFor();
    const close=dialog.getByRole('button',{name:'Закрыть'});
    const paintClose=await close.evaluate(e=>{const c=getComputedStyle(e);return [c.backgroundColor,c.color,c.width,c.height]});
    assert.deepEqual(paintClose,['rgba(0, 0, 0, 0)','rgb(186, 196, 206)','44px','44px'],theme);
    await close.click();
    const tabs=await page.locator('.dossier-tabs').evaluate(e=>{
      const b=e.querySelector('[aria-pressed=true]'),c=getComputedStyle(b);
      return [getComputedStyle(e).backgroundColor,c.backgroundColor,c.color,getComputedStyle(b,'::after').backgroundColor];
    });
    assert.ok(['rgba(0, 0, 0, 0)','rgba(20, 28, 37, 0.78)'].includes(tabs[0]),theme);
    assert.deepEqual(tabs.slice(1),['rgba(0, 0, 0, 0)','rgb(176, 203, 227)','rgb(176, 203, 227)'],theme);
    assert.equal(await trigger.evaluate(e=>e===document.activeElement),true);
    await page.locator('#back').click();
    await page.locator('.phone-card-shell').first().waitFor();
  }
});

test('Dossier long explanation keeps header and close visible while content scrolls',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch({headless:true});
  const id=f.store.createPhone('Fixture Dialog');
  assert.ok(f.store.setBaseTheme(id,'champagne'));
  f.store.saveDossier(id,null,{
    mbti:'ENTJ',selfEsteem:'Fixture long heading with additional descriptive words and a second phrase',
    selfEsteemExplanation:('Fixture explanatory paragraph. '.repeat(12)).trim()+'[^1][^2][^3]',
    selfEsteemProvenance:'interpretation',
    sources:Array.from({length:3},(_,i)=>(i+1)+' | Fixture evidence '+(i+1)+' | https://example.com/record/'+(i+1)+' | '+('Fixture source note. '.repeat(12)).trim()).join('\n')
  },true);
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(fn){window.fixtureNativeBack=fn}}}};'}));
  await page.goto(f.origin);
  await page.locator('.phone-card-shell').filter({hasText:'Fixture Dialog'}).getByRole('button',{name:'Анкета персонажа'}).click();
  const trigger=page.getByRole('button',{name:'Пояснение: Самооценка',exact:true});
  const dialog=page.locator('.dossier-source-dialog');
  for(const [width,height] of [[320,568],[393,852],[640,360],[1440,900]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>{
      document.body.classList.add('telegram-fullscreen');
      document.body.style.setProperty('--velour-native-top','88px');
      document.body.style.setProperty('--velour-native-bottom','32px');
      document.body.style.setProperty('--velour-native-left','8px');
      document.body.style.setProperty('--velour-native-right','12px');
    });
    await trigger.click();
    await dialog.waitFor();
    const before=await dialog.evaluate(e=>{
      const r=e.querySelector('.dossier-source-close').getBoundingClientRect();
      return {x:r.x,y:r.y,width:r.width,height:r.height};
    });
    assert.ok(before.width>=44&&before.height>=44);
    const box=await dialog.boundingBox();
    assert.ok(box.x>=20&&box.x+box.width<=width-24&&box.y>=108&&box.y+box.height<=height-44);
    const result=await dialog.evaluate(e=>{
      const body=e.querySelector('.dossier-source-dialog-body')||e;
      body.scrollTop=body.scrollHeight;
      const r=e.querySelector('.dossier-source-close').getBoundingClientRect();
      const last=body.querySelector('.dossier-source-dialog-item:last-child');
      const end=last.getBoundingClientRect(),scroll=body.getBoundingClientRect();
      return {x:r.x,y:r.y,top:body.scrollTop,max:body.scrollHeight-body.clientHeight,outer:e.scrollTop,
        hit:e.querySelector('.dossier-source-close').contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
        bottomGap:scroll.bottom-end.bottom,overflow:body.scrollWidth>body.clientWidth};
    });
    assert.ok(result.max>0,'long text actually scrolls');
    assert.ok(Math.abs(result.top-result.max)<=1);
    assert.ok(Math.abs(before.x-result.x)<1&&Math.abs(before.y-result.y)<1,'close control must not move');
    assert.equal(result.outer,0);
    assert.equal(result.hit,true);
    assert.ok(result.bottomGap>=10,'last paragraph fully visible with bottom breathing room');
    assert.equal(result.overflow,false);
    if(width===393)await page.keyboard.press('Escape');
    else if(width===640)await page.evaluate(()=>window.fixtureNativeBack());
    else await dialog.getByRole('button',{name:'Закрыть'}).click();
    await dialog.waitFor({state:'detached'});
    assert.equal(await trigger.evaluate(e=>e===document.activeElement),true);
  }
  await page.setViewportSize({width:393,height:852});
  await trigger.click();await dialog.waitFor();
  await page.setViewportSize({width:393,height:440});
  await page.waitForTimeout(100);
  const contracted=await dialog.boundingBox();
  assert.ok(contracted.y>=108&&contracted.y+contracted.height<=396,'open dialog fits contracted viewport');
  await dialog.locator('.dossier-source-dialog-body').evaluate(e=>e.scrollTop=e.scrollHeight);
  await dialog.getByRole('button',{name:'Закрыть'}).click();await dialog.waitFor({state:'detached'});
  await page.getByRole('button',{name:'Пояснение: Тип личности',exact:true}).click();
  await dialog.waitFor();
  assert.ok((await dialog.boundingBox()).height<600,'short dialog remains compact');
  await dialog.getByRole('button',{name:'Закрыть'}).click();
  await dialog.waitFor({state:'detached'});
});

test('Dossier native tab anchor remains stable from long to short sections',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture Reading Anchor');
  f.store.saveDossier(id,null,{
    fullName:'Fixture Anchor',status:'Fixture status',personality:'Neutral fixture personality. '.repeat(49),
    traits:'Neutral fixture traits. '.repeat(42),habits:'Neutral fixture habits. '.repeat(65),
    biography:'Short neutral biography.'
  },true);
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},isVersionAtLeast(){return true},isFullscreen:true,safeAreaInset:{top:28,bottom:24},contentSafeAreaInset:{top:44},onEvent(){},disableVerticalSwipes(){},enableVerticalSwipes(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  await page.goto(f.origin);
  await page.locator('.phone-dossier-action').first().click();
  await page.locator('.dossier-reading').waitFor();
  // Long narrative values are collapsed by default; open them before
  // measuring the deep-reading to short-tab transition.
  await page.locator('.dossier-editorial-detail').evaluateAll(nodes=>nodes.forEach(node=>node.open=true));
  await page.waitForTimeout(100);
  const geometry=()=>page.evaluate(()=>{
    const scroller=document.querySelector('#archive-viewport'),reading=document.querySelector('.dossier-reading'),tabs=document.querySelector('.dossier-tabs');
    return {y:scroller.scrollTop,top:scroller.getBoundingClientRect().top,reading:reading.getBoundingClientRect().top,tabs:tabs.getBoundingClientRect().top};
  });
  const start=await geometry();
  const anchor=start.y+start.reading-start.top-8;
  await page.evaluate(()=>{const s=document.querySelector('#archive-viewport');s.scrollTop=s.scrollHeight;});
  await page.waitForTimeout(100);
  await page.evaluate(()=>{const s=document.querySelector('#archive-viewport');s.scrollTop-=30;});
  await page.waitForFunction(()=>document.querySelector('.dossier-tabs').dataset.scrollChrome==='floating',null,{timeout:5000});
  const deep=await geometry(),opened=await page.locator('.dossier-editorial-detail[open]').count();
  await page.getByRole('button',{name:'Биография',exact:true}).click();
  await page.getByText('Short neutral biography.',{exact:true}).waitFor();
  const short=await geometry();
  assert.ok(Math.abs(short.y-Math.max(0,anchor))<=2,'short tab anchors at reading start, not document start');
  assert.ok(short.tabs>=short.top-1);
  await page.getByRole('button',{name:'Профиль',exact:true}).click();
  const long=await geometry();
  assert.ok(Math.abs(long.y-deep.y)<=2,'switch back restores independent reading position');
  assert.equal(await page.locator('.dossier-editorial-detail[open]').count(),opened);
  await page.getByRole('button',{name:'Профиль',exact:true}).click();
  assert.ok(Math.abs((await geometry()).y-long.y)<=2,'reselect does not jump');
});

test('appearance catalog retains 34 authorized portraits across navigation and clears revoked refs',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const {inspectImage}=await import('../server/store.mjs');const info=await inspectImage(f.image);
  const ids=[];
  for(let i=0;i<34;i++){
    const id=f.store.createPhone('Fixture Portrait '+String(i).padStart(2,'0')),album=f.store.createAlbum(id,'Fixture',false);
    const photo=f.store.savePhoto(album,f.image,info,{confirmedSha:info.sha}).id;
    assert.ok(photo);assert.equal(f.store.setAppearance(id,'avatar',photo),true);ids.push(id);
  }
  browser=await chromium.launch({headless:true});
  const page=await adultFixturePage(browser,{viewport:{width:393,height:852}});
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
  let requests=0;
  await page.route('**/api/albums/**/photos/**/portrait',r=>{requests++;return r.continue();});
  await page.goto(f.origin);
  await page.waitForFunction(()=>document.querySelectorAll('.picker-avatar[data-appearance-state=ready]').length===34);
  assert.equal(requests,34);
  await page.locator('.phone-dossier-action').first().click();
  await page.locator('.dossier-hero').waitFor();
  f.store.setAppearance(ids[1],'avatar',null);
  await page.locator('#back').click();
  await page.waitForFunction(()=>document.querySelectorAll('.picker-avatar[data-appearance-state=ready]').length===33);
  assert.equal(requests,34,'fresh catalog reuses remaining authorized memory URLs');
  assert.equal(await page.locator('.phone-card[data-phone-id="'+ids[1]+'"] .picker-avatar').count(),0);
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  assert.equal(await page.locator('.picker-avatar[src]').count(),0);
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await page.waitForFunction(()=>document.querySelectorAll('.picker-avatar[data-appearance-state=ready]').length===33);
  assert.equal(requests,67,'deactivation never reuses cleared private URLs');
});

test('symbolic wallpaper switch stays on lock and home, preserves story date and works at small widths',{timeout:90000},async t=>{
  const {wallpaperPairPolicy}=await import('../server/wallpaper-pairs.mjs');
  const {inspectImage}=await import('../server/store.mjs');
  const policy=wallpaperPairPolicy('{"1":{"before":null,"after":"2024-02-01","style":"heart"},"2":{"before":null,"after":"2024-02-01","style":"broken"}}');
  const f=await makeFixture({wallpaperPairFor:policy});let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const ids=[];
  for(const [name,theme] of [['Fixture A','velvet'],['Fixture B','champagne'],['Fixture C','graphite']]){
    const phone=f.store.createPhone(name),album=f.store.createAlbum(phone,'Shared',false);
    f.store.setTheme(phone,theme);const info1=await inspectImage(f.image),info2=await inspectImage(f.image2);const before=f.store.savePhoto(album,f.image,info1,{confirmedSha:info1.sha}).id,after=f.store.savePhoto(album,f.image2,info2,{confirmedSha:info2.sha}).id;assert.ok(before&&after);
    for(const kind of ['wallpaper','lockscreen']){f.store.setAppearance(phone,kind,before);f.store.setAppearance(phone,kind,after,'2024-02-01');}
    ids.push({phone,album,before,after});
  }
  browser=await chromium.launch({headless:true});
  for(const viewport of [{width:320,height:540},{width:393,height:852},{width:1280,height:800}]){
    const mobile=viewport.width<500;
    const context=await browser.newContext({viewport,deviceScaleFactor:1,isMobile:mobile,hasTouch:mobile});
    const page=await adultFixturePage(context);const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{platform:'+JSON.stringify(mobile?'android':'tdesktop')+',isFullscreen:'+mobile+',contentSafeAreaInset:{top:56},safeAreaInset:{top:24},initData:'+JSON.stringify(f.raw(READER))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(fn){window.fixtureBack=fn}}}};'}));
    await page.goto(f.origin);await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();
    assert.equal(await page.locator('.wallpaper-switch').count(),0);
    await page.locator('.phone-card[data-phone-id="1"]').click();
    const group=page.locator('.wallpaper-switch');await group.waitFor();
    assert.equal(await group.getAttribute('data-style'),'heart');
    const before=group.locator('[data-mode=before]'),after=group.locator('[data-mode=after]');
    const lock=page.locator('.lock-screen');
    const waitArt=async(node,id)=>{await node.waitFor();await page.waitForFunction(({selector,id})=>{const el=document.querySelector(selector);return el?.dataset.appearancePath?.includes('/photos/'+id+'/screen')&&el.dataset.wallpaperState==='ready';},{selector:node===lock?'.lock-screen':'.launcher-wallpaper',id});};
    await waitArt(lock,ids[0].before);const storyDate=await page.locator('.lock-date').textContent();
    const rect=await group.boundingBox(),dateRect=await page.locator('.lock-date').boundingBox();
    assert.ok(rect.x>=0&&rect.y>=(mobile?80:0)&&rect.x+rect.width<=viewport.width);
    assert.ok(rect.x+rect.width<=dateRect.x||rect.y+rect.height<=dateRect.y||dateRect.y+dateRect.height<=rect.y,'switch must not overlap lock date');
    assert.equal((await before.boundingBox()).width,44);
    await after.click();await waitArt(lock,ids[0].after);assert.equal(await page.locator('.lock-date').textContent(),storyDate);assert.equal(await after.getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:'Открыть телефон',exact:true}).first().click();
    const home=page.locator('.launcher-wallpaper');await waitArt(home,ids[0].after);assert.equal(await after.getAttribute('aria-pressed'),'true');
    const homeRect=await group.boundingBox(),calendar=await page.locator('.widgets .home-date').boundingBox();
    assert.ok(homeRect.x+homeRect.width<=calendar.x||homeRect.y+homeRect.height<=calendar.y,'switch must not overlap launcher date');
    await after.click();await waitArt(home,ids[0].before);assert.equal(await group.getAttribute('aria-label'),'Обои: по сюжету');
    await page.locator('.app[data-kind="gallery"]').first().click();await page.getByRole('heading',{name:'Frames',exact:true}).waitFor();assert.equal(await group.count(),0);
    await page.evaluate(()=>window.fixtureBack());await home.waitFor();await page.evaluate(()=>window.fixtureBack());await lock.waitFor();await waitArt(lock,ids[0].before);
    await page.evaluate(()=>window.fixtureBack());await page.locator('.phone-card[data-phone-id="2"]').click();await group.waitFor();assert.equal(await group.getAttribute('data-style'),'broken');assert.equal(await group.locator('[data-mode=after] svg path').count(),2);
    await page.evaluate(()=>window.fixtureBack());await page.locator('.phone-card[data-phone-id="3"]').click();await lock.waitFor();assert.equal(await group.count(),0);
    assert.deepEqual(errors,[]);await context.close();
  }
});

for(const locale of ['ru','en'])test('canonical author chooses explicit wallpaper images in settings; native Back remains the only immersive close ('+locale+')',{timeout:90000},async t=>{
  const {inspectImage}=await import('../server/store.mjs');
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  const id=f.store.createPhone('Fixture Pair'),album=f.store.createAlbum(id,'Fixture album',false);
  const a=f.store.savePhoto(album,f.image,await inspectImage(f.image)).id,b=f.store.savePhoto(album,f.image2,await inspectImage(f.image2)).id;
  for(const kind of ['lockscreen','wallpaper'])f.store.setAppearance(id,kind,a);
  f.store.setTheme(id,'velvet');
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:393,height:852},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await adultFixturePage(context);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',
    body:'window.Telegram={WebApp:{platform:"android",isFullscreen:false,isVersionAtLeast(){return true},initData:'+JSON.stringify(f.raw(AUTHOR))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(fn){window.fixtureBack=fn}}}};'}));
  await page.goto(f.origin);
  if(locale==='en'){
    await page.getByLabel('Меню аккаунта',{exact:true}).click();
    await page.getByRole('button',{name:'English',exact:true}).click();
    await page.getByRole('heading',{name:'Characters',exact:true}).waitFor();
  }
  await page.locator('.phone-card[data-phone-id="'+id+'"]').click();
  assert.equal(await page.locator('.wallpaper-switch').count(),0);
  await page.getByRole('button',{name:(locale==='en'?'Open phone':'Открыть телефон'),exact:true}).first().click();
  if(!await page.locator('[data-kind=settings]').first().isVisible())await page.locator('.app-library-handle').click();
  await page.locator('[data-kind=settings]').first().click();
  await page.getByText((locale==='en'?'Paired wallpapers':'Парные обои'),{exact:true}).click();
  await page.getByRole('button',{name:(locale==='en'?'Use current wallpapers for first set':'Взять текущие обои для первого комплекта')}).click();
  await chooseHandset(page,locale==='en'?'Heart style':'Вид сердечек','broken');
  for(const slot of ['after-lockscreen','after-wallpaper']){
    await page.locator('[data-slot="'+slot+'"]').click();
    await page.getByRole('button',{name:(locale==='en'?'Select photo ':'Выбрать фото ')+b,exact:true}).click();
  }
  await page.getByRole('button',{name:(locale==='en'?'Save sets':'Сохранить комплекты')}).click();
  await page.waitForFunction(label=>document.querySelector('#root').textContent.includes(label),locale==='en'?'Configured':'Настроены');
  assert.equal(f.store.wallpaperPairSelection(id,'author').pair.after.lockscreen.id,b);
  const pairSection=page.locator('.settings-group').filter({has:page.getByText((locale==='en'?'Paired wallpapers':'Парные обои'),{exact:true})});
  await pairSection.locator(':scope > summary').click();
  const advanced=page.locator('.settings-group').filter({has:page.getByText((locale==='en'?'Order and cropping':'Порядок и кадрирование'),{exact:true})});
  await advanced.locator(':scope > summary').click();
  const crop=advanced.locator('.crop-editor').first();
  await crop.locator(':scope > summary').click();
  const cropModal=crop.locator('dialog.crop-fullscreen[open]');await cropModal.waitFor();
  assert.ok(await cropModal.evaluate(e=>{const r=e.getBoundingClientRect();return r.width>=innerWidth-2&&r.height>=innerHeight-2;}),'crop editor is genuinely full screen');
  assert.equal(await advanced.locator('.settings-order-link').isVisible(),false);
  assert.equal(await advanced.locator('.crop-editor').nth(1).isVisible(),false);
  await chooseHandset(page,locale==='en'?'Lock screen cropping · set':'Кадрирование блокировки · комплект','after',crop);
  const preview=crop.locator('.crop-preview');
  await preview.locator('[aria-hidden=true]').first().waitFor();
  await page.waitForFunction(()=>document.querySelector('.crop-preview')?.dataset.appearanceState==='ready');
  await preview.scrollIntoViewIfNeeded();
  const touchBox=await preview.boundingBox(),cx=touchBox.x+touchBox.width/2,cy=touchBox.y+touchBox.height/2;
  const cdp=await context.newCDPSession(page);
  const fingers=radius=>[{x:cx-radius,y:cy,id:1},{x:cx+radius,y:cy,id:2}];
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:fingers(22)});
  for(const radius of [26,35,45])await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:fingers(radius)});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await cdp.detach();
  assert.equal(await crop.getByRole('button',{name:locale==='en'?'Lock screen cropping · mode':'Кадрирование блокировки · режим',exact:true}).getAttribute('data-value'),'zoom','two-touch pinch changes composition');
  await preview.focus();await page.keyboard.press('+');
  await page.evaluate(()=>window.fixtureBack());
  await cropModal.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(id=>JSON.parse(localStorage.getItem('velour.display.v1.'+id)||'{}').lockCropAfter??null,id),null);
  await crop.locator(':scope > summary').click();
  await preview.waitFor();
  await page.waitForFunction(()=>document.querySelector('.crop-preview')?.dataset.appearanceState==='ready');
  await preview.hover();await page.mouse.wheel(0,-240);
  await page.waitForFunction(label=>[...document.querySelectorAll('.crop-editor[open] select')].find(x=>x.dataset.choiceLabel===label)?.value==='zoom',locale==='en'?'Lock screen cropping · mode':'Кадрирование блокировки · режим');
  const box=await preview.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();await page.mouse.move(box.x+box.width/2+20,box.y+box.height/2+20,{steps:4});await page.mouse.up();
  await crop.getByRole('button',{name:(locale==='en'?'Save crop':'Сохранить кадрирование')}).click();
  const saved=await page.evaluate(id=>JSON.parse(localStorage.getItem('velour.display.v1.'+id)||'{}'),id);
  assert.equal(saved.lockCropAfter.photoId,b);assert.ok(saved.lockCropAfter.zoom>1);assert.equal(saved.lockCropBefore,undefined);
  await advanced.locator(':scope > summary').click();
  await page.evaluate(()=>window.fixtureBack());await page.locator('.launcher').waitFor();
  await page.locator('.wallpaper-switch[data-style=broken]').waitFor();
  await page.locator('.wallpaper-switch [data-mode=after]').click();
  await page.waitForFunction(id=>document.querySelector('.launcher-wallpaper')?.dataset.appearancePath?.includes('/photos/'+id+'/screen'),b);
  assert.equal(f.store.phoneAppearance(id,'author').wallpaper.id,a,'manual selection must not rewrite canonical wallpaper');
  await page.evaluate(()=>window.fixtureBack());await page.locator('.lock-screen').waitFor();
  await page.waitForFunction(({id,x,y})=>{const el=document.querySelector('.lock-screen');if(!el?.dataset.appearancePath?.includes('/photos/'+id+'/screen'))return false;const [px,py]=el.style.backgroundPosition.split(' ').map(parseFloat);return Math.abs(px-x)<.01&&Math.abs(py-y)<.01&&/px/.test(el.style.backgroundSize);},{id:b,x:saved.lockCropAfter.x,y:saved.lockCropAfter.y});
  await page.locator('.wallpaper-switch [data-mode=after]').click();
  await page.waitForFunction(id=>document.querySelector('.lock-screen')?.dataset.appearancePath?.includes('/photos/'+id+'/screen'),a);
  assert.doesNotMatch(await page.locator('.lock-screen').evaluate(e=>e.style.backgroundSize),/px/,'story wallpaper does not inherit second pair zoom');
  await page.getByRole('button',{name:(locale==='en'?'Open phone':'Открыть телефон'),exact:true}).first().click();
  await page.locator('[data-kind=gallery]').first().click();await page.getByRole('heading',{name:'Frames',exact:true}).waitFor();
  await page.getByRole('button',{name:/Fixture album/}).click();await page.locator('.tile').first().click();
  assert.equal(await page.locator('#closeViewer').isVisible(),false);
  await page.locator('#toggleViewerChrome').click();
  await page.waitForFunction(()=>document.querySelector('#viewer').classList.contains('immersive'));
  assert.equal(await page.locator('#closeViewer').isVisible(),false);
  await page.locator('#stage').tap();
  await page.waitForFunction(()=>!document.querySelector('#viewer').classList.contains('immersive'));
  await page.evaluate(()=>window.fixtureBack());assert.equal(await page.locator('#viewer').isVisible(),false);
  assert.deepEqual(errors,[]);await context.close();
});

test('Editorial finish: optional cover, authored biography timeline/illustration and grouped relationship portrait',{timeout:90000},async t=>{
  const f=await makeFixture();let browser;
  t.after(async()=>{try{await browser?.close();}finally{f.server.closeAllConnections();await f.close();}});
  browser=await chromium.launch();
  async function client(user){
    const page=await adultFixturePage(browser,{viewport:{width:393,height:852},isMobile:true,hasTouch:true});
    await page.route('https://telegram.org/js/telegram-web-app.js',r=>r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:'+JSON.stringify(f.raw(user))+',ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};'}));
    await page.goto(f.origin);await page.getByRole('heading',{name:'Персонажи',exact:true}).waitFor();return page;
  }
  const page=await client(AUTHOR);
  const albumPattern='**/api/phones/*/albums';
  await page.route(albumPattern,r=>r.request().method()==='POST'?r.fulfill({status:503,json:{error:'Fixture failure'}}):r.continue());
  await page.getByText('+ Добавить персонажа',{exact:true}).click();
  await page.getByRole('textbox',{name:'Имя персонажа'}).fill('Fixture Failed Cover');
  await page.getByLabel('Обложка персонажа (необязательно)').setInputFiles({name:'fixture-cover.png',mimeType:'image/png',buffer:f.image});
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await page.locator('.phone-card-shell').filter({hasText:'Fixture Failed Cover'}).waitFor();
  await page.getByText(/Персонаж создан. Обложка не назначена/).waitFor();
  assert.equal(f.store.phones('author').filter(p=>p.name==='Fixture Failed Cover').length,1);
  assert.equal(await page.locator('dialog.entry-create-dialog[open]').count(),0);
  await page.unroute(albumPattern);
  await page.getByText('+ Добавить персонажа',{exact:true}).click();
  await page.getByRole('textbox',{name:'Имя персонажа'}).fill('Fixture Editorial');
  await page.getByLabel('Обложка персонажа (необязательно)').setInputFiles({name:'fixture-cover.png',mimeType:'image/png',buffer:f.image});
  const localPreview=page.locator('.entry-cover-art img');
  await localPreview.waitFor({state:'visible'});assert.match(await localPreview.getAttribute('src'),/^blob:/);
  await page.getByRole('button',{name:'Убрать фото',exact:true}).click();
  assert.equal(await localPreview.getAttribute('src'),null);
  await page.getByLabel('Обложка персонажа (необязательно)').setInputFiles({name:'fixture-cover.png',mimeType:'image/png',buffer:f.image});
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  const card=page.locator('.phone-card-shell').filter({hasText:'Fixture Editorial'});
  await card.locator('img.picker-avatar[data-appearance-state=ready]').waitFor();
  const id=f.store.phones('author').find(p=>p.name==='Fixture Editorial').id;
  const cover=f.store.phoneAppearance(id,'author').avatar;
  assert.ok(cover);assert.equal(Boolean(f.store.album(cover.album_id,'author').restricted),true);
  assert.equal(f.store.album(cover.album_id,'reader'),null);
  const {inspectImage}=await import('../server/store.mjs');
  const album=f.store.createAlbum(id,'Editorial images',false);
  const photo=f.store.savePhoto(album,f.image2,await inspectImage(f.image2)).id;
  await card.getByRole('button',{name:'Анкета персонажа'}).click();
  await page.getByRole('button',{name:'Редактировать анкету'}).click();
  const biography=page.getByRole('textbox',{name:'История персонажа',exact:true});
  await biography.fill('Fixture narrative');
  await biography.evaluate(e=>e.setSelectionRange(e.value.length,e.value.length));
  await page.getByRole('button',{name:'Добавить раздел',exact:true}).first().click();
  await page.locator('dialog.handset-picker[open]').getByRole('textbox',{name:'Название',exact:true}).fill('Fixture chapter');
  await page.locator('dialog.handset-picker[open]').getByRole('button',{name:'Вставить',exact:true}).click();
  await page.getByRole('button',{name:'Добавить событие',exact:true}).first().click();
  await enterHandsetDate(page,'Дата события','2026-03-01');
  await page.getByRole('textbox',{name:'Название события',exact:true}).fill('Fixture event');
  await page.getByRole('button',{name:'Вставить событие',exact:true}).click();
  await page.getByRole('button',{name:'Добавить иллюстрацию',exact:true}).first().click();
  await page.locator('dialog.handset-picker[open]').getByRole('button',{name:'Выбрать фото '+photo,exact:true}).click();
  const relation=page.getByRole('textbox',{name:'Отношения и связи',exact:true});
  await relation.fill('Fixture contact — Fixture relation\nNeutral description.');
  await relation.evaluate(e=>e.setSelectionRange(0,0));
  await page.getByRole('button',{name:'Добавить группу',exact:true}).click();
  await page.locator('dialog.handset-picker[open]').getByRole('textbox',{name:'Название',exact:true}).fill('Fixture group');
  await page.locator('dialog.handset-picker[open]').getByRole('button',{name:'Вставить',exact:true}).click();
  await page.getByText('Привязки персонажей',{exact:true}).click();
  await page.getByRole('button',{name:'Портрет: Fixture contact',exact:true}).click();
  await page.locator('dialog.handset-picker[open]').getByRole('button',{name:'Выбрать фото '+photo,exact:true}).click();
  await page.getByRole('checkbox',{name:'Опубликовать эту версию для читателей'}).check();
  await page.getByRole('button',{name:'Сохранить анкету'}).click();
  await page.getByRole('button',{name:'Биография',exact:true}).click();
  await page.locator('.dossier-timeline-event time').waitFor();
  assert.equal(await page.locator('.dossier-timeline-event time').getAttribute('datetime'),'2026-03-01');
  await page.locator('.dossier-illustration img[data-appearance-state=ready]').waitFor();
  await page.getByRole('button',{name:'Связи',exact:true}).click();
  await page.locator('.dossier-relation-group').getByText('Fixture group',{exact:true}).waitFor();
  await page.locator('.dossier-relation-avatar img[data-appearance-state=ready]').waitFor();
  const reader=await client(READER);
  await reader.locator('.phone-card-shell').filter({hasText:'Fixture Editorial'}).getByRole('button',{name:'Анкета персонажа'}).click();
  await reader.getByRole('button',{name:'Биография',exact:true}).click();
  await reader.locator('.dossier-illustration img[data-appearance-state=ready]').waitFor();
  assert.equal(f.store.updateAlbum(album,{restricted:true}),'ok');
  await reader.evaluate(()=>{window.dispatchEvent(new Event('pagehide'));window.dispatchEvent(new Event('pageshow'));});
  await reader.waitForFunction(()=>document.querySelector('.dossier-timeline-event')&&!document.querySelector('.dossier-illustration'));
  await reader.getByRole('button',{name:'Связи',exact:true}).click();
  assert.equal(await reader.locator('.dossier-relation-avatar img').count(),0);
});
