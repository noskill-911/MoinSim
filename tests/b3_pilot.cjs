// Synthetic exercises only. No live access, activation or learner data.
const assert=require('node:assert/strict');
const fs=require('node:fs'),crypto=require('node:crypto');
const {chromium}=require('playwright');
const simulate=require('../b3-work.js');
const {access,spill}=require('../b3-development.js');
function run(withSpill=true){
  const m=simulate({initial:[],units:['A','B'],delay:90,change:'Test',
    queries:{change:'A',verified:'B',next:'C'},actions:{
      fuel:['Quelle',45],drain:['Einlauf',30],guide:['Einweisen',20],workarea:['Weg',35]}});
  const scenario=withSpill?spill(m):null;
  m.change();
  return {m,scenario};
}
{
 const {m,scenario}=run();
 m.advance();assert.equal(m.sec,30);assert.equal(scenario.state,'spreading');
 m.advance();assert.equal(m.sec,60);assert.equal(scenario.state,'entered');
 m.advance();assert.equal(m.sec,90);assert.equal(m.stage,'medic');
 assert.match(m.questions().at(-1),/Eintrag/);
 assert.equal(m.log.filter(x=>x.meta.action==='change').length,3);
}
for(const [code,outcome] of [['drain','protected'],['fuel','contained']]){
 const {m,scenario}=run();
 m.order(0,[code]);m.advance();
 assert.equal(scenario.state,'spreading'); // receipt alone cannot change the scene
 m.advance();assert.equal(scenario.state,outcome);
 m.check(0,true);
 m.advance();assert.equal(m.stage,'medic');
 assert.equal(m.log.filter(x=>x.meta.action==='change').length,3);
 assert(!m.log.some(x=>x.label.includes('gelangt')));
}
{
 const {m,scenario}=run();
 m.advance(25);m.order(0,['drain']);m.advance();m.advance();
 assert.equal(m.sec,60);assert.equal(scenario.state,'protected');
}
{
 const {m,scenario}=run();
 m.advance();m.order(0,['drain']);m.advance();
 assert.equal(scenario.state,'entered');
 m.advance();assert.equal(scenario.state,'limited');
 assert.match(m.questions().at(-1),/trotz/);
 assert.equal(m.log.filter(x=>x.label.includes('gelangt')).length,1);
}
{
 const {m,scenario}=run();
 m.order(0,['fuel']);m.advance(5);m.cancel(0);m.advance();m.advance();
 assert.equal(scenario.state,'entered');
}
{
 const {m}=run(false),path=access(m);
 assert.equal(path.update(),undefined);
 assert.match(path.arrive(),/warten/);
 assert.equal(path.arrive(),undefined);
 m.order(0,['guide']);m.advance();
 assert.match(path.update(),/Einsatzkraft/);
 assert.equal(path.waiting,false);
 m.order(1,['workarea']);m.advance();
 assert.match(path.update(),/geführt/);
 assert.equal(path.update(),undefined);
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 const p=await browser.newPage({viewport:{width:360,height:800}});
 const calls=[],errors=[];
 let trainer=false,rev=4;
 const bytes=Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
 const asset={count:1,type:'image/gif',data:bytes.toString('base64'),size:bytes.length,hash:crypto.createHash('sha256').update(bytes).digest('hex')};
 const endpoint=fs.readFileSync('b3.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1];
 p.on('pageerror',err=>errors.push(err.message));
 p.on('dialog',d=>d.accept());
 p.setDefaultTimeout(6000);
 try{
  await p.route('**/*',async r=>{
    const url=new URL(r.request().url()),file=url.pathname.slice(1);
    if(file==='supabase-config.js')return r.fulfill({contentType:'text/javascript',body:
      'window.TRAUMASIM_SUPABASE={url:"'+endpoint+'",publishableKey:"mock"};'+
      (trainer?'localStorage.setItem("traumasim:trainer-session",JSON.stringify({access_token:"test",until:Date.now()+3600000}))':'')});
    if(file.startsWith('rest/')){
      const {p_action:op,p:args}=r.request().postDataJSON();
      calls.push([file,op]);
      if(op==='preview')return r.fulfill({json:{id:'test',label:'Lehrgangstest',until:'2030-01-01'}});
      if(op==='read')return r.fulfill({json:{rev,body:{n:args.no,no:'10',group:'th',medic:'RTW',endAtHandover:true,
       info:'Test',media:['a','b'],nums:[1,2],captions:['Start','Detail'],findings:[],patients:[{view:2,role:'Person'}]},
       phaseImages:{},feedback:{guide:Array(8).fill('Test'),points:[]},targets:[]}});
      if(op==='asset')return r.fulfill({json:asset});
      return r.abort();
    }
    if(url.hostname==='localhost'&&/^[a-z0-9.-]+\.(js|css|html)$/.test(file)&&fs.existsSync(file))return r.fulfill({path:file});
    return r.abort();
  });
  const base='https://localhost/b3-pilot.html';
  await p.goto('https://localhost/b3.html?v=19#kurs='+'a'.repeat(48));
  await p.waitForSelector('[data-b3=activate]');
  assert.deepEqual(calls.splice(0),[['rest/v1/rpc/moinsim_b3','preview']]);
  assert.equal(await p.evaluate(()=>typeof window.B3Development),'undefined');
  await p.evaluate(()=>localStorage.setItem('moinsim:b3:v1','existing-test-key'));
  await p.goto(base+'#kurs='+'a'.repeat(48));
  assert.equal(await p.locator('[data-b3=activate]').count(),0);
  assert.equal(await p.evaluate(()=>!!document.querySelector('script[src^="b3.js"]')),false);
  await p.goto(base+'#vorschau=10');
  await p.getByText('Bitte zuerst die Ausbilderansicht öffnen.',{exact:false}).first().waitFor();
  assert.doesNotMatch(await p.innerText('#b3main'),/Lehrgangs-QR/);
  assert.equal(calls.length,0);
  trainer=true;rev=5;
  await p.reload();await p.getByText(/Die Lage wurde geändert/).first().waitFor();
  assert.equal(await p.locator('.b3-disclosure').count(),0);
  rev=4;await p.reload();await p.waitForSelector('.b3-disclosure');
  const next=()=>p.click('[data-b3=next]:enabled');
  for(let i=0;i<12&&!await p.locator('#bpPatient').count();i++)await next();
  assert(await p.isDisabled('[data-b3=transfer]'));
  await p.click('.pilotNote button');
  assert(await p.isEnabled('[data-b3=transfer]'));
  await p.click('[data-b3=back]');await next();
  assert(await p.isEnabled('[data-b3=transfer]'));
  await p.selectOption('#bpPatient',{index:1});await p.click('[data-b3=transfer]');
  assert.match(await p.innerText('#bpTransfer'),/Übergabe an/);
  await next();await next();
  await p.waitForSelector('.bfReview');
  assert.match(await p.innerText('.brTime'),/persönlich zum Zugang/);
  await next();await p.waitForSelector('.brRating');
  await p.click('[data-b3=reloadcase]');await p.waitForSelector('.b3-disclosure');
  assert.equal(await p.locator('.pilotNote').count(),0);
  assert(calls.every(([path,op])=>path==='rest/v1/rpc/moinsim_b3_trainer'&&['read','asset'].includes(op)));
  assert.deepEqual(await p.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.startsWith('moinsim:b3'))),
    [['moinsim:b3:v1','existing-test-key']]);
  assert.deepEqual(errors,[]);
  console.log('OK · isolated instructor route, legacy invitation, access and spill branches, timeline and restart');
 }catch(err){console.error(errors,(await p.innerText('body')).slice(-450));throw err}
 finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
