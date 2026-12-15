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
    await page.addScriptTag({path:'b3-formation.js'});
    await page.evaluate(()=>{
      window.calls=[];window.historyLog=[];
      const request=async p=>{
        calls.push(p);
        const info={name:'Test',age:49,story:'Ich bin hier.'};
        if(p.op==='contact')return info;
        const at=p.at??Date.now(),elapsed=Math.floor((Date.now()-at)/1000)-60;
        if(p.path==='dispatch'&&elapsed<0)return {...info,at,proof:'test',pending:-elapsed};
        const data={...info,at,proof:'test',elapsed};
        if(p.path==='support')return {...data,support:true};
        return {...data,monitor:{ecg:false},findings:{},...(elapsed>=30?{triage:p.idx===1?'yellow':'affected'}:{})}
      };
      window.formation=B3Formation();
      window.people=B3People(document.querySelector('dialog'),request,(key,label)=>historyLog.push(label),null,()=>formation);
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
    const confirm=async(path='medical')=>{await page.click('[data-person=ask][data-path="'+path+'"]');await page.click('#bpYes')};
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
    assert.deepEqual(await page.locator('[data-person=ask]').allTextContents(),['Binden eingeleitet','Betreuen eingeleitet']);
    const helpers=['Fahrzeugführer (selbst)','Melder',...teams,'Maschinist'];
    const ask=path=>page.locator('[data-person=ask][data-path="'+path+'"]');
    await ask('bind').click();
    assert(await ask('support').isDisabled());
    assert.equal(await ask('support').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(228, 230, 233)');
    await page.click('#bpYes');assert.deepEqual(await options(),helpers);
    assert(await ask('support').isDisabled());
    await page.click('#bpAssign [data-person=cancel]');
    assert.equal(await page.evaluate(()=>calls.filter(p=>p.op==='care').length),0);
    assert(await ask('support').isEnabled());assert(await ask('bind').isEnabled());
    await confirm('bind');await assign(helpers[0]);
    await page.waitForSelector('#bpCare .good');
    assert.equal(await page.evaluate(()=>formation.available().length),8);
    assert(await ask('support').isDisabled());
    assert.equal(await page.evaluate(()=>people.order('Golf-Fahrer','support','Melder')),false);
    await close();
    assert.match(await card(1),/Gebunden durch Fahrzeugführer \(selbst\)/);
    assert.equal(await page.evaluate(()=>formation.available().length),8);
    await open(0);
    assert.equal(await page.textContent('.bpNote'),'Zusatzinformation');
    await choose('injured');
    const count=()=>page.evaluate(()=>formation.available().length);
    assert.deepEqual(await page.locator('[data-person=ask]').allTextContents(),['Binden eingeleitet','Betreuen eingeleitet','Medizinische Erstversorgung einleiten']);
    await confirm('bind');
    assert.equal(await page.locator('[data-unit]:enabled').count(),1);
    assert(await page.isDisabled('[data-unit="Fahrzeugführer (selbst)"]'));
    await close();await open(1);
    assert(await ask('support').isDisabled());
    await choose('injured');
    assert(await ask('support').isDisabled());assert(await ask('medical').isEnabled());
    await confirm();
    assert.deepEqual(await options(),teams);
    assert.equal(await page.evaluate(()=>calls.filter(p=>p.path==='dispatch').length),0);
    await assign('Wassertrupp');await page.waitForSelector('#bpReport');
    assert.match(await page.innerText('#bpReport'),/Wassertrupp · Übernahme in/);
    assert.equal(await count(),6);
    assert.equal(await page.locator('.bpMonitor').count(),0);
    await close();
    await page.evaluate(()=>roster.innerHTML=people.links('work'));
    assert.match(await card(1),/Gebunden durch Fahrzeugführer/);
    await page.clock.fastForward(57000);
    await open(1);await page.waitForSelector('#bpReport');
    assert.equal(await count(),6);
    assert(await ask('support').isDisabled());
    assert.doesNotMatch(await page.innerText('dialog'),/SK |meldet/);
    await page.clock.fastForward(4000);
    await page.waitForSelector('#bpTime');
    assert.equal(await count(),6);
    await close();
    assert.doesNotMatch(await card(1),/Gebunden durch Fahrzeugführer/);
    assert.match(await card(1),/Medizinisch erstversorgt durch Wassertrupp/);
    await open(0);await confirm('support');
    assert(await ask('bind').isDisabled());
    assert.deepEqual(await options(),['Melder',helpers[0]]);
    await assign('Melder');await page.waitForSelector('#bpCare .good');
    assert(await ask('bind').isDisabled());
    assert(await ask('medical').isEnabled());
    assert.equal(await page.evaluate(()=>people.order('Paketbote','bind','Fahrzeugführer (selbst)')),false);
    assert.equal(await count(),5);
    await confirm();await assign('Angriffstrupp');await page.waitForSelector('#bpReport');
    await close();
    assert.match(await card(0),/Betreut durch Melder/);
    assert.equal(await count(),3);
    await page.clock.fastForward(31000);
    assert.match(await card(1),/Trupprückmeldung · SK II/);
    assert.doesNotMatch(await card(0),/Monitor öffnen/);
    await page.clock.fastForward(30000);
    assert.equal(await count(),4);
    assert.match(await card(0),/Medizinisch erstversorgt durch Angriffstrupp[\s\S]*Monitor öffnen/);
    assert.doesNotMatch(await card(0),/Trupprückmeldung/);
    await page.clock.fastForward(31000);
    await open(0);await page.waitForSelector('#bpTime');
    assert.match(await page.innerText('#bpReport'),/Angriffstrupp meldet · Betroffen/);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.equal(await page.evaluate(()=>calls.filter(p=>p.op==='care').length),4);
    const review=await page.evaluate(()=>people.review(['affected','injured']));
    assert.match(review,/Melder/);assert.match(review,/Wassertrupp/);assert.match(review,/Freigegeben/);
    assert.equal(await page.evaluate(()=>historyLog.filter(t=>t.includes('meldet')).length),2);
    assert.deepEqual(errors,[]);
    console.log('B3 contact, delegation, delayed crew reports and roster passed')
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
