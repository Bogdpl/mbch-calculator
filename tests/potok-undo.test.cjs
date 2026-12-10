// node --test tests/potok-undo.test.cjs
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { staticServer } = require('./static-server.cjs');

const fixture = join(__dirname, 'fixtures', 'verification-protocol.docx');

test('Potok never drops typed data without a way back', async t => {
  const server = staticServer(join(__dirname, '..'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1440,height:1000}, reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const faults = [];
  page.on('pageerror', error => faults.push(error.message));
  await page.addInitScript(() => {
    sessionStorage.setItem('incubata:intro', '1');
    window.showSaveFilePicker = async options => (await navigator.storage.getDirectory()).getFileHandle(options.suggestedName, {create:true});
  });
  await page.goto(process.env.INCUBATA_TEST_URL || `http://127.0.0.1:${server.address().port}/index.html`, {waitUntil:'domcontentloaded'});
  await page.evaluate(() => { stOpenMem = true; });
  await page.locator('#tab-stamp').click();
  const load = async () => {
    await page.locator('#stFile').setInputFiles(fixture);
    await page.waitForFunction(() => ST?.entries && ST.proto);
    await page.evaluate(() => { if ($('guide').open) gdEnd(); });
  };
  const undo = () => page.locator('#toastUndo').click();
  await load();

  await t.test('a deleted sample with values comes back with undo', async () => {
    await page.locator('#stPTable [data-pcell^="1|"]').first().fill('MP-API-0777/26');
    await page.locator('#stPTable [data-pdel="1"]').click();
    assert.equal(await page.evaluate(() => ST.prow.length), 1);
    assert.equal(await page.locator('#toastText').innerText(), 'Проба 2 удалена');
    await undo();
    assert.equal(await page.evaluate(() => ST.prow.length), 2);
    assert.equal(await page.locator('#stPTable [data-pcell^="1|"]').first().inputValue(), 'MP-API-0777/26');
  });

  await t.test('copies survive a trip to protocol mode and back', async () => {
    await page.locator('#stMode [data-mode="docs"]').click();
    await page.evaluate(() => {
      stAddField('Образец Альфа');
      if ($('guide').open) gdEnd();
      const id = ST.fields[0].id;
      ST.rows = ['Копия 1', 'Копия 2', 'Копия 3'].map(value => ({id:++ST.rid, v:{[id]:value}}));
      stRenderAll();
    });
    await page.locator('#stMode [data-mode="proto"]').click();
    assert.equal(await page.evaluate(() => ST.rows.length), 1);
    await page.locator('#stMode [data-mode="docs"]').click();
    assert.deepEqual(await page.evaluate(() => ST.rows.map(row => Object.values(row.v)[0])), ['Копия 1', 'Копия 2', 'Копия 3']);
    await page.locator('#stTable [data-rdel="1"]').click();
    assert.equal(await page.locator('#toastText').innerText(), 'Документ 2 удалён');
    await undo();
    assert.deepEqual(await page.evaluate(() => ST.rows.map(row => Object.values(row.v)[0])), ['Копия 1', 'Копия 2', 'Копия 3']);
    await page.locator('#stMode [data-mode="proto"]').click();
  });

  await t.test('a removed document can be put back', async () => {
    const name = await page.evaluate(() => ST.name);
    await page.locator('#stClear').click();
    assert.equal(await page.evaluate(() => ST), null);
    assert.match(await page.locator('#toastText').innerText(), /Документ убран/);
    await undo();
    assert.equal(await page.evaluate(() => ST?.name), name);
    assert.equal(await page.locator('#stPTable [data-pcell^="1|"]').first().inputValue(), 'MP-API-0777/26');
  });

  await t.test('printing an unsaved protocol plays one sound, not two cut-off ones', async () => {
    await page.evaluate(() => {
      window.__sounds = [];
      const play = IncubataSound.fx;
      IncubataSound.fx = id => { __sounds.push(id); return play(id); };
      const frame = prFrame;
      prFrame = async () => { const result = await frame(); result.contentWindow.print = () => __sounds.push('print'); return result; };
    });
    await page.locator('#stPTable [data-pcell^="0|"]').first().fill('MP-API-0778/26');
    await page.locator('#stPrint').click();
    await page.waitForFunction(() => __sounds.includes('print'));
    assert.deepEqual(await page.evaluate(() => __sounds), ['flow-output/print-ready', 'print']);
    await page.evaluate(() => { __sounds = []; });
    await page.locator('#stPTable [data-pcell^="0|"]').first().fill('MP-API-0779/26');
    await page.locator('#stSaveDir').click();
    await page.waitForFunction(() => __sounds.length);
    assert.deepEqual(await page.evaluate(() => __sounds), ['flow-output/saved']);
  });

  assert.deepEqual(faults, []);
});
