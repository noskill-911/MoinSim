// From repo root with Playwright available. All network requests stay local.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const api = fs.readFileSync('trainer.html','utf8').match(/connect-src (https:\/\/[^; ]+)/)[1];

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
  const context = await browser.newContext({viewport:{width:360,height:800}});
  const errors = [];
  const states = new Map();
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  context.setDefaultTimeout(9500);
  await context.route('**/*', async route => {
    const url = new URL(route.request().url()), file = url.pathname.slice(1);
    if (file === 'supabase-config.js') return route.fulfill({contentType:'text/javascript',
      body:'window.TRAUMASIM_SUPABASE={url:"'+api+'",publishableKey:"mock"}'});
    if (file.startsWith('rest/')) {
      const request = route.request().postDataJSON();
      const state = states.get(request.p_code);
      if (file.endsWith('_record_choice')) {
        state.id = request.p_event_id;
        return route.fulfill({json:{recorded:true}});
      }
      if (file.endsWith('_mark_care')) {
        state.action = request.p_action;
        state.stamp = new Date().toISOString();
        return route.fulfill({json:{recorded:true,[state.field]:state.stamp}});
      }
      if (file.endsWith('_mark_triage')) return route.fulfill({json:{recorded:true}});
      const show = state.mode === 'automatic' || (state.mode === 'choose' && request.p_selection);
      return route.fulfill({json:{
        exercise_id:request.p_code,run_no:1,revision:0,status:'running',elapsed:90,
        server_time:new Date().toISOString(),triage_mode:state.mode,
        triage_selectable:state.mode !== 'automatic',review_released:false,
        triage:show ? {category:state.role} : null,[state.field]:state.stamp
      }});
    }
    if (url.hostname === 'localhost' && /^[a-z0-9.-]+$/.test(file) && fs.existsSync(file)) return route.fulfill({path:file});
    return route.fulfill({body:''});
  });
  try {
    const page = await context.newPage();
    await page.goto('https://localhost/editor.html');
    const role = value => page.selectOption('#triageMode',value);
    const original = await page.inputValue('#story');
    await role('unaffected');
    assert.match(await page.inputValue('#story'),/helfe/);
    assert.doesNotMatch(await page.inputValue('#intro'),/Fußraum/);
    assert(!await page.isVisible('#points'));
    await role('affected');
    assert.match(await page.inputValue('#story'),/bleiben/);
    await role('black');
    assert.equal(await page.inputValue('#questions'),'');
    await role('automatic');
    assert.equal(await page.inputValue('#story'),original);
    assert(await page.isVisible('#points'));
    await page.fill('#story','Eigene Aussage');
    await page.fill('#name','Ersthelfer Sven');
    await role('unaffected');
    await page.click('#save');
    await page.reload();
    assert.equal(await page.inputValue('#name'),'Ersthelfer Sven');
    assert.equal(await page.inputValue('#story'),'Eigene Aussage');
    assert.equal(await page.inputValue('#triageMode'),'unaffected');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    // Older drafts kept the driver's injury text even for an unaffected helper.
    await page.evaluate(() => {
      const draft = JSON.parse(localStorage.getItem('traumasim-editor-v1'));
      draft.patients[0].intro = window.TRAUMA_CASES[0].patients[0].intro;
      draft.patients[0].questions = '';
      localStorage.setItem('traumasim-editor-v1',JSON.stringify(draft));
    });
    await page.reload();
    assert.doesNotMatch(await page.inputValue('#intro'),/Fußraum/);
    assert.equal(await page.inputValue('#story'),'Eigene Aussage');
    assert.equal(await page.inputValue('#questions'),'');
    for (const mode of ['automatic','choose','exam']) {
      await Promise.all(['red','yellow','green','affected','unaffected','black'].map(async role => {
        const code = mode+'-'+role;
        const action = role === 'affected' ? 'support' : role === 'unaffected' && mode !== 'exam' ?
          'conversation' : ['black','unaffected'].includes(role) ? 'finding' : 'medical';
        const field = 'first_'+(action === 'medical' ? 'care' : action)+'_at';
        const state = {mode,role,field};
        states.set(code,state);
        const tab = await context.newPage();
        await tab.goto('https://localhost/patient.html#code='+code);
        if (mode !== 'automatic') await tab.click('[data-category='+role+']');
        await tab.waitForSelector('#markCare');
        const expected = action === 'medical' ? 'Medizinische Erstversorgung eingeleitet' :
          action === 'support' ? 'Binden und Betreuen eingeleitet' : 'Gespräch beenden';
        assert.equal(await tab.innerText('#markCare'),expected,code);
        if (mode === 'exam') assert(!await tab.isVisible('#triageTargetLabel'));
        await tab.click('#markCare');
        await tab.click('#confirmCare');
        await tab.waitForSelector('#careStatus');
        assert.equal(state.action,mode === 'exam' ? action+':'+state.id : action,code);
        if (action !== 'medical') {
          assert(!await tab.isVisible('#vitalsPanel'));
          assert(!await tab.isVisible('#patientPrimarySurvey'));
        }
        await tab.close();
      }));
      console.log(mode+' · 6 roles OK');
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
