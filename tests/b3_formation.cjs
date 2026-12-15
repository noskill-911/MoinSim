// Every combination, including two tasks for the same unit and no one left.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 try{
   const page=await browser.newPage({viewport:{width:375,height:790}});
   await page.setContent('<div id="host"></div>');
   await page.addScriptTag({path:'b3-formation.js'});
   const outcomes=await page.evaluate(async()=>{
     const roles=['Melder','Maschinist','Angriffstrupp','Wassertrupp','Schlauchtrupp'];
     const manifest={work:{file:'truck'},'work:front':{file:'front'},'work:back':{file:'back'}};
     const images={};
     for(const name of ['truck','front','back']){
       const image=new Image(),sample=document.createElement('canvas');
       sample.width=80;sample.height=40;
       const ctx=sample.getContext('2d');
       for(let i=0;i<4;i++){
         ctx.fillStyle=name==='truck'?'black':'rgb('+(35+i*50)+','+(name==='front'?60:160)+',120)';
         // Helmet-width markers keep the rear rank visible through the gaps.
         if(name==='truck')ctx.fillRect(i*20,0,20,40);
         else ctx.fillRect(i*20+6,0,8,40);
       }
       image.dataset.origin='ai';image.src=sample.toDataURL();await image.decode();images[name]=image;
     }
     const results=[];
     for(let mask=0;mask<32;mask++){
       const f=B3Formation(),busy=roles.filter((_,i)=>mask&(1<<i));
       f.assign('Fahrzeugführer (selbst)');
       for(const name of busy){f.assign(name);f.assign(name)}
       const labels=[];
       f.mount(host,manifest,async file=>images[file],()=>{},(_,value)=>labels.push(value));
       await new Promise(resolve=>requestAnimationFrame(resolve));
       const canvas=host.querySelector('canvas'),ctx=canvas.getContext('2d');
       const expected=['Melder',...roles.slice(2),'Maschinist',...roles.slice(2)].filter(x=>!busy.includes(x));
       const pixels=ctx.getImageData(0,400,canvas.width,1).data;
       const visible=new Set();
       for(let x=0;x<pixels.length;x+=4){
         const idx=(pixels[x]-35)/50;
         if(Number.isInteger(idx)&&[60,160].includes(pixels[x+1])&&pixels[x+2]===120)
           visible.add((pixels[x+1]===60?'front':'back')+idx);
       }
       const slots=['back0','back1','back2','back3','front0','front1','front2','front3'];
       const wanted=slots.filter((_,i)=>!busy.includes(['Melder',...roles.slice(2),'Maschinist',...roles.slice(2)][i]));
       results.push({expected,actual:f.available(),drawn:[...visible].sort(),wanted,caption:host.innerText,labels});
       f.detach();
     }
     return results;
   });
   for(const [mask,o] of outcomes.entries()){
     assert.deepEqual(o.labels,['ai']);
     assert.deepEqual(o.actual,o.expected,'assignments '+mask);
     assert.deepEqual(o.drawn,o.wanted,'visible people '+mask);
     assert(o.caption.includes(o.expected.length?o.expected.length+' von 8':'Alle Kräfte'));
   }
   console.log('OK · 32 formations, actual drawn columns and captions');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
