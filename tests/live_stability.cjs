// From the repo root: node tests/live_stability.cjs with Playwright installed.
// All network traffic is intercepted. No real accounts or exercise data.
const { chromium } = require('playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
  const context = await browser.newContext({viewport:{width:390,height:844}});
  const p = await context.newPage();
  p.setDefaultTimeout(5000);
  const errors = [], changes = [];
  p.on('pageerror', e => errors.push(e.message));
  const api = fs.readFileSync('trainer.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1];
  const exercises = ['A','B'].map(id => ({
    id, title:'Übung ' + id, case:'vu-baum', counts:{car:2,patients:0}, categories:{}, patients:[],
    expires_at:new Date(Date.now()+3600000).toISOString(), server_time:new Date().toISOString(),
    run_no:1, triage_mode:'choose'
  }));
  function empty(id,run=1) {
    const section = () => ({name:'',measures:{},medical_count:0,technical_count:0});
    return {run_no:run,editable:true,session_id:id,section_count:1,sections:{1:section(),2:section(),3:section()},
      vehicles:{},orders:{},order_ids:[],include_gwr2:false,leadership:{}};
  }
  const sheets = {A:empty('A'),B:empty('B')};
  // Independent browser storage, shared exercise. Decisions belong to the receipt,
  // even when two phones open the same patient.
  async function student(ex, selection) {
    const phone = await browser.newPage({viewport:{width:360,height:800}});
    phone.setDefaultTimeout(7500);
    phone.on('pageerror', e => errors.push(e.message));
    const person = ex.patients[0];
    let id, decision, field;
    await phone.route('**/*',async r => {
      const url = new URL(r.request().url()), file = url.pathname.slice(1);
      if (file === 'supabase-config.js') return r.fulfill({contentType:'text/javascript',
        body:'window.TRAUMASIM_SUPABASE={url:"'+api+'",publishableKey:"mock"}'});
      if (file.startsWith('rest/')) {
        const x = r.request().postDataJSON(), released = Boolean(ex.review_released_at);
        const now = new Date().toISOString();
        if (file.endsWith('record_choice')) {
          id = x.p_event_id;
          decision = {at:now,elapsed:10,selection:x.p_selection,target:person.category};
          person.triage_decisions.push(decision);
          return r.fulfill({json:{recorded:true}});
        }
        if (file.endsWith('mark_care')) {
          const support = selection === 'affected';
          if (x.p_action !== (support?'support:':'finding:') + id) errors.push('Wrong action ' + x.p_action);
          field = support?'first_support_at':'first_finding_at';
          person[field] = decision.action_at = now;
          return r.fulfill({json:{recorded:true,[field]:now}});
        }
        if (file.endsWith('student_review')) {
          if (!released || x.p_receipts.length !== 1 || x.p_receipts[0].id !== id) errors.push('Unexpected receipts');
          return r.fulfill({json:released ? x.p_receipts.filter(row=>row.id === id)
            .map(row=>({...decision,patient:row.patient,name:person.name})) : []});
        }
        const matched = id && x.p_selection === id;
        return r.fulfill({json:{exercise_id:ex.id,run_no:1,revision:0,elapsed:10,server_time:now,
          status:'running',triage_mode:'exam',triage_selectable:!released,review_released:released,
          observation:'Ansprechbar',triage:matched && released ? {category:person.category} : null,
          ...(field && matched ? {[field]:decision.action_at} : {})}});
      }
      if (url.hostname === 'localhost' && !file.includes('..') && fs.existsSync(file) && fs.statSync(file).isFile())
        return r.fulfill({path:file});
      return r.fulfill({body:''});
    });
    await phone.goto('https://localhost/patient.html#code=test');
    await phone.click('[data-category='+selection+']');
    await phone.waitForSelector('#markCare:enabled');
    return phone;
  }
  async function confirmAction(phone) {
    await phone.click('#markCare');
    await phone.click('#confirmCare');
    await phone.waitForSelector('#examReflection');
    assert(!await phone.isVisible('#triageTargetLabel'));
    assert(!await phone.isVisible('#deviceReview'));
  }
  let reads = 0, failReport = false;
  await p.context().route('**/*',async r => {
    const url = new URL(r.request().url()), file = url.pathname.slice(1);
    if (file === 'supabase-config.js') return r.fulfill({contentType:'text/javascript',body:
      'window.TRAUMASIM_SUPABASE={url:"'+api+'",publishableKey:"mock"};'+
      'localStorage.setItem("traumasim:trainer-session",JSON.stringify({id:"mock",access_token:"test",refresh_token:"test",deadline:Date.now()+86400000,until:Date.now()+86400000}))'});
    if (file.startsWith('rest/') || file.startsWith('auth/')) {
      const x = r.request().postDataJSON() || {}, a = x.p_action;
      const ex = exercises.find(item => item.id === x.p_session);
      let res = {};
      if (a === 'list') res = exercises;
      if (a === 'list_overview') res = {active:exercises,inactive:[],templates:[]};
      if (a === 'status') res = ex;
      if (a === 'set_triage_mode') {
        ex.triage_mode = x.p_title;
        res = ex;
      }
      if (a === 'release_review' && x.p_title === '1') {
        ex.review_released_at = new Date().toISOString();
        res = ex;
      }
      if (a === 'members' || a === 'list_templates') res = [];
      if (file.endsWith('_observation')) {
        res = sheets[x.p_session];
        const change = x.p_change;
        if (change) {
          changes.push(change);
          const keys = [...change.path], last = keys.pop();
          keys.reduce((obj,k)=>obj[k],res)[last] = change.value;
        }
      }
      if (file.endsWith('_run_report')) {
        if (failReport) return r.fulfill({status:400,json:{message:'Testausfall'}});
        reads++;
        const run = x.p_run ?? ex.run_no;
        res = {run_no:run,current:ex.run_no,reason:'current',runs:[],events:[
          {path:['sections','1','medical_count'],value:1,at:'2026-12-13T09:06:00Z',observed_at:'2026-12-13T09:03:00Z',queued:true},
          {path:['leadership','rtw'],value:1,at:'2026-12-13T09:04:00Z'},
          {path:['leadership','strengths'],value:'Vertraulicher Hinweis',at:'2026-12-13T09:05:00Z'},
          {path:['recon_targets','Melder'],value:['Umfeld'],at:'2026-12-13T09:05:30Z'}
        ],report:{...ex,title:'Bericht '+reads,active:true},sheet:sheets[ex.id]};
      }
      return r.fulfill({json:res});
    }
    if (url.hostname === 'localhost' && !file.includes('..') && fs.existsSync(file) && fs.statSync(file).isFile())
      return r.fulfill({path:file});
    return r.fulfill({body:'',contentType:'text/javascript'});
  });
  const click = sel => p.locator(sel).first().click(), see = sel => p.waitForSelector(sel);
  const task = '#commandOrdersForm [name=task]';
  const download = async sel => {
    const [file] = await Promise.all([p.waitForEvent('download'),click(sel)]);
    return fs.readFileSync(await file.path(),'utf8');
  };
  try {
    await p.goto('https://localhost/trainer.html');
    await click('[data-management-action=open]');
    await click('#showCommandSheet');
    await see('#commandStatus[data-state=saved]');
    await click('#reconExtra summary');
    await p.fill(task,'Umfeld prüfen');
    await see('#reviewDrafts');
    const second = await p.context().newPage();
    second.setDefaultTimeout(5000);
    await second.goto('https://localhost/trainer.html');
    await second.locator('[data-management-action=open]').first().click();
    await second.click('#showRun');
    await second.waitForSelector('.run-actions');
    assert.match(await second.innerText('#runStatus'),/anderen Tab/);
    await second.click('#closeRun');
    let warning = '';
    second.once('dialog',async dialog => {warning = dialog.message(); await dialog.dismiss();});
    await second.click('#logout');
    await second.waitForSelector('#logout:enabled');
    assert.match(warning,/anderen Tab/);
    await second.close();
    reads = 0;
    await click('#showManagement');
    await p.locator('[data-management-action=open]').nth(1).click();
    await click('#logout');
    await see('#draftDialog[open]');
    assert.match(await p.innerText('#draftList'),/Übung A/);
    assert(await p.evaluate(()=>document.querySelector('#draftDialog').scrollWidth<=document.querySelector('#draftDialog').clientWidth+1));
    assert.match(await download('#draftList button:first-of-type'),/Umfeld prüfen/);
    await click('#draftList button:last-child');
    await see(task);
    assert.equal(await p.inputValue(task),'Umfeld prüfen');
    await click('#showRun');
    await see('.run-actions');
    const csv = await download('.run-actions button:last-child');
    assert.equal(reads,2);
    assert.match(csv,/Bericht 2/);
    assert.match(csv,/Vorläufig/);
    assert.match(csv,/nachträglich synchronisiert/);
    const timeline = csv.split('\n').filter(line => line.includes('"Zeitverlauf"'));
    assert.match(timeline[0],/10:03/);
    assert.match(timeline[0],/10:06/);
    assert.match(timeline[1],/10:04/);
    await p.evaluate(()=>window.print=()=>{
      window.dispatchEvent(new Event('beforeprint'));
      window.printed = document.querySelector('#msRunPrint')?.textContent;
      window.dispatchEvent(new Event('afterprint'));
    });
    await click('.run-actions button:first-child');
    await p.waitForFunction(()=>window.printed);
    assert.match(await p.evaluate(()=>window.printed),/Vorläufiger Bericht/);
    assert.equal(reads,3);
    failReport = true;
    await click('.run-actions button:last-child');
    await p.waitForFunction(()=>document.querySelector('#runStatus').textContent.includes('konnte nicht'));
    assert.equal(await p.locator('.run-actions').count(),0);
    failReport = false;
    await click('#closeRun');
    await p.fill(task,'');
    await see('#commandStatus[data-state=saved]');
    await p.context().setOffline(true);
    await see('#commandStatus[data-state=offline]');
    const before = Date.now();
    await click('button[data-counter=medical][data-step="1"]');
    await see('#pendingBox');
    assert.equal(changes.length,0);
    const reconnect = Date.now();
    await p.context().setOffline(false);
    await see('#commandStatus[data-state=saved]');
    assert.equal(changes.length,1);
    assert.equal(changes[0].queued,true);
    assert.equal(changes[0].run_no,1);
    assert(Date.parse(changes[0].observed_at)>=before && Date.parse(changes[0].observed_at)<=reconnect);
    await click('#showRun');
    await see('.run-actions');
    assert.doesNotMatch(await download('.run-actions button:last-child'),/Vorläufig/);
    await click('#closeRun');
    await p.fill(task,'Altauftrag');
    if (!await p.isVisible('#resetAll')) await click('#activeExerciseToggle');
    await click('#resetAll');
    await see('#draftDialog[open]');
    await click('#closeDrafts');
    // A restart from another device must retain this tab's earlier draft.
    exercises[0].run_no = 2;
    sheets.A = empty('A',2);
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await see('#reviewOffline');
    await click('#reviewOffline');
    assert.match(await p.innerText('#offlineSummary'),/Altauftrag/);
    assert.equal(await p.inputValue(task),'');
    p.once('dialog',d=>d.accept());
    await click('#offlineSummary button');
    await p.waitForSelector('#reviewDrafts',{state:'hidden'});
    await click('#showManagement');
    await p.locator('[data-management-action=configure]').nth(1).click();
    await p.selectOption('#triageMode','exam');
    await click('#triageSettingsForm button');
    await p.waitForFunction(()=>document.querySelector('#triageSettingsFeedback').textContent.includes('Überprüfungsmodus'));
    await click('#showExercise');
    await see('#releaseReview:disabled');
    const at = new Date().toISOString();
    exercises[1].patients = [{
      id:'fahrer',name:'Testperson',status:'running',category:'affected',triage_mode:'exam',
      revision:0,elapsed:20,model:{affected:true,name:'Testperson',duration:2700},first_contact_at:at,
      first_triage_at:at,first_triage_source:'student_choice',
      triage_decisions:[]
    }];
    const firstPhone = await student(exercises[1],'affected');
    await confirmAction(firstPhone);
    const secondPhone = await student(exercises[1],'unaffected');
    assert.equal(await secondPhone.innerText('#markCare'),'Gespräch beenden');
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await see('#releaseReview:enabled');
    await p.waitForFunction(()=>document.querySelector('#openCareList').textContent.includes('Gespräch beenden'));
    assert.match(await p.innerText('#liveModeHint'),/1 von 1/);
    await click('#openCare summary');
    assert.match(await p.innerText('#openCareList'),/Gespräch beenden/);
    await click('#showCommandSheet');
    await click('[data-open-person=fahrer]');
    await see('#patientDetail[open]');
    assert.match(await p.innerText('#patientDetailTitle'),/Testperson/);
    await click('#backToPatients');
    await click('[data-hazard=hazard_fire_1]');
    await see('[data-hazard=hazard_fire_1][aria-pressed=true]');
    if(process.env.MOIN_SCREEN) await p.locator('#commandLeadership .lead-panel').first().screenshot({path:'../hazards.png'});
    assert.equal(sheets.B.leadership.hazard_fire_1,true);
    assert(!sheets.B.sections[1].measures.fire);
    sheets.B.leadership.hazard_other_1 = 'Private Gefahr';
    sheets.B.leadership.goal_1 = 'Bestehendes Ziel';
    await click('#showLivePatients');
    await click('#showRun');
    await see('.ms-launch:disabled');
    if(process.env.MOIN_SCREEN) {
      await p.setViewportSize({width:1280,height:840});
      await p.locator('.run-review').scrollIntoViewIfNeeded();
      await p.screenshot({path:'../review26.png'});
      await p.setViewportSize({width:390,height:844});
    }
    assert.match(await p.innerText('.run-review'),/Kein passender Eintrag/);
    assert.match(await p.innerText('.run-review'),/Private Gefahr/);
    assert.match(await p.innerText('.run-review'),/2 min 30 s/);
    assert.match(await p.innerText('.run-review'),/an den Melder/);
    assert(await p.locator('.run-review').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.equal(await p.locator('.ms-screen').count(),0);
    await p.locator('.run-questions button').nth(2).click();
    await see('[data-goal=goal_2]');
    assert.equal(await p.inputValue('[data-goal=goal_1]'),'Bestehendes Ziel');
    assert.match(await p.inputValue('[data-goal=goal_2]'),/Wirkung/);
    assert.equal(sheets.B.leadership.goal_2,undefined);
    await p.fill('[data-goal=goal_2]','Mein persönliches Ziel');
    await click('[aria-label="Lernziel 2 speichern"]');
    await see('#commandStatus[data-state=saved]');
    assert.equal(sheets.B.leadership.goal_2,'Mein persönliches Ziel');
    await click('#showLivePatients');
    await confirmAction(secondPhone);
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await p.waitForFunction(()=>document.querySelector('#openCareCounts').textContent.includes('Alle Personen'));
    p.once('dialog',d=>d.dismiss());
    await click('#releaseReview');
    assert.equal(exercises[1].review_released_at,undefined);
    p.once('dialog',d=>d.accept());
    await click('#releaseReview');
    await p.waitForSelector('#liveMode[data-released=true]');
    assert.equal(await p.isVisible('#releaseReview'),false);
    await Promise.all([firstPhone,secondPhone].map(async (phone,i)=>{
      await phone.click('#loadDecisions');
      await phone.waitForSelector('#deviceRows article');
      assert.equal(await phone.locator('#deviceRows article').count(),1);
      assert.equal((await phone.innerText('#deviceRows')).includes('Nicht betroffen'),i === 1);
      await phone.close();
    }));
    await click('#showRun');
    await see('.run-actions');
    const goal = await download('.run-goal:last-child button');
    assert.match(goal,/Mein persönliches Ziel/);
    assert.doesNotMatch(goal,/Bestehendes Ziel|Private Gefahr|Testperson/);
    await click('.run-filters [data-focus=difference]');
    assert.equal(await p.locator('.ms-plot circle').count(),2);
    await click('.ms-launch');
    await see('.ms-screen[open]');
    assert.match(await p.innerText('.ms-screen'),/Nicht betroffen/);
    await p.keyboard.press('ArrowRight');
    assert.match(await p.innerText('.ms-screen .ms-step strong'),/2 \/ 2/);
    await click('.ms-screen [data-topic=measures]');
    assert.match(await p.innerText('.ms-screen .ms-prompt'),/EA 1 · Brandgefahr/);
    assert.doesNotMatch(await p.textContent('.ms-screen'),/Private Gefahr|persönliches Ziel|Bestehendes Ziel/);
    await click('.ms-screen [data-topic=all]');
    assert.equal(await p.locator('.ms-screen .ms-lane[data-topic=command] circle').count(),1);
    assert.doesNotMatch(await p.innerText('.ms-screen'),/undefined/);
    assert.doesNotMatch(await p.textContent('.ms-screen'),/Vertraulicher Hinweis/);
    assert.match(await p.textContent('.ms-screen'),/Nachforderung/);
    assert(await p.evaluate(()=>document.querySelector('.ms-stage').scrollWidth<=innerWidth+1));
    await p.setViewportSize({width:1280,height:720});
    assert(await p.locator('.ms-screen .ms-prompt').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>22));
    if(process.env.MOIN_SCREEN) await p.screenshot({path:'../beamer.png'});
    await click('.ms-screen header button');
    await see('.ms-screen .ms-return');
    assert.doesNotMatch(await p.textContent('.ms-screen'),/Vertraulicher Hinweis|Testperson/);
    await p.keyboard.press('Escape');
    await click('.ms-screen .ms-return');
    await p.waitForSelector('.ms-screen',{state:'detached'});
    await p.setViewportSize({width:390,height:844});
    const filteredTimeline = p.locator('.run-guide + .run-scroll');
    assert.match(await filteredTimeline.innerText(),/Nicht betroffen/);
    assert.doesNotMatch(await filteredTimeline.innerText(),/Erstversorgung/);
    await click('.run-filters [data-focus=measures]');
    assert.match(await filteredTimeline.innerText(),/Erstversorgung/);
    assert.doesNotMatch(await filteredTimeline.innerText(),/Nicht betroffen/);
    const examCsv = await download('.run-actions button:last-child');
    assert.match(examCsv,/Nicht betroffen/);
    assert.match(examCsv,/Gespräch beendet/);
    assert.match(examCsv,/Auflösung freigegeben/);
    assert.match(examCsv,/Gefahren und Maßnahmen/);
    assert.match(examCsv,/Mein persönliches Ziel/);
    assert.match(examCsv,/02:30/);
    assert.doesNotMatch(examCsv,/SK Schwarz festgestellt/);
    await click('#closeRun');
    await click('#logout');
    await see('#login');
    assert.deepEqual(errors,[]);
    console.log('OK · session switching, recovery, offline timestamps, export refresh, CSV, print, reset, review release, exam report and logout');
  } catch (e) {
    console.error(errors,await p.locator('body').innerText().then(s=>s.slice(0,800)),await p.textContent('#commandStatus'));
    throw e;
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
