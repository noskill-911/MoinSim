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
    await page.clock.install();
    await page.setContent('<main id="b3" class="b3"><div id="roster"></div><dialog id="bpDialog"></dialog></main>');
    for(const file of ['style.css','b3.css'])await page.addStyleTag({path:file});
    await page.addScriptTag({path:'b3-common.js'});
    await page.addScriptTag({path:'b3-people.js'});
    await page.evaluate(()=>{
      window.calls=[];window.historyLog=[];
      const request=async p=>{
        calls.push(p);
        const info={name:'Test',age:49,story:'Ich bin hier.'};
        if(p.op==='contact')return info;
        const at=p.at??Date.now(),elapsed=Math.floor((Date.now()-at)/1000);
        const data={...info,at,proof:'test',elapsed};
        if(p.path==='support')return {...data,support:true};
        return {...data,monitor:{ecg:false},findings:{},...(elapsed>=30?{triage:p.idx===1?'yellow':'affected'}:{})}
      };
      window.people=B3People(document.querySelector('dialog'),request,(key,label)=>historyLog.push(label));
      const source={people:[{idx:0,role:'Paketbote'},{idx:1,role:'Golf-Fahrer'}],
        findings:[['Paketboten befragen','Zusatzinformation'],['Absperrung prüfen','Beobachtung'],['Fahrer ansprechen','Angabe']]};
      const joined=B3Contacts(source,[]);
      if(joined.rows[0]||joined.rows[1][0]!=='Absperrung prüfen'||joined.rows[2])throw Error('wrong join');
      if(!B3Contacts(source,[true]).rows[0]||!B3Contacts({...source,people:[]},[]).rows[0])throw Error('detached observation');
      people.meet(0,joined.people);
      roster.innerHTML=people.links(0);
      people.open(1);
    });
    const choose=key=>page.click('[data-assessment="'+key+'"]');
    const confirm=async()=>{await page.click('#bpAsk');await page.click('#bpYes')};
    const assign=unit=>page.click('[data-unit="'+unit+'"]');
    const close=()=>page.click('[data-person=close]');
    const open=idx=>page.evaluate(i=>people.open(i),idx);
    const teams=['Angriffstrupp','Wassertrupp','Schlauchtrupp'];
    const options=()=>page.locator('[data-unit]:visible').allTextContents();
    const card=i=>page.locator('#b3person'+i).innerText();
    await page.waitForSelector('[data-assessment=affected]');
    for(const width of [1280,375]){
      await page.setViewportSize({width,height:820});
      const picks=page.locator('[data-person=pick]');
      assert.deepEqual(await picks.allTextContents(),['Nicht betroffen','Betroffen','Verletzt']);
      const positions=await picks.evaluateAll(buttons=>buttons.map(b=>b.getBoundingClientRect()));
      for(let i=1;i<positions.length;i++){
        const prev=positions[i-1],next=positions[i];
        assert(next.top>=prev.bottom||(next.top===prev.top&&next.left>=prev.right));
      }
    }
    assert.equal(await page.locator('#bpCare button:visible').count(),0);
    await choose('unaffected');await page.click('[data-person=end]');
    await open(1);await choose('affected');
    assert.equal(await page.textContent('#bpAsk'),'Binden oder Betreuen eingeleitet');
    await confirm();
    assert.deepEqual(await options(),['Melder',...teams,'Maschinist']);
    await page.click('#bpAssign [data-person=cancel]');
    assert.equal(await page.evaluate(()=>calls.filter(p=>p.op==='care').length),0);
    await confirm();await assign('Melder');
    await page.waitForSelector('#bpCare .good');await close();
    await open(0);
    assert.equal(await page.textContent('.bpNote'),'Zusatzinformation');
    await choose('injured');await confirm();
    assert.deepEqual(await options(),teams);
    assert.equal(await page.locator('.bpMonitor').count(),0);
    assert.equal(await page.evaluate(()=>calls.filter(p=>p.path==='medical').length),0);
    await assign('Angriffstrupp');await page.waitForSelector('#bpTime');
    assert.doesNotMatch(await page.innerText('dialog'),/SK |meldet/);
    await close();
    await page.evaluate(()=>roster.innerHTML=people.links('work'));
    assert.match(await card(1),/Betreut durch Melder/);
    assert.match(await card(0),/Medizinisch erstversorgt durch Angriffstrupp[\s\S]*Monitor öffnen/);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.clock.fastForward(31000);
    assert.match(await card(0),/Trupprückmeldung · Betroffen/);
    await open(0);await page.waitForSelector('#bpTime');
    assert.match(await page.innerText('#bpReport'),/Angriffstrupp meldet · Betroffen/);
    await close();
    await open(1);await choose('injured');await confirm();await assign('Wassertrupp');
    await page.waitForSelector('#bpTime');
    await page.clock.fastForward(31000);
    assert.match(await page.innerText('#bpReport'),/Wassertrupp meldet · SK II/);
    await close();await open(1);await page.waitForSelector('#bpTime');
    assert.equal(await page.evaluate(()=>calls.filter(p=>p.op==='care').length),3);
    const review=await page.evaluate(()=>people.review(['affected','injured']));
    assert.match(review,/Melder/);assert.match(review,/Wassertrupp/);
    assert.equal(await page.evaluate(()=>historyLog.filter(t=>t.includes('meldet')).length),2);
    assert.deepEqual(errors,[]);
    console.log('B3 contact, delegation, delayed crew reports and roster passed')
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
