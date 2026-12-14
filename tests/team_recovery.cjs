// Simulated team polling with a deterministic clock. No server access.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
 try{
  const page=await browser.newPage();
  await page.setContent('<button id="manageTeam"></button><button id="openTeam">Team</button><dialog id="teamDialog"></dialog>');
  await page.addScriptTag({path:'team.js'});
  await page.clock.install();
  await page.evaluate(()=>{
    window.reads=0;
    window.MoinTeam.init(async action=>{
      if(action==='inbox')return [{role:'guest',title:'Test',id:1}];
      if(action!=='live')throw Error('Unerwartete Aktion');
      const n=++window.reads;
      if(n===2||n>=4)throw Object.assign(Error('Test'),{status:n===4?403:503});
      return {title:'Team '+n,run_no:1,role:'guest',patients:[]};
    });
  });
  const open=async()=>{await page.click('#openTeam');await page.getByText('Öffnen').click()};
  const reads=()=>page.evaluate(()=>window.reads);
  await open();
  await page.clock.fastForward(3100);
  assert.match(await page.innerText('#teamDialog'),/automatisch/);
  await page.clock.fastForward(3100);
  assert.match(await page.innerText('#teamTitle'),/Team 3/);
  await page.clock.fastForward(3100);
  await page.clock.fastForward(30000);
  assert.equal(await reads(),4);
  await page.click('#teamDialog button:has-text("Schließen")');
  await open();await page.click('#teamDialog button:has-text("Schließen")');
  await page.clock.fastForward(30000);
  assert.equal(await reads(),5);
  console.log('OK · team read recovery, stop on denied access and close');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
