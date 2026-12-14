// Run from the repository root with Playwright available. All requests are intercepted.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),crypto=require('node:crypto');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 const page=await browser.newPage({viewport:{width:375,height:820}});
 const api=fs.readFileSync('trainer.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1];
 const data='R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', bytes=Buffer.from(data,'base64');
 const asset={type:'image/gif',count:1,data,size:bytes.length,hash:crypto.createHash('sha256').update(bytes).digest('hex')};
 const errors=[],learning={10:{}},feedback={guide:Array(8).fill('Abgleich'),points:['Hinweis'],targets:[]};
 const sample={group:'th',n:10,no:'10',keyword:'THY',obj:'Übungslage',media:['a','b'],nums:[1,2],captions:['Start','Blick von der Seite'],info:'Übung'};
 let rev=4, serial=0, pinned=null;
 page.setDefaultTimeout(5000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async r=>{
   const url=new URL(r.request().url()),file=url.pathname.slice(1);
   if(file==='supabase-config.js')return r.fulfill({contentType:'text/javascript',body:
     'window.TRAUMASIM_SUPABASE={url:"'+api+'",publishableKey:"mock"};'+
     'localStorage.setItem("traumasim:trainer-session",JSON.stringify({access_token:"test",until:Date.now()+3600000}))'});
   if(file.startsWith('rest/')){
     const {p_action:op,p}=r.request().postDataJSON();
     let result={id:'course',member:'mock',label:'Lehrgang',until:'2030-01-01'};
     if(file.endsWith('trainer')){
       if(op==='read'){
         if(!p.draft)errors.push('draft preview');
         result={rev:6,draft:{token:'edit'},body:sample,targets:[],feedback};
       }else{
         if(!p.draft||p.token!=='edit')errors.push('wrong draft');
         result=asset;
       }
     }else if(op==='home'){
       Object.assign(result,{cases:[{no:10,rev,group:'th',label:sample.obj}],learning,
         progress:{10:{rev:3,rating:'again',date:'2026-01-01'}}});
     }else if(op==='case'){
       const attempt={mode:p.mode,id:++serial,proof:'test'};
       pinned={rev,attempt};
       result={...sample,...pinned};
     }else{
       if(p.rev!==pinned.rev||p.no!==10||p.attempt?.id!==pinned.attempt.id||p.attempt?.mode!==pinned.attempt.mode)
         errors.push('missing pinned attempt for '+op);
       if(op==='asset')result=asset;
       if(op==='explore')result={caption:'Bild',findings:[],people:[]};
       if(op==='finish'){
          const mode=p.attempt.mode,last=learning[10][mode];
          learning[10][mode]={rev:p.rev,date:new Date().toISOString(),count:last?.rev===p.rev?last.count+1:1,rating:'done'};
          result=feedback;
       }
       if(op==='rate')learning[10][p.attempt.mode].rating=p.rating;
     }
     return r.fulfill({json:result});
   }
   if(url.hostname==='localhost'&&!file.includes('..')&&fs.existsSync(file)&&fs.statSync(file).isFile())return r.fulfill({path:file});
   return r.fulfill({body:''});
 });
 const button=cmd=>page.locator('#b3main [data-b3="'+cmd+'"]:visible').first();
 const run=async(mode,rating,change=false)=>{
   await button(mode+':10').click();
   await page.waitForSelector('[data-b3=next]');
   assert.equal(pinned.attempt.mode,mode);
   if(change)rev++;
   let reports=0;
   for(let i=0;i<11;i++){
     if(await button('reported').count()){
       await button('reported').click();reports++;
     }
     await button('next').click();
     await page.waitForSelector('#b3main:not([aria-busy])');
     if(await page.isVisible('.brRating'))break;
   }
   await page.waitForSelector('.brRating');
   assert.equal(reports,1);
   assert.match(await page.locator('.brTime').textContent(),/Rückmeldung an die Leitstelle gesprochen/);
   if(rating){
      await page.check('[name=brRating][value="'+rating+'"]');
      await button('rate').click();
   }else await button('home').click();
   await page.waitForSelector('.bd-case');
 };
 try{
   await page.goto('https://localhost/b3.html#zugang=mock');
   await page.waitForSelector('.bd-case');
   assert.match(await page.innerText('.bd-case'),/Modus unbekannt/);
   await run('guide','safe');
   await run('exam',null);
   const modes=page.locator('.bd-case .bd-mode');
   assert.match(await modes.nth(0).innerText(),/Sicher beherrscht/);
   assert.match(await modes.nth(1).innerText(),/Ohne Einschätzung/);
   await run('guide',null);
   assert.match(await modes.first().innerText(),/2× abgeschlossen/);
   assert.doesNotMatch(await modes.first().innerText(),/Sicher beherrscht/);
   await run('exam','practice',true);
   assert.match(await modes.nth(1).innerText(),/Neue Fassung/);
   assert.match(await page.innerText('.bd-summary'),/0 von 1/);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await page.goto('https://localhost/b3.html#vorschau=10&draft=1');
   await page.reload();
   await page.waitForSelector('[data-b3=next]');
   assert.match(await page.innerText('#b3state'),/Entwurf · V6/);
   await button('next').click();
   await button('next').click();
   await page.waitForSelector('.photo img');
   assert.equal(serial,4);
   assert.deepEqual(errors,[]);
   console.log('OK · independent progress, repeat, pinned release and draft preview');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
