// node --test tests/farewell.test.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {join} = require('node:path');
const {existsSync} = require('node:fs');
const {chromium} = require('playwright');
const {staticServer} = require('./static-server.cjs');

const end = Date.parse('2027-04-20T18:00:00+03:00');
test('Переход с публичной страницы на прощание Бориса', async t => {
  const server = staticServer(join(__dirname, '..'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
  });
  t.after(() => browser.close());
  const root = 'http://127.0.0.1:' + server.address().port + '/';
  const errors = [];
  async function setup(offset, options = {}, context = null) {
    const page = await (context || await browser.newContext()).newPage();
    page.on('pageerror', err => errors.push(err.message));
    await page.route('https://**', route => route.abort());
    await page.addInitScript(({time, options}) => {
      sessionStorage.setItem('incubata:intro', '1');
      window.testNow = time;
      Date.now = () => window.testNow;
      if (options.hidden) Object.defineProperty(document,'hidden',{value:true, configurable:true});
      if (options.denied) Object.defineProperty(window, 'localStorage', {get() {throw new DOMException('Denied','SecurityError')}});
      if (options.autoplay) {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function() {
          if (!window.allowed && (options.autoplay === 'all' || !this.muted)) return Promise.reject(new DOMException('Blocked','NotAllowedError'));
          return play.call(this);
        };
      }
    }, {time:end+offset,options});
    return page;
  }
  async function expire(page, event) {
    await page.evaluate(({end,event}) => {
      window.testNow = end;
      (event==='visibilitychange'?document:window).dispatchEvent(new Event(event));
    },{end,event});
  }
  async function player(page) {
    const element = page.locator('#inc-final iframe');
    await element.waitFor({state:'visible', timeout:12000});
    return (await element.elementHandle()).contentFrame();
  }
  await t.test('Сайт работает до срока, предупреждает, плеер стартует один раз, вкладки синхронны',async () => {
    const p = await setup(-60000,{autoplay:'sound'});
    const q = await setup(-60000,{},p.context());
    const loaded = [];
    p.on('request',r=>loaded.push(r.url()));
    await p.goto(root);
    await q.goto(root);
    assert.ok(await p.locator('#verBtn').count());
    assert.match(await p.locator('aside[role=status]').innerText(),/Сохраните/);
    assert.ok(!loaded.some(s=>s.includes('boris.mp4')||s.includes('sunset.')||s.includes('farewell.html')));
    await expire(p,'pageshow');
    await expire(p,'focus');
    const f = await player(p);
    const other = await player(q);
    assert.equal(await p.locator('iframe[title="Прощание Бориса"]').count(),1);
    assert.ok(await q.locator('#verBtn').isHidden());
    await other.evaluate(()=>document.querySelector('#film').pause());
    await f.waitForFunction(()=>document.querySelector('#film').currentTime>0, null, {timeout:14000});
    await f.locator('#sound').click({timeout:4000});
    assert.equal(await f.locator('#film').evaluate(v=>v.muted),false);
    await f.evaluate(()=>document.querySelector('#film').dispatchEvent(new Event('ended')));
    assert.equal(await p.evaluate(()=>localStorage.getItem('incubata:end')),'1');
    await p.bringToFront();
    await p.reload();
    const repeat = await player(p);
    assert.equal(await p.locator('#verBtn').count(),0);
    assert.ok(await repeat.locator('#finish').isVisible());
    assert.equal(await repeat.locator('#film').getAttribute('src'),null);
    await repeat.locator('#finish').click({timeout:4000});
    await repeat.waitForFunction(()=>!document.querySelector('#film').paused);
    await p.context().close();
  });
  await t.test('Вход по старой ссылке после срока, отказ в автозапуске и доступе к localStorage',async () => {
    const p = await setup(1,{denied:true,autoplay:'all'});
    await p.emulateMedia({reducedMotion:'reduce'});
    await p.goto(root+'index.html?v=2.0.5');
    const f=await player(p);
    assert.equal(await p.locator('#verBtn').count(),0);
    await f.locator('#finish').click();
    await f.waitForFunction(()=>document.getElementById('play').textContent==='Воспроизвести');
    await f.evaluate(()=>window.allowed=true);
    await f.locator('#play').click({timeout:4000});
    await f.waitForFunction(()=>!document.querySelector('#film').paused);
    await p.context().close();
  });
  await t.test('Фоновая вкладка дожидается возврата, ошибка сети допускает повтор',async()=>{
    const p=await setup(0,{hidden:true});
    await p.emulateMedia({reducedMotion:'reduce'});
    let hits=0;
    await p.route('**/boris.mp4',r=>{hits++;return r.fulfill({status:404})});
    await p.goto(root);
    const f=await player(p);
    assert.equal(hits,0);
    await f.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
    assert.equal(hits,0);
    await f.locator('#finish').click();
    await f.waitForFunction(()=>!document.querySelector('#link').hidden);
    assert.ok(hits>0);
    await p.unroute('**/boris.mp4');
    await f.locator('#play').click({timeout:4000});
    await f.waitForFunction(()=>document.querySelector('#film').currentTime>0);
    assert.equal(await p.evaluate(()=>localStorage.getItem('incubata:end')),null);
    await p.context().close();
  });
  await t.test('После сна вкладки остаётся только кнопка завершения, выбранный звук сохранён', async()=>{
    const p=await setup(-60000);
    await p.goto(root);
    await p.evaluate(()=>{
      localStorage.setItem('incubata:sound-off','1');
      Object.defineProperty(document,'hidden',{value:true, configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    await expire(p,'visibilitychange');
    const f=await player(p);
    await p.keyboard.press('Escape');
    await p.mouse.click(10,10);
    assert.ok(await f.locator('#finish').isVisible());
    assert.equal(await f.locator('#film').getAttribute('src'),null);
    assert.ok(await p.locator('#verBtn').isHidden());
    await f.waitForFunction(()=>{const v=document.querySelector('#dusk');return v.paused && v.currentTime>=1.97});
    assert.ok(await f.locator('#dusk').evaluate(v=>v.muted && v.currentTime<2.35));
    await f.locator('#finish').click();
    assert.ok(await f.locator('#finish').isDisabled());
    await f.waitForFunction(()=>document.querySelector('#dusk').currentTime>3.1);
    await f.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:true, configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const pos = ()=>f.locator('#dusk').evaluate(v=>v.currentTime);
    const before = await pos();
    await p.waitForTimeout(210);
    assert.equal(await pos(),before);
    await f.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
    await f.waitForFunction(()=>document.querySelector('#film').currentTime>0);
    assert.ok(await f.locator('#film').evaluate(v=>v.muted));
    await p.context().close();
  });
  await t.test('Поздний вход с телефона и предпросмотр без записи об окончании', async()=>{
    const p=await setup(3600000);
    await p.emulateMedia({reducedMotion:'reduce'});
    await p.setViewportSize({width:320,height:568});
    await p.goto(root);
    const f=await player(p);
    assert.ok(await f.locator('#finish').isVisible());
    assert.ok(await f.locator('#finish').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    assert.equal(await f.locator('#film').getAttribute('src'),null);
    await p.evaluate(()=>localStorage.clear());
    await p.goto(root+'farewell.html?preview=1');
    await p.locator('#finish').focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(()=>!document.querySelector('#film').paused);
    await p.evaluate(()=>document.querySelector('#film').dispatchEvent(new Event('ended')));
    assert.equal(await p.evaluate(()=>Object.keys(localStorage).length),0);
    assert.ok(await p.locator('#play').isVisible());
    await p.context().close();
  });
  await t.test('Если сцена заката не загрузилась, фильм по-прежнему ждёт нажатия', async()=>{
    const p=await setup(10000);
    await p.route('**/sunset.mp4',r=>r.fulfill({status:404}));
    await p.goto(root);
    const f=await player(p);
    await f.waitForFunction(()=>!!document.querySelector('#dusk').error);
    assert.ok(await f.locator('#finish').isVisible());
    assert.equal(await f.locator('#film').getAttribute('src'),null);
    await f.locator('#finish').click();
    await f.waitForFunction(()=>document.querySelector('#film').currentTime>0);
    await p.context().close();
  });
  assert.deepEqual(errors,[]);
});
