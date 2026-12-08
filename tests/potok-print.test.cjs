// npm install --no-save playwright && npx playwright install chromium
// node --test tests/potok-print.test.cjs
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { staticServer } = require('./static-server.cjs');
const { join } = require('node:path');
const { test } = require('node:test');
const { chromium } = require('playwright');

const fixture = join(__dirname, 'fixtures', 'protocol-pagination.docx');
const clean = value => value.replace(/[\u200b\u00ad]/g, '').trim();

test('Potok saves and prints a protocol after samples are removed or added', async t => {
  const server = staticServer(join(__dirname, '..'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1440,height:1000}, reducedMotion:'reduce'});
  const faults = [];
  page.on('pageerror', error => faults.push(error.message));
  await page.addInitScript(() => sessionStorage.setItem('incubata:intro', '1'));
  const local = `http://127.0.0.1:${server.address().port}/index.html`;
  await page.goto(process.env.INCUBATA_TEST_URL || local, {waitUntil:'domcontentloaded'});
  await page.evaluate(() => { stOpenMem = true; });
  await page.locator('#tab-stamp').click();
  await page.locator('#stFile').setInputFiles(fixture);
  await page.waitForFunction(() => ST?.name === 'protocol-pagination.docx' && !!ST.proto);
  await page.evaluate(() => {
    if ($('guide').open) gdEnd();
  });

  for (const [count, pages, conclusion] of [[5,5,4], [2,3,2], [1,3,2], [8,5,4]]) {
    await t.test(`5 → ${count} samples`, async () => {
      const deleteSample = page.locator('#stPTable [data-pdel]');
      let existing = await deleteSample.count();
      while (existing > count) {
        await deleteSample.last().click();
        existing--;
      }
      if (existing < count) {
        await page.locator('#stPAddN').fill(String(count-existing));
        await page.locator('#stPAddN').press('Enter');
      }
      assert.equal(await deleteSample.count(), count);
      const result = await page.evaluate(async count => {
        const key = ST.proto.cols.find(col => col.key);
        const codes = Array.from({length:count}, (_, index) => `MP-API-${8010+index}/26`);
        ST.prow.forEach((row,index) => { row.v[key.id] = codes[index]; });
        stShow();
        ST.view = -2;
        stRender();

        const result = await stBuild({});
        const document = stZipRead(await result.arrayBuffer()).find(entry => entry.name === 'word/document.xml');
        const xml = new DOMParser().parseFromString(new TextDecoder().decode(await stInflate(document)), 'application/xml');
        const savedSamples = stProtoFind0(xml).units.map(unit => unit.key);
        const previewSamples = stProtoFind0(ST.pv.doc).units.map(unit => unit.key);

        const {frame,pages} = await prRender(prJobs());
        const print = [...frame.contentDocument.querySelectorAll('.pg')].map(sheet => ({
          body:sheet.querySelector('.bd').textContent,
          header:sheet.querySelector('.hf').textContent,
          hasTable:!!sheet.querySelector('.bd table'),
        }));
        const html = count === 2 ? frame.contentDocument.documentElement.outerHTML : '';
        prCleanup(frame);
        return {codes,savedSamples,previewSamples,print,pages,html};
      }, count);
      assert.deepEqual(result.savedSamples, result.codes);
      assert.deepEqual(result.previewSamples, result.codes);
      assert.equal(result.pages, pages);
      assert.equal(result.print.length, pages);
      assert.match(clean(result.print[conclusion-1].body), /Заключение/);
      assert.ok(result.codes.every(code => clean(result.print[conclusion-1].body).includes(code)));
      assert.ok(result.print.every(p => clean(p.body) || p.hasTable));
      result.print.forEach((p,index) => assert.match(clean(p.header), new RegExp(`Страница ${index+1} из ${pages}`)));
      assert.ok(result.print.at(-1).hasTable, 'a page with an empty form table stays printable');
      if (result.html) {
        const preview = await browser.newPage();
        try {
          await preview.setContent('<!doctype html>' + result.html);
          const pdf = await preview.pdf({preferCSSPageSize:true});
          assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, pages);
        } finally {
          await preview.close();
        }
      }
    });
  }

  await t.test('duplex separator stays between two odd-page copies', async () => {
    const printed = await page.evaluate(async () => {
      ST.prow = ST.prow.slice(0,2);
      localStorage.setItem('incubata:duplex2',JSON.stringify({[ST.name]:true}));
      const job = prJobs()[0];
      const {frame,pages} = await prRender([job,job]);
      const sheets = [...frame.contentDocument.querySelectorAll('.pg')].map(sheet => sheet.classList.contains('blank'));
      prCleanup(frame);
      return {pages,sheets};
    });
    assert.equal(printed.pages, 7);
    assert.deepEqual(printed.sheets, [false,false,false,true,false,false,false]);
  });

  await t.test('tables reflow at the sample limit', async () => {
    const printed = await page.evaluate(async () => {
      const key = ST.proto.cols.find(col => col.key);
      const codes = Array.from({length:ST_PMAX}, (_, index) => `MP-API-${8010+index}/26`);
      ST.prow = codes.map(value => ({id:++ST.prid,v:{[key.id]:value}}));
      const {frame,pages} = await prRender(prJobs());
      const sheets = [...frame.contentDocument.querySelectorAll('.pg')].map(sheet => ({
        text:sheet.querySelector('.bd').textContent,
        hasTable:!!sheet.querySelector('.bd table'),
      }));
      prCleanup(frame);
      return {codes,pages,sheets};
    });
    assert.ok(printed.pages > 5);
    assert.ok(printed.sheets.every(sheet => clean(sheet.text) || sheet.hasTable));
    const text = clean(printed.sheets.map(sheet => sheet.text).join(' '));
    for (const code of printed.codes) {
      assert.equal(text.split(code).length-1, 2 + Number(printed.codes.slice(3,5).includes(code)));
    }
  });
  await t.test('embedded header and footer images survive switching between printed protocols', async () => {
    const choose = async tab => {
      await page.evaluate(() => { if ($('guide').open) gdEnd(); });
      await page.locator(`#stTabs [data-sttab="${tab}"]`).click();
    };
    await choose('fp');
    await page.locator('#stFile').setInputFiles(join(__dirname,'fixtures','protocol-header-images.docx'));
    await page.waitForFunction(() => ST?.name==='protocol-header-images.docx' && !!ST.proto);
    const getImages = () => page.evaluate(async () => {
      const {frame,pages} = await prRender(prJobs());
      const doc = frame.contentDocument;
      const images = [...doc.querySelectorAll('.hf img')].map(img => {
        const crop = img.closest('.pr-crop');
        return {
          decoded: img.complete && img.naturalWidth>0,
          size: [img.naturalWidth,img.naturalHeight],
          crop: crop && parseFloat(img.style.width)>crop.getBoundingClientRect().width,
        };
      });
      prCleanup(frame);
      return {images,pages};
    });
    const first = await getImages();
    assert.deepEqual(first.images,[
      {decoded:true,size:[90,30],crop:true},
      {decoded:true,size:[24,24],crop:null},
    ]);
    await choose('api');
    await page.locator('#stFile').setInputFiles(fixture);
    await page.waitForFunction(() => ST?.name==='protocol-pagination.docx' && !!ST.proto);
    await getImages();
    await choose('fp');
    const again = await getImages();
    assert.deepEqual(again.images,first.images);
    assert.equal(again.pages,first.pages);
  });
  assert.deepEqual(faults, []);
});
