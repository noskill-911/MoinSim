// Run from the repository root with Playwright available: node tests/b3_choice.cjs
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
  try {
    const page=await browser.newPage({viewport:{width:375,height:820}});
    page.setDefaultTimeout(4000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.setContent('<dialog id="person"></dialog>');
    await page.addScriptTag({path:'b3-common.js'});
    await page.addScriptTag({path:'b3-people.js'});
    await page.evaluate(()=>{
      window.calls=[];
      const request=async p=>{
        calls.push(p);
        const info={name:'Test',age:49,story:'Mir geht es gut.'};
        if(p.op==='contact')return info;
        const data={...info,at:1,proof:'test',elapsed:0};
        if(p.path==='support')return {...data,support:true};
        return {...data,monitor:{ecg:false},findings:{}}
      };
      window.people=B3People(document.querySelector('dialog'),request,()=>{});
      people.meet(0,[{idx:0,role:'Person'}]);
      people.open(0)
    });
    const choose=sk=>page.click('[data-sk="'+sk+'"]');
    const confirm=async()=>{await page.click('#bpAsk');await page.click('#bpYes')};
    const visible=page.locator('#bpCare button:visible');
    await page.waitForSelector('[data-sk=red]');
    assert.equal(await visible.count(),0);
    for(const sk of ['red','yellow','green','black','affected','unaffected']){
      await choose(sk);
      assert.deepEqual(await visible.allTextContents(),[
        sk==='affected'?'Binden und Betreuen eingeleitet':
        ['black','unaffected'].includes(sk)?'Gespräch beenden':'Medizinische Erstversorgung eingeleitet'
      ])
    }
    await choose('red');
    await page.click('#bpAsk');
    await choose('affected');
    assert.equal(await page.isVisible('#bpYes'),false);
    await confirm();
    await page.waitForSelector('#bpCare .good');
    await choose('green');
    await confirm();
    await page.waitForSelector('#bpTime');
    await choose('black');
    assert.equal(await page.locator('.bpMonitor').count(),0);
    await page.click('[data-person=end]');
    await page.evaluate(()=>people.open(0));
    await choose('yellow');
    await page.waitForSelector('#bpTime');
    await choose('unaffected');
    await page.click('[data-person=end]');
    const log=await page.evaluate(()=>calls.map(x=>[x.op,x.path]));
    assert.deepEqual(log,[['contact','contact'],['care','support'],['care','medical'],['contact','contact'],['monitor','medical']]);
    assert.deepEqual(errors,[]);
    console.log('B3 choice and care transitions passed')
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
