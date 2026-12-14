// Run from the repository root with Playwright available. Intercept every request.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 const page=await browser.newPage({viewport:{width:360,height:820}});
 const api=fs.readFileSync('trainer.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1];
 const errors=[], requests=[];
 const cases=[1,10,23].map(no=>({no,title:'Testlage '+no,group:no>19?'tactic':'th',rev:1,published:true,modified:new Date().toISOString()}));
 const courses=[];
 let failRefresh=false,save,activations=0,stale='Zugang abgelaufen oder beendet.';
 let released=false,mode='exam',id,selection,action,revision=0;
 const ids=[];
 page.setDefaultTimeout(6500);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async r=>{
   const url=new URL(r.request().url()),file=url.pathname.slice(1);
   if(file==='supabase-config.js')return r.fulfill({contentType:'text/javascript',body:
    'window.TRAUMASIM_SUPABASE={url:"'+api+'",publishableKey:"mock"};'+
    'localStorage.setItem("traumasim:trainer-session",JSON.stringify({id:"mock",access_token:"test",refresh_token:"test",deadline:Date.now()+86400000,until:Date.now()+86400000}))'});
   if(file.startsWith('rest/')){
     const x=r.request().postDataJSON()||{},p=x.p;
     requests.push(x);
     let result=[];
     if(file.endsWith('moinsim_b3_trainer')){
       if(x.p_action==='list'&&failRefresh){failRefresh=false;return r.abort()}
       if(x.p_action==='list')result={editor:true,cases,courses,files:[]};
       if(x.p_action==='read')result={...cases[0],phaseImages:{trip:{label:'Anfahrt'},'finding:2:0':{label:'Detail',reveal:true}},
         body:{n:1,group:'th',title:'Test',start:'Start',alarm:'Zeit',area:'A',street:'Test',obj:'Objekt',city:'Hamburg',id:'A',info:'Info',story:'Text',
           nums:[1,2],media:['a','b'],captions:['A','B'],findings:[['A','B',2]]},feedback:{guide:Array(8).fill('Test'),points:['Test']}};
       if(x.p_action==='save'){save=p;result={ok:true}}
       if(x.p_action==='create'){
         if(!courses.length){
           courses.push({...p,id:'course',used:0,invite:'a'.repeat(48),enabled:true});
           return r.abort();
         }
         if(!p.request_id||courses[0].request_id!==p.request_id)errors.push('duplicate course request');
         result={id:'course'};failRefresh=true;
       }
     }
     if(file.endsWith('moinsim_b3')){
       if(x.p_action==='preview')result={id:'A',label:'Lehrgang A',until:'2030-01-01'};
       if(x.p_action==='home')return r.fulfill({status:400,json:{code:'P0001',message:stale}});
       if(x.p_action==='activate')activations++;
     }
     if(file.includes('traumasim_student')){
       const matched=id&&x.p_selection===id;
       const target=mode==='choose'?x.p_selection:(matched&&released);
       result={exercise_id:'one',run_no:1,revision,elapsed:12,server_time:new Date().toISOString(),
         status:'running',triage_mode:mode,triage_selectable:!released,review_released:released,
         observation:'Ansprechbar',triage:target?{category:'red',red:true,reason:'Testvergleich'}:null,
         first_finding_at:matched&&action?new Date().toISOString():null,
         first_support_at:mode==='choose'&&action?new Date().toISOString():null};
       if(file.endsWith('student_review')){
         assert(released);
         assert.equal(x.p_run,1);
         result=x.p_receipts.map(r=>({patient:r.patient,name:r.patient,at:new Date().toISOString(),selection:'unaffected',target:'unaffected'}));
       }
       if(file.endsWith('record_choice')){
         id=x.p_event_id;selection=x.p_selection;result={recorded:true};
         ids.push(id);
         if(ids.length===1)return r.fulfill({contentType:'application/json',body:'{"rec'});
         if(ids.length===2)return r.fulfill({json:{}});
       }
       if(file.endsWith('mark_care')){
         action=x.p_action;result={recorded:true,first_finding_at:new Date().toISOString()};
         if(mode==='exam')return r.abort();
       }
     }
     return r.fulfill({json:result});
   }
   if(url.hostname==='localhost'&&!file.includes('..')&&fs.existsSync(file)&&fs.statSync(file).isFile())return r.fulfill({path:file});
   return r.fulfill({body:''});
 });
 try{
   await page.goto('https://localhost/patient.html#code=test');
   await page.click('[data-category=unaffected]');
   await page.click('#retryChoice');
   await page.click('#retryChoice');
   await page.waitForSelector('#markCare');
   assert.equal(ids.length,3);assert.equal(new Set(ids).size,1);
   assert.equal(selection,'unaffected');
   assert.equal(await page.innerText('#markCare'),'Gespräch beenden');
   await page.click('#markCare');
   await page.click('#confirmCare');
   await page.fill('#examReflection','Private Reflexion');
   assert.equal(action,'finding:'+id);
   await page.waitForFunction(()=>document.querySelector('#careStatus').textContent.includes('Gespräch beendet'));
   assert.doesNotMatch(await page.innerText('#careStatus'),/steht aus|nicht gespeichert/);
   assert(!await page.isVisible('#triageTargetLabel'));
   assert(!await page.isVisible('#deviceReview'));
   await page.evaluate(()=>localStorage.setItem('moinsim:receipt:one:1:'+crypto.randomUUID(),'beifahrer'));
   released=true;
   await page.waitForSelector('#showExamReview');
   assert(!await page.isVisible('#triageTargetLabel'));
   await page.click('#loadDecisions');
   await page.waitForSelector('#deviceRows article');
   assert.equal(await page.locator('#deviceRows article').count(),2);
   assert.match(await page.innerText('#deviceRows'),/Nicht betroffen/);
   await page.click('#showExamReview');
   await page.waitForSelector('#triageTargetLabel');
   assert.match(await page.innerText('#triagePanel'),/Rot/);
   assert(!JSON.stringify(requests).includes('Private Reflexion'));
   revision++;mode='choose';released=false;action=null;
   await page.reload();
   assert(await page.isVisible('[data-category=unaffected]'));
   await page.click('[data-category=green]');
   assert(!await page.isVisible('#examReview'));
   await page.waitForSelector('#markCare');
   await page.click('#markCare');
   await page.click('#confirmCare');
   await page.waitForSelector('#examReflection');
   assert(!await page.isVisible('#showExamReview'));
   await page.goto('https://localhost/trainer.html?bereich=selbsttraining');
   await page.click('[data-b3=courses]');
   await page.click('[data-b3=create]');
   await page.fill('#b3course [name=label]','Kurs A');
   await page.selectOption('#b3course [name=scope]','custom');
   const submit=page.locator('#b3course [type=submit]');
   assert(await submit.isDisabled());
   await page.check('[name=case_nos][value="10"]');
   await page.check('[name=case_nos][value="23"]');
   await submit.click();
   await page.waitForSelector('#b3admin:not([aria-busy])');
   await submit.click();
   await page.waitForSelector('#b3notice:not([hidden])');
   await page.waitForSelector('[data-b3="savedQR:course"]');
   assert.equal(await page.locator('#b3course').count(),0);
   await page.waitForSelector('#b3admin:not([aria-busy])');
   await page.click('[data-b3="savedQR:course"]');
   assert.equal(courses.length,1);
   await page.waitForSelector('#courseQR svg');
   assert.deepEqual(courses[0].case_nos,[10,23]);
   assert.match(await page.innerText('#b3view .qr'),/10, 23/);
   assert.doesNotMatch(await page.innerText('#b3view .qr'),/Testlage/);
   await page.goto('https://localhost/trainer.html?bereich=selbsttraining');
   await page.click('[data-b3=courses]');
   await page.click('[data-b3=create]');
   await page.selectOption('#b3course [name=scope]','custom');
   await page.click('#bvApply');
   assert.deepEqual(await page.locator('[name=case_nos]:checked').evaluateAll(xs=>xs.map(x=>Number(x.value))),[10,23]);
   assert.equal(await page.inputValue('#b3course [name=label]'),'');
   await page.goto('https://localhost/trainer.html?bereich=selbsttraining&edit=1');
   await page.locator('[data-b3="editor:1"]').first().evaluate(btn=>btn.click());
   await page.click('#b3ImageSettings summary');
   await page.selectOption('[name="image-finding:2:0"]','keep');
   await page.click('#b3editor [value=draft]');
   await page.waitForSelector('#b3view [data-b3=new]');
   assert.deepEqual(save.imageDecisions,{trip:'auto','finding:2:0':'keep'});
   await page.evaluate(()=>{
     localStorage.setItem('moinsim:b3:v1:A','expired');
     localStorage.setItem('moinsim:b3:v1:B','valid');
     localStorage.setItem('moinsim:b3:v1','valid');
   });
   await page.goto('https://localhost/b3.html#kurs=A');
   await page.click('[data-b3=clearExpired]');
   await page.waitForSelector('[data-b3=activate]');
   assert.equal(activations,0);
   assert.deepEqual(await page.evaluate(()=>[':A',':B',''].map(key=>localStorage.getItem('moinsim:b3:v1'+key))),[null,'valid','valid']);
   stale='Lehrgang zurzeit gesperrt.';
   await page.evaluate(()=>localStorage.setItem('moinsim:b3:v1:A','paused'));
   await page.reload();
   await page.waitForSelector('[data-b3=retry]');
   assert.equal(await page.locator('[data-b3=clearExpired]').count(),0);
   assert.equal(await page.evaluate(()=>localStorage.getItem('moinsim:b3:v1:A')),'paused');
   assert.deepEqual(errors,[]);
   console.log('OK · own action, delayed comparison, private reflection, learning and custom QR');
 }catch(e){console.error(errors, (await page.innerText('body')).slice(-700));throw e}
 finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
