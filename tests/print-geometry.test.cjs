const {readFileSync,existsSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {chromium}=require('playwright');

test('Печать — длинная подпись не сжимает скобки в соседних строках',async t=>{
  const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
  function between(start,end){
    const i=html.indexOf(start),j=html.indexOf(end,i+1);
    assert.ok(i>=0 && j>i,start);
    return html.slice(i,j);
  }
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined)});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1200,height:840}});
  const css=between('const LV_CSS=`','`;function lvRange').split('`')[1];
  await page.setContent('<!doctype html><style>body{margin:0}'+css+'</style>');
  // Run only the template and page layout. All inputs are generic presentation placeholders.
  await page.addScriptTag({content:[
    between('const PREFIX_PATTERN =','const SAMPLE_PREFIX_RE'),
    between('const PREFIX_RE =','const prefixName ='),
    between('function lvCodes(','const lvLiqOf='),
    between("const LV_BRACE=",';\n')+';',
    between('function lvWashLabel(','const lvToday='),
    between('function lvFit(','const LV_CSS=')
  ].join('\n')});
  await page.evaluate(()=>{
    const identity=x=>x;
    Object.assign(window,{
      prefixName:identity,esc:x=>x.replaceAll('&','&amp;').replaceAll('<','&lt;'),
      lvCat:r=>r.category,lvCatHTML:identity,isVial:()=>false,lvLiqOf:()=>[],
      hasWashFields:r=>!!r.visible,lvIpFree:r=>!!r.skipped,
      washEntries:r=>r.chosen.map(n=>({n})),
      lvLiquidDetails:()=>'',lvLiqRow:()=>'',lvLiqGroup:()=>'',
      lvGroupMediaHTML:g=>g.plain?"":'<span>Группа № 123</span><span>Заметка</span>'
    });
  });
  async function measure(code,count=3,choices=[],plain=false){
    return page.evaluate(({code,count,choices,plain})=>{
      const groups=Array.from({length:count},(_,i)=>{
        const rows=Array.from({length:3},(_,j)=>({id:i*3+j,code:i||j?'API-'+(2321+i*3+j):code,category:i===0?'3А':'4.2'}));
        rows.forEach((row,j)=>{
          row.chosen=choices[j]||[];
          row.visible=!!choices[j];
        });
        return {rows,jars:[rows],plain};
      });
      const section=lvBlockHTML('API',groups);
      document.body.innerHTML='<div class="lvx"><div class="lvp lvp-front"><div class="lvin"><div class="lvcols">'+section+'</div></div></div></div>';
      lvFit(document.body);
      const table=document.querySelector('.lvt'),cols=document.querySelector('.lvcols');
      const em=parseFloat(getComputedStyle(table).fontSize);
      const colWidth=(cols.clientWidth-parseFloat(getComputedStyle(cols).columnGap))/2;
      const round=x=>Math.round(x/em*100)/100;
      const pos=el=>el.getBoundingClientRect();
      return {
        label:table.querySelector('.lv-code').textContent,
        labels:[...table.querySelectorAll('.lvn')].map(c=>c.querySelector('.lv-wash-count')?.textContent||''),
        clipped:[...table.querySelectorAll('.lv-wash-count')].some(l=>pos(l).right>pos(l.parentNode).right+1 || l.scrollWidth>l.clientWidth+1),
        em,overflow:table.offsetWidth>colWidth+1||cols.scrollWidth>cols.clientWidth+1,
        brackets:[...table.querySelectorAll('.lvbr:has(svg)')].map(b=>{
          const join=b.previousElementSibling,svg=b.querySelector('svg');
          return [round(pos(b).left-pos(table).left),round(pos(join).width),round(pos(b).width),
            pos(svg).right<=pos(b.nextElementSibling).left+0.5];
        }),
        tooWide:[...table.querySelectorAll('.lvn')].some(c=>c.scrollWidth>c.clientWidth+1)
      };
    },{code,count,choices,plain});
  }
  for(const medium of ['screen','print']){
    await page.emulateMedia({media:medium});
    const short=await measure('API-2321');
    for(const code of ['API-2321/1 неофиц.','API-2321/1 неофициальная запись','API-2321/1-длиннаяприпискабезпробелов']){
      const long=await measure(code);
      assert.equal(long.label,code.replace('API-',''));
      assert.equal(long.overflow||long.tooWide,false);
      assert.equal(long.em,short.em);
      assert.equal(long.brackets.length,3);
      long.brackets.forEach(([x,join,brace,clear],i)=>{
        assert.ok(Math.abs(short.brackets[i][0]-x)<.1,'bracket position');
        assert.ok(join>=.76 && brace>=.71 && clear,'join and brace widths');
      });
    }
    for(const plain of [true,false]){
      const labels=await measure('API-2321/1 неофиц.',3,[[0],[2,1],null],plain);
      const title=plain?'Промывок':'Пром.';
      assert.deepEqual(labels.labels,Array(3).fill([title+' 0',title+' 2+1','']).flat());
      assert.ok(!labels.clipped && !labels.overflow && !labels.tooWide);
      if(!plain) assert.deepEqual(labels.brackets,short.brackets);
    }
    const absent=await page.evaluate(()=>[
      lvWashLabel({visible:true,chosen:[]}),lvWashLabel({visible:false,chosen:[2]}),
      lvWashLabel({visible:true,skipped:true,chosen:[2]})
    ]);
    assert.deepEqual(absent,['','','']);
    const dense=await measure('API-2321/1 неофиц.',6,[[2],[3],[1,1,1]]);
    assert.ok(!dense.clipped);
    assert.equal(dense.labels.length,18);
    assert.ok(!dense.overflow && !dense.tooWide);
    assert.equal(dense.brackets.length,6);
    assert.ok(dense.brackets.every(([,j,b,ok])=>j>=.76&&b>=.71&&ok));
  }
  const pdf=await page.pdf({format:'A4',landscape:true,printBackground:true});
  assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1);
});
