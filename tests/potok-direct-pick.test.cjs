// node --test tests/potok-direct-pick.test.cjs
const assert = require('node:assert/strict');
const {existsSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {chromium} = require('playwright');
const {staticServer} = require('./static-server.cjs');

test('Поток — выбор полей в оригинале аналитического листа', async t => {
  const server = staticServer(join(__dirname,'..'));
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
  });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('https://**', r => r.abort());
  await page.addInitScript(() => sessionStorage.setItem('incubata:intro','1'));
  await page.goto(process.env.INCUBATA_TEST_URL || 'http://127.0.0.1:'+server.address().port+'/',{waitUntil:'domcontentloaded'});
  await page.evaluate(() => { stOpenMem = true; });
  await page.click('#tab-stamp');
  const closeGuide = () => page.evaluate(() => {if ($('guide').open) gdEnd();});
  await closeGuide();
  // Use real Word paragraphs and formatting boundaries, without customer files.
  await page.evaluate(async () => {
    const name='word/document.xml', encoder=new TextEncoder();
    const raw=encoder.encode(`<w:document xmlns:w="${ST_W}"><w:body>
      <w:p><w:r><w:t>Аналитический лист</w:t></w:r></w:p>
      <w:p><w:r><w:t>Акт отбора АЛ-</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>1234/26</w:t></w:r></w:p>
      <w:p><w:r><w:t>Выполнил Иванова</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> А.</w:t></w:r><w:r><w:t>Б.</w:t></w:r></w:p>
      <w:p><w:r><w:t>Дата 19.12.2026</w:t></w:r></w:p>
      <w:p><w:r><w:t>Акт отбора АЛ-1234/26</w:t></w:r></w:p>
      <w:p><w:r><w:t>Серия 12345678</w:t></w:r></w:p>
    </w:body></w:document>`);
    const blob=stZipWrite([{nameB:encoder.encode(name),raw,crc:stCrc(raw),usize:raw.length,method:0}],ST_DOCX);
    await stLoad(new File([blob],'Лист.docx'));
  });
  await closeGuide();
  const hit = text => page.locator('#stPaper [data-st-hit]').filter({hasText:text}).first();
  const fields = () => page.evaluate(() => ST.fields.map(f=>f.orig));
  const paper=page.locator('#stPaper');
  const original=await paper.textContent();
  const hot=()=>page.locator('#stPaper .hot').allTextContents();

  await t.test('Наведение подсвечивает целое значение без сдвига, уход снимает подсветку',async () => {
    const before=await hit('Иванова').boundingBox();
    await hit('Б.').hover();
    assert.deepEqual(await hot(),['Иванова',' А.','Б.']);
    assert.deepEqual(await hit('Иванова').boundingBox(),before);
    await hit('1234/26').hover();
    assert.deepEqual(await hot(),['АЛ-','1234/26']);
    await page.getByText('Аналитический лист',{exact:true}).click();
    assert.deepEqual(await hot(),[]);
    assert.deepEqual(await fields(),[]);
  });
  await t.test('Один клик по части номера отмечает все совпадения, исключение остаётся отдельным',async () => {
    await hit('1234/26').click();
    assert.deepEqual(await fields(),['АЛ-1234/26']);
    assert.equal(await page.evaluate(()=>ST.fields[0].name),'Акт отбора');
    assert.equal(await page.evaluate(()=>stAllOcc().length),2);
    assert.equal(await paper.textContent(),original);
    await paper.locator('mark').last().click();
    assert.equal(await paper.locator('mark.off').count(),1);
    await hit('А.').click();
    assert.deepEqual(await fields(),['АЛ-1234/26','Иванова А.Б.']);
    assert.equal(await paper.locator('mark.off').count(),1);
  });
  await t.test('Перетаскивание внутри серии оставляет только выделенные цифры', async () => {
    const {x,y,end}=await hit('12345678').evaluate(span=>{
      const r=document.createRange();
      r.setStart(span.firstChild,2);
      r.setEnd(span.firstChild,6);
      const b=r.getBoundingClientRect();
      return {x:b.left+1,y:b.top+b.height/2,end:b.right-1};
    });
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(end,y,{steps:10});
    await page.mouse.up();
    await page.locator('#stPick').waitFor({state:'visible'});
    assert.equal(await page.evaluate(()=>ST.sel),'3456');
    assert.equal((await fields()).length,2);
    await page.click('#stPick');
    assert.deepEqual(await fields(),['АЛ-1234/26','Иванова А.Б.','3456']);
    assert.equal(await paper.textContent(),original);
    assert.equal(await hit('12345678').count(),0);
  });
  await t.test('Заготовки, просмотр и сохранение DOCX учитывают тот же выбор',async () => {
    await page.locator('#stQuick [data-q]').filter({hasText:'Акт отбора'}).waitFor();
    await page.locator('#stTable [data-cell]').first().fill('АЛ-5678/26');
    await page.click('#stViewP');
    assert.equal(await paper.locator('[data-st-hit]').count(),0);
    const saved=await page.evaluate(async()=>{
      const blob=await stBuild(stVals(ST.rows[0]));
      const xml=new TextDecoder().decode(await stInflate(stZipRead(await blob.arrayBuffer())[0]));
      return new DOMParser().parseFromString(xml,'application/xml').documentElement.textContent;
    });
    for(const text of [saved,await paper.textContent()]) {
      assert.equal(text.match(/АЛ-5678\/26/g)?.length,1);
      assert.equal(text.match(/АЛ-1234\/26/g)?.length,1);
    }
    await page.click('#stViewOrig');
    await hit('19.12.2026').click();
    assert.equal((await fields()).at(-1),'19.12.2026');
    await page.locator('#stQuick [data-q]').filter({hasText:'Акт отбора'}).click();
    assert.ok(!(await fields()).includes('АЛ-1234/26'));
    assert.equal(await hit('1234/26').count(),1);
  });
  await t.test('Вкладки хранят свой выбор, в режиме протокола подсветка отключена',async () => {
    const active=await page.evaluate(()=>ST.name);
    const chosen=await fields();
    await page.click('#stTabs [data-sttab="api"]');
    await page.locator('#stFile').setInputFiles(join(__dirname,'fixtures','verification-protocol.docx'));
    await page.waitForFunction(()=>ST?.mode==='proto');
    await closeGuide();
    assert.equal(await paper.locator('[data-st-hit]').count(),0);
    await page.click('#stMode [data-mode="docs"]');
    assert.ok(await paper.locator('[data-st-hit]').count()>0);
    await page.click('#stMode [data-mode="proto"]');
    assert.equal(await paper.locator('[data-st-hit]').count(),0);
    await page.click('#stTabs [data-sttab="oth"]');
    assert.equal(await page.evaluate(()=>ST.name),active);
    assert.deepEqual(await fields(),chosen);
    await hit('1234/26').click();
    assert.equal((await fields()).at(-1),'АЛ-1234/26');
  });
  assert.deepEqual(errors,[]);
});
