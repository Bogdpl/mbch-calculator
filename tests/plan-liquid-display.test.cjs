// node --test tests/plan-liquid-display.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { join } = require('node:path');
const { existsSync } = require('node:fs');
const { chromium } = require('playwright');
const { staticServer } = require('./static-server.cjs');

test('План показывает выбранные жидкости у своей строки в предпросмотре и при печати', async t => {
  const server = staticServer(join(__dirname,'..'));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
  });
  t.after(()=>browser.close());
  const page = await browser.newPage({reducedMotion:'reduce',viewport:{width:1540,height:940}});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://**',route=>route.abort());
  await page.addInitScript(()=>sessionStorage.setItem('incubata:intro','1'));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.evaluate(()=>addPasted(['BB-9001','BB-9002','BB-9003']));
  const rows = page.locator('#rows .row');
  await rows.nth(1).locator('[data-wadd]').click();
  await rows.nth(2).locator('[data-wadd]').click();
  await rows.nth(2).locator('[data-wadd]').click();
  await rows.nth(2).locator('.w-liq2').last().selectOption('pep5');
  const expected = await page.evaluate(()=>state.samples.map(row=>!row.wx.length?[]:
    washStepsOf(row).filter(item=>item.ml>0).map(item=>liqName(item.liq)+' '+num(item.ml)+' мл')));
  assert.deepEqual(expected.map(row=>row.length),[0,2,3]);
  const inspect = root => root.locator('.lvp-front .lvn').evaluateAll(cells=>
    cells.map(cell=>Array.from(cell.querySelectorAll('.lv-liquids span'),s=>s.textContent)));
  await page.locator('[data-sheet]').click();
  const front=page.locator('#lvScale');
  assert.deepEqual(await inspect(front),expected);
  await page.evaluate(async()=>{
    const result=lvPrint();
    const sheet=Array.from(document.querySelectorAll('iframe')).find(f=>f.contentDocument.querySelector('.lvx'));
    sheet.contentWindow.print=()=>sheet.dataset.printed='1';
    await result;
  });
  const print=page.frameLocator('iframe[data-printed="1"]');
  assert.deepEqual(await inspect(print),expected);
  await page.locator('#lvClose').click();
  await rows.nth(1).locator('[data-wdel]').click();
  await page.locator('[data-sheet]').click();
  assert.deepEqual(await inspect(front),[[],[],expected[2]]);
  assert.deepEqual(errors,[]);
});
