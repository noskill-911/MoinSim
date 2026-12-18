// Synthetic working phase. Run from repository root with Playwright.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 try{
   const page=await browser.newPage({viewport:{width:360,height:800}});
   page.setDefaultTimeout(4000);
   const errors=[];
   page.on('pageerror',err=>errors.push(err.message));
   await page.setContent('<main class="b3"><section class="bc" tabindex="-1"></section></main>');
   for(const name of ['b3-common','b3-work','b3-commands'])await page.addScriptTag({path:name+'.js'});
   await page.evaluate(()=>{
     const config={units:['Einheit A','Einheit B'],initial:[[1,'care',1]],actions:{
       care:['Dauerauftrag',55],look:['Erkunden',20],customTest:['Eigene Aufgabe',30]
     }};
     window.sim=B3WorkEngine(config);
     window.flow=B3Commands({engine:sim,config,record:(_,label)=>sim.record(label)});
     window.start=()=>flow.mount(document.querySelector('.bc'),{guide:true,stage:'work',targets:['Objekt A']});
     start();
   });
   const click=key=>page.click('[data-cmd="'+key+'"]');
   await click('brief');await page.check('[data-topic="1"]');await click('to:1');
   assert.equal(await page.locator('[name=wpTask]').count(),0);
   await click('spoken');await click('submit');assert(await page.isVisible('[role=alert]'));
   await page.locator('.bcGroup summary').first().click();await page.check('[value=look]');
   await page.fill('#wp-free','Nur ein Zusatz');await page.selectOption('[data-part="1"]',{label:'Objekt A'});
   await click('submit');
   assert.match(await page.innerText('[role=alert]'),/Dauerauftrag/);
   assert.equal(await page.evaluate(()=>sim.jobs.length),1);
   await page.evaluate(()=>start());await click('resume');
   assert.equal(await page.inputValue('#wp-free'),'Nur ein Zusatz');
   assert.equal(await page.inputValue('[data-part="1"]'),'Objekt A');
   await page.check('#wp-replace');await click('submit');
   assert.deepEqual(await page.evaluate(()=>sim.jobs.map(j=>j.state)),[4,0]);
   assert.equal(await page.evaluate(()=>flow.unfinished('work')),false);
   assert.match(await page.evaluate(()=>flow.review()),/Personen und Gefahren/);
   assert.match(await page.evaluate(()=>flow.review()),/Objekt A · Nur ein Zusatz/);
   await click('to:0');await click('spoken');await page.fill('#wp-free','Anderer Auftrag');await click('submit');
   assert.equal(await page.evaluate(()=>sim.jobs.at(-1).state),6);
   await page.evaluate(()=>{
     window.orders=B3Commands({record:()=>{},assistance:role=>role==='Person A'?'support':null});
     orders.mount(document.querySelector('.bc'),{guide:true,stage:'work',people:['Person A','Person B']});
   });
   await click('to:0');await click('spoken');
   assert.equal(await page.locator('[data-part]').count(),0);
   assert.equal(await page.locator('[name=wpTask]').count(),34);
   await page.locator('.bcGroup summary').nth(1).click();
   await page.fill('.bcSearch','hydraulisch vorbereiten');
   assert(await page.isVisible('[value=prepare-hydraulic]'));
   assert(await page.isHidden('[value=perform-hydraulic]'));
   await page.fill('.bcSearch','unbekannte Aufgabe');
   assert(await page.isVisible('.bcNone'));
   await page.fill('.bcSearch','');
   await page.check('[value=bind]');assert(await page.isDisabled('[value=support]'));
   await page.uncheck('[value=bind]');assert(await page.isEnabled('[value=support]'));
   await page.check('[value=support]');assert(await page.isDisabled('[value=bind]'));
   await click('remove:0');assert(await page.isEnabled('[value=bind]'));
   await page.check('[value=bind]');
   assert(await page.isDisabled('[data-cmd="person:0"]'));
   assert(await page.isEnabled('[data-cmd="person:1"]'));
   await click('person:1');await page.uncheck('[value=bind]');
   assert(await page.isHidden('.bcPeople'));
   await page.check('[value=support]');await click('person:0');
   assert(await page.isDisabled('[value=bind]'));
   await page.uncheck('[value=support]');assert(await page.isEnabled('[value=bind]'));
   await page.locator('.bcGroup summary').nth(2).click();await page.check('[value=settle]');
   await page.locator('.bcGroup summary').nth(3).click();
   for(const action of ['water','fire','fireDouble','fireTriple'])await page.check('[value='+action+']');
   assert(!await page.isChecked('[value=fire]'));assert(!await page.isChecked('[value=fireDouble]'));
   assert(await page.isChecked('[value=water]'));
   await page.locator('.bcGroup summary').nth(4).click();
   await page.check('[value=prepare-hydraulic]');await page.check('[value=perform-pry]');
   await click('submit');
   const report=await page.evaluate(()=>orders.lines().join(' '));
   assert.match(report,/Gegen Nachsacken sichern.*Wasserversorgung herstellen.*Dreifacher Brandschutz/);
   assert.match(report,/Technische Rettung an der Geräteablage vorbereiten · Hydraulisches Rettungsgerät.*Technische Rettung durchführen · Brechwerkzeug/);
   assert.doesNotMatch(report,/Person [AB]|Rückmeldung –/);
   assert.deepEqual(errors,[]);
   console.log('OK · speaking, draft, reassignment, extra note and free order');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
