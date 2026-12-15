// Editor-only provenance, safe offline MIME and the dedicated work view. No network.
const assert=require('node:assert/strict'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 try{
  const page=await browser.newPage({viewport:{width:375,height:800}}),errors=[];
  page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(String(e)));
  await page.route('https://localhost/**',r=>r.fulfill({contentType:'text/html',body:'<section id="b3admin"><h2 id="b3title"></h2><nav id="b3tabs"></nav><div id="b3notice"></div><div id="b3view"></div></section><main></main>'}));
  await page.goto('https://localhost/');
  for(const name of ['common','admin','work','recon','commands','overview','debrief','dispatch','work-view'])await page.addScriptTag({path:'b3-'+name+'.js'});
  await page.evaluate(()=>{
    let runs=0;
    const api=async(action,p)=>{
      if(action==='quality')return [{no:1,rev:4,draft:true,views:2,people:1,issues:runs++?[]:['Bild <b>fehlt</b>']}];
      if(action==='list')return {editor:true,cases:[],courses:[],files:['exercise.html']};
      if(action==='media_report')return [{id:'file',origin:'ai',people:'fictional',cases:[2,8],evidence:'<i>Proof</i>',rights:'open'}];
      if(action==='asset'){
        const s=p.file==='exercise.html'?'<img src="data:image/jpeg;base64,@@M:01.jpg@@">':'test';
        const bytes=new TextEncoder().encode(s);
        return {hash:B3.hex(await crypto.subtle.digest('SHA-256',bytes)),size:bytes.length,data:btoa(s),count:1,type:p.file==='exercise.html'?'text/html':'image/webp'};
      }
      throw Error(action);
    };
    mountB3(api).open();
  });
  const click=k=>page.locator('[data-b3="'+k+'"]').click();
  await page.waitForSelector('#b3quality details[open]');
  assert.match(await page.locator('#b3quality').innerText(),/Lage 01 · Entwurf V4/);
  assert.equal(await page.locator('#b3quality b').count(),0);
  await click('quality');
  await page.getByText(/keine technischen Auffälligkeiten/).waitFor();
  await click('files');await click('origins');
  assert.match(await page.locator('#mediaReport').innerText(),/Lage 02, 08 · file · KI-generiert · Prüfung offen/);
  assert.equal(await page.locator('#mediaReport i').count(),0);
  const [exp]=await Promise.all([page.waitForEvent('download'),click('origins-export')]);
  assert.equal(exp.suggestedFilename(),'MoinSim_Bildnachweise.json');
  const [copy]=await Promise.all([page.waitForEvent('download'),click('file:0')]);
  const html=require('fs').readFileSync(await copy.path(),'utf8');
  assert.equal(html,'<img src="data:image/webp;base64,dGVzdA==">');
  await page.evaluate(()=>{
    const phase={units:['Team'],initial:[],actions:{},queries:{},delay:90};
    B3WorkView(document.querySelector('main'),{phase,no:'12'},{
      disclosure:'<p class="notice">Testhinweis</p>',mark:(box,o)=>box.dataset.origin=o,
      photo:async()=>({url:document.createElement('canvas').toDataURL(),origin:'ai'}),
      zoom:img=>img.dataset.zoomed='yes'
    });
  });
  await page.click('main .photo[data-origin="ai"]');
  assert.equal(await page.locator('main .notice').count(),1);
  assert.equal(await page.locator('main img[data-zoomed]').count(),1);
  assert.deepEqual(errors,[]);console.log('OK · evidence export, MIME, first exposure and work view');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
