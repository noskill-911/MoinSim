// Run from the repository root with Playwright. No live requests or credentials.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),crypto=require('node:crypto');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 const page=await browser.newPage({viewport:{width:360,height:800}});
 page.setDefaultTimeout(5000);
 const errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 const data='R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', bytes=Buffer.from(data,'base64');
 const asset={type:'image/gif',count:1,data,size:bytes.length,hash:crypto.createHash('sha256').update(bytes).digest('hex')};
 const api=fs.readFileSync('trainer.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1];
 const cases=[10,20,21,22].map(no=>({no,group:no===10?'th':'tactic',rev:1,label:'Übung'}));
 const roles=['Verkäuferin','Lkw-Fahrer','Ersthelfer'];
 await page.route('**/*',async r=>{
   const url=new URL(r.request().url()),file=url.pathname.slice(1);
   if(file==='supabase-config.js')return r.fulfill({contentType:'text/javascript',body:
    'window.TRAUMASIM_SUPABASE={url:"'+api+'",publishableKey:"mock"}'});
   if(file.startsWith('rest/')){
     const {p_action:op,p}=r.request().postDataJSON();
     if(/Erkundung im Rückblick|Betriebsangehörige|Wasserversorgung|checked|EigenerBefehl|Nach Abschluss/.test(JSON.stringify(p)))errors.push('local checks sent');
     let result={id:'course',member:'mock',label:'Lehrgang',until:'2030-01-01',cases};
     if(op==='case'){
       const test=cases.find(t=>t.no===p.no);
       const nums=p.no===10?[1,2,3]:[1,2];
       const phaseImages=p.no===10?{work:{file:'truck'},'work:front':{file:'front'},'work:back':{file:'back'},handover:{file:'officer',label:'Übergabe an den C-Dienst'}}:{};
       result={...test,n:p.no,medic:p.no===10?'Der 25-RTW-A trifft ein.':'',phaseImages,media:nums.map(String),nums,captions:['Start'],story:p.no===22?'Frau im Rollstuhl und ein Mann':'Menschenleer',
         facts:p.no===20?'Der Betreiber bestätigt den Zugang.':'Weitere Informationen',attempt:{mode:p.mode},endAtHandover:true};
     }
     if(op==='asset')result=asset;
     if(op==='explore')result={caption:'Bild',findings:p.view===1?[['Verkäuferin ansprechen','Hinweis beim Kontakt'],['Umfeld prüfen','Details']]:[],people:[{idx:p.view-1,role:roles[p.view-1]}]};
     if(op==='person')result={age:31,name:'Test',story:'Ich bin hier.',...(p.op!=='contact'?{at:1,proof:'test',pending:60}:{})};
     if(op==='finish')result={guide:Array(8).fill('Abgleich'),points:[],targets:[]};
     return r.fulfill({json:result});
   }
   if(url.hostname==='localhost'&&!file.includes('..')&&fs.existsSync(file)&&fs.statSync(file).isFile())return r.fulfill({path:file});
   return r.fulfill({body:''});
 });
 const button=cmd=>page.locator('#b3main [data-b3="'+cmd+'"]:visible').first();
 const go=async cmd=>{
   const old=await button(cmd).elementHandle();
   await old.click();
   await page.waitForFunction(el=>!el.isConnected,old);
   await old.dispose();
   await page.waitForSelector('#b3main [data-b3=next]:enabled, .brRating, .bd-case');
 };
 const questions='[data-checklist=questions]',points='[data-checklist=points]';
 const count=sel=>page.locator(sel).count();
 const next=()=>go('next');
 const open=async idx=>{await button('person:'+idx).click();await page.waitForSelector('#bpCare')};
 const close=()=>page.click('[data-person=close]');
 try{
   await page.goto('https://localhost/b3.html#zugang=mock');
   const rolesChecked=await page.evaluate(()=>{
     const recon=B3Recon();
     return ['E-Scooter-Fahrerin','Einweisender Mitarbeiter','Staplerfahrer','Ersthelfer im Laden'].map(
       (role,i)=>recon.remember(i,role).rows.map(r=>r.key));
   });
   assert.deepEqual(rolesChecked[0],['event','health','others']);
   assert(rolesChecked[1].includes('staff')&&!rolesChecked[1].includes('drive'));
   assert(['staff','load','parked','drive'].every(key=>rolesChecked[2].includes(key)));
   assert(!rolesChecked[3].includes('drive'));
   for(const mode of ['guide','exam']){
     const guided=mode==='guide';
     await go(mode+':10');
     assert.equal(await count(points),0);
     const command=id=>page.click('[data-cmd="'+id+'"]');
     await next();await command('brief');
     assert.equal(await count('[data-topic]'),guided?4:0);
     await next();
     assert.equal(await count('#bc-stage'),0);
     assert.doesNotMatch(await page.innerText('#b3main'),/Vorbefehl/);
     assert.equal(await count(points),0);
     assert.equal(await count('.bpLinks'),0);
     await next();
     assert.equal(await count(points),0);
     assert.equal(await count('[data-b3="person:2"]'),0);
     assert.equal(await count('#b3findings details'),1);
     assert.equal(await page.locator('#b3findings summary').innerText(),guided?'Umfeld prüfen':'Auskunft 1');
     await open(0);
     assert.equal(await page.textContent('.bpNote'),'Hinweis beim Kontakt');
     assert.equal(await count(questions),guided?1:0);
     if(guided){
       assert.equal(await count('[data-question=drive]'),0);
       await page.click(questions+' summary');await page.check('[data-question=staff]');
       if(process.env.MOIN_SCREEN)await page.locator(questions).screenshot({path:'../questions27.png'});
     }
     await page.click('[data-assessment=affected]');
     await page.click('[data-person=ask][data-path=bind]');
     await page.click('#bpYes');await page.click('[data-unit="Melder"]');
     await page.waitForSelector('#bpCare .good');
     assert(await page.isDisabled('[data-person=ask][data-path=support]'));
     await close();await next();await open(1);
     if(guided){
       assert.equal(await count('[data-question=staff]'),0);
       assert.equal(await count('[data-question=drive]'),1);
       assert.equal(await count('[data-question=parked]'),1);
       assert.equal(await count('[data-question=load]'),1);
       assert.equal(await count(questions+' input:checked'),0);
     }
     await close();await next();
     await page.waitForSelector('[data-b3="person:2"]');
     assert.equal(await count(points),0);
     await go('back');
     assert.equal(await count('[data-b3="person:2"]'),0);
     await go('back');await open(0);
     assert(await page.isDisabled('[data-person=ask][data-path=support]'));
     assert.equal(await count('[data-question=staff]:checked'),guided?1:0);
     await close();
     let summaries=0;
     for(let i=0;i<12 && !await count('.brRating');i++){
       if(!guided)assert.equal(await count('.b3-checklist'),0);
       await next();
       if(await page.locator('h2').first().textContent()==='Rettungsdienst einweisen'){
         await page.getByText('Folgeauftrag erteilen',{exact:true}).click();
         assert.match(await page.innerText('[data-cmd="to:2"]'),/Angriffstrupp · gebunden/);
         await page.getByText('Folgeauftrag erteilen',{exact:true}).click();
         assert.match(await page.innerText('#bpTransfer'),/Welchen Patienten soll der 25 RTW Anton übernehmen/);
         assert.deepEqual(await page.locator('#bpPatient option').allTextContents(),['Person auswählen',...roles]);
         await button('transfer').click();assert.equal(await count('#bpPatient'),1);
         await page.selectOption('#bpPatient','1');await button('transfer').click();
         assert.match(await page.innerText('#bpTransfer'),/Lkw-Fahrer.*25 RTW Anton.*0[12]:.*Angriffstrupp/);
         assert.equal(await count('#bpPatient'),0);
       }
       if(await page.locator('h2').first().textContent()==='Übergabe'){
         assert.match(await page.innerText('#bpTransfer'),/Lkw-Fahrer.*25 RTW Anton/);
         assert.match(await page.innerText('#b3main'),/Der C-Dienst trifft ein/);
       }
       if(await count('#b3Summary')){
         assert(guided);summaries++;
         assert.equal(await count(points+'[open] input'),7);
         assert.equal(await count('.photo'),0);
         await page.locator(points+' input').first().check();
         assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
       }else if(!await count('.brRating'))assert.equal(await count(points),0);
       if(await count('#bc-stage')&&await page.locator('h2').first().textContent()==='Erste Arbeitsphase'){
         assert.equal(summaries,guided?1:0);
         await page.waitForSelector('#b3phaseImage canvas');
         assert.match(await page.innerText('#b3phaseImage'),/7 von 8/);
         assert.match(await page.innerText('.brForces summary'),/7 von 8 frei/);
         await page.click('.brForces summary');
         assert.match(await page.innerText('.brForces'),/Binden · Verkäuferin/);
         await page.click('#b3phaseImage button');await page.waitForSelector('#b3zoom canvas');
         await page.click('#b3zoom button');
         await command('brief');await command('unit');await command('to:3');await command('spoken');
         assert.equal(await count('[name=wpTask]'),34);
         assert.equal(await count('[data-part]'),0);
         assert(await page.isHidden('.bcPeople'));
         await page.locator('.bcGroup summary').first().click();
         await page.check('[value=look]');await page.check('[value=search]');
         await command('up:1');await page.fill('#wp-free','EigenerBefehl <Test>');
         assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
         await command('submit');
         await command('unit');await command('to:2');await command('spoken');
         await page.locator('.bcGroup summary').nth(1).click();
         await page.check('[value=support]');
         assert(await page.isDisabled('[data-cmd="person:0"]'));
         await page.uncheck('[value=support]');
         await page.check('[value=care]');
         assert.match(await page.innerText('.bcPeople'),/Ersthelfer/);
         await command('person:1');
         await command('submit');
         await page.waitForSelector('#b3wait1');
         assert.match(await page.innerText('#b3person1'),/Angriffstrupp · Übernahme in/);
         assert.match(await page.innerText('#b3phaseImage'),/3 von 8/);
         assert.match(await page.innerText('.brForces'),/3 von 8 frei/);
         assert.match(await page.innerText('.brForces'),/EigenerBefehl <Test>/);
         assert.equal(await count('.brForces test'),0);
         assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
         await open(1);await page.waitForSelector('#bpReport');assert.equal(await count('.bpMonitor'),0);await close();
       }
     }
     assert.equal(await count('.brRating'),1);
     assert.equal(await count(questions),3);
     assert.equal(summaries,guided?1:0);
     assert.equal(await count(points+' input'),guided?0:7);
     assert.equal(await count('.b3-checklist input:checked'),guided?1:0);
     assert.equal(await count('.brForces'),0);
     assert.equal(await count('.bfReview'),1);
     await page.click('.bfContext summary');
     const picker=page.locator('[data-bf-choice]');
     const last=await picker.locator('option').count()-1;
     const evidence=()=>page.innerText('.bfContext ul');
     assert.match(await evidence(),/Hinweis beim Kontakt/);
     assert.doesNotMatch(await evidence(),/Erstkontakt · Lkw-Fahrer/);
     await picker.selectOption({index:last});
     assert.match(await evidence(),/Erstkontakt · Lkw-Fahrer/);
     assert.equal(await count('.bfReview test'),0);
     await picker.selectOption({index:0});
     assert.doesNotMatch(await evidence(),/Erstkontakt · Lkw-Fahrer/);
     await page.selectOption('[data-br-filter]','forces');
     assert.equal(await count('.brTime li:visible'),3);
     assert.match(await page.innerText('.brTime'),/Melder gebunden.*7 von 8 frei[\s\S]*Wassertrupp gebunden.*5 von 8 frei[\s\S]*Angriffstrupp gebunden.*3 von 8 frei/);
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
     const [download]=await Promise.all([page.waitForEvent('download'),button('report').click()]);
     const body=fs.readFileSync(await download.path(),'utf8');
     assert.match(body,/Führungsentscheidungen im Rückblick/);
     assert.match(body,/Übernahme noch ausstehend/);
     assert.match(body,/EigenerBefehl <Test>/);
     assert.match(body,/Wassertrupp gebunden · 5 von 8 frei/);
     assert.match(body,/Übergabe an 25 RTW Anton begonnen · Lkw-Fahrer · Angriffstrupp/);
     assert.match(body,/Wassertrupp · Umfeld kontrollieren → Erkunden · EigenerBefehl/);
     assert.doesNotMatch(body,/Rückmeldung – Nach Abschluss|Vorbefehl/);
     assert.equal(body.includes('[x] 1. Personen'),guided);
     assert.equal(body.includes('[x] Sind Betriebsangehörige'),guided);
     await go('home');
   }
   for(const no of [20,21,22]){
     await go('guide:'+no);await next();
     assert.equal(await count('.brForces'),0);
     assert.equal(await count(points),0);
     assert.equal(await count(questions),no===22?1:0);
     await next();
     assert.equal(await count(questions),no===20?1:0);
     assert.equal(await count('[data-question=drive]'),0);
     assert.equal(await count(points),0);
     await next();
     assert.equal(await count(points+'[open] input'),7);
     await next();
     assert.equal(await count(points),0);
     await go('back');
     assert.equal(await count(points),0);
     await next();
     assert.equal(await count(points),0);
     await go('home');
   }
   await page.clock.install();
   const statuses=await page.evaluate(()=>{
     const units=['Melder','Maschinist','Angriffstrupp','Wassertrupp','Schlauchtrupp'];
     const m=B3WorkEngine({units,initial:[[2,'care',1],[3,'chocks',2]],actions:{
       care:['Erstversorgung',60],chocks:['Sichern',10],prep:['Vorbereiten',20,['chocks']]}});
     const status=()=>B3Overview.work(m,units).map(r=>[r.busy,r.left]);
     m.order(0,['chocks','prep']);
     const start=status();
     m.advance();const first=status();
     m.advance();const blocked=status();
     m.check(2,true);m.check(3,true);m.advance();
     return [start,first,blocked,status()];
   });
   assert.deepEqual(statuses[0].slice(0,4),[[true,40],[false,null],[true,null],[false,null]]);
   assert.deepEqual(statuses.map(rows=>rows[0]),[[true,40],[true,25],[true,null],[false,null]]);
   // The independent work phase has no linear "last image". Require every enquiry
   // and the driver view before offering one explicit completion.
   await page.evaluate(()=>{
     const root=document.createElement('main');document.body.replaceChildren(root);
     window.stopTest=B3WorkView(root,{n:12,no:'12',phase:{initial:[[0,'care',1]],actions:{care:['Erstversorgung',60]},units:['Trupp'],monitor:[[80,120,70,14,98,15]],findings:[[]]}},{
       person:async p=>p.op==='care'?{at:1,proof:'test',elapsed:0}:{elapsed:30,triage:'yellow'},
       contact:async()=>({name:'Test',age:42,story:'Aussage',role:'Fahrer'}),
       guide:true,preview:true,explore:async i=>({findings:i?[['Detail','C']]:[['Frage A','A'],['Frage B','B']]}),
       photo:async()=>URL.createObjectURL(new Blob([Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='),c=>c.charCodeAt(0))],{type:'image/gif'})),
       error:e=>{throw e}
     });
   });
   const work=k=>page.click('[data-work="'+k+'"]');
   await page.click('.brForces summary');
   assert.match(await page.innerText('.brForces'),/Erstversorgung · In Durchführung/);
   await work('look');await work('ask:0');await work('detail');
   assert.equal(await count('.brForces[open]'),1);
   assert.equal(await count(points),0);
   assert.equal(await count('[data-work=summary]'),0);
   await work('look');await work('ask:1');
   assert.equal(await count(points),0);
   await work('summary');
   assert.equal(await count(points+'[open] input'),7);
   await work('close');await work('look');
   assert.equal(await count(points),0);
   assert.equal(await count('[data-work=summary]'),0);
   await work('close');await work('monitor');
   assert.match(await page.innerText('#wp-crew'),/ausstehend/);
   await page.clock.fastForward(31000);
   assert.match(await page.innerText('#wp-crew'),/Trupp meldet · SK II/);
   assert.match(await page.innerText('.bdDispatch summary'),/1 neu/);
   await page.click('.bdDispatch summary');
   assert.match(await page.innerText('.bdInbox'),/Trupp meldet · SK II/);
   await page.click('[data-dispatch="read:0"]');
   assert.match(await page.innerText('.bdInbox'),/Bestätigt/);
   await page.evaluate(()=>window.stopTest());
   assert.deepEqual(errors,[]);
   console.log('OK · seven points, staged interview, return, exam, local export and tactical cases');
 }catch(err){console.error(errors,(await page.locator('body').innerText()).slice(0,600));throw err}
 finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
