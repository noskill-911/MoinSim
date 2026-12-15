// Run from the repository root. The default uses synthetic media only.
// B3_LAYOUT_DIR optionally points at a private, local layout-catalog.json and its files.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const sizes=[[360,800],[768,1024],[1440,900],[1024,768]];
const local=process.env.B3_LAYOUT_DIR;
const image=file=>({file,label:'Übungsbild',reveal:false});
const mock={no:1,rev:1,body:{n:1,no:'01',group:'th',info:'Beispiel',title:'Test',
 media:['first','last'],captions:['Übersicht','Weitere Ansicht'],nums:[1,2],zoom:[0,0],
 findings:[['Detail prüfen','Ergebnis',2]],patients:[{role:'Person A',view:2}]},
 phaseImages:{trip:image('trip'),work:image('truck'),'work:front':image('front'),'work:back':image('back'),
 handover:image('handover'),'finding:2:0':{...image('detail'),reveal:true}}};
const {cases,assets}=local?JSON.parse(fs.readFileSync(path.join(local,'layout-catalog.json'))):{cases:[mock],assets:[]};
const endpoint=fs.readFileSync('b3.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1];
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const current=()=>fs.readFileSync('b3.html','utf8');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 const stats={cases:0,steps:0,zoom:0,clips:0,measurements:0},problems=new Set(),visited=new Set();
 try{
  const p=await browser.newPage({viewport:{width:360,height:800}});
  const sample=await p.evaluate(()=>{let c=document.createElement('canvas');c.width=1280;c.height=720;return c.toDataURL().split(',')[1]});
  let row,stage;
  p.setDefaultTimeout(7500);
  p.on('dialog',d=>d.accept());p.on('pageerror',e=>problems.add('JS '+row.no+' '+String(e)));
  const cache=new Map();
  await p.route('**/*',async r=>{
    const f=new URL(r.request().url()).pathname.slice(1);
    if(f==='supabase-config.js')return r.fulfill({contentType:'text/javascript',body:
      'window.TRAUMASIM_SUPABASE={url:"'+endpoint+'",publishableKey:"mock"};'+
      'localStorage.setItem("traumasim:trainer-session",JSON.stringify({access_token:"test",until:Date.now()+600000}))'});
    if(f.startsWith('rest/')){
      const {p_action:op,p:a}=r.request().postDataJSON();
      if(op==='read')return r.fulfill({json:row});
      if(op==='person')return r.fulfill({json:{elapsed:31}});
      if(op!=='asset')return r.fulfill({json:{}});
      const meta=assets.find(x=>x.id===a.file);visited.add(a.file);
      if(local&&!meta)return r.abort();
      if(!cache.has(a.file)){
        const bytes=local?fs.readFileSync(path.join(local,meta.path)):Buffer.from(sample,'base64');
        const sha=hash(bytes);
        if(local&&sha!==meta.hash)problems.add('Hash '+a.file.slice(0,8));
        cache.set(a.file,{bytes,sha});
      }
      const {bytes,sha}=cache.get(a.file);
      const start=a.seq*600000;
      return r.fulfill({json:{type:meta?.mime||'image/png',size:bytes.length,hash:sha,origin:'ai',
        count:Math.ceil(bytes.length/600000),data:bytes.subarray(start,start+600000).toString('base64')}});
    }
    if(f==='b3.html')return r.fulfill({contentType:'text/html',body:current()});
    if(/^[a-z0-9.-]+\.(js|css)$/.test(f)&&fs.existsSync(f))return r.fulfill({path:f});
    return r.abort();
  });
  async function measure(zoom=false){
   for(const [width,height] of sizes){
    await p.setViewportSize({width,height});
    const result=await p.evaluate(zoom=>{
     let errs=[],root=document.querySelector(zoom?'#b3zoom':'#b3main');
     if(document.documentElement.scrollWidth>innerWidth+1||root.scrollWidth>root.clientWidth+2)errs.push('horizontal overflow');
     for(const el of root.querySelectorAll('button,select,input,.b3-origin,video')){
      const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
      if(r.left< -2||r.right>innerWidth+2)errs.push('control outside '+(el.dataset.b3||el.dataset.work||el.tagName));
     }
     if(zoom){
       const tag=root.querySelector('.b3-origin'),im=root.querySelector('img,canvas');
       if(!tag||!im||tag.textContent!=='ÜBUNG · KI-GENERIERT'||root.querySelectorAll('.b3-origin').length!==1)errs.push('missing origin');
       else{
        const a=tag.getBoundingClientRect(),b=im.getBoundingClientRect();
        if(a.bottom>b.top+1||a.top<0||b.bottom>innerHeight+1||b.width<innerWidth*.45)errs.push('zoom bounds '+[a.top,a.bottom,b.top,b.bottom,b.width].map(Math.round));
       }
     }
     return errs;
    },zoom);
    stats.measurements++;for(const x of result)problems.add([row.no,stage,width,x].join(' · '));
   }
  }
  async function inspect(){
   stats.steps++;
   const roster=p.locator('#b3main .brForces');
   if(await roster.count()){
     assert.equal(await roster.count(),1);
     if(!await roster.evaluate(el=>el.open))await roster.locator('summary').click();
   }
   const dispatch=p.locator('.bdDispatch:visible details');
   if(await dispatch.count()&&!await dispatch.evaluate(el=>el.open))await dispatch.locator('summary').click();
   const photos=p.locator('#b3main .photo:visible');
   for(const el of await photos.all()){
    await el.locator('img,canvas').waitFor();
    assert.equal(await el.getAttribute('data-origin'),'ai');
    await el.click();await p.locator('#b3zoom[open]').waitFor();stats.zoom++;
    await measure(true);await p.locator('#b3zoom button').click();
   }
   await measure();
  }
  const work=async key=>p.locator('[data-work="'+key+'"]').click();
  for(row of cases){
   stage='Einstieg';stats.cases++;
   await p.goto('https://localhost/b3.html?t='+row.no+'#vorschau='+row.no);
   await p.locator('.b3-disclosure').waitFor();
   if(row.body.phase){
     await inspect();await work('look');await work('detail');stage='Detail';await inspect();
     await work('change');for(let i=0;i<10&&await p.locator('[data-work="skip"]').count();i++)await work('skip');
     stage='RTW';await inspect();await work('next');stage='Übergabe';await inspect();continue;
   }
   for(let j=0;j<20;j++){
    const next=p.locator('[data-b3=next]:enabled');await next.waitFor();
    stage=await p.locator('#b3main h2').first().innerText();
    if(stage==='Nachbesprechung'){await measure();break}
    for(const [slot,entry] of Object.entries(row.phaseImages||{})){
      if(!slot.startsWith('finding:'))continue;
      const [,view,i]=slot.split(':');
      const el=p.locator('#b3findings details[data-row="'+i+'"]');
      const label=await p.evaluate(()=>document.querySelector('[data-b3=zoom] img')?.alt);
      if(!label?.endsWith('Ansicht '+view)||!await el.isVisible())continue;
      if(entry.reveal)assert.equal(await p.locator('#b3findings .bpLinks').count(),0);
      await el.locator('summary').click();await el.locator('img').waitFor();
      if(entry.reveal)assert(await p.locator('#b3findings .bpLinks').isVisible());
    }
    if(await p.locator('[data-b3=clip]').count()){
      await p.locator('[data-b3=clip]').click();
      await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
      const dim=await p.locator('video').evaluate(v=>{v.pause();return [v.videoWidth,v.videoHeight]});
      assert(dim[0]>0&&dim[1]>0);stats.clips++;
    }
    await inspect();
    const before=await next.elementHandle();await next.click();await before.waitForElementState('hidden');
   }
   console.log(row.no,stats.steps,problems.size);
  }
  console.log(stats,'media',visited.size);
  assert.deepEqual([...problems],[]);
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
