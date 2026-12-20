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
  // Synthetic layout: separate header XML, split runs, multiline cells and two signatories.
  const sheet = async (act='001705-EX/26') => {
    await page.evaluate(async act=>{
      const enc=new TextEncoder();
      const p=(...runs)=>'<w:p>'+runs.map(v=>'<w:r>'+(v==='br'?'<w:br/>':'<w:t xml:space="preserve">'+v+'</w:t>')+'</w:r>').join('')+'</w:p>';
      const row=(...cells)=>'<w:tr>'+cells.map(c=>'<w:tc>'+c+'</w:tc>').join('')+'</w:tr>';
      const header='<w:hdr xmlns:w="'+ST_W+'"><w:tbl>'+
        row(p('Аналитический лист','br','№ АЛ-EX-01','705/26','br','входного контроля'),
          p('Код документа:')+p('A04-SOP-','QC-038-09')+
          p('Нормативный документ:','br','SP-EX-134-02')+
          p('Идентификационный код №:')+p('EX-100/1')+
          p('Код приложения')+p('A04-AM-EX-086-01'))+'</w:tbl></w:hdr>';
      const doc='<w:document xmlns:w="'+ST_W+'"><w:body><w:tbl>'+
        row(p('Материал-80'))+
        row(p('Серия производителя:')+p('N','20260104'),p('Уникальный код №: 413355'),p('Акт отбора проб №:')+p(act))+
        row(p('Дата приема: 02.12.2026'),p('Дата начала анализа: 22.03.2025'))+
        row(p('Производитель:','br','Страна / Example','br','Group Co., Ltd.')+p('/ Компания ООО'),p('Количество тарных мест: н/п'))+
        row(p('Дата изготовления: 18.01.2026'),p('Срок годности: 17.01.2028'))+
        row(p('Примечание:')+p('Протокол испытаний № P-MP-EX-031226/2.'))+
        row(p('Должность:')+p('Ведущий специалист',' МБЛ ОКК'),p('ФИО')+p('Иванова Анна Петровна'),p('Подпись'),p('Дата'))+
        row(p('Заключение:')+p('Соответствует требованиям спецификации SP-EX-134-02.'))+
        row(p('Должность','br','Руководитель МБЛ ОКК'),p('Ф.И.О.: ','Петров А. Б.'),p('Подпись'),p('Дата'))+
        row(p('Серия: X01705Z'),p('Серия: 01705'),p('Акт отбора № 001705-EX/25'),p('Акт отбора № 001705-API/26'))+
        '</w:tbl></w:body></w:document>';
      const entries=[['word/document.xml',doc],['word/header1.xml',header]].map(([name,xml])=>{
        const raw=enc.encode(xml);
        return {nameB:enc.encode(name),raw,crc:stCrc(raw),usize:raw.length,method:0};
      });
      await stLoad(new File([stZipWrite(entries,ST_DOCX)],'Лист с таблицей.docx'));
    },act);
    await closeGuide();
  };
  const exportText=()=>page.evaluate(async()=>{
    const blob=await stBuild(stVals(ST.rows[0]));
    return Promise.all(stZipRead(await blob.arrayBuffer()).map(async entry=>{
      const xml=new TextDecoder().decode(await stInflate(entry));
      const doc=new DOMParser().parseFromString(xml,'application/xml');
      if(doc.querySelector('parsererror')) throw Error('Invalid saved XML');
      return doc.documentElement.textContent;
    }));
  });
  await sheet();
  await t.test('Подписи остаются на месте. Серия, должность, ФИО, производитель и коды целиком',async()=>{
    const values=await page.evaluate(()=>stQScan().flatMap(g=>g.l.map(x=>[g.k,x.v,x.n])));
    for(const [name,value,count=1] of [
      ['Номер листа','01705',2],['Код документа','A04-SOP-QC-038-09'],
      ['Идентификационный код','EX-100/1'],['Код приложения','A04-AM-EX-086-01'],
      ['Спецификация','SP-EX-134-02',2],['Наименование','Материал-80'],['Серия','N20260104'],
      ['Уникальный код','413355'],['Дата анализа','22.03.2025'],['Дата приема','02.12.2026'],
      ['Производитель','Страна / Example Group Co., Ltd. / Компания ООО'],
      ['Должность','Ведущий специалист МБЛ ОКК'],['Должность','Руководитель МБЛ ОКК'],
      ['ФИО','Иванова Анна Петровна'],['ФИО','Петров А. Б.'],['Номер протокола','P-MP-EX-031226/2'],
      ['Акт отбора','001705-EX/25'],['Акт отбора','001705-API/26']
    ]) assert.ok(values.some(([k,v,n])=>k===name&&v===value&&n===count),JSON.stringify({name,value,values}));
    assert.ok(!values.some(([,v])=>['МБЛ','специалист','Руководитель','20260104','АЛ-EX-01705/26','001705-EX/26'].includes(v)));
    await hit('Компания ООО').hover();
    assert.deepEqual(await hot(),['Страна / Example','Group Co., Ltd.','/ Компания ООО']);
    await hit('705').hover();
    assert.deepEqual(await hot(),['01','705']);
    await hit('Ведущий').hover();
    assert.deepEqual(await hot(),['Ведущий специалист',' МБЛ ОКК']);
  });
  await t.test('Компактная строка, стрелки и раскрытие всех заготовок',async()=>{
    const q=page.locator('#stQuick'), strip=q.locator('.st-qchips');
    for(const width of [1440,1024,768,701,1366]) {
      await page.setViewportSize({width,height:900});
      await page.waitForFunction(()=>document.querySelector('#stQuick .st-qchips')?.clientWidth>0);
      assert.ok((await q.boundingBox()).height<=44);
      assert.ok(await q.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await q.locator('[data-qstep="1"]').click();
      assert.ok(await strip.evaluate(el=>el.scrollLeft>0));
      await q.locator('[data-qstep="-1"]').click();
      await q.locator('[data-qexpand]').click();
      assert.ok((await q.boundingBox()).height>44);
      assert.ok(await strip.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await q.locator('[data-qexpand]').click();
    }
  });
  await t.test('Изменение листа и акта, сохранение производителя из нескольких абзацев',async()=>{
    await hit('001705').click();
    await hit('Компания ООО').click();
    await hit('20260104').click();
    await hit('Руководитель').click();
    await hit('А. Б.').click();
    await hit('SP-EX-134-02').click();
    const replacements=['01706','Страна / Example Two / Фирма','ABC123Z','Ведущий инженер ОКК','Иванов И. И.','SP-EX-200-03'];
    await page.evaluate(values=>{
      ST.fields.forEach((f,i)=>stSetCell(0,f,values[i]));
      stRenderSide();
    },replacements);
    const [body,header]=await exportText();
    await page.click('#stViewP');
    for (const text of [body+header,await paper.textContent()]) {
      for (const v of ['АЛ-EX-01706/26','01706-EX/26','001705-EX/25','001705-API/26','X01705Z','Серия: 01705','Ведущий специалист МБЛ ОКК','Производитель:',...replacements])
        assert.ok(text.includes(v),v+' missing in '+text);
      for (const v of ['001706-EX/26','N20260104','Компания ООО','Group Co.,','Руководитель','Петров А. Б.','SP-EX-134-02']) assert.ok(!text.includes(v),v);
      assert.equal(text.split('SP-EX-200-03').length,3);
    }
    await page.click('#stViewOrig');
    assert.ok((await paper.textContent()).includes('001705-EX/26'));
  });
  await t.test('Правильный исходный акт, ввод полного номера через заготовки',async()=>{
    await sheet('01705-EX/26');
    await page.locator('#stQuick [data-q]').filter({hasText:'№ листа'}).click();
    assert.deepEqual(await fields(),['01705']);
    await page.locator('#stTable [data-cell]').first().fill('АЛ-EX-01888/26');
    const [body,header]=await exportText();
    assert.ok(body.includes('01888-EX/26')&&header.includes('АЛ-EX-01888/26'));
  });
  await t.test('Исправление лишнего нуля только после выбора значения, в том числе из реестра', async()=>{
    await sheet('001705-ЕХ/26');
    const [originalBody]=await page.evaluate(async()=>{
      const doc=await stBuild({});
      return Promise.all(stZipRead(await doc.arrayBuffer()).map(async e=>new TextDecoder().decode(await stInflate(e))));
    });
    assert.ok(originalBody.includes('001705-ЕХ/26'));
    await page.locator('#stQuick [data-q]').filter({hasText:'№ листа и акта'}).click();
    await page.evaluate(()=>stSetCell(0,ST.fields[0],'01705'));
    const [body]=await exportText();
    assert.ok(body.includes('01705-ЕХ/26')&&!body.includes('001705-ЕХ/26'));
    await page.evaluate(()=>stSetCell(0,ST.fields[0],'001888-ЕХ/26'));
    const [changed,header]=await exportText();
    assert.ok(changed.includes('01888-ЕХ/26')&&!changed.includes('001888-ЕХ/26'));
    assert.ok(header.includes('АЛ-EX-01888/26'));
  });
  assert.deepEqual(errors,[]);
});
