// npm install --no-save playwright && npx playwright install chromium
// node --test tests/potok-verification.test.cjs
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const fixture = file => join(__dirname, 'fixtures', file);

test('Potok uses pasted manufacturers and shares FP verification with IP', async t => {
  const app = readFileSync(join(__dirname,'..','index.html'));
  const server = createServer((request,response) => {
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(app);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  });
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width:1600,height:1040}, reducedMotion:'reduce'});
  const faults = [];
  const page = await context.newPage();
  page.on('pageerror', error => faults.push(error.message));
  await page.addInitScript(() => {
    sessionStorage.setItem('incubata:intro','1');
    window.showOpenFilePicker = undefined;
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  await page.goto(process.env.INCUBATA_TEST_URL || url,{waitUntil:'domcontentloaded'});
  await page.evaluate(() => { stOpenMem = true; });
  await page.locator('#tab-stamp').click();
  const closeGuide = () => page.evaluate(() => { if ($('guide').open) gdEnd(); });
  const choose = async tab => {
    await closeGuide();
    await page.locator(`#stTabs [data-sttab="${tab}"]`).click();
  };
  const action = id => page.locator(`#stPTable [data-vreg="${id}"]`);
  const cells = label => page.locator('#stPTable').getByRole('textbox',{name:new RegExp(', '+label+'$')});
  const read = label => cells(label).evaluateAll(inputs => inputs.map(input => input.value));
  const results = () => read('Верификация');
  const standardMaker = 'Nova Meridian LLC';
  const writeNames = async (second = 'Образец Альфа') => {
    await cells('Наименование').first().fill('Образец Альфа');
    await cells('Наименование').nth(1).fill(second);
  };
  const protocol = async tab => {
    await choose(tab);
    await page.locator('#stFile').setInputFiles(fixture('verification-protocol.docx'));
    await page.waitForFunction(() => ST?.name==='verification-protocol.docx' && !!ST.proto);
    await closeGuide();
  };
  const registry = async () => {
    const chooser = page.waitForEvent('filechooser');
    await action('load').click();
    await (await chooser).setFiles(fixture('verification-registry.xlsx'));
    await page.locator('.st-vreg-name').waitFor();
  };
  const paste = (input,text) => input.evaluate((target,text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain',text);
    target.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  },text);

  await t.test('load first, apply a bilingual column, and retain manual overrides', async () => {
    await protocol('api');
    await writeNames();
    assert.equal(await cells('Производитель').count(),0);
    await registry();
    assert.deepEqual(await results(),['','']);
    assert.equal(await cells('Верификация').first().getAttribute('placeholder'),'Укажите производителя');
    assert.equal(await cells('Производитель').count(),2);
    assert.match(await page.locator('#gdText').getAttribute('aria-label'), /нажми «Вставить»/);
    await context.grantPermissions(['clipboard-read','clipboard-write']);
    await page.evaluate(text => navigator.clipboard.writeText(text),
      'Производитель\r\nShandong Xinhua Pharmaceutical Co., Ltd.\r\nNova Meridian LLC\r\n');
    await action('paste-maker').click();
    await page.waitForFunction(() => !document.getElementById('guide').open);
    assert.deepEqual(await results(),['VER-API-101/3','VER-API-102/1']);

    await cells('Верификация').nth(1).fill('VER-API-999/1');
    await paste(cells('Производитель').first(),'Nova Meridien LLC');
    assert.deepEqual(await results(),['','VER-API-999/1']);
    assert.equal(await cells('Верификация').first().getAttribute('placeholder'),'Производитель не найден');
    await action('apply').click();
    assert.deepEqual(await results(),['','VER-API-999/1']);
    const saved = await page.evaluate(async () => {
      const entry = stZipRead(await (await stBuild({})).arrayBuffer()).find(item => item.name==='word/document.xml');
      const doc = new DOMParser().parseFromString(new TextDecoder().decode(await stInflate(entry)),'application/xml');
      return stProtoFind0(doc).cols.find(vrIsVerification).tmpl;
    });
    assert.deepEqual(saved,['','VER-API-999/1']);
  });

  await t.test('EX, PPM/PM, D and auto-detected API accept the manufacturer column', async () => {
    for (const [tab,first,second] of [
      ['ex','VER-EX-501/1',''],
      ['pm','VER-PPM-601/1','VER-PM-602/1'],
      ['d','VER-D-701/1',''],
      ['oth','VER-API-102/1',''],
    ]) {
      await protocol(tab);
      await writeNames('Образец Бета');
      await action('reuse').click();
      await closeGuide();
      await paste(cells('Производитель').first(), `Manufacturer\n${standardMaker}\n${standardMaker}`);
      assert.deepEqual(await results(),[first,second],tab);
    }
  });

  await t.test('a blank cell in the pasted column preserves the row order', async () => {
    await choose('api');
    await page.locator('#stPAdd').click();
    await cells('Наименование').nth(2).fill('Образец Альфа');
    await paste(cells('Производитель').first(), 'Nova Meridian LLC\n\nShandong Xinhua Pharmaceutical Co., Ltd.\n');
    assert.deepEqual(await read('Производитель'), ['Nova Meridian LLC','','Shandong Xinhua Pharmaceutical Co., Ltd.']);
    assert.deepEqual(await results(), ['VER-API-102/1','VER-API-999/1','VER-API-101/3']);
    await paste(cells('Производитель').nth(2),'Nova Meridian LLC\nEastward Research Ltd');
    assert.match(await page.locator('#toastText').innerText(),/больше строк, чем проб/);
    assert.equal((await results())[2],'VER-API-101/3');
  });

  await t.test('ambiguous reports, missing manufacturers and wrong doses show different reasons', async () => {
    await choose('api');
    const first = cells('Наименование').first();
    const field = cells('Верификация').first();
    for (const [name,reason,code] of [
      ['Образец Бета','Несколько совпадений',''],
      ['Образец Дельта','В реестре нет производителя',''],
      ['Образец Гамма 10 г','Нет совпадения по пробе',''],
      ['Образец Гамма 10 мг','','VER-API-401/1'],
    ]) {
      await first.fill(name);
      await action('apply').click();
      assert.equal(await field.inputValue(),code);
      assert.equal(await field.getAttribute('placeholder'),reason);
    }
  });

  await t.test('FP and IP have no auxiliary column and IP selects FP codes only', async () => {
    await protocol('fp');
    await writeNames('Образец Бета');
    await action('reuse').click();
    assert.deepEqual(await results(),['VER-FP-301/1','VER-FP-302/1']);
    assert.equal(await cells('Производитель').count(),0);
    await protocol('ip');
    await writeNames('Образец Бета');
    await page.waitForFunction(()=>vrCurrent()?.file==='verification-registry.xlsx' && ST.prow.every(row=>row.v[vrCols().v.id]));
    assert.deepEqual(await results(),['VER-FP-301/1','VER-FP-302/1']);
    assert.equal(await cells('Производитель').count(),0);
    await action('remove').click();
    assert.deepEqual(await results(),['','']);
    await choose('fp');
    assert.deepEqual(await results(),['VER-FP-301/1','VER-FP-302/1']);
  });

  assert.deepEqual(faults,[]);
});
