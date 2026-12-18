// Offline navigation and touch targets. Only synthetic sessions and course links.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 const page=await browser.newPage({viewport:{width:375,height:812}});
 page.setDefaultTimeout(7500);
 const api=fs.readFileSync('trainer.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1];
 const errors=[],calls=[];
 const cases=[1,10,12,20].map(no=>({no,title:'Testlage '+no,label:'Übung '+no,group:no>19?'tactic':'th',rev:no===10?4:2,published:true}));
 const courses=['A','B','C'].map((id,i)=>({label:'Kurs '+id,id,used:1,seats:32,enabled:true,
  opens:'2020-01-01',enroll_until:'2090-01-01',scope:'all',invite:String(i).repeat(48)}));
 const home={label:'Test',id:'t',member:'test',until:'2090-02-08',cases,learning:{
   1:{guide:{rev:2,rating:'safe'},exam:{rev:2,rating:'done'}},10:{guide:{rev:4,rating:'practice'}}}};
 page.on('pageerror',err=>errors.push(err.message));
 await page.route('**/*',async r=>{
   const url=new URL(r.request().url()),file=url.pathname.slice(1);
   if(file==='supabase-config.js')return r.fulfill({contentType:'text/javascript',body:
    'window.TRAUMASIM_SUPABASE={url:"'+api+'",publishableKey:"mock"};'+
    'localStorage.setItem("traumasim:trainer-session",JSON.stringify({id:"mock",access_token:"test",refresh_token:"test",deadline:Date.now()+86400000,until:Date.now()+86400000}))'});
   if(file.startsWith('rest/')){
     if(!file.includes('moinsim_b3'))return r.fulfill({json:[]});
     const {p_action:op,p}=r.request().postDataJSON();
     calls.push(op);
     const result=op==='list'?{editor:true,cases,courses,files:[]}:op==='home'?home:op==='case'?
       {n:p.no,group:'th',rev:4,no:'10',keyword:'THK',info:'Lang '.repeat(60),media:['a','b'],nums:[1,2],captions:['Start','Detail']}:[];
     return r.fulfill({json:result});
   }
   if(url.hostname==='localhost'&&!file.includes('..')&&fs.existsSync(file)&&fs.statSync(file).isFile())return r.fulfill({path:file});
   return r.fulfill({body:''});
 });
 const fit=async()=>{
   for(const width of [320,375,768,1280]){
     await page.setViewportSize({width,height:812});
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow at '+width+'px');
   }
   await page.setViewportSize({width:375,height:812});
 };
 try{
   await page.goto('https://localhost/trainer.html?bereich=selbsttraining');
   await page.waitForSelector('.msQuick button');
   await fit();
   await page.fill('#b3search','1');
   assert.equal(await page.locator('.msCase:visible').count(),1);
   await page.fill('#b3search','10');
   assert.equal(await page.locator('.pilotEntry:visible').count(),1);
   await page.click('.msQuick [data-b3="qr:C"]');
   await page.waitForSelector('#courseQR svg');
   assert.equal(await page.inputValue('#courseURL'),'https://localhost/b3.html?v=22#kurs='+'2'.repeat(48));
   assert(await page.isHidden('#trainerLoginLink'));
   assert(await page.isHidden('[data-b3="rotate:C"]'));
   const qr=await page.locator('#courseQR svg').boundingBox();
   assert(qr.y>=0&&qr.y+qr.height<=812);
   await fit();
   await page.click('#b3view [data-b3=library]');
   await page.waitForSelector('#b3search');
   assert.equal(await page.inputValue('#b3search'),'10');
   await page.click('#b3tabs [data-b3=courses]');
   await page.waitForSelector('[data-b3="copyCourse:C"]');
   assert(await page.isHidden('[data-b3="switch:C"]'));
   await page.goto('https://localhost/b3.html?v=19#zugang=mock');
   await page.waitForSelector('.bd-case');
   await fit();
   await page.click('[data-filter=repeat]');
   assert.equal(await page.locator('.bd-case:visible').count(),1);
   await page.click('[data-filter=open]');
   assert.equal(await page.locator('.bd-case:visible').count(),3);
   await page.fill('#bdSearch','1');
   await page.click('#bdReset button');
   assert.equal(await page.locator('.bd-case:visible').count(),4);
   await page.fill('#bdSearch','10');
   await page.click('[data-b3="guide:10"]');
   await page.waitForSelector('.b3Step');
   const next=await page.locator('[data-b3=next]').boundingBox();
   assert(next.height>=44&&next.y+next.height<=812);
   await page.click('[data-b3=next]');
   await page.waitForSelector('.bcUnits');
   page.once('dialog',d=>d.dismiss());
   await page.click('[data-b3=home]');
   assert(await page.isVisible('.bcUnits'));
   page.once('dialog',d=>d.accept());
   await page.click('[data-b3=home]');
   await page.waitForSelector('#bdSearch');
   assert.equal(await page.inputValue('#bdSearch'),'10');
   await page.goto('https://localhost/index.html');
   await page.waitForSelector('#resumeB3');
   assert.equal(await page.getAttribute('#resumeB3','href'),'b3.html?v=22');
   assert(calls.every(op=>['home','case','quality','list','status'].includes(op)));
   assert.deepEqual(errors,[]);
   console.log('OK · QR shortcuts, filters, return, phone navigation and saved access');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
