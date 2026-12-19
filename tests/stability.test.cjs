// node --test tests/stability.test.cjs
const assert = require('node:assert/strict');
const {existsSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {chromium} = require('playwright');
const {staticServer} = require('./static-server.cjs');

test('Incubata — перенос данных, черновики и навигация', async t => {
  const server = staticServer(join(__dirname,'..'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
  });
  t.after(() => browser.close());

  async function open(t, existing) {
    const context = existing || await browser.newContext({viewport:{width:1366,height:840},reducedMotion:'reduce'});
    if (!existing) {
      t.after(() => context.close());
      await context.route('https://**', r => r.abort());
      await context.grantPermissions(['clipboard-write','clipboard-read'], {origin:url});
      await context.addInitScript(() => sessionStorage.setItem('incubata:intro','1'));
    }
    const p = await context.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    t.after(() => assert.deepEqual(errors, []));
    p.setDefaultTimeout(6000);
    await p.goto(url, {waitUntil:'domcontentloaded'});
    await p.waitForFunction(() => !!document.getElementById('tab-mbch'));
    return p;
  }
  async function protocol(t,tab='ppm',fixture='ppm-series-manufacturer.docx') {
    const p = await open(t);
    await p.evaluate(() => { stOpenMem = true; });
    await p.click('#tab-stamp');
    const close = () => p.evaluate(() => { if ($('guide').open) gdEnd(); });
    await close();
    if (tab!=='oth') await p.click('#stTabs [data-sttab="'+tab+'"]');
    await p.locator('#stFile').setInputFiles(join(__dirname,'fixtures',fixture));
    await p.waitForFunction(() => !!ST?.proto);
    await close();
    return p;
  }
  const cell = (p,row,col) => p.locator('[data-pcell="'+(row-1)+'|c'+col+'"]');
  async function table(p, text) {
    // Копируем настоящую таблицу со структурой HTML и plain text.
    await p.evaluate(s => {
      document.activeElement?.blur();
      const table = document.createElement('table');
      table.id = 'testSource';
      for (const fields of s.split('\n')) {
        const tr = table.insertRow();
        for (const value of fields.split('\t')) tr.insertCell().textContent = value;
      }
      document.body.prepend(table);
      const range = document.createRange();
      range.selectNodeContents(table);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    },text);
    await p.keyboard.press('Control+c');
    await p.evaluate(() => document.getElementById('testSource').remove());
  }
  const word = p => p.evaluate(async () => {
    const entry = stZipRead(await (await stBuild({})).arrayBuffer()).find(item=>item.name==='word/document.xml');
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(await stInflate(entry)),'application/xml');
    return stProtoFind0(doc).cols.map(c=>c.tmpl);
  });

  await t.test('Спецификация в строках 6–12, пустые ячейки, заголовок и выделение', async t => {
    const p = await protocol(t);
    await p.fill('#stPAddN','11');
    await p.press('#stPAddN','Enter');
    const list = () => p.evaluate(() => ST.prow.map(row=>row.v.c4 || ''));
    const paste = async (row, value) => {
      await p.evaluate(s=>navigator.clipboard.writeText(s),value);
      await cell(p,row,4).click();
      await p.keyboard.press('Control+v');
    };
    const expected = await list();
    assert.equal(expected.length,13);
    for (let row=6; row<=12; row++) {
      const code = 'SP-PPM-'+(500+row)+'-01';
      await paste(row,'\r\n'+code+'\r\n');
      expected[row-1]=code;
      assert.deepEqual(await list(),expected);
    }
    await paste(6,'Спецификация\nSP-PPM-601-01\n\nSP-PPM-603-01\n');
    expected.splice(5,3,'SP-PPM-601-01','','SP-PPM-603-01');
    assert.deepEqual(await list(),expected);
    await table(p,'\nSP-PPM-702-01\nSP-PPM-703-01');
    await cell(p,6,4).click();
    await p.keyboard.press('Control+v');
    expected.splice(5,3,'','SP-PPM-702-01','SP-PPM-703-01');
    assert.deepEqual(await list(),expected);
    await p.evaluate(()=>navigator.clipboard.writeText('\nSP-PPM-900-02\n'));
    await cell(p,6,4).click();
    await cell(p,12,4).click({modifiers:['Shift']});
    await p.keyboard.press('Control+v');
    expected.fill('SP-PPM-900-02',5,12);
    assert.deepEqual(await list(),expected);
  });

  await t.test('Заменить реестр, обновить часть, отменить и проверить Word', async t => {
    const p = await protocol(t);
    const header = 'Регистрационный номер\tДата приема\tНаименование\tСерия\tСпецификация\tВерификация\n';
    const a = 'MP-PPM-1001/26\t14.12.2026\tАльфа\t218/01 (42001)\tSP-PPM-111-10\tVER-PM-003/1';
    const b = 'MP-PPM-1002/26\t14.12.2026\tБета\t218/02 (42002)\tSP-PPM-222-10\tVER-PM-003/2';
    const c = 'MP-PPM-2002/26\t15.12.2026\tДельта\t218/04 (42004)\t\t';
    const insert = async (text,row=1) => {
      await table(p,text);
      await cell(p,row,0).focus();
      await p.keyboard.press('Control+v');
      assert.equal(await p.locator('#stReview').count(),0);
    };
    const values = () => p.evaluate(() => ST.prow.map(r=>r.v.c0));
    const ids = ['MP-PPM-1001/26','MP-PPM-1002/26'];
    await insert(header+a+'\n'+b);
    assert.deepEqual(await values(),ids);
    assert.deepEqual((await word(p))[4],['SP-PPM-111-10','SP-PPM-222-10']);
    await insert(header+a+'\n'+c.slice(c.indexOf('\t')));
    assert.deepEqual(await values(),ids);
    await insert(a+'\n'+c);
    assert.deepEqual(await values(),[ids[0],'MP-PPM-2002/26']);
    const doc = await word(p);
    assert.deepEqual(doc[4],['SP-PPM-111-10','']);
    assert.deepEqual(doc[5],['VER-PM-003/1','']);
    await p.keyboard.press('Control+z');
    assert.deepEqual(await values(),ids);
    await insert(header+c,2);
    assert.deepEqual((await word(p))[4],doc[4]);
    await insert(header+a);
    assert.deepEqual(await values(),[ids[0]]);
    assert.deepEqual((await word(p))[0],[ids[0]]);
  });

  await t.test('Отдельные документы PPM и PM, серые реквизиты и явная очистка',async t=>{
    const p = await protocol(t);
    const paste = async value => {
      await p.evaluate(s=>navigator.clipboard.writeText(s),value);
      await cell(p,1,0).focus();
      await p.keyboard.press('Control+v');
    };
    const grid='MP-PPM-2101/26\t19.12.2026\tОбразец А\t0123456';
    await paste(grid);
    assert.deepEqual((await word(p))[4],['SP-PPM-320-03']);
    assert.equal(await cell(p,1,4).inputValue(),'');
    assert.equal(await cell(p,1,4).getAttribute('placeholder'),'SP-PPM-320-03');
    await p.click('[data-sttab="pm"]');
    assert.equal(await p.evaluate(()=>!!ST?.entries),false);
    await p.locator('#stFile').setInputFiles(join(__dirname,'fixtures','ppm-series-manufacturer.docx'));
    await p.waitForFunction(()=>!!ST?.proto);
    await p.evaluate(()=>{if($('guide').open)gdEnd()});
    await paste(grid.replace('PPM','PM').replace('2101','3711'));
    await cell(p,1,4).fill('SP-PM-003-01');
    await p.click('[data-sttab="ppm"]');
    assert.equal(await cell(p,1,0).inputValue(),'MP-PPM-2101/26');
    assert.equal(await cell(p,1,4).getAttribute('placeholder'),'SP-PPM-320-03');
    await paste(grid+'\t\t');
    assert.equal(await cell(p,1,4).getAttribute('placeholder'),'');
    assert.deepEqual((await word(p))[4],['']);
    await p.click('[data-sttab="pm"]');
    assert.equal(await cell(p,1,0).inputValue(),'MP-PM-3711/26');
    assert.equal(await cell(p,1,4).inputValue(),'SP-PM-003-01');
  });

  await t.test('Без столбцов SP и VER сохраняются серые реквизиты шаблона, при ручной правке сохраняется новый код',async t=>{
    const p=await protocol(t,'api','verification-protocol.docx');
    await table(p,'MP-API-9050/26\t19.12.2026\tОбразец А\t0123456');
    await cell(p,1,0).focus();
    await p.keyboard.press('Control+v');
    const before=await word(p);
    for(const [col,code] of [[4,'SP-API-001-01'],[5,'VER-API-000/1']]) {
      const field=cell(p,1,col);
      assert.equal(await field.inputValue(),'');
      assert.equal(await field.getAttribute('placeholder'),code);
      assert.deepEqual(before[col],[code]);
      assert.equal(await field.evaluate(e=>e.classList.contains('st-keep')),false);
    }
    await cell(p,1,5).fill('VER-API-111/3');
    assert.deepEqual((await word(p))[5],['VER-API-111/3']);
    await cell(p,1,5).fill('');
    assert.deepEqual((await word(p))[5],['']);
  });

  await t.test('Стерильность — A–J, смешанные номера, разные даты, связанные таблицы Word',async t=>{
    const p=await protocol(t,'oth','sterility-layout.docx');
    const line=(key,qty='25 шт',date='19.12.2026 (09:50)')=>[
      date,'01549-IP/26-BFS1','Образец А (конец наполнения)','0321226','FP-259','Иванов М.И.',
      key,'18.12.2026','н/п',qty
    ].join('\t');
    const paste=async (rows,start=1,plain=false)=>{
      if(plain)await p.evaluate(s=>navigator.clipboard.writeText(s),rows.join('\r\n'));
      else await table(p,rows.join('\n'));
      await cell(p,start,0).focus();
      await p.keyboard.press('Control+v');
    };
    const a='ST-BFS1-IP-9124/26',b='ST-BFS2-IP-9125/26',c='ST-ХИМ2-IP-9126/26';
    const other=[line('BB-BFS1-IP-9124/26'),line('BE-BFS1-IP-9124/26')];
    const verify = async keys=>{
      const output=await p.evaluate(async()=>{
        ST.view=-2;stRender();
        const entry=stZipRead(await (await stBuild({})).arrayBuffer()).find(item=>item.name==='word/document.xml');
        const doc=new DOMParser().parseFromString(new TextDecoder().decode(await stInflate(entry)),'application/xml');
        const read=xml=>Array.from(xml.getElementsByTagNameNS(ST_W,'tbl'),t=>stRowsOf(t).map(row=>stTcText(stCellAt(row,0))).filter(x=>/^ST-/.test(x)));
        return [read(doc),read(ST.pv.doc),doc.documentElement.textContent];
      });
      assert.deepEqual(output[0],[keys,keys,keys,keys]);
      assert.deepEqual(output[1],output[0]);
      assert.doesNotMatch(output[2],/Иванов|FP-259|01549-IP|BB-|BE-|09:50|18\.12\.2026|ST-DEMO/);
      assert.match(output[2],/Служебное поле/);
      assert.equal(output[2].split('☐ Вариант один').length-1,keys.length);
      assert.equal(output[2].split('Контроль образца').length-1,keys.length*2);
    };
    await paste([line(a)]);
    const doc=await word(p);
    assert.deepEqual(doc.slice(0,5).map(col=>col[0]),[a,'19.12.2026','Образец А (конец наполнения)','0321226','25 шт']);
    await verify([a]);
    await paste(other);
    await verify([a]);
    await paste([other[0],line(a),other[1],line(b,'20 мл'),line(c)]);
    await verify([a,b,c]);
    assert.deepEqual((await word(p))[4],['25 шт','20 мл','25 шт']);
    await paste([line(c,'18 шт','"19.12.2026\n(09:50)"')],2,true);
    assert.deepEqual((await word(p))[1],['19.12.2026','19.12.2026','19.12.2026']);
    assert.deepEqual((await word(p))[4],['25 шт','18 шт','25 шт']);
    await p.keyboard.press('Control+z');
    await verify([a,b,c]);
    const keys=Array.from({length:7},(_,i)=>'ST-BFS3-IP-000'+i+'/26');
    await paste(keys.map(k=>line(k)));
    await verify(keys);
    await paste([line(a,'25 шт','19.12.2026\n(09:50)')],1,true);
    await verify([a]);
    const header=['Дата получения','Код','Наименование','Серия','Идентификационный код','ФИО','Регистрационный номер','Дата изготовления','Прочее','Количество'];
    await paste([header.join('\t'),line(b),other[1]]);
    await verify([b]);
    await paste([line(a).replace(a,'')]);
    await verify([b]);
  });


  await t.test('Две вкладки не перезаписывают правки при переходе и перезагрузке', async t => {
    const a = await open(t);
    await a.evaluate(()=>{addPasted(['FP-1414']); hideToast(); flushDraft();});
    const b = await open(t,a.context());
    await a.bringToFront();
    await a.click('#plusBtn');
    await a.evaluate(()=>flushDraft());
    await b.bringToFront();
    await b.click('#tab-seed');
    const count = () => b.evaluate(()=>JSON.parse(localStorage.getItem(KEY)).samples.length);
    await b.evaluate(()=>flushDraft());
    assert.equal(await count(),2);
    await b.click('#tab-mbch');
    await b.evaluate(()=>{state.cmt='Мой текст';save();flushDraft();});
    assert.equal(await count(),2);
    await b.reload({waitUntil:'domcontentloaded'});
    await b.waitForSelector('#draftKeep');
    assert.equal(await b.evaluate(()=>state.cmt),'Мой текст');
    await b.click('#draftKeep');
    assert.equal(await count(),1);
    await a.bringToFront();
    await a.click('#draftTake');
    assert.deepEqual(await a.evaluate(()=>[state.samples.length,state.cmt]),[1,'Мой текст']);
    await a.evaluate(()=>{state.cmt='Последняя правка';save();});
    await a.reload({waitUntil:'domcontentloaded'});
    assert.equal(await a.evaluate(()=>state.cmt),'Последняя правка');
  });

  await t.test('Ошибка хранилища видна, сохранение можно повторить', async t => {
    const p = await open(t);
    await p.evaluate(()=>{
      const set = Storage.prototype.setItem;
      window.restoreStorage = () => { Storage.prototype.setItem = set; };
      Storage.prototype.setItem = function(key,value) {
        if (key===KEY) throw new DOMException('Нет места','QuotaExceededError');
        return set.call(this,key,value);
      };
      addPasted(['FP-1234']); flushDraft();
    });
    await p.waitForSelector('#draftRetry');
    await p.evaluate(()=>window.restoreStorage());
    await p.click('#draftRetry');
    assert.deepEqual(await p.evaluate(()=>[$('draftNotice').hidden,JSON.parse(localStorage.getItem(KEY)).samples.length]),[true,1]);
  });

  await t.test('Вкладки на планшете и новая сборка той же версии', async t => {
    const p = await open(t);
    for (const width of [701,768,872,873,1024]) {
      await p.setViewportSize({width,height:800});
      for (const tab of ['mbch','stamp']) {
        await p.locator('#tab-'+tab).click({trial:true});
      }
    }
    const version = await p.evaluate(()=>APP_VER);
    await p.route('**/?v=*', r=>r.fulfill({contentType:'text/html',
      body:'<meta name="incubata-build" content="209912312359"><meta name="incubata-version" content="'+version+'">'}));
    await p.evaluate(()=>updCheck());
    await p.waitForSelector('#updDlg[open]');
  });
});
