// node --test tests/plan-liquid-display.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { join } = require('node:path');
const { existsSync } = require('node:fs');
const { chromium } = require('playwright');
const { staticServer } = require('./static-server.cjs');

test('МБЧ — общий лимит полей и подписи в плане', async t => {
  const server = staticServer(join(__dirname,'..'));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
  });
  t.after(()=>browser.close());
  const url = process.env.INCUBATA_TEST_URL || 'http://127.0.0.1:'+server.address().port+'/';
  async function open(t,codes) {
    const page = await browser.newPage({reducedMotion:'reduce',viewport:{width:1540,height:940}});
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    t.after(async()=>{ await page.close(); assert.deepEqual(errors,[]); });
    await page.route('https://**',route=>route.request().isNavigationRequest()?route.continue():route.abort());
    await page.addInitScript(()=>sessionStorage.setItem('incubata:intro','1'));
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.evaluate(codes=>{addPasted(codes);hideToast();},codes);
    return page;
  }
  const row = (page,index=0)=>page.locator('#rows .row').nth(index);
  const add = line=>line.locator('[data-wadd]');
  const choice = (line,field,value)=>line.locator('.wseg').nth(field).locator('input[value="'+value+'"]');
  const select = (line,field,value)=>choice(line,field,value).locator('+ label').click();
  const values = line=>line.locator('.wseg input:checked').evaluateAll(nodes=>nodes.map(el=>Number(el.value)));
  const captions = root=>root.locator('.lvp-front .lvn').evaluateAll(cells=>
    cells.map(cell=>cell.querySelector('.lv-liquids')?.textContent || ''));

  await t.test('400 + 100 блокирует увеличение и третью строку, удаление освобождает объём',async t=>{
    const page=await open(t,['BB-9001','BB-9002']);
    const line=row(page);
    await select(line,0,5);
    assert.ok(await add(line).isDisabled());
    await select(line,0,4);
    await add(line).click();
    assert.deepEqual(await values(line),[4,1]);
    assert.ok(await add(line).isDisabled());
    assert.ok(await choice(line,0,5).isDisabled());
    assert.ok(await choice(line,1,2).isDisabled());
    assert.ok(await choice(row(page,1),0,5).isEnabled());
    await line.locator('[data-wadd]').evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    await choice(line,1,3).evaluate(input=>{
      input.checked=true;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    });
    assert.deepEqual(await values(line),[4,1]);
    await select(line,0,2);
    assert.ok(await add(line).isEnabled());
    await select(line,1,2);
    await add(line).click();
    assert.deepEqual(await values(line),[2,2,1]);
    for (const [field,count] of [[0,3],[1,3],[2,2]]) assert.ok(await choice(line,field,count).isDisabled());
    await line.locator('[data-wdel="0"]').click();
    assert.deepEqual(await values(line),[2,1]);
    assert.equal(await line.locator('.w-liq2').inputValue(),'nst');
    assert.ok(await choice(line,1,3).isEnabled());
    await select(line,1,3);
    assert.ok(await add(line).isDisabled());
    await line.locator('[data-wdel]').click();
    assert.ok(await choice(line,0,5).isEnabled());
    await add(line).click();
    assert.deepEqual(await values(line),[2,1]);
  });

  await t.test('В плане и печати остаются исходные объёмы через «+» при обеих повторностях',async t=>{
    const page=await open(t,['BB-9001','BB-9002','BB-9003']);
    const second=row(page,1), third=row(page,2);
    await add(second).click();
    await second.locator('.w-liq2').selectOption('pep5');
    await select(third,0,1);
    await add(third).click();
    await select(third,1,3);
    await add(third).click();
    const expected=['','300мл NaCL+100мл PEP5','100мл NaCL+300мл NS+100мл NST'];
    const front=page.locator('#lvScale');
    const back=front.locator('.lvp-back .lvs').first();
    await page.locator('[data-sheet]').click();
    assert.deepEqual(await captions(front),expected);
    const original=await back.textContent();
    assert.match(original,/PEP5/);
    await page.evaluate(async()=>{
      const result=lvPrint();
      const sheet=Array.from(document.querySelectorAll('iframe')).find(f=>f.contentDocument.querySelector('.lvx'));
      sheet.contentWindow.print=()=>sheet.dataset.printed='1';
      await result;
    });
    const print=page.frameLocator('iframe[data-printed="1"]');
    assert.deepEqual(await captions(print),expected);
    const lines=await print.locator('.lv-liquids').last().evaluate(block=>
      new Set(Array.from(block.children,part=>part.offsetTop)).size);
    assert.equal(lines,1,'Три короткие подписи должны уместиться на одной строке');
    assert.equal(await print.locator('.lvp-back .lvs').first().textContent(),original);
    await page.locator('#lvClose').click();
    await page.locator('#tPlan [data-repeats="1"]').click();
    await page.locator('[data-sheet]').click();
    assert.deepEqual(await captions(front),expected);
    assert.notEqual(await back.textContent(),original);
    await page.locator('#lvClose').click();
    await second.locator('[data-wdel]').click();
    await page.locator('[data-sheet]').click();
    assert.deepEqual(await captions(front),['','',expected[2]]);
  });

  await t.test('Нулевой вариант, смена жидкости, повторное открытие и обычные строки',async t=>{
    const page=await open(t,['D-1234','FP-1001']);
    await row(page,1).locator('label:has(.k-bio)').click();
    for (const line of [row(page),row(page,1)]) {
      await select(line,0,0);
      await add(line).click();
      await line.locator('.w-liq2').selectOption('nsl');
      await select(line,1,5);
      assert.ok(await add(line).isDisabled());
      assert.ok(await choice(line,0,1).isDisabled());
      await select(line,1,4);
      await select(line,0,1);
      await line.locator('.w-liq').selectOption('ns');
    }
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem(KEY))?.samples?.[1]?.wliq==='ns');
    await page.reload({waitUntil:'domcontentloaded'});
    for (const line of [row(page),row(page,1)]) {
      assert.deepEqual(await values(line),[1,4]);
      assert.ok(await add(line).isDisabled());
    }
    await page.locator('[data-sheet]').click();
    assert.deepEqual(await captions(page.locator('#lvScale')),['100мл NS+400мл NSL','100мл NS+400мл NSL']);
  });

  await t.test('Старое превышение сохраняется для исправления, ошибочный план не печатается',async t=>{
    const page=await open(t,['BB-9020']);
    await page.evaluate(()=>{
      const sample=state.samples[0];
      sample.bbWashes=2;
      sample.wx=[{liq:'ns',n:3},{liq:'nsl',n:2}];
      save();
    });
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem(KEY))?.samples?.[0]?.wx?.length===2);
    await page.reload({waitUntil:'domcontentloaded'});
    const line=row(page);
    assert.deepEqual(await values(line),[2,3,2]);
    assert.match(await line.locator('.w-limit').innerText(),/500 мл/);
    assert.match(await page.locator('#totBody').innerText(),/Проба 1/);
    await page.locator('[data-sheet]').click();
    assert.equal(await page.locator('#sheetDlg').isVisible(),false);
    assert.equal(await page.evaluate(async()=>{await lvPrint();return document.querySelectorAll('iframe').length;}),0);
    await select(line,2,1);
    assert.equal(await line.locator('.w-limit.warn').count(),1);
    await select(line,0,1);
    assert.equal(await line.locator('.w-limit.warn').count(),0);
    await page.locator('[data-sheet]').click();
    assert.deepEqual(await captions(page.locator('#lvScale')),['100мл NaCL+300мл NS+100мл NSL']);
  });
});
