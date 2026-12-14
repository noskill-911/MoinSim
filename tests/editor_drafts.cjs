// Local editor regression test. Intercept requests and simulate two tabs.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 try{
  const c=await browser.newContext({viewport:{width:360,height:800}});
  const errors=[];
  c.on('page',p=>p.on('pageerror',err=>errors.push(err.message)));
  c.setDefaultTimeout(5000);
  await c.route('**/*',r=>{
    const f=new URL(r.request().url()).pathname.slice(1);
    return /^[a-z0-9.-]+$/.test(f)&&fs.existsSync(f)?r.fulfill({path:f}):r.abort();
  });
  const a=await c.newPage(),b=await c.newPage();
  const url='https://localhost/editor.html';
  await a.goto(url);
  await a.fill('#caseTitle','Test A');
  await a.click('#save');
  await b.goto(url);
  await b.fill('#caseTitle','Test B');
  await a.fill('#caseTitle','Neu');
  await a.click('#save');
  const cancel=async action=>{
    const dialog=b.waitForEvent('dialog');
    const result=action();
    const d=await dialog;
    await d.dismiss();await result;
    return d.message();
  };
  assert.match(await cancel(()=>b.click('#save')),/überschreiben/);
  assert.equal(await b.evaluate(()=>JSON.parse(localStorage.getItem('traumasim-editor-v1')).title),'Neu');
  assert.match(await cancel(()=>b.setInputFiles('#import',{name:'test.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({title:'Import',patients:[{name:'Person'}]}))})),/verwerfen/);
  assert.equal(await b.inputValue('#caseTitle'),'Test B');
  await b.click('#add');
  assert.match(await cancel(()=>b.click('#remove')),/entfernen/);
  const index=await b.inputValue('#choose');
  await b.fill('#name','');
  await b.selectOption('#choose','0');
  await b.click('#checkDraft');
  assert.equal(await b.inputValue('#choose'),index);
  assert.equal(await b.evaluate(()=>document.activeElement.id),'name');
  await b.fill('#name','Beispiel');
  await b.fill('[aria-label="GCS, Minute 10"]','22');
  await b.click('#checkDraft');
  assert.equal(await b.evaluate(()=>document.activeElement.getAttribute('aria-label')),'GCS, Minute 10');
  await b.fill('[aria-label="GCS, Minute 10"]','14');
  await b.click('#checkDraft');
  assert.match(await b.innerText('#message'),/startbereit/);
  assert.match(await b.innerText('#draftState'),/Ungespeichert/);
  const download=b.waitForEvent('download');await b.click('#export');
  const backup=JSON.parse(fs.readFileSync(await (await download).path(),'utf8'));
  assert.equal(backup.title,'Test B');
  assert.equal(backup.patients[index].points[2].g,14);
  assert.deepEqual(errors,[]);
  console.log('OK · draft conflicts, import, removal, validation, focus and export');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
