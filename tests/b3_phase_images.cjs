// Run from the repository root with Playwright. No real account or network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const base='https://localhost/b3.html';
const pixel=Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const image=(file,reveal=false)=>({file,label:'Bild '+file,reveal});
const slots={1:'view:3',2:'view:3',3:'finding:2:1',5:'finding:1:1',6:'finding:2:0',8:'finding:2:0'};
function fixture(no){
 const nums=no===5?[1,3]:[1,2,3],imgs={trip:image('trip')};
 if(slots[no])imgs[slots[no]]=image('detail',no===6);
 if(no===2)imgs.handover={...image('officerB'),label:'Übergabe an den B-Dienst'};
 if(no===10)Object.assign(imgs,{medic:image('medic'),handover:image('handover')});
 return {no,rev:1,nums,imgs,people:[{idx:0,role:'Person A',view:2}],zoom:[0,0,no<3?no:0],
   findings:nums.flatMap(v=>[['Frage A','Antwort A',v],['Frage B','Antwort B',v]]),
   captions:nums.map(v=>'Ansicht '+v),medic:no===10?'Einweisen':null,handover:no===2?null:'Übergeben'};
}
const fixtures=Array.from({length:10},(_,i)=>fixture(i+1));
const images=new Map();
// Optionally exercise a local, unpublished set of media and view assignments.
if(process.env.B3_MEDIA_DIR){
 const dir=process.env.B3_MEDIA_DIR;
 for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.webp'))){
   const bytes=fs.readFileSync(path.join(dir,name));images.set(hash(bytes),bytes);
 }
 for(const row of JSON.parse(fs.readFileSync(path.join(dir,'fixtures32.json'),'utf8'))){
   for(const entry of Object.values(row.imgs))assert(images.has(entry.file));
   fixtures[row.no-1]=row;
 }
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 try{
  const errors=[];
  async function check(width,preview,mode,numbers){
   const page=await browser.newPage({viewport:{width,height:820}});
   page.setDefaultTimeout(5000);
   page.on('pageerror',err=>errors.push(err.message));
   page.on('dialog',d=>d.accept());
   let row,body,seen,broken;
   await page.route('**/*',async r=>{
     const file=new URL(r.request().url()).pathname.slice(1);
     if(file==='supabase-config.js')return r.fulfill({contentType:'text/javascript',body:
       'window.TRAUMASIM_SUPABASE={url:"'+fs.readFileSync('b3.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1]+'",publishableKey:"mock"};'+
       'localStorage.setItem("traumasim:trainer-session",JSON.stringify({access_token:"test",until:Date.now()+600000}))'});
     if(file.startsWith('rest/')){
       const {p_action:op,p}=r.request().postDataJSON();
       let result={id:'mock',label:'Test',member:'mock',until:'2030-01-01'};
       if(op==='home')Object.assign(result,{cases:[{no:row.no,rev:row.rev,group:'th',label:'Test'}],learning:{},progress:{}});
       if(op==='case')result={...body,rev:row.rev,phaseImages:row.imgs,attempt:{mode:p.mode}};
       if(op==='read')result={body:{...body,findings:row.findings,patients:row.people},phaseImages:row.imgs,rev:row.rev};
       if(op==='explore')result={caption:'Bild',findings:row.findings.filter(v=>v[2]===p.view),people:row.people.filter(v=>v.view===p.view)};
       if(op==='asset'){
         seen.push(p.file);
         const bytes=p.file===broken?Buffer.from('bad'):images.get(p.file)||pixel;
         result={origin:p.file==='base1'?'unknown':'ai',type:bytes===pixel?'image/gif':'image/webp',data:bytes.toString('base64'),count:1,size:bytes.length,hash:hash(bytes)};
       }
       return r.fulfill({json:result});
     }
     if(file&&!file.includes('..')&&fs.existsSync(file)&&fs.statSync(file).isFile())return r.fulfill({path:file});
     return r.fulfill({body:''});
   });
   const command=async k=>{
     const button=page.locator('#b3main [data-b3="'+k+'"]:visible').first();
     const previous=await button.elementHandle();
     await button.click();
     await previous.waitForElementState('hidden');
   };
   const next=()=>command('next');
   const ready=()=>page.waitForSelector('[data-b3=next]:enabled');
   async function zoom(selector){
     const img=page.locator(selector+' img');
     await img.waitFor();
     const src=await img.getAttribute('src');
     await img.click();
     await page.waitForSelector('#b3zoom[open] img');
     assert.equal(await page.locator('#b3zoom .b3-origin').count(),1);
     assert.equal(await page.locator('#b3zoom .b3-origin').innerText(),'ÜBUNG · KI-GENERIERT');
     assert.equal(await page.getAttribute('#b3zoom img','src'),src);
     await page.click('#b3zoom button');
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   }
   try{
    for(const n of numbers){
     row=fixtures[n-1];seen=[];broken=undefined;
     const {nums,imgs,zoom:scales,captions,medic,handover}=row;
     body={n,no:String(n),group:'th',nums,zoom:scales,captions,medic,handover,media:nums.map(v=>'base'+v),info:'Test'};
     await page.goto(base+'?test='+n+(preview?'#vorschau='+n:'#zugang=mock'));
     if(!preview)await command(mode+':'+n);
     await ready();assert.deepEqual(seen,[]);
     assert.match(await page.locator('.b3-disclosure').innerText(),/frei erfunden/);
     await next();await zoom('#b3phaseImage .photo');assert.deepEqual(seen,[imgs.trip.file]);
     await next();await ready();assert.equal(await page.locator('#b3phaseImage').count(),0);
     assert.equal(await page.locator('#b3main .b3-origin').innerText(),'ÜBUNG · FIKTIVE LAGE');
     for(const v of nums){
       const slot=slots[n],entry=imgs[slot];
       if(entry)assert(!seen.includes(entry.file));
       await next();await ready();
       const details=page.locator('#b3findings details');
       if(mode==='exam')assert.match(await details.first().innerText(),/Auskunft 1/);
       if(slot==='view:'+v){
         assert(seen.includes(entry.file));assert(await page.isVisible('.photo.z0 img'));
         await zoom('.photo');
         await command('back');await ready();broken=entry.file;await next();await ready();
         assert(await page.isVisible('.photo.z'+n+' img'));assert.equal(seen.at(-1),'base3');
         await zoom('.photo');break;
       }
       if(slot?.startsWith('finding:'+v+':')){
         assert(!seen.includes(entry.file));
         const index=Number(slot.split(':')[2]);
         if(n===6){
           assert.equal(await page.locator('.bpLinks').count(),0);
           assert.equal(await details.nth(1).isVisible(),false);
         }
         if(index){await details.first().locator('summary').click();assert(!seen.includes(entry.file))}
         if(n===5)broken=entry.file;
         await details.nth(index).locator('summary').click();
         if(n===5){
           const retry=page.getByText('Bild erneut laden',{exact:true});
           await retry.waitFor();broken=undefined;await retry.click();
         }
         await zoom('#b3findings .photo');
         assert(seen.includes(entry.file));
         if(n===6){
           assert(await page.isVisible('.bpLinks'));assert(await details.nth(1).isVisible());
           await command('back');await ready();
           assert.equal(await page.locator('#b3findings img').count(),0);
           await next();await ready();assert.equal(await page.locator('.bpLinks').count(),1);
         }
         break;
       }
     }
     if(n===2){
       if(mode==='guide'){await next();await ready()}
       await next();await ready();
       assert.equal(await page.locator('#b3main ol li').count(),mode==='guide'?3:0);
       assert.doesNotMatch(await page.innerText('#b3main'),/Alarmstichworterhöhung|Reicht THK/);
       await next();await zoom('#b3phaseImage .photo');
       assert.match(await page.innerText('#b3main'),/Der B-Dienst trifft ein/);
     }
     if(n===10){
       if(mode==='guide'){
         await next();await ready();
         assert.equal(await page.locator('#b3Summary input').count(),7);
       }
       await next();await ready();await next();await ready();
       assert(!seen.includes(imgs.medic.file));await next();await zoom('#b3phaseImage .photo');
       assert.equal(seen.at(-1),imgs.medic.file);assert(!seen.includes(imgs.handover.file));
       await next();await zoom('#b3phaseImage .photo');assert.equal(seen.at(-1),imgs.handover.file);
     }
    }
    console.log('OK',width,preview?'preview':mode,numbers.join(','));
   }catch(e){console.error(width,row.no,await page.locator('h2').first().innerText(),seen);throw e}
   finally{await page.close()}
  }
  await Promise.all([check(360,false,'exam',[1,2,3,5,6,8,10]),check(1280,true,'guide',[1,2,3,4,5,6,7,8,9,10]),check(390,false,'guide',[3,6,10])]);
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
