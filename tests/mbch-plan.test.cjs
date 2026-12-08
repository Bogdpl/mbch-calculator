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

  await t.test('D pools into one preparation and can split back',async () => {
    await reset();
    await paste('MP-D-0030/26\r\nMP-D-0031/26');
    assert.equal((await totals()).bio.dz,2);
    await openPlan();
    await page.locator('#lvEd select[data-pool]').selectOption('2');
    assert.equal((await totals()).bio.dz,1);
    assert.equal((await totals()).tools.bottles,1);
    assert.equal((await totals()).tools.bottles100,0);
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
    assert.equal(await page.locator('#repeatsBoris').getAttribute('aria-label'),'Борис');
    await page.locator('#repeatsBoris svg').waitFor();
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.locator('#repeatsDlg [data-repeats="1"]').click();
    await page.locator('#repeatsDlg.is-confirming [data-repeats="1"][aria-pressed="true"] .ico').waitFor();
    assert.match(await page.locator('#repeatsBoris svg').textContent(),/✓/);
    await page.locator('#sheetDlg[open]').waitFor();
    await page.emulateMedia({reducedMotion:'reduce'});
    const single = await totals();
    assert.equal(single.bio.tsaPlates,BIO_CONTROL_PLATES+2);
    assert.equal(single.bio.sdaPlates,BIO_CONTROL_PLATES+2);
    assert.equal(single.media.nacl,2050);
    assert.equal(single.bio.filters,6);
    assert.match(await front.innerText(),/BB ×1/);
    assert.match(await back.innerText(),/NaCl 0,9%\s+2,05 л/);
    await closePlan();
    assert.equal(await page.locator('#tPlan [data-repeats="1"]').getAttribute('aria-pressed'),'true');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('mbch-calc:v5')).bioRepeats===1);
    await page.reload({waitUntil:'domcontentloaded'});
    assert.equal((await totals()).media.nacl,2050);
    await page.locator('#tPlan [data-repeats="2"]').click();
    assert.equal((await totals()).media.nacl,double.media.nacl);
    await page.locator('#tPlan [data-repeats="1"]').click();
    const first = page.locator('#rows .row').first();
    await first.locator('.r-wash label').filter({hasText:/^2$/}).click();
    await first.locator('.w-liq').selectOption('nst');
    const changed = await totals();
    assert.equal(changed.use.wash.nst,200);
    assert.equal(changed.media.nst,1000);
    assert.equal(changed.media.nacl,1050);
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
    assert.equal(summary.tools.weigh+summary.tools.weigh200,5);
    assert.equal(summary.tools.bottles+summary.tools.jars200,5);
    assert.equal(summary.tools.jars200+summary.tools.weigh200,3);
    assert.equal(summary.tools.dilution,1);
    assert.equal(summary.media.pep5,140);
    await page.locator('#tCmt summary').click();
    await page.locator('[data-cmt-time="Время Вода"]').click();
    await page.keyboard.insertText('12:00–14:30');
    await page.locator('[data-cmt-time="Время МБЧ"]').click();
    await page.keyboard.insertText('16:00–19:00');
    await page.keyboard.insertText('\nЗаметка к смене');
    await page.locator('[data-cmt-time="Время Вода"]').click();
    assert.equal(await page.locator('#tCmtT').inputValue(),'Время Вода: 12:00–14:30\nВремя МБЧ: 16:00–19:00\nЗаметка к смене');
    await openPlan();
    assert.deepEqual(await front.locator('.lvh .lv-times li').allTextContents(),['Время Вода: 12:00–14:30','Время МБЧ: 16:00–19:00']);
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
  await t.test('each calculator category has its own weighing and sowing inventory',async () => {
    const counts = await page.evaluate(() => CATEGORIES.map(cat => {
      const regular = jarSupplies({cat,code:'FP-0001',format:'tablet'});
      const capsule = jarSupplies({cat,code:'FP-0001',format:'capsule'});
      return [cat,regular.weigh,regular.bottles+regular.bottles100,capsule.weigh200,capsule.jars200];
    }));
    assert.deepEqual(counts,[['2.2',1,1,0,0],['4.2',2,2,1,2],['3Б',2,2,1,2],
      ['3.2',2,2,1,2],['1.2Б',1,1,1,1],['1.2Б+2.2',1,2,1,2]]);
  });
  assert.deepEqual(faults,[]);
});
const BIO_CONTROL_PLATES = 3;
