// node --test tests/mbch-plan.test.cjs
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { staticServer } = require('./static-server.cjs');

test('MBCh imports registry rows and uses the same quantities on screen and in the plan', async t => {
  const server = staticServer(join(__dirname,'..'));
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  });
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width:1600,height:1040},reducedMotion:'reduce'});
  const url = process.env.INCUBATA_TEST_URL || `http://127.0.0.1:${server.address().port}/`;
  await context.grantPermissions(['clipboard-write','clipboard-read'],{origin:new URL(url).origin});
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const faults = [];
  page.on('pageerror',error => faults.push(error.message));
  await page.addInitScript(() => sessionStorage.setItem('incubata:intro','1'));
  await page.goto(url,{waitUntil:'domcontentloaded'});
  const reset = () => page.evaluate(() => {
    if ($('sheetDlg').open) $('sheetDlg').close();
    state.samples = [];
    state.series = [];
    state.cur = null;
    state.cmt = '';
    state.bioRepeats = 2;
    LV.cut.clear();
    LV.dil.clear();
    LV.ord?.clear();
    renderAll();
  });
  const paste = async text => {
    await page.evaluate(value => navigator.clipboard.writeText(value),text);
    await page.locator('#first').focus();
    await page.keyboard.press('Control+v');
  };
  const codes = () => page.locator('#rows .r-code').evaluateAll(inputs=>inputs.map(input=>input.value));
  const totals = () => page.evaluate(() => computeTotals(state.samples));
  const closePlan = () => page.locator('#lvClose').click();
  const openPlan = () => page.locator('[data-sheet]').click();
  const front = page.locator('#lvScale .lvp-front');
  const back = page.locator('#lvScale .lvp-back');

  await t.test('single and multirow Ctrl+V for IP and Stab',async () => {
    await paste('MP-IP-0000/26');
    assert.deepEqual(await codes(),['IP-0000']);
    await paste('Дата\tРегистрационный номер\tПартия\r\n08.12.2026\tMP–Stab–0142/26\t039426\r\n08.12.2026\tМР-ИП-0185/26\t581502');
    assert.deepEqual(await codes(),['IP-0000','IP-0185','Stab-0142']);
    assert.equal(await page.evaluate(() => nextCode('MP-Stab-0099/26')),'MP-Stab-0100/26');
  });

  await t.test('registry paste keeps BB sites and never treats embedded IP as its own sample', async () => {
    await reset();
    await paste('BB-BFS2-IP-0980/26');
    assert.deepEqual(await codes(), ['BB-BFS2-0980']);
    assert.equal(await page.locator('#rows .is-bb').count(), 1);
    await page.evaluate(() => navigator.clipboard.writeText('ВB–BFS3-IP-0981/26'));
    await page.locator('#rows .r-code').first().focus();
    await page.keyboard.press('Control+v');
    assert.deepEqual(await codes(), ['BB-BFS3-0981']);
    await reset();
    await paste([
      'Дата\tРегистрационный номер\tПартия',
      '15.12.2026\tBB-BFS1-IP-0979/26\t037029',
      'МР-ИП-5555/26\tBВ–BFS2‑IP−0980/26\t591807',
      'bb-bfs3-\u200bip-0981/1/26',
      'ВВ-ХИМ1-ИП-0982/26',
      'BB-XИM2\t039426\tIP-0983/26',
      'BB\tХИМ3\tIP-0984/26',
      'MP-IP-0985/26'
    ].join('\r\n'));
    assert.deepEqual(await codes(), [
      'BB-BFS1-0979','BB-BFS2-0980','BB-BFS3-0981/1','BB-ХИМ1-0982',
      'BB-ХИМ2-0983','BB-ХИМ3-0984','IP-0985'
    ]);
    assert.equal(await page.locator('#rows .is-bb').count(), 6);
    await reset();
  });

  await t.test('BB identifiers remain intact with mixed alphabets, nonprinting characters and table separators',async () => {
    const variants = await page.evaluate(() => {
      const bad = [];
      for (const prefix of ['BB','BВ','ВB','ВВ','bb','bв']) {
        for (const site of ['BFS1','BFS2','BFS3','ХИМ1','ХИМ2','ХИМ3']) {
          for (const sep of ['-', '\u200b‑', ' – ', '_', '\t']) {
            const raw = prefix + '-' + site + sep + 'IP-0980/26';
            const {codes} = parsePasted(raw,'IP');
            if (codes.length !== 1 || codes[0] !== 'BB-' + site + '-0980') bad.push([raw,codes]);
          }
        }
      }
      return bad;
    });
    assert.deepEqual(variants,[]);
  });


  await t.test('registry rows of every prefix skip batch numbers; Cyrillic D and Stab are recognised',async () => {
    const parse = text => page.evaluate(([value,prefix]) => parsePasted(value,prefix),[text,'PM']);
    assert.deepEqual((await parse('08.12.2026\tMP-FP-0010/26\t581502')).codes,['FP-0010']);
    assert.deepEqual((await parse('08.12.2026\tMP-D-0030/26\t039426')).codes,['D-0030']);
    assert.deepEqual((await parse('Дата\tКод\tПартия\n08.12.2026\tPM-0142\t039426\n08.12.2026\tPM-0143\t039427')).codes,['PM-0142','PM-0143']);
    assert.deepEqual((await parse('08.12.2026\tFP-0010/26\t581502\t12')).codes,['FP-0010']);
    assert.deepEqual((await parse('12\n13')).codes,['PM-12','PM-13']);
    assert.deepEqual((await parse('Д-0030\nМР-Д-0031/26\nСТАБ-0007')).codes,['D-0030','D-0031','Stab-0007']);
    const unknown = await parse('XYZ-12\nPM-0001');
    assert.deepEqual(unknown.codes,['PM-0001']);
    assert.deepEqual(unknown.skipped,['XYZ-12']);
    assert.equal(await page.evaluate(() => prefixOf('Д-0040')),'D');
    await reset();
    await paste('08.12.2026\tMP-FP-0010/26\t581502');
    assert.deepEqual(await codes(),['FP-0010']);
    await reset();
    await paste('МР-Д-0031/26\r\nД-0032');
    assert.deepEqual(await codes(),['D-0031','D-0032']);
    assert.equal((await totals()).bio.dz,2);
  });

  await t.test('PEP5 can wash membrane filters like any other diluent',async () => {
    await reset();
    await paste('BB-BFS1-0401\r\nBB-BFS1-0402');
    const first = page.locator('#rows .row').first();
    await first.locator('.w-liq').selectOption('pep5');
    const result = await totals();
    assert.equal(result.use.wash.pep5,1200);
    assert.equal(result.media.pep5,1200);
    await reset();
  });

  await t.test('paste reports the sample limit instead of failing silently',async () => {
    await reset();
    await page.evaluate(() => { setSeriesCount(MAX_SAMPLES - 1); });
    await paste('PM-0001\nPM-0002\nPM-0003');
    assert.equal(await page.evaluate(() => state.samples.length),await page.evaluate(() => MAX_SAMPLES));
    assert.match(await page.locator('#toastText').innerText(),/Вставлено проб: 1 из 3/);
    await paste('PM-0004\nPM-0005');
    assert.match(await page.locator('#toastText').innerText(),/Список полон/);
    await reset();
  });

  await t.test('repeats follow the lab rule: every filter is washed, two frits and funnels per sample',async () => {
    await reset();
    await paste('BB-BFS1-0401\r\nPM-0001/26\r\nPM-0002/26');
    const rows = page.locator('#rows .row');
    await rows.nth(1).locator('.r-fmt').selectOption('vial');
    await rows.nth(2).locator('.r-fmt').selectOption('vial');
    await page.evaluate(() => { state.samples[0].bbWashes = 5; renderAll(); });
    const x2 = await totals();
    assert.equal(x2.use.wash.nacl,2000,'BB ×2, 5 washes: 4 filters × 500 ml');
    assert.equal(x2.use.rinse.nacl,200,'100 ml NaCl inside each vial');
    assert.equal(x2.use.ctrl.nacl,50);
    assert.equal(x2.bio.tsaPlates,BIO_CONTROL_PLATES+6);
    assert.equal(x2.bio.filters,2+12);
    assert.equal(x2.bio.frits,6);
    assert.equal(x2.bio.funnels,6);
    assert.equal(x2.bio.filterPacks,1);
    assert.equal(await page.locator('.t-rep').isHidden(),false);
    await page.locator('#tPlan [data-repeats="1"]').click();
    const x1 = await totals();
    assert.equal(x1.use.wash.nacl,1000,'BB ×1, 5 washes: 2 filters × 500 ml');
    assert.equal(x1.bio.tsaPlates,BIO_CONTROL_PLATES+3);
    assert.equal(x1.bio.filters,2+6);
    assert.match(await page.locator('#totBody').innerText(),/на промывку, 1 повторность/);
    assert.match(await page.locator('#totBody').innerText(),/1 коробка по 100 шт/);
    await page.locator('#tPlan [data-repeats="2"]').click();
    assert.match(await page.locator('#totBody').innerText(),/на промывку, 2 повторности/);
    assert.equal(await page.evaluate(() => packsText(fritPacks(20))),'все упаковки (6 + 5 + 5), остальные прожечь горелкой');
    await reset();
  });

  await t.test('Ctrl+V works from the count box and from a sample field',async () => {
    await reset();
    await page.evaluate(value => navigator.clipboard.writeText(value),'MP-IP-0185/26\r\nmp-ip-0186/26\r\nStab-1123\r\n');
    await page.locator('#count').click();
    await page.keyboard.press('Control+v');
    assert.deepEqual(await codes(),['IP-0185','IP-0186','Stab-1123']);
    await page.evaluate(value => navigator.clipboard.writeText(value),'mp-Stab-1111\r\n');
    await page.locator('#rows .r-code').nth(1).click();
    await page.keyboard.press('Control+v');
    assert.deepEqual(await codes(),['IP-0185','Stab-1111','Stab-1123']);
    await page.evaluate(value => navigator.clipboard.writeText(value),'MP-PM-0011/26\r\n');
    await page.mouse.click(700,560);
    await page.keyboard.press('Control+v');
    assert.deepEqual((await codes()).at(-1),'PM-0011');
    await reset();
  });

  await t.test('D pools into one preparation and can split back',async () => {
    await reset();
    await paste('MP-D-0030/26\r\nMP-D-0031/26');
    assert.equal((await totals()).bio.dz,2);
    await openPlan();
    await page.locator('#lvEd select[data-pool]').selectOption('2');
    assert.equal((await totals()).bio.dz,1);
    // Since 2.0.5 the screen and sheet expose one combined count.
    const combined = (await totals()).tools.bottles;
    assert.equal(combined,3);
    assert.equal(Object.hasOwn((await totals()).tools,'bottles100'),false);
    assert.match(await back.innerText(), /Флаконы\s+3 шт/);
    assert.match(await front.innerText(),/2 пробы · 1 посев/);
    await page.locator('#lvEd select[data-pool]').selectOption('1');
    assert.equal((await totals()).bio.dz,2);
    await closePlan();
  });

  await t.test('bioburden repeat mode carries through totals and print preview',async () => {
    await reset();
    await paste('BB-BFS1-0401\r\nBB-BFS1-0402');
    const double = await totals();
    assert.equal(double.bio.tsaPlates,BIO_CONTROL_PLATES+4);
    assert.equal(double.bio.sdaPlates,BIO_CONTROL_PLATES+4);
    await openPlan();
    assert.equal(await page.locator('#repeatsDlg').evaluate(d => d.open),false,'the plan opens without asking Boris');
    await closePlan();
    const help = page.locator('#repeatsHelp');
    await help.hover();
    await page.locator('#repeatsTip.on').waitFor();
    assert.match(await page.locator('#repeatsTip').innerText(),/Как это работает/);
    await help.click();
    assert.equal(await page.locator('#repeatsBoris').getAttribute('aria-label'),'Борис');
    await page.locator('#repeatsBoris svg').waitFor();
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.locator('#repeatsDlg [data-repeats="1"]').click();
    await page.locator('#repeatsDlg.is-confirming [data-repeats="1"][aria-pressed="true"] .ico').waitFor();
    assert.match(await page.locator('#repeatsBoris svg').textContent(),/✓/);
    await page.waitForFunction(() => !$('repeatsDlg').open);
    assert.equal(await page.locator('#sheetDlg').evaluate(d => d.open),false);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.mouse.move(0,0);
    await openPlan();
    const single = await totals();
    assert.equal(single.bio.tsaPlates,BIO_CONTROL_PLATES+2);
    assert.equal(single.bio.sdaPlates,BIO_CONTROL_PLATES+2);
    assert.equal(single.media.nacl,1250);
    assert.equal(single.bio.filters,6);
    assert.equal(double.media.nacl,2450);
    assert.equal(double.bio.filters,10);
    assert.equal(double.bio.frits,4);
    assert.match(await front.innerText(),/BB ×1/);
    assert.match(await back.innerText(),/NaCl 0,9%\s+1,25 л/);
    await closePlan();
    assert.equal(await page.locator('#tPlan [data-repeats="1"]').getAttribute('aria-pressed'),'true');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('mbch-calc:v5')).bioRepeats===1);
    await page.reload({waitUntil:'domcontentloaded'});
    assert.equal((await totals()).media.nacl,1250);
    await page.locator('#tPlan [data-repeats="2"]').click();
    assert.equal((await totals()).media.nacl,double.media.nacl);
    await page.locator('#tPlan [data-repeats="1"]').click();
    const first = page.locator('#rows .row').first();
    await first.locator('.r-wash label').filter({hasText:/^2$/}).click();
    await first.locator('.w-liq').selectOption('nst');
    const changed = await totals();
    assert.equal(changed.use.wash.nst,400);
    assert.equal(changed.media.nst,400);
    assert.equal(changed.media.nacl,650);
    await first.locator('.r-wash label').filter({hasText:/^0$/}).click();
    assert.equal((await totals()).media.nst,0);
    await page.locator('#tPlan [data-repeats="2"]').click();
    assert.equal(await first.locator('.w-liq').inputValue(),'nst');
    assert.equal(await first.locator('.r-wash input:checked').inputValue(),'0');
  });

  await t.test('containers, PEP5 and time presets reach the correct part of the print sheet',async () => {
    await reset();
    await paste('FP-0010\nFP-0011\nFP-0012');
    const rows = page.locator('#rows li.row');
    await rows.nth(1).locator('.r-cat').selectOption('3.2');
    await rows.nth(2).locator('.r-cat').selectOption('4.2');
    await rows.nth(2).locator('.r-fmt').selectOption('capsule');
    await rows.first().locator('.r-liq').selectOption('pep5');
    await rows.first().locator('label:has(.k-d50)').click();
    const summary = await totals();
    assert.equal(summary.tools.bottles,11);
    assert.equal(summary.media.pep5,140);
    await page.locator('#tCmt summary').click();
    await page.locator('[data-cmt-time="Время Вода"]').click();
    await page.keyboard.insertText('12:00–14:30');
    await page.locator('[data-cmt-time="Время МБЧ"]').click();
    await page.keyboard.insertText('16:00–19:00');
    await page.locator('#tCmtT').fill('Заметка к смене');
    assert.equal(await page.locator('#tCmtT').inputValue(),'Заметка к смене');
    assert.equal(await page.locator('[data-cmt-time="Время Вода"]').inputValue(),'12:00-14:30');
    assert.equal(await page.locator('[data-cmt-time="Время МБЧ"]').inputValue(),'16:00-19:00');
    await openPlan();
    assert.deepEqual(await front.locator('.lvh .lv-times .lv-tl').allTextContents(),['Вода','МБЧ']);
    assert.deepEqual(await front.locator('.lvh .lv-times b').allTextContents(),['12:00-14:30','16:00-19:00']);
    assert.match(await front.innerText(),/PEP5/);
    assert.match(await back.innerText(),/PEP5\s+140 мл/);
    assert.match(await back.innerText(),/Заметка к смене/);
    assert.doesNotMatch(await back.innerText(),/Время Вода|Время МБЧ/);
    await closePlan();
    await page.setViewportSize({width:390,height:844});
    await page.locator('#tab-shift').click();
    const pep5 = page.locator('#sh-m [data-k="pep5"]');
    await pep5.locator('[data-yn="1"]').click();
    await pep5.locator('[data-ml]').fill('140');
    assert.match(await page.locator('#shMsg').innerText(),/PEP5.*140 мл/);
  });
  await t.test('the unified inventory is numeric for every category and format',async () => {
    const counts = await page.evaluate(() => CATEGORIES.map(cat => {
      const byFormat = ['tablet','capsule'].map(format=>jarSupplies({cat,code:'FP-0001',format}).bottles);
      return [cat,...byFormat];
    }));
    assert.deepEqual(counts,[['2.2',2,2],['4.2',4,4],['3Б',4,4],['3.2',4,4],['1.2Б',2,2],['1.2Б+2.2',3,3]]);
  });
  assert.deepEqual(faults,[]);
});
const BIO_CONTROL_PLATES = 3;
