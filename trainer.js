(function () {
  'use strict';

  const el = (id) => document.getElementById(id);
  const trainerUrl = new URL('trainer.html', location.href).href;
  el('trainerLoginLink').href = trainerUrl;
  drawQr(el('trainerLoginQr'), trainerUrl, 'QR-Code zur Ausbilderanmeldung');
  const api = window.TraumaSync;
  const commandSheet = window.createCommandSheet(params => rpc(params, api.observation));
  const previewDuration = Number(el('seek').max) * 60;
  const actions = Array.from(document.querySelectorAll('[data-action]'));
  const sessionKey = 'traumasim:trainer-session';
  const accessOwnerEmail = 'phillip.ritter@gmail.com';
  const stationDraftPrefix = 'traumasim:station-draft:v1:';
  const sessionLifetime = 24 * 60 * 60 * 1000;
  const categoryLabels = {
    red: 'SK I · Rot', yellow: 'SK II · Gelb', green: 'SK III · Grün',
    black: 'SK Schwarz', affected: 'SK B · Betroffene', unaffected: 'Nicht betroffen'
  };
  const managementCounts = { car: 'Pkw', truck: 'Lkw', bus: 'Busse', object: 'Klemmstellen', patients: 'Personen' };
  const carSeatNames = {
    driver: 'Fahrer', front: 'Beifahrer', 'rear-left': 'hinten links',
    'rear-center': 'hinten Mitte', 'rear-right': 'hinten rechts'
  };
  const busStationPattern = /^bus-(5|10)-(\d{2})$/;
  let auth = null;
  let persistentSession = false;
  let exercise = null;
  window.MoinTeam.init((action, id = null, email = null, duty = null, patient = null, request = null) =>
    rpc({p_action:action,p_session:id,p_email:email,p_duty:duty,p_patient:patient,p_request:request}, api.team),
    () => exercise, commandSheet);
  let busy = false;
  let polling = false;
  let actionVersion = 0;
  let refreshing = null;
  let lastOverviewUpdate = 0;
  const overviewTime = new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Berlin'
  });
  const archiveDate = new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Berlin'
  });
  let archiveReportView = null;
  let previewTime = 0;
  let previewTick = null;
  let arrivalClock = null;
  let sharingExercise = null;
  let currentShareEmail = '';

  const initialFragment = new URLSearchParams(location.hash.slice(1));
  const enrollmentCode = initialFragment.get('einladung');
  if (initialFragment.has('access_token') || enrollmentCode !== null) {
    history.replaceState(null, '', location.pathname + location.search);
  }

  function message(text, region = 'message') {
    el(region).textContent = text;
    if (region === 'releaseMessage') el(region).hidden = !text;
  }

  // Keep the live workspace mounted when moving between training modes.
  const selfRequested = () => !requestedShareToken() && new URLSearchParams(location.search).get('bereich') === 'selbsttraining';
  function paintMode(self) {
    const name = self ? 'Selbsttraining' : 'Live-Training';
    document.title = 'MoinSim · Ausbilder · ' + name;
    document.body.dataset.trainingMode = self ? 'self' : 'live';
    el('modeTitle').textContent = 'Ausbilder · ' + name;
    el('loginMode').hidden = !el('workspace').hidden || !el('activateTrainer').hidden || !!requestedShareToken();
    el('loginMode').href = self ? 'trainer.html?bereich=live' : 'trainer.html?bereich=selbsttraining';
    el('loginMode').textContent = self ? 'Zum Live-Training für Ausbilder' : 'Zum Selbsttraining für Ausbilder';
    el('liveArea').hidden = self;
    el('b3admin').hidden = !self;
    el('modeLive').setAttribute('aria-pressed',String(!self));
    el('b3open').setAttribute('aria-pressed',String(self));
  }
  function changeMode(self, push = true) {
    if (el('workspace').hidden) return;
    if (push && self !== selfRequested()) {
      const url = new URL(location.href);
      url.searchParams.set('bereich',self ? 'selbsttraining' : 'live');
      url.hash = '';
      history.pushState(null,'',url);
    }
    paintMode(self);
    if (self) b3.open();
    else if (!el('managementView').hidden && !busy) void run(refreshManagement,'managementFeedback');
    window.scrollTo(0,0);
  }
  el('modeLive').onclick = () => changeMode(false);
  el('b3open').onclick = () => changeMode(true);
  el('pickLive').onclick = () => el('showManagement').click();
  window.addEventListener('popstate', () => changeMode(selfRequested(),false));

  function showView(view) {
    el('liveControls').hidden = view === 'management';
    if (!exercise && view !== 'management') {
      el('activeExerciseBody').hidden = false;
      el('activeExerciseToggle').setAttribute('aria-expanded','true');
    }
    if (view !== 'exercise') setPatientDetailOpen(false);
    document.body.dataset.trainerView = view;
    for (const [name, button] of [['configuration', 'showConfiguration'], ['exercise', 'showExercise'], ['management', 'showManagement']]) {
      el(name + 'View').hidden = view !== name;
      el(button).setAttribute('aria-pressed', String(view === name));
    }
    updateExerciseToolbar();
  }

  function updateExerciseToolbar() {
    el('exerciseToolbar').hidden = !exercise;
    el('activeExerciseControls').hidden = !exercise;
  }

  el('activeExerciseToggle').addEventListener('click', (event) => {
    const body = el('activeExerciseBody');
    body.hidden = !body.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!body.hidden));
  });

  el('showConfiguration').addEventListener('click', () => showView('configuration'));
  el('showExercise').addEventListener('click', () => showView('exercise'));
  el('configureEmptyExercise').addEventListener('click', () => {
    showView('configuration');
    el('configurationTitle').focus();
  });
  el('overviewFromConfiguration').addEventListener('click', () => el('showManagement').click());
  el('newLive').addEventListener('click', () => {
    const title = el('newExerciseTitle');
    title.focus({preventScroll:true});
    title.scrollIntoView({block:'start'});
  });

  function chooseExerciseStart(kind) {
    for (const input of document.querySelectorAll('[name="exerciseStart"]')) input.checked = input.value === kind;
    el('create').hidden = !['empty', 'example'].includes(kind);
    el('createCustomPanel').hidden = kind !== 'custom';
    el('createTemplatePanel').hidden = kind !== 'template';
    const example = kind === 'example';
    el('createEmptyExercise').value = example ? 'create' : 'create_empty';
    el('createEmptyExercise').textContent = example ? 'Beispielübung anlegen' : 'Leere Übung anlegen';
    el('createDescription').textContent = example
      ? 'Verkehrsunfall mit Fahrer und Beifahrer. Ergänze bei Bedarf weitere Stationen.'
      : 'Füge anschließend Fahrzeuge, Klemmstellen und Personen in der Konfiguration hinzu.';
  }

  for (const input of document.querySelectorAll('[name="exerciseStart"]')) {
    input.addEventListener('change', () => chooseExerciseStart(input.value));
  }

  function selectedPatient() {
    return exercise?.patients.find((patient) => patient.id === el('choose').value);
  }

  function patientName(id) {
    const model = exercise.patients.find((patient) => patient.id === id)?.model;
    const name = model?.name
      ?? window.TRAUMA_CASES.find((item) => item.id === exercise.case)
      ?.patients.find((patient) => patient.id === id)?.name ?? id;
    if (model?.car_number == null || (model.station_kind ?? 'car') !== 'car') return name;
    const seat = carSeatName(model);
    return seat ? 'Pkw ' + model.car_number + ' – ' + seat : name;
  }

  function patientOptionLabel(patient) {
    const station = patientName(patient.id);
    return patient.identity ? station + ' · ' + patient.identity.name : station;
  }

  function appendPatientIdentity(element, identity) {
    if (!identity?.name) return;
    const name = document.createElement('span');
    name.className = 'patient-secondary-name muted small';
    name.textContent = identity.name;
    element.append(name);
  }

  function carSeatName(model) {
    const legacySeat = model.name?.split(' · ').at(-1).replace(/platz$/i, '').trim().toLowerCase();
    return carSeatNames[model.car_seat] ?? Object.values(carSeatNames)
      .find((name) => name.toLowerCase() === legacySeat);
  }

  function options(select, items, label) {
    select.replaceChildren(new Option(label, ''), ...items.map((item) => new Option(item.title, item.id)));
  }

  function categoryForVitals(patient, vitals) {
    switch (patient.model.car_profile) {
      case 'minor': return 'green';
      case 'urgent': return 'yellow';
      case 'critical': return 'red';
    }
    const red = (patient.id === 'fahrer' || patient.custom) && (vitals.s < 100 || vitals.g < 15 || vitals.h >= 120);
    return red ? 'red' : patient.model.walkable ? 'green' : 'yellow';
  }

  function fixedCategory(model) {
    if (model.black === true) return 'black';
    if (model.unaffected === true) return 'unaffected';
    if (model.affected === true) return 'affected';
    return null;
  }

  function forecastLabel(patient) {
    if (patient.manual_category) return 'Manuell festgelegt';
    const shortCategory = (category) => categoryLabels[category].split(' · ')[0];
    const fixed = fixedCategory(patient.model);
    if (fixed) return patient.status === 'ready' ? 'Start · ' + categoryLabels[fixed] : '';
    const progression = patient.model.progression;
    if (progression) {
      return 'Verlauf · ' + shortCategory(progression.from) + ' → ' + shortCategory(progression.to)
        + ' bei Minute ' + progression.at_seconds / 60;
    }
    const points = patient.model.points;
    const start = patient.category ?? categoryForVitals(patient, points[0]);
    const categories = [start];
    for (const point of points) {
      if (point.t * 60 <= patient.elapsed) continue;
      const next = categoryForVitals(patient, point);
      if (categories.at(-1) !== next) categories.push(next);
    }
    if (patient.status !== 'ready' && categories.length === 1) return '';
    const heading = patient.status === 'ready' ? 'Start' : 'Vorschau';
    return heading + ' · ' + categories.map(shortCategory).join(' → ');
  }

  function modelVitalsAt(patient, seconds) {
    const progression = patient.model.progression;
    const at = progression?.at_seconds;
    // The terminal course uses all six points before EX. Other scripted courses switch at the second point.
    let curveMinute = Math.min(seconds / 60, 25);
    if (progression) {
      if (patient.model.terminal_curve && progression.to === 'black') {
        curveMinute = Math.min(25, seconds * 25 / at);
      } else {
        curveMinute = seconds <= at ? seconds * 5 / at : 5 + (seconds - at) * 20 / (previewDuration - at);
      }
    }
    const index = Math.min(4, Math.floor(curveMinute / 5));
    const [a, b] = patient.model.points.slice(index, index + 2);
    const v = {};
    // Match the patient monitor's time-based fluctuations.
    const phase = patient.model.car_number == null || patient.model.car_patient_number == null ? null : seconds
      + patient.model.car_number * 13 + patient.model.car_patient_number * 7;
    const pulseOffset = phase == null ? 0
      : 1.4 * Math.sin(2 * Math.PI * phase / 31) + 0.6 * Math.sin(2 * Math.PI * phase / 67);
    const breathsOffset = phase == null ? 0 : 1.15 * Math.sin(2 * Math.PI * phase / 33);
    for (const key of ['s', 'd', 'h', 'r', 'o', 'g']) {
      const offset = key === 'h' ? pulseOffset : key === 'r' ? breathsOffset : 0;
      v[key] = Math.round(a[key] + (b[key] - a[key]) * (curveMinute - a.t) / 5 + offset);
    }
    return v;
  }

  function storyAt(patient, seconds, vitals) {
    const stories = patient.station_stories;
    const progression = patient.model.progression;
    const scripted = patient.voice_stages?.findLast(stage => stage.at_seconds <= seconds);
    if (scripted) return scripted;
    if (vitals && vitals.g <= 8 && stories?.low_responsiveness) return stories.low_responsiveness;
    if (vitals && vitals.g <= 12 && stories?.reduced_responsiveness) return stories.reduced_responsiveness;
    if (progression && seconds >= progression.at_seconds && stories?.after) return stories.after;
    return stories?.before ?? null;
  }

  function drawPreview() {
    const patient = selectedPatient();
    if (!patient) return;
    const minute = previewTime / 60;
    const progression = patient.model.progression;
    const at = progression?.at_seconds;
    let category = fixedCategory(patient.model)
      ?? (progression && (previewTime >= at ? progression.to : progression.from));
    const v = ['affected','unaffected','black'].includes(category) ? null : modelVitalsAt(patient, previewTime);
    const stories = patient.station_stories;
    const story = storyAt(patient, previewTime, v);
    const note = el('secret');
    note.textContent = [stories ? '' : patient.model.secret, progression ? 'Wechsel bei Minute ' + at / 60 : '']
      .filter(Boolean).join(' · ');
    note.hidden = !note.textContent;
    const preset = !patient.custom && window.TRAUMA_CASES.find(item => item.id === exercise.case)
      ?.patients.find(item => item.id === patient.id);
    const initialStory = preset?.story ?? patient.model.story;
    const quote = story?.story ?? (category === 'black' && (progression || !initialStory) ? 'Die Person gibt keine Antwort.' : initialStory ?? '');
    el('previewStory').hidden = !quote && !story?.condition;
    const condition = el('previewCondition');
    condition.textContent = story?.condition ?? '';
    condition.hidden = !condition.textContent;
    const storyText = el('previewStoryText');
    if (storyText.textContent !== quote) storyText.textContent = quote;
    const additional = el('previewStoryAdditional');
    const additionalText = stories?.additional ? 'Zusatz zur Patientenstory: ' + stories.additional : '';
    if (additional.textContent !== additionalText) additional.textContent = additionalText;
    additional.hidden = !additionalText;
    el('clock').textContent = api.clock(previewTime);
    el('seek').value = Math.floor(minute);
    if (['affected','unaffected','black'].includes(category)) {
      el('triage').className = 'triage ' + category;
      el('triage').textContent = categoryLabels[category] + ' (Übungsmodell)';
      el('vitals').replaceChildren();
      return;
    }

    category ||= categoryForVitals(patient, v);
    el('triage').className = 'triage ' + category;
    el('triage').textContent = categoryLabels[category] + ' (Übungsmodell)';
    el('vitals').innerHTML = [
      ['Blutdruck · Modellwert', v.s + '/' + v.d + ' mmHg'], ['Puls', v.h + '/min'], ['Atemfrequenz', v.r + '/min'],
      ['SpO₂', v.o + ' %'], ['GCS', v.g + '/15']
    ].map(([name, value]) => '<div class="metric"><span class="muted">' + name + '</span><strong>' + value + '</strong></div>').join('');
  }

  function resetPreview() {
    previewTick = null;
    previewTime = 0;
    drawPreview();
  }

  function renderComposition(groups) {
    const kinds = groups.map(([, patients]) => stationKind(patients[0]));
    for (const [id, kind] of [['compositionCars', 'car'], ['compositionTrucks', 'truck'],
      ['compositionBuses', 'bus'], ['compositionObjects', 'object']]) {
      el(id).textContent = kinds.filter((groupKind) => groupKind === kind).length;
    }
    el('compositionPatients').textContent = exercise.patients.length;
  }

  const trainingModes = {
    automatic: ['Demonstration', 'Die Soll-Sichtung erscheint automatisch nach der vorgesehenen Wartezeit.'],
    choose: ['Lernmodus', 'Die Teilnehmenden sichten selbst. Nach vier Sekunden erscheint die Soll-Sichtung.'],
    exam: ['Überprüfungsmodus', 'Die eigene Sichtung bestimmt die Folgeaktion. Erst mit „Auflösung freigeben“ in der Live-Übung wird der Vergleich auf demselben Gerät möglich.']
  };
  function describeMode() {
    const current = exercise?.triage_mode ?? 'automatic';
    const started = exercise?.patients?.some(p => p.status !== 'ready') || !!exercise?.review_released_at;
    const select = el('triageMode');
    for (const opt of select.options) {
      opt.disabled = !!started && opt.value !== current && [current,opt.value].includes('exam');
    }
    if (select.selectedOptions[0]?.disabled) select.value = current;
    el('modeDescription').textContent = trainingModes[select.value]?.[1] +
      (started ? ' Der Wechsel in oder aus dem Überprüfungsmodus ist erst im nächsten Durchlauf möglich.' : '');
  }
  el('triageMode').addEventListener('change', describeMode);
  const actionFields = { affected:'first_support_at', unaffected:'first_conversation_at', black:'first_finding_at' };
  function paintOpenCare(next, changed) {
    const box = el('openCare');
    const list = el('openCareList');
    if (changed) box.open = false;
    box.hidden = !next?.patients.length;
    if (box.hidden) {
      list.replaceChildren();
      delete list.dataset.key;
      return;
    }
    const exam = next.triage_mode === 'exam';
    const released = exam && !!next.review_released_at;
    const groups = [[],[],[]];
    let earlier = 0;
    for (const p of next.patients) {
      const last = p.triage_decisions?.at(-1);
      if (exam) earlier += (p.triage_decisions || []).slice(0,-1).filter(d => !d.action_at).length;
      if (exam ? !last : !p.first_triage_at && !last) {
        const contacted = !!p.first_contact_at;
        groups[contacted ? 1 : 2].push([p, contacted ? 'Sichtung' : 'Erstkontakt']);
        continue;
      }
      const category = exam ? last.selection : currentModelCategory(p);
      if (exam ? last.action_at : p[actionFields[category] || 'first_care_at']) continue;
      const task = category === 'affected' ? 'Binden und Betreuen' :
        ['black','unaffected'].includes(category) ? 'Gespräch beenden' : 'Medizinische Erstversorgung';
      groups[0].push([p,task]);
    }
    const items = groups.flatMap((rows,group) => rows.map(([p,task]) => [p.id, patientOptionLabel(p),task,group]));
    const key = JSON.stringify([next.id,next.run_no,items,earlier,released,exam]);
    if (list.dataset.key === key) return;
    list.dataset.key = key;
    el('openCareTitle').textContent = released ? 'Stand bei Freigabe' : 'Offene Maßnahmen';
    el('openCareCounts').textContent = items.length ?
      groups[0].length + ' Folgeaktionen · ' + groups[1].length + ' Sichtungen · ' + groups[2].length + ' Erstkontakte' :
      'Alle Personen bearbeitet';
    el('openCareNote').textContent = (exam ?
      'Je Person zählt die letzte Auswahl.' + (earlier ? ' Frühere Auswahlen ohne Bestätigung im Bericht · ' + earlier : '') :
      'Je Person zählt die Bestätigung für die aktuelle Rolle.') +
      (released ? ' Die Eingabe ist abgeschlossen.' : '') + ' Person auswählen, um Details zu öffnen.';
    const focus = document.activeElement?.dataset.openPerson;
    list.replaceChildren(...items.map(([id,name,task,group]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.openPerson = id;
      button.dataset.group = group;
      button.setAttribute('aria-haspopup','dialog');
      const title = document.createElement('strong');
      title.textContent = name;
      const label = document.createElement('span');
      label.textContent = task;
      button.append(title,label);
      button.addEventListener('click', () => openPerson(id, true));
      return button;
    }));
    if (focus) focusOpenPerson(focus);
  }
  function focusOpenPerson(id) {
    const item = el('openCareList').querySelector('[data-open-person="' + CSS.escape(id) + '"]');
    (item || el('openCare').querySelector('summary')).focus({preventScroll:true});
  }
  function paintTrainingMode(next, changed) {
    paintOpenCare(next, changed);
    const panel = el('liveMode');
    panel.hidden = !next;
    if (changed) el('releaseMessage').hidden = true;
    if (!next) return;
    describeMode();
    const mode = next.triage_mode ?? 'automatic';
    const exam = mode === 'exam', released = !!next.review_released_at;
    const selected = next.patients.filter(p => p.triage_decisions?.length);
    const count = selected.length;
    const pending = selected.filter(p => !p.triage_decisions.at(-1).action_at).length;
    panel.dataset.mode = mode;
    panel.dataset.released = String(released);
    el('liveModeName').textContent = trainingModes[mode][0] + ' · Durchlauf ' + (next.run_no ?? 1);
    el('liveModeHint').textContent = !exam ? trainingModes[mode][1] : released ?
      'Auflösung freigegeben · ' + archiveTimestamp(next.review_released_at) + ' Uhr. Auf dem Sichtungsgerät ist jetzt der Vergleich möglich.' :
      'Soll-Sichtung verborgen · ' + count + ' von ' + next.patients.length + ' Personen gesichtet' +
        (pending ? ' · ' + pending + ' ohne bestätigte Folgeaktion bei der letzten Auswahl' : '');
    el('releaseReview').hidden = !exam || released;
    el('releaseReview').disabled = !count;
    if (released || !exam) el('releaseMessage').hidden = true;
  }
  function reviewWarnings(report, ending) {
    const patients = report.patients || [];
    const exam = report.triage_mode === 'exam';
    const selected = patients.flatMap(p => p.triage_decisions || []);
    const warnings = [];
    const missed = patients.filter(p => !p.first_contact_at && !p.first_triage_at && !p.triage_decisions?.length);
    const unseen = patients.filter(p => p.first_contact_at && !p.first_triage_at && !p.triage_decisions?.length);
    const pending = exam ? selected.filter(d => !d.action_at).length :
      patients.filter(p => p.first_triage_at && !p[actionFields[p.category] || 'first_care_at']).length;
    if (missed.length) warnings.push('Ohne Erstkontakt · ' + missed.length + ' von ' + patients.length);
    if (unseen.length) warnings.push('Erstkontakt ohne Sichtung · ' + unseen.length);
    if (pending) warnings.push((exam ? 'Entscheidungen ohne bestätigte Folgeaktion, einschließlich früherer Auswahlen' :
      'Gesichtete Personen ohne Bestätigung für die aktuelle Rolle') + ' · ' + pending);
    if (ending && exam && selected.length && !report.review_released_at)
      warnings.push('Die Auflösung ist noch gesperrt. Für den Gerätevergleich zuerst abbrechen und in der Live-Übung freigeben.');
    if (ending && selected.length) warnings.push('Der persönliche Vergleich benötigt einen aktiven Zugang zum aktuellen Durchlauf.');
    return warnings;
  }

  el('releaseReview').addEventListener('click', () => {
    if (busy || exercise?.triage_mode !== 'exam' || exercise.review_released_at) return;
    const {id,run_no,patients} = exercise;
    const count = patients.filter(p => p.triage_decisions?.length).length;
    if (!count || !confirm('Auflösung für Durchlauf ' + run_no + ' freigeben?\n\n' +
      count + ' von ' + patients.length + ' Personen wurden gesichtet.\n' +
      reviewWarnings(exercise, false).join('\n') + '\n\nDanach sind keine neuen Sichtungen oder Bestätigungen in diesem Durchlauf möglich. Die Übung bleibt für die Nachbesprechung geöffnet.')) return;
    void run(async () => {
      const next = await rpc({p_action:'release_review',p_session:id,p_title:String(run_no)});
      if (exercise?.id === id) renderExercise(next);
    },'releaseMessage');
  });

  function renderExercise(next) {
    const previous = selectedPatient()?.id;
    const changed = exercise?.id !== next?.id;
    const focusWasInDetail = el('patientDetail').contains(document.activeElement);
    const triageMode = next?.triage_mode ?? 'automatic';
    if (changed || (exercise?.triage_mode ?? 'automatic') !== triageMode) el('triageMode').value = triageMode;
    const runChanged = changed || exercise?.run_no !== next?.run_no;
    exercise = next;
    paintTrainingMode(next,runChanged);
    const reconTargets = next ? [...new Set(next.patients.filter(patient => stationKind(patient) !== 'other').map(stationGroup))]
      .sort(compareStationGroups) : [];
    commandSheet.setExercise(next, reconTargets);
    if (changed) {
      if (el('exerciseJoin').open) el('exerciseJoin').close();
      for (const id of ['exerciseFeedback', 'joinFeedback', 'printFeedback', 'exerciseNameFeedback', 'carFeedback',
        'busFeedback', 'truckFeedback', 'objectFeedback', 'triageSettingsFeedback']) message('', id);
    }
    syncArrivalClock(next, changed);
    el('startArrival').hidden = Boolean(next?.arrived_at);
    el('arrivalTimer').hidden = !next?.arrived_at;
    const hasPatients = Boolean(next?.patients.length);
    el('configurationEditor').hidden = !next;
    el('noConfigurationExercise').hidden = Boolean(next);
    el('triageSettings').hidden = !next;
    const activeTitle = el('activeExerciseTitle');
    const title = next?.title ?? 'Keine Übung ausgewählt';
    if (activeTitle.textContent !== title) activeTitle.textContent = title;
    const hint = next ? 'Ausgewählt · ' + title : 'Übungen und Patienten';
    if (el('liveHint').textContent !== hint) el('liveHint').textContent = hint;
    if (el('configurationExerciseTitle').textContent !== title) el('configurationExerciseTitle').textContent = title;
    renderExerciseProgress();
    const option = el('exercise').selectedOptions[0];
    if (next && option?.value === next.id && option.textContent !== title) option.textContent = title;
    if (changed) {
      setExerciseTitleEditing(false);
      setPatientDetailOpen(false);
      clearPatientFeedback();
    }
    lastOverviewUpdate = next ? Date.now() : 0;
    renderOverviewSync(navigator.onLine === false ? 'Verbindung unterbrochen' : '');
    el('noExercise').hidden = Boolean(next);
    el('live').hidden = !next;
    el('patientControls').hidden = !next;
    updateExerciseToolbar();
    el('templateManagement').hidden = !hasPatients;
    el('emptyPatientOverview').hidden = !next || hasPatients;
    el('stationPrintOptions').hidden = !hasPatients;
    el('preview').hidden = !next;
    renderJoin(next?.join_code);
    el('attachBus').hidden = !next;
    if (changed || el('choose').options.length !== (next?.patients.length ?? 0)) updateCarChoices(changed);
    updateCarActions();
    const briefing = next?.patients.find((patient) => patient.model?.bus_briefing)?.model.bus_briefing;
    el('busBriefing').hidden = !briefing;
    el('busBriefing').textContent = briefing ?? '';
    if (!next) {
      setPatientDetailOpen(false);
      el('choose').replaceChildren();
      el('patientOverview').replaceChildren();
      el('liveTitle').textContent = '';
      for (const id of ['secret', 'vitals', 'triage', 'patientStatus', 'expiry', 'patientTriageTime', 'patientDecisionCount', 'patientDecisionTimeline']) el(id).textContent = '';
      delete el('patientTriageTime').dataset.entries;
      delete el('patientDecisionTimeline').dataset.rendered;
      el('patientDecisionHistory').hidden = true;
      el('patientLink').value = '';
      el('patientLink').hidden = true;
      el('openPatientLink').removeAttribute('href');
      el('previewPatientLink').removeAttribute('href');
      el('previewPatientLink').hidden = true;
      renderStation(null);
      resetPreview();
      renderActions();
      if (focusWasInDetail && !el('exerciseView').hidden) el('noExercisePatientsTitle').focus();
      return;
    }
    const choose = el('choose');
    const rebuild = changed || choose.options.length !== next.patients.length
      || next.patients.some((patient, index) => choose.options[index].value !== patient.id
        || choose.options[index].textContent !== patientOptionLabel(patient));
    if (rebuild) {
      choose.replaceChildren(...next.patients.map((patient) => new Option(patientOptionLabel(patient), patient.id)));
      choose.value = next.patients.some((patient) => patient.id === previous) ? previous : next.patients[0]?.id ?? '';
      if (changed || previous !== choose.value) {
        setPatientDetailOpen(false);
        clearPatientFeedback();
        resetPreview();
      }
    }
    el('liveTitle').textContent = next.title;
    el('expiry').textContent = 'Zugang gültig bis ' + new Date(next.expires_at).toLocaleString('de-DE');
    renderOverview(rebuild, changed);
    renderPatient();
    if (focusWasInDetail && (changed || previous !== choose.value) && !el('exerciseView').hidden) focusPatientRow(choose.value);
  }

  function syncArrivalClock(next, exerciseChanged) {
    const elapsed = Date.parse(next?.server_time) - Date.parse(next?.arrived_at);
    if (Number.isFinite(elapsed)) {
      const receivedAt = performance.now();
      const sameArrival = !exerciseChanged && arrivalClock?.arrivedAt === next.arrived_at;
      const previousElapsed = sameArrival ? arrivalClock.elapsed + receivedAt - arrivalClock.receivedAt : 0;
      arrivalClock = { arrivedAt: next.arrived_at, elapsed: Math.max(elapsed, previousElapsed), receivedAt };
    } else {
      arrivalClock = null;
    }
    renderArrivalClock();
  }

  function renderArrivalClock() {
    const field = el('arrivalClock');
    const text = arrivalClock
      ? api.clock(Math.max(0, arrivalClock.elapsed + performance.now() - arrivalClock.receivedAt) / 1000)
      : '–';
    if (field.textContent !== text) field.textContent = text;
  }

  function eventTime(patient, key) {
    const stamp = patient[key + '_at'];
    const seconds = patient[key + '_seconds'];
    if (!stamp && seconds == null) return '–';
    const relative = Number.isFinite(seconds) ? api.clock(Math.abs(seconds)) + (seconds < 0 ? ' vor Eintreffen' : ' nach Eintreffen') : '';
    return [stamp ? archiveTimestamp(stamp) : '', relative].filter(Boolean).join(' · ');
  }

  const patientActions = [
    ['first_care', 'Medizinische Erstversorgung eingeleitet'],
    ['first_support', 'Betreuung übernommen'],
    ['first_conversation', 'Gespräch beendet'],
    ['first_finding', 'SK Schwarz im Übungsmodell festgestellt']
  ];

  function hasPatientEvent(patient, key) {
    return patient[key + '_at'] != null || patient[key + '_seconds'] != null;
  }

  function recordedActions(patient) {
    return patientActions.filter(([key]) => hasPatientEvent(patient, key))
      .map(([key,label]) => [key,patient.triage_mode === 'exam' && key === 'first_finding' ? 'Gespräch beendet' : label])
      .sort(([a], [b]) => {
        const first = Date.parse(patient[a + '_at']);
        const second = Date.parse(patient[b + '_at']);
        if (Number.isFinite(first) && Number.isFinite(second)) return first - second;
        return (patient[a + '_seconds'] ?? 0) - (patient[b + '_seconds'] ?? 0);
      });
  }

  function actionTimes(patient) {
    return recordedActions(patient).map(([key, label]) => label + ' · ' + eventTime(patient, key)).join('\n');
  }

  function renderPatientEvents(patient) {
    const panel = el('patientTriageTime');
    const actions = recordedActions(patient);
    const category = currentModelCategory(patient);
    const expected = category === 'unaffected' ? 'first_conversation' : category === 'affected' ? 'first_support' : category === 'black' ? 'first_finding' : 'first_care';
    const progress = hasPatientEvent(patient, expected) ? patientActions.find(([key]) => key === expected)[1]
      : !hasPatientEvent(patient, 'first_contact') && patient.status === 'ready' ? 'Erstkontakt ausstehend'
      : { first_conversation: 'Gespräch noch offen', first_support: 'Betreuung noch offen', first_finding: 'Feststellung noch offen', first_care: 'Erstversorgung noch offen' }[expected];
    const last = patient.triage_decisions?.at(-1);
    el('patientCareProgress').textContent = patient.triage_mode === 'exam' ?
      (!last ? 'Sichtung noch offen' : last.action_at ? examAction(last) : 'Folgeaktion noch offen') : progress;
    const entries = [['first_contact', 'Erstkontakt'], ['first_triage', 'Erste Sichtung'], ...actions]
      .filter(([key]) => hasPatientEvent(patient, key))
      .map(([key, label]) => {
        const timing = eventTime(patient, key);
        return [label, key === 'first_triage' ? timing + ' · ' + firstTriageSource(patient) : timing];
      });
    const fingerprint = JSON.stringify(entries);
    if (panel.dataset.entries === fingerprint) return;
    panel.dataset.entries = fingerprint;
    el('patientNoEvents').hidden = entries.length > 0;
    panel.replaceChildren(...entries.map(([label, value]) => {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = label;
      description.textContent = value;
      row.append(term, description);
      return row;
    }));
  }

  function overviewEventLabel(patient) {
    return [['first_contact', 'Erstkontakt'], ['first_triage', 'Sichtung'], ...recordedActions(patient)]
      .filter(([key]) => hasPatientEvent(patient, key))
      .map(([key, label]) => {
        const seconds = patient[key + '_seconds'];
        const time = Number.isFinite(seconds) ? (seconds < 0 ? '−' : '') + api.clock(Math.abs(seconds))
          : overviewTime.format(new Date(patient[key + '_at']));
        return label + ' ' + time;
      }).join(' · ');
  }

  function examAction(entry) {
    return entry.selection === 'affected' ? 'Binden und Betreuen' :
      ['black','unaffected'].includes(entry.selection) ? 'Gespräch beendet' : 'Erstversorgung';
  }
  function decisionTable(decisions,exam) {
    const table = document.createElement('table');
    table.className = 'decision-table';
    table.setAttribute('aria-label', 'Sichtungsentscheidungen nach Patientenzeit');
    const header = table.createTHead().insertRow();
    for (const label of ['Patientenuhr', 'Gewählt', 'Soll bei Auswahl', ...(exam ? ['Folgeaktion'] : [])]) {
      const col = document.createElement('th');
      col.scope = 'col';
      col.textContent = label;
      header.append(col);
    }
    const body = table.createTBody();
    for (const decision of decisions) {
      const row = body.insertRow();
      const elapsed = document.createElement('time');
      elapsed.dateTime = 'PT' + decision.elapsed + 'S';
      elapsed.textContent = api.clock(decision.elapsed);
      elapsed.title = archiveTimestamp(decision.at);
      row.insertCell().append(elapsed);
      for (const category of [decision.selection, decision.target]) {
        const badge = document.createElement('span');
        badge.className = 'triage ' + category;
        badge.textContent = categoryLabels[category] ?? '–';
        row.insertCell().append(badge);
      }
      if (exam) row.insertCell().textContent = decision.action_at ?
        examAction(decision) + ' · ' + archiveTimestamp(decision.action_at) : 'Nicht bestätigt';
    }
    return table;
  }

  function updateDecisionHistory(patient) {
    const decisions = patient.triage_decisions ?? [];
    const panel = el('patientDecisionTimeline');
    const fingerprint = JSON.stringify([exercise.id, patient.id, decisions]);
    if (fingerprint === panel.dataset.rendered) return;
    panel.dataset.rendered = fingerprint;
    el('patientDecisionHistory').hidden = !decisions.length;
    el('patientDecisionCount').textContent = '(' + decisions.length + ')';
    panel.replaceChildren(...(decisions.length ? [decisionTable(decisions,patient.triage_mode === 'exam')] : []));
  }

  function currentModelCategory(patient) {
    return patient.category ?? fixedCategory(patient.model) ?? patient.model.progression?.from
      ?? categoryForVitals(patient, modelVitalsAt(patient, 0));
  }

  function renderExerciseProgress() {
    const patients = exercise?.patients ?? [];
    const counts = new Map();
    let contacted = 0;
    let withAction = 0;
    for (const patient of patients) {
      const key = currentModelCategory(patient);
      const group = counts.get(key) ?? { waiting: 0, contactOnly: 0, first_care: 0, first_support: 0, first_finding: 0, first_conversation: 0 };
      const lastAction = recordedActions(patient).at(-1);
      if (lastAction) {
        group[lastAction[0]]++;
        withAction++;
        contacted++;
      } else if (hasPatientEvent(patient, 'first_contact')) {
        group.contactOnly++;
        contacted++;
      } else {
        group.waiting++;
      }
      counts.set(key, group);
    }
    el('contactProgress').textContent = contacted + ' von ' + patients.length;
    el('careProgress').textContent = withAction + ' von ' + patients.length;
    const header = el('liveSkHead');
    const rows = el('liveCategories').rows;
    const categories = Object.keys(categoryLabels).filter(key => counts.has(key));

    // Rebuild columns only when the roster gains or loses a category.
    const columns = categories.join(' ');
    if (header.dataset.columns !== columns) {
      header.dataset.columns = columns;
      header.replaceChildren(header.cells[0]);
      for (const row of rows) row.replaceChildren(row.cells[0]);
      for (const key of categories) {
        const heading = document.createElement('th');
        heading.scope = 'col';
        heading.setAttribute('role', 'columnheader');
        const badge = document.createElement('span');
        badge.className = 'triage ' + key;
        badge.textContent = categoryLabels[key];
        heading.append(badge);
        header.append(heading);
        for (const row of rows) {
          const cell = row.insertCell();
          cell.setAttribute('role', 'cell');
          const mobileLabel = badge.cloneNode(true);
          mobileLabel.classList.add('care-stage-label');
          mobileLabel.setAttribute('aria-hidden', 'true');
          cell.append(mobileLabel, document.createTextNode(''));
        }
      }
    }
    for (const row of rows) {
      let total = 0;
      categories.forEach((key, index) => {
        const value = counts.get(key)[row.dataset.stage];
        total += value;
        const cell = row.cells[index + 1];
        cell.lastChild.textContent = value;
        cell.classList.toggle('care-stage-empty', value === 0);
      });
      const stage = row.dataset.stage;
      if (stage === 'first_conversation') row.hidden = !total && (!counts.has('unaffected') || exercise?.triage_mode === 'exam');
      if (stage === 'first_support') row.hidden = !total && !counts.has('affected');
      if (stage === 'first_finding') {
        row.hidden = !total && !counts.has('black') && !(exercise?.triage_mode === 'exam' && counts.has('unaffected'));
        row.cells[0].firstChild.textContent = exercise?.triage_mode === 'exam' ? 'Gespräch beendet' : 'SK Schwarz im Übungsmodell festgestellt';
      }
      row.cells[0].querySelector('small').textContent = total === 1 ? '1 Person' : total + ' Personen';
    }
    el('liveSkSummary').hidden = !patients.length;
    el('jumpToStations').hidden = !patients.length;
  }

  el('jumpToStations').addEventListener('click', () => {
    const title = el('patientOverviewTitle');
    title.focus({ preventScroll: true });
    title.scrollIntoView({ block: 'start' });
  });

  function firstTriageSource(patient) {
    if (!patient.first_triage_at) return '–';
    return {
      student_choice: 'Eigene SK-Auswahl',
      automatic: 'Automatische SK-Anzeige',
      instructor: 'Ausbilder'
    }[patient.first_triage_source] ?? 'Unbekannt';
  }

  function renderOverviewSync(problem = '') {
    const notice = el('overviewSync');
    el('openCareSync').hidden = !problem;
    el('openCareSync').textContent = problem;
    notice.hidden = !lastOverviewUpdate;
    if (!lastOverviewUpdate) return;
    notice.dataset.stale = String(Boolean(problem));
    const label = problem || 'Live verbunden';
    const status = el('overviewSyncStatus');
    if (status.textContent !== label) status.textContent = label;
    const time = el('overviewSyncTime');
    const timestamp = new Date(lastOverviewUpdate);
    time.dateTime = timestamp.toISOString();
    time.textContent = overviewTime.format(timestamp);
  }

  function renderJoin(code) {
    el('showExerciseQr').hidden = !code;
    const link = el('joinLink');
    const qr = el('joinQr');
    const print = el('printJoinQr');
    el('printExerciseTitle').textContent = exercise?.title ?? '';
    el('showConfiguredExerciseQr').disabled = !code;
    el('printConfiguredJoinQr').disabled = true;
    el('printConfiguredWholeExercise').disabled = true;
    if (!code) {
      qr.replaceChildren();
      delete qr.dataset.url;
      link.value = '';
      link.hidden = true;
      print.disabled = true;
      el('printWholeExercise').disabled = true;
      return;
    }
    const url = new URL('join.html', location.href);
    url.hash = new URLSearchParams({ access: code });
    if (link.value !== url.href) {
      link.value = url.href;
      link.hidden = true;
    }
    drawQr(qr, url.href, 'QR-Code zum Übungsbeitritt');
    print.disabled = !qr.dataset.url;
    el('printWholeExercise').disabled = !qr.dataset.url;
    el('printConfiguredJoinQr').disabled = !qr.dataset.url;
    el('printConfiguredWholeExercise').disabled = !qr.dataset.url || !exercise.patients.length;
  }

  function showParticipantQr() {
    if (!exercise?.join_code) return;
    el('exerciseJoin').showModal();
  }
  el('showExerciseQr').addEventListener('click', showParticipantQr);
  el('showConfiguredExerciseQr').addEventListener('click', showParticipantQr);
  el('closeExerciseQr').addEventListener('click', () => el('exerciseJoin').close());
  el('exerciseJoin').addEventListener('close', () => {
    el('joinLink').hidden = true;
    el('joinQr').classList.remove('is-enlarged');
    el('resizeJoinQr').textContent = 'QR vergrößern';
    message('', 'joinFeedback');
  });

  el('resizeJoinQr').addEventListener('click', () => {
    const enlarged = el('joinQr').classList.toggle('is-enlarged');
    el('resizeJoinQr').textContent = enlarged ? 'QR verkleinern' : 'QR vergrößern';
  });

  function printBriefing(includePatients) {
    const url = el('joinQr').dataset.url;
    if (!exercise || !url) return;
    const sheet = document.createElement('section');
    sheet.className = 'briefing-sheet';
    const heading = document.createElement('p');
    heading.textContent = 'Übungsbeitritt';
    const title = document.createElement('h2');
    title.textContent = exercise.title;
    const qr = document.createElement('div');
    qr.className = 'briefing-sheet-qr';
    drawQr(qr, url, 'QR-Code zum Übungsbeitritt');
    const instruction = document.createElement('p');
    instruction.textContent = 'Scanne diesen QR-Code beim Briefing. Öffne die Stations-QRs während der Übung im selben Browser.';
    sheet.append(heading, title, qr, instruction);
    const pages = [sheet];
    if (includePatients) {
      pages.unshift(window.TraumaInstructorPrint.buildSheet({
        exercise, trainerUrl, printedAt: new Date(),
        helpers: {
          drawQr, patientName, stationKind, stationGroup, stationGroupName, stationLabel, printPatientDescription,
          fixedCategory, categoryForVitals, categoryLabels, printAccess, clock: api.clock
        }
      }));
      pages.push(...buildStationSheets(exercise.patients, 1));
    }
    printExercise(pages, { completeSet: includePatients });
  }

  el('printJoinQr').addEventListener('click', () => printBriefing(false));
  el('printWholeExercise').addEventListener('click', () => printBriefing(true));
  el('printConfiguredJoinQr').addEventListener('click', () => printBriefing(false));
  el('printConfiguredWholeExercise').addEventListener('click', () => printBriefing(true));

  function drawQr(container, url, title) {
    if (container.dataset.url === url) return;
    if (typeof window.qrcode !== 'function') {
      container.textContent = 'QR-Code gerade nicht verfügbar. Lade die Seite neu oder kopiere den Link.';
      delete container.dataset.url;
      return;
    }
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    container.innerHTML = qr.createSvgTag({ cellSize: 5, scalable: true });
    const svg = container.firstElementChild;
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', title);
    container.dataset.url = url;
  }

  function renderStation(url) {
    const target = el('stationQr');
    el('station').hidden = !url;
    if (!url) {
      target.replaceChildren();
      delete target.dataset.url;
    } else {
      drawQr(target, url, 'Stations-QR für diesen Patienten');
    }
    el('stationDownload').hidden = !target.querySelector('svg');
  }

  el('stationDownload').addEventListener('click', () => {
    const svg = el('stationQr').querySelector('svg');
    const patient = selectedPatient();
    if (!svg || !patient) return;
    const url = URL.createObjectURL(new Blob([svg.outerHTML], { type: 'image/svg+xml' }));
    const download = document.createElement('a');
    download.href = url;
    download.download = patient.id + '-station.svg';
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  function stationUrl(patient) {
    const url = new URL('patient.html', location.href);
    url.search = new URLSearchParams({ case: exercise.case, patient: patient.id });
    return url;
  }

  function patientLink(url, patient) {
    const link = new URL(url);
    link.hash = new URLSearchParams({ code: patient.code });
    return link.href;
  }

  function stationKind(patient) {
    const kind = patient.model?.station_kind;
    if (kind === 'truck' || kind === 'object') return kind;
    if (busStationPattern.test(patient.id)) return 'bus';
    if (patient.model?.car_number != null) return 'car';
    if (exercise.case === 'vu-baum' && ['fahrer', 'beifahrer'].includes(patient.id)) return 'car';
    return 'other';
  }

  function stationNumber(value) {
    return String(value).padStart(2, '0');
  }

  function stationGroup(patient) {
    const kind = stationKind(patient);
    const number = patient.model?.car_number;
    switch (kind) {
      case 'car': return number == null ? 'Beispiel-Pkw' : 'PKW ' + stationNumber(number);
      case 'truck': return 'Lkw ' + stationNumber(number);
      case 'bus': return 'Bus · ' + busStationPattern.exec(patient.id)[1] + ' Personen';
      case 'object': return 'Einklemmung ' + stationNumber(number);
      default: return 'Weitere Stationen';
    }
  }

  function compareStationGroups(a, b) {
    const prefixes = ['PKW ', 'Beispiel-Pkw', 'Lkw ', 'Bus ', 'Einklemmung ', 'Weitere Stationen'];
    const order = (name) => prefixes.findIndex((prefix) => name.startsWith(prefix));
    return order(a) - order(b) || a.localeCompare(b, 'de', { numeric: true });
  }

  function stationGroupName(group) {
    return group.replace(/^PKW 0*(\d+)$/, 'Pkw $1').replace(/^Bus · (\d+) Personen$/, 'Bus ($1 Plätze)');
  }

  function overviewGroups() {
    const groups = new Map();
    for (const patient of exercise.patients) {
      const group = stationGroup(patient);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(patient);
    }
    return [...groups].sort(([a], [b]) => compareStationGroups(a, b));
  }

  function stationLabel(patient) {
    const name = patientName(patient.id);
    const model = patient.model;
    if (stationKind(patient) === 'object') {
      const detail = [objectTypeLabels[model.object_type], objectPositionLabels[model.object_position],
        objectEntrapmentLabels[model.car_entrapment]].filter(Boolean).join(' · ');
      return { label: 'Patient ' + stationNumber(model.car_patient_number), detail, place: model.car_vehicle };
    }
    const bus = busStationPattern.exec(patient.id);
    if (bus) {
      const position = bus[2];
      return {
        label: position + (position === '01' ? ' Busfahrer' : ' Fahrgast'),
        place: api.busLocation(patient.id)
      };
    }
    if (model?.car_number != null) {
      const seat = carSeatName(model) ?? name.split(' · ').at(-1);
      const detail = model.car_vehicle_description ? 'Fahrzeug · ' + model.car_vehicle_description : '';
      return { label: stationNumber(model.car_patient_number) + ' ' + seat, detail,
        place: model.car_vehicle, placeLabel: 'Lage' };
    }
    return { label: name };
  }

  function updatePrintStations(reset = false) {
    const group = el('printVehicle').value;
    const select = el('printStation');
    const previous = reset ? '' : select.value;
    const stations = exercise.patients
      .filter((patient) => !group || stationGroup(patient) === group)
      .map((patient) => {
        const label = stationLabel(patient).label;
        return { id: patient.id, title: group ? label : stationGroupName(stationGroup(patient)) + ' · ' + label };
      });
    options(select, stations, group ? 'Alle Patienten dieser Gruppe' : 'Alle Patienten');
    if (stations.some((station) => station.id === previous)) select.value = previous;
  }

  function updatePrintFilters(groups, reset) {
    const choices = groups.map(([group]) => ({ id: group, title: stationGroupName(group) }));
    const select = el('printVehicle');
    const previous = reset ? '' : select.value;
    options(select, choices, 'Alle Fahrzeuge und Stationen');
    if (choices.some((group) => group.id === previous)) select.value = previous;
    updatePrintStations(reset);
  }

  el('printVehicle').addEventListener('change', () => updatePrintStations());

  function printExercise(pages, { twoPerPage = false, completeSet = false } = {}) {
    const print = el('exercisePrint');
    print.classList.toggle('two-per-page', twoPerPage);
    print.classList.toggle('complete-set', completeSet);
    print.replaceChildren(...pages);
    document.body.classList.add('printing-exercise');
    window.print();
  }

  function appendPrintText(card, label, value) {
    if (typeof value !== 'string' || !value.trim()) return;
    const section = document.createElement('section');
    section.className = 'station-card-text';
    const heading = document.createElement('h3');
    heading.textContent = label;
    const text = document.createElement('p');
    text.textContent = value.trim();
    section.append(heading, text);
    card.append(section);
  }

  function printPatientDescription(patient) {
    const preset = !patient.custom && window.TRAUMA_CASES.find(item => item.id === exercise.case)
      ?.patients.find(item => item.id === patient.id);
    const model = patient.model ?? {};
    const initial = storyAt(patient, 0, fixedCategory(model) || !model.points?.length ? null : modelVitalsAt(patient, 0));
    let description = initial?.intro ?? preset?.intro ?? model.intro ?? '';
    if (model.station_kind === 'truck' && model.car_entrapment === 'door') {
      description = description.replace(/Tür und B-Säule eingeklemmt\.$/, 'Tür und Kabinenrahmen eingeklemmt.');
    }
    if (initial && (model.car_seat?.startsWith('rear-') || / · hinten (links|Mitte|rechts)$/.test(model.name ?? ''))) {
      description = description.replace(/zwischen Sitz und Armaturenbrett eingeklemmt\.$/,
        'im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt.');
    }
    const story = initial?.story ?? preset?.story ?? model.story;
    const condition = initial?.condition;
    return {
      description: [description, condition].filter(Boolean).join(' '),
      condition,
      story,
      additional: patient.station_stories?.additional,
      questions: model.black === true ? null : initial && 'questions' in initial ? initial.questions : (preset?.questions ?? model.questions)
    };
  }

  function buildStationSheets(patients, perPage) {
    const groups = new Map();
    for (const patient of patients) {
      const group = stationGroup(patient);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(patient);
    }
    const pages = [];
    for (const [group, stations] of [...groups.entries()].sort(([a], [b]) => compareStationGroups(a, b))) {
      for (let offset = 0; offset < stations.length; offset += perPage) {
        const sheet = document.createElement('section');
        sheet.className = 'station-sheet';
        for (const entry of stations.slice(offset, offset + perPage)) {
          const station = stationLabel(entry);
          const card = document.createElement('article');
          card.append(window.TraumaPrintPerson.createTorso({ halfPage: perPage === 2 }));
          const kind = stationKind(entry);
          const locationMap = window.TraumaPrintPerson.createLocation(entry, {
            kind, seat: kind === 'car' && entry.model ? carSeatName(entry.model) : undefined
          });
          const header = document.createElement('div');
          header.className = 'station-card-header';
          const identification = document.createElement('div');
          const run = document.createElement('p');
          run.className = 'station-card-meta';
          run.textContent = exercise.title;
          const vehicle = document.createElement('h2');
          vehicle.textContent = group;
          const patient = document.createElement('p');
          patient.className = 'station-card-label';
          patient.textContent = station.label;
          identification.append(run, vehicle, patient);
          const cardDetail = kind === 'bus' ? api.busAccessLabel : station.detail;
          if (cardDetail) {
            const detail = document.createElement('p');
            detail.className = 'station-card-place';
            detail.textContent = cardDetail;
            identification.append(detail);
          }
          if (station.place && !(kind === 'bus' && locationMap)) {
            const place = document.createElement('p');
            place.className = 'station-card-place';
            place.textContent = (station.placeLabel ?? 'Auffindeort') + ' · ' + station.place;
            identification.append(place);
          }
          const code = document.createElement('div');
          code.className = 'station-card-qr';
          drawQr(code, patientLink(stationUrl(entry), entry), 'Stations-QR');
          header.append(identification);
          if (locationMap && perPage === 2) header.append(locationMap);
          header.append(code);
          card.append(header);
          const description = printPatientDescription(entry);
          appendPrintText(card, 'Patientenzustand zu Beginn', description.description);
          appendPrintText(card, 'Patientenaussage / Beobachtung', description.story);
          appendPrintText(card, 'Ergänzende Fallinformation', description.additional);
          appendPrintText(card, 'Auf Nachfrage', description.questions);
          if (locationMap && perPage === 1) card.append(locationMap);
          sheet.append(card);
        }
        pages.push(sheet);
      }
    }
    return pages;
  }

  el('printStations').addEventListener('click', () => {
    if (!exercise?.patients.length) return;
    message('', 'printFeedback');
    if (typeof window.qrcode !== 'function') {
      message('QR-Codes sind gerade nicht verfügbar. Lade die Seite neu.', 'printFeedback');
      return;
    }
    const perPage = Number(el('printPerPage').value);
    const selectedGroup = el('printVehicle').value;
    const selectedStation = el('printStation').value;
    const patients = exercise.patients.filter(patient =>
      (!selectedGroup || stationGroup(patient) === selectedGroup) &&
      (!selectedStation || patient.id === selectedStation));
    if (patients.length) printExercise(buildStationSheets(patients, perPage), { twoPerPage: perPage === 2 });
  });

  el('printSinglePatient').addEventListener('click', () => {
    const patient = selectedPatient();
    if (patient) printExercise(buildStationSheets([patient], 1));
  });

  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-exercise');
    el('exercisePrint').replaceChildren();
  });

  function createOverviewGroup(group, patients) {
    const section = document.createElement('li');
    section.className = 'patient-group';
    const heading = document.createElement('h3');
    const title = document.createElement('span');
    title.className = 'station-heading';
    const kind = stationKind(patients[0]);
    if (kind !== 'other') {
      const svgNamespace = 'http://www.w3.org/2000/svg';
      const icon = document.createElementNS(svgNamespace, 'svg');
      icon.classList.add('station-icon');
      icon.setAttribute('aria-hidden', 'true');
      icon.setAttribute('focusable', 'false');
      const use = document.createElementNS(svgNamespace, 'use');
      use.setAttribute('href', 'station-icons.svg#' + (kind === 'object' ? 'entrapment' : kind));
      icon.append(use);
      title.append(icon);
    }
    title.append(stationGroupName(group));
    const count = document.createElement('span');
    count.className = 'muted small';
    heading.append(title, count);
    const context = document.createElement('p');
    context.className = 'station-group-context small';
    context.hidden = true;
    const list = document.createElement('ul');
    list.className = 'patient-overview';
    for (const patient of patients) {
      const row = document.createElement('li');
      row.dataset.patient = patient.id;
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-controls', 'patientDetail');
      const rowHeading = document.createElement('span');
      rowHeading.className = 'patient-row-heading';
      const station = document.createElement('strong');
      station.textContent = patientName(patient.id);
      rowHeading.append(station);
      appendPatientIdentity(rowHeading, patient.identity);
      const category = document.createElement('span');
      const status = document.createElement('span');
      status.className = 'patient-runtime';
      const forecast = document.createElement('span');
      forecast.className = 'patient-forecast muted';
      const firstTriage = document.createElement('span');
      firstTriage.className = 'patient-first-triage';
      button.append(rowHeading, category, status, forecast, firstTriage);
      button.addEventListener('click', () => openPerson(patient.id));
      row.append(button);
      list.append(row);
    }
    section.append(heading, context, list);
    return section;
  }

  function renderOverview(rebuild = false, resetPrint = false) {
    const overview = el('patientOverview');
    const focusedId = document.activeElement?.closest('[data-patient]')?.dataset.patient;
    const stations = overviewGroups();
    if (rebuild) {
      renderComposition(stations);
      updatePrintFilters(stations, resetPrint);
    }
    const layout = JSON.stringify(stations.map(([group, patients]) => [group, patients.map(patient => patient.id)]));
    const refreshRows = rebuild || overview.dataset.layout !== layout;
    if (refreshRows) {
      overview.replaceChildren(...stations.map(([group, patients]) => createOverviewGroup(group, patients)));
      overview.dataset.layout = layout;
    }
    const selected = el('choose').value;
    const patients = new Map(exercise.patients.map((patient) => [patient.id, patient]));
    let focusedRow = null;
    for (const section of overview.children) {
      const rows = section.lastElementChild.children;
      for (const row of rows) {
        const patient = patients.get(row.dataset.patient);
        if (patient.id === focusedId) focusedRow = row;
        const button = row.firstElementChild;
        const [, category, status, forecast, firstTriage] = button.children;
        const currentCategory = patient.category;
        const label = categoryLabels[currentCategory];
        button.setAttribute('aria-pressed', String(patient.id === selected));
        category.className = label ? 'triage patient-category ' + currentCategory : 'patient-category muted';
        category.textContent = label ?? '–';
        status.textContent = api.labels[patient.status] + ' · ' + api.clock(patient.elapsed);
        forecast.textContent = forecastLabel(patient);
        forecast.hidden = !forecast.textContent;
        firstTriage.textContent = overviewEventLabel(patient);
        firstTriage.hidden = !firstTriage.textContent;
      }
      const groupCount = section.firstElementChild.lastElementChild;
      const text = rows.length + (rows.length === 1 ? ' Patient' : ' Patienten');
      if (groupCount.textContent !== text) groupCount.textContent = text;
      const lead = patients.get(rows[0].dataset.patient);
      const context = section.querySelector('.station-group-context');
      const kind = stationKind(lead);
      const identification = kind === 'object' ? objectTypeLabels[lead.model.object_type]
        : lead.model?.car_vehicle_description;
      const contextText = kind === 'bus' ? 'Alle Insassen sind frei zugänglich.' : ['car', 'truck', 'object'].includes(kind)
        ? [identification, lead.model?.car_vehicle].filter(Boolean).join(' · ') : '';
      if (context.textContent !== contextText) context.textContent = contextText;
      context.hidden = !contextText;
    }
    if (focusedId && !focusedRow) focusPatientRow(selected);
    else if (refreshRows && focusedRow) focusedRow.firstElementChild.focus({ preventScroll: true });
  }

  function renderPatient() {
    const patient = selectedPatient();
    const detailPanel = el('patientDetail');
    renderActions(patient);
    if (!patient) {
      setPatientDetailOpen(false);
      return;
    }
    const patientKey = exercise.id + '/' + patient.id;
    if (detailPanel.dataset.patientKey !== patientKey) {
      clearPatientFeedback();
      detailPanel.dataset.patientKey = patientKey;
      for (const section of detailPanel.querySelectorAll('details')) section.open = false;
    }
    const title = el('patientDetailTitle');
    const stationName = patientName(patient.id);
    const identity = patient.identity;
    if (title.textContent !== stationName) title.textContent = stationName;
    const details = el('patientIdentityDetails');
    details.textContent = api.identityDetails(identity);
    details.hidden = !details.textContent;
    const source = el('patientIdentitySource');
    source.textContent = api.identitySource(identity);
    source.hidden = !identity;
    api.renderPrimarySurvey(el('patientPrimarySurvey'), patient.primary_survey);
    const station = stationUrl(patient).href;
    const link = patientLink(station, patient);
    const numberedStation = patient.model?.car_number != null;
    el('stationTitle').textContent = numberedStation ? stationName : 'Stations-QR für diesen Patienten';
    const { detail, place, placeLabel = 'Auffindeort' } = stationLabel(patient);
    const location = el('stationLocation');
    location.textContent = [detail, place ? placeLabel + ' · ' + place : ''].filter(Boolean).join(' · ');
    location.hidden = !location.textContent;
    renderStation(link);
    const previewLink = el('previewPatientLink');
    previewLink.hidden = !patient.preview_code;
    if (patient.preview_code) {
      const url = new URL(station);
      url.hash = new URLSearchParams({ preview: patient.preview_code });
      previewLink.href = url.href;
    } else {
      previewLink.removeAttribute('href');
    }
    const linkField = el('patientLink');
    if (linkField.value !== link) {
      linkField.value = link;
      linkField.hidden = true;
      el('openPatientLink').href = link;
    }
    el('patientStatus').textContent = 'Patientenuhr · ' + api.clock(patient.elapsed) + ' · ' + api.labels[patient.status];
    el('pausePatient').hidden = patient.status !== 'running';
    el('resumePatient').hidden = patient.status !== 'paused';
    el('markTriage').hidden = hasPatientEvent(patient, 'first_triage');
    const category = currentModelCategory(patient);
    const badge = el('patientCurrentCategory');
    badge.className = 'triage ' + category;
    badge.textContent = categoryLabels[category];
    const lastDecision = patient.triage_decisions?.at(-1);
    const lastChoice = lastDecision?.selection;
    const choiceAt = el('patientChoiceAt');
    choiceAt.hidden = !Number.isFinite(lastDecision?.elapsed);
    choiceAt.textContent = choiceAt.hidden ? '' : 'bei ' + api.clock(lastDecision.elapsed);
    const teamCategory = el('patientTeamCategory');
    el('patientTeamChoice').hidden = !lastChoice && !['choose','exam'].includes(exercise.triage_mode);
    teamCategory.className = lastChoice ? 'triage ' + lastChoice : 'muted small';
    teamCategory.textContent = categoryLabels[lastChoice] ?? 'Noch keine Auswahl';
    renderPatientCourse(patient);
    renderPatientEvents(patient);
    updateDecisionHistory(patient);
  }

  function renderPatientCourse(patient) {
    const selector = el('patientTargetCategory');
    const committed = patient.manual_category ?? 'automatic';
    const version = [exercise.id, patient.id, patient.revision, patient.category_version].join('/');
    if (selector.dataset.version !== version) {
      if (selector.dataset.patientKey === el('patientDetail').dataset.patientKey
          && selector.value !== selector.dataset.committed && !busy && el('patientDetail').open) {
        message('Der Verlauf wurde inzwischen geändert. Bitte die neue Auswahl prüfen.', 'patientCourseFeedback');
      }
      selector.value = committed;
      el('patientCourseReason').value = '';
      selector.dataset.version = version;
      selector.dataset.committed = committed;
      selector.dataset.patientKey = el('patientDetail').dataset.patientKey;
    }
    selector.disabled = busy || !Number.isInteger(patient.category_version) || !Number.isInteger(patient.revision);
    el('applyPatientCategory').disabled = selector.disabled || selector.value === committed;
    el('patientCourseMode').textContent = patient.manual_category ? 'manuell' : 'automatisch';
    const values = patient.live_vitals;
    el('patientLiveReadings').hidden = !values;
    if (values) {
      el('patientPulse').textContent = values.h ?? '–';
      el('patientOxygen').textContent = values.o ?? '–';
      el('patientRespiration').textContent = values.r ?? '–';
      el('patientGcs').textContent = values.g ?? '–';
      el('patientPressure').textContent = values.s != null && values.d != null ? values.s + '/' + values.d : '–';
    }
    const voice = patient.live_voice ?? storyAt(patient, patient.elapsed, values);
    const condition = voice?.condition ?? '';
    el('patientLiveCondition').textContent = condition;
    el('patientLiveCondition').hidden = !condition;
    const preset = window.TRAUMA_CASES.find(item => item.id === exercise.case)?.patients.find(item => item.id === patient.id);
    const statement = voice?.story ?? (currentModelCategory(patient) === 'black' ? 'Die Person gibt keine Antwort.' : patient.model.story ?? preset?.story ?? '');
    el('patientLiveStatement').textContent = statement;
    el('patientLiveStatement').hidden = !statement || statement === condition;
    el('patientFindings').hidden = !statement && !values && !patient.primary_survey;
  }

  el('patientTargetCategory').addEventListener('change', () => {
    message('', 'patientCourseFeedback');
    const patient = selectedPatient();
    if (patient) renderPatientCourse(patient);
  });

  el('patientCategoryForm').addEventListener('submit', event => {
    event.preventDefault();
    const patient = selectedPatient();
    if (!patient || busy || el('applyPatientCategory').disabled) return;
    const sessionId = exercise.id;
    const category = el('patientTargetCategory').value;
    const selection = { category, reason:el('patientCourseReason').value, revision: patient.revision, version: patient.category_version };
    void run(async () => {
      let next;
      try {
        next = await rpc({
          p_action: 'set_patient_category', p_session: sessionId, p_patient: patient.id, p_title: JSON.stringify(selection)
        });
      } catch (error) {
        if (error.code === '40001') renderExercise(await rpc({ p_action: 'status', p_session: sessionId }));
        throw error;
      }
      renderExercise(next);
      if (selectedPatient()?.id !== patient.id || exercise?.id !== sessionId) return;
      const editor = el('patientCourseEditor');
      const returnFocus = editor.contains(document.activeElement);
      editor.open = false;
      if (returnFocus && el('patientDetail').open) editor.querySelector('summary').focus({ preventScroll: true });
      message(category === 'automatic' ? 'Automatischer Fallverlauf wieder aktiv.'
        : categoryLabels[category] + ' für die Übung übernommen.', 'patientCourseFeedback');
    }, 'patientCourseFeedback');
  });

  let patientListPosition = null;
  function openPerson(id, fromList = false) {
    if (busy || !exercise?.patients.some(p => p.id === id)) return;
    const changed = el('choose').value !== id;
    el('choose').value = id;
    if (changed) el('choose').dispatchEvent(new Event('change'));
    setPatientDetailOpen(true);
    if (patientListPosition) patientListPosition.fromList = fromList;
  }

  function setPatientDetailOpen(open) {
    const detail = el('patientDetail');
    if (open && !detail.open) {
      patientListPosition = { exerciseId: exercise?.id, x: window.scrollX, y: window.scrollY };
      const patient = selectedPatient();
      if (patient) {
        el('patientTargetCategory').value = patient.manual_category ?? 'automatic';
        renderPatientCourse(patient);
      }
      for (const section of detail.querySelectorAll('details')) section.open = false;
      clearPatientFeedback();
      detail.showModal();
      detail.scrollTop = 0;
      el('patientDetailTitle').focus({ preventScroll: true });
    } else if (!open && detail.open) {
      detail.close();
    }
  }

  function focusPatientRow(patientId) {
    const row = el('patientOverview').querySelector('[data-patient="' + CSS.escape(patientId) + '"] button');
    (row ?? el('patientOverviewTitle')).focus({ preventScroll: true });
  }

  function clearPatientFeedback() {
    for (const id of ['patientFeedback', 'patientLinkFeedback', 'patientCourseFeedback']) el(id).textContent = '';
  }

  el('backToPatients').addEventListener('click', () => setPatientDetailOpen(false));
  el('patientDetail').addEventListener('close', () => {
    if (el('patientDetail').open) return;
    const position = patientListPosition;
    patientListPosition = null;
    if (position?.exerciseId !== exercise?.id || el('exerciseView').hidden) return;
    if (position.fromList) focusOpenPerson(el('choose').value);
    else focusPatientRow(el('choose').value);
    window.scrollTo(position.x, position.y);
  });

  function isExerciseAction(action) {
    return ['reset_all', 'close', 'start_arrival', 'clear_arrival'].includes(action);
  }

  function renderActions(patient) {
    for (const button of actions) {
      const action = button.dataset.action;
      button.disabled = busy || !exercise || (!patient && !isExerciseAction(action))
        || (action === 'pause' && patient?.status !== 'running')
        || (action === 'resume' && patient?.status !== 'paused')
        || (action === 'start_arrival' && Boolean(exercise.arrived_at))
        || (action === 'clear_arrival' && !exercise.arrived_at)
        || (action === 'mark_triage' && (patient?.first_triage_at != null));
    }
  }

  function readSession() {
    try {
      const saved = JSON.parse(localStorage.getItem(sessionKey));
      return saved && typeof saved.id === 'string' && typeof saved.access_token === 'string'
        && typeof saved.refresh_token === 'string' && Number.isFinite(saved.deadline)
        && Number.isFinite(saved.until) ? saved : null;
    } catch {
      return null;
    }
  }

  function saveSession(data, id, until) {
    if (!data?.access_token || !data.refresh_token || !(data.expires_in > 0)) {
      throw new Error('Die Anmeldung lieferte keine gültige Sitzung.');
    }
    const accountId = data.user?.id ?? (auth?.id === id ? auth.accountId : null);
    auth = { id, accountId, until, access_token: data.access_token, refresh_token: data.refresh_token,
      deadline: Date.now() + data.expires_in * 1000 };
    try {
      localStorage.setItem(sessionKey, JSON.stringify(auth));
      persistentSession = true;
    } catch {
      persistentSession = false;
    }
  }

  function trainerAccountId() {
    let id = auth?.accountId;
    if (!id && auth) {
      // Sessions created before account-scoped drafts still carry the Supabase user ID.
      try {
        const payload = auth.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        id = JSON.parse(atob(payload)).sub;
      } catch {}
    }
    return typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : null;
  }

  function currentSession() {
    if (persistentSession) {
      const saved = readSession();
      auth = saved?.id === auth?.id ? saved : null;
    }
    return auth;
  }

  function needsLogin() {
    return Object.assign(new Error('Die Ausbildersitzung ist abgelaufen. Bitte erneut anmelden.'), { status: 401 });
  }

  async function refreshSession() {
    const refresh = async () => {
      const current = currentSession();
      if (!current || Date.now() >= current.until) throw needsLogin();
      if (Date.now() + 30000 < current.deadline) return;
      let data;
      try {
        data = await api.refresh(current.refresh_token);
      } catch (error) {
        if ([400, 401, 403].includes(error.status)) throw needsLogin();
        throw error;
      }
      const latest = currentSession();
      if (!latest || latest.id !== current.id || Date.now() >= latest.until) throw needsLogin();
      if (latest.refresh_token === current.refresh_token) saveSession(data, current.id, current.until);
    };
    // Read the stored token inside the lock because another tab may have rotated it.
    if (navigator.locks) await navigator.locks.request(sessionKey, refresh);
    else await refresh();
  }

  async function rpc(params, call = api.trainer) {
    const current = currentSession();
    if (!current || Date.now() >= current.until) throw needsLogin();
    if (Date.now() + 30000 >= current.deadline) {
      if (!refreshing) {
        refreshing = refreshSession().finally(() => { refreshing = null; });
      }
      await refreshing;
    }
    const ready = currentSession();
    if (!ready || ready.id !== current.id || Date.now() >= ready.until) throw needsLogin();
    const result = await call(params, ready.access_token);
    if (currentSession()?.id !== ready.id) throw needsLogin();
    return result;
  }

  function signedOut(revoke = false) {
    if (el('confirmExerciseAction').open) el('confirmExerciseAction').close('cancel');
    closeArchiveReport();
    const saved = readSession();
    const current = saved && saved.id === auth?.id ? saved : auth;
    if (current && saved?.id === current.id) {
      try { localStorage.removeItem(sessionKey); } catch {}
    }
    auth = null;
    window.MoinTeam.clear();
    closeRun();
    draftDialog.close();
    el('draftList').replaceChildren();
    commandSheet.clearDrafts();
    if (el('shareExerciseDialog').open) el('shareExerciseDialog').close();
    persistentSession = false;
    actionVersion++;
    renderExercise(null);
    loadCarForm();
    el('exercise').replaceChildren();
    renderTemplateOptions([]);
    for (const id of ['activeExercises', 'inactiveExercises', 'exerciseTemplates']) el(id).replaceChildren();
    el('workspace').hidden = true;
    b3.clear();
    paintMode(selfRequested());
    el('trainerAccess').hidden = true;
    clearTrainerInvitation();
    showView('management');
    el('logout').hidden = true;
    el('login').hidden = false;
    el('requestTrainer').hidden = false;
    if (revoke && current) void api.signOut(current.access_token).catch(() => {});
  }

  function trainerAccessLost(error) {
    return error.status === 401 || (error.code === '42501'
      && error.message === 'Konto nicht für die Ausbilderansicht freigegeben');
  }

  function handleError(error, region) {
    let notice = error.message;
    if (trainerAccessLost(error)) {
      signedOut();
      region = 'message';
    } else if (exerciseUnavailable(error)) {
      if (hasStationDrafts()) notice += ' Lokale Stationsentwürfe sind nach der Reaktivierung wieder verfügbar.';
      el('exercise').selectedOptions[0]?.remove();
      el('exercise').value = '';
      renderExercise(null);
      region = 'message';
    }
    message(notice, region);
  }

  function exerciseUnavailable(error) {
    return error.code === '42501' && error.message === 'Übung nicht verfügbar oder abgelaufen';
  }

  function renderTemplateOptions(templates, keepSelection = false) {
    const select = el('exerciseTemplate');
    const selected = keepSelection ? select.value : '';
    options(select, templates, 'Vorlage auswählen');
    if (templates.some((template) => template.id === selected)) select.value = selected;
    else el('templateRunTitle').value = '';
    el('templateSettings').hidden = !templates.length;
    const update = el('templateToUpdate');
    const previousUpdate = keepSelection ? update.value : '';
    options(update, templates, 'Vorlage auswählen');
    if (templates.some((template) => template.id === previousUpdate)) update.value = previousUpdate;
    el('updateTemplateForm').hidden = !templates.length;
  }

  function renderCategoryCounts(categories, counts) {
    categories.replaceChildren();
    for (const [key, label] of Object.entries(categoryLabels)) {
      const total = counts[key] ?? 0;
      if (total === 0) continue;
      const category = document.createElement('li');
      category.className = 'triage ' + key;
      const value = document.createElement('strong');
      value.textContent = total;
      category.append(label + ' ', value);
      categories.append(category);
    }
    categories.hidden = !categories.childElementCount;
  }

  function managementCard(item, kind) {
    const card = document.createElement('li');
    card.className = 'management-card';
    card.dataset.exercise = item.id;
    const title = document.createElement('h4');
    title.id = 'management-' + kind + '-' + item.id;
    title.textContent = item.title;
    card.append(title);

    if (kind !== 'template') {
      const subtitle = document.createElement('p');
      subtitle.className = 'muted small';
      const timestamp = document.createElement('time');
      timestamp.dateTime = item.inactive_at ?? item.expires_at;
      timestamp.textContent = new Date(timestamp.dateTime).toLocaleString('de-DE');
      const prefix = kind === 'active' ? 'QR-Zugang bis ' : item.inactive_at ? 'Deaktiviert am ' : 'Abgelaufen am ';
      subtitle.append(prefix, timestamp);
      card.append(subtitle);
    }

    const counts = document.createElement('dl');
    counts.className = 'management-counts';
    counts.setAttribute('aria-label', 'Besetzung');
    for (const [key, label] of Object.entries(managementCounts)) {
      const cell = document.createElement('div');
      const caption = document.createElement('dt');
      caption.textContent = label;
      const value = document.createElement('dd');
      value.textContent = item.counts[key] ?? 0;
      cell.append(caption, value);
      counts.append(cell);
    }

    const categories = document.createElement('ul');
    categories.className = 'management-categories';
    categories.setAttribute('aria-label', 'Sichtungskategorien');
    renderCategoryCounts(categories, item.categories);

    const controls = document.createElement('div');
    controls.className = 'management-actions';
    const entries = kind === 'active' ? [['open', 'Live öffnen'], ['configure', 'Konfigurieren'], ['share', 'Freigabe'], ['deactivate', 'Übung deaktivieren']]
      : kind === 'inactive' ? [['report', 'Bericht ansehen'], ['reactivate', 'Reaktivieren'], ['share', 'Freigabe'], ['delete', 'Übung löschen']]
        : [['template', 'Durchlauf starten']];
    for (const [action, label] of entries) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.managementAction = action;
      if (['deactivate', 'delete'].includes(action)) button.classList.add('action-danger');
      if (['reactivate', 'share', 'configure'].includes(action)) button.classList.add('action-secondary');
      button.setAttribute('aria-describedby', title.id);
      button.textContent = label;
      button.addEventListener('click', () => manageExercise(item, action, button));
      controls.append(button);
    }
    card.append(counts, categories, controls);
    return card;
  }

  let runSession = null;
  let runRequest = 0;
  function closeRun() {
    runSession = null;
    runRequest++;
    const dialog = el('runDialog');
    if (dialog.open) dialog.close();
    el('runContent').replaceChildren();
    el('selectRun').replaceChildren();
    el('runStatus').textContent = '';
  }
  async function loadRun(number = null, exportKind = null) {
    if (!runSession) return;
    const generation = ++runRequest;
    const select = el('selectRun');
    select.disabled = true;
    el('runContent').replaceChildren();
    el('refreshRun').disabled = true;
    const before = commandSheet.pendingAll().filter(d => d.id === runSession);
    el('runStatus').textContent = exportKind ? 'Bericht wird vor dem Export aktualisiert …' : 'Bericht wird geladen …';
    try {
      const data = await rpc({p_session:runSession,p_run:number},api.report);
      if (generation !== runRequest) return;
      select.replaceChildren(new Option('Durchlauf ' + data.current + (data.report.active && data.current === data.run_no ? ' · läuft' : ' · zuletzt'), data.current),
        ...data.runs.map(r => new Option('Durchlauf ' + r.number + ' · ' + archiveTimestamp(r.ended_at) +
          (r.reason === 'midnight' ? ' · Tageswechsel' : ''),r.number)));
      select.value = String(data.run_no);
      // Pending writes may finish while the snapshot is being read.
      const remote = await otherTabPending(runSession,data.run_no);
      if (generation !== runRequest) return;
      const pending = remote || before.some(d => d.run === data.run_no) || commandSheet.pending(runSession, data.run_no);
      el('runStatus').textContent = pending ?
        (remote ? 'In einem anderen Tab sind Eingaben offen. Der Bericht ist vorläufig.' :
          'Der Bericht enthält nur gespeicherte Angaben. Im Bogen sind noch Eingaben offen.') :
        'Gespeicherter Stand · ' + new Date().toLocaleTimeString('de-DE') + ' Uhr';
      const report = window.renderRunReport(el('runContent'),data,{
        onGoal: data.report.active && runSession === exercise?.id && data.run_no === exercise?.run_no &&
          data.current === data.run_no && !el('exerciseView').hidden ? suggestion => {
            if (generation !== runRequest || exercise?.id !== runSession || exercise?.run_no !== data.run_no) {
              el('runStatus').textContent = 'Der Durchlauf hat gewechselt. Bitte den Bericht aktualisieren.';
              return;
            }
            closeRun();
            commandSheet.openGoal(exercise.id,data.run_no,suggestion);
          } : null,
        pending, onExport: kind => void loadRun(data.run_no,kind)
      });
      if (exportKind) report.export(exportKind);
    } catch (error) {
      if (generation === runRequest) el('runStatus').textContent = 'Bericht konnte nicht geladen werden. ' + error.message;
    } finally {
      if (generation === runRequest) select.disabled = el('refreshRun').disabled = false;
    }
  }
  function showRuns(id) {
    if (!id) return;
    runSession = id;
    el('runDialog').showModal();
    void loadRun();
  }
  el('showRun').addEventListener('click', () => showRuns(exercise?.id));
  el('archiveRuns').addEventListener('click', () => showRuns(archiveReportView?.report.id));
  el('selectRun').addEventListener('change', e => void loadRun(Number(e.target.value)));
  el('refreshRun').addEventListener('click', () => void loadRun(Number(el('selectRun').value) || null));
  el('closeRun').addEventListener('click',closeRun);
  el('runDialog').addEventListener('close', () => { if (!el('runDialog').open) closeRun(); });

  function archiveTimestamp(value) {
    const time = Date.parse(value);
    return Number.isFinite(time) ? archiveDate.format(time) : '';
  }

  function archiveDecisionHistory(patient) {
    const decisions = patient.triage_decisions ?? [];
    const details = document.createElement('details');
    details.className = 'decision-history';
    const summary = document.createElement('summary');
    summary.textContent = 'Sichtungsentscheidungen (' + decisions.length + ')';
    details.append(summary, decisionTable(decisions,patient.triage_mode === 'exam'));
    return details;
  }

  function archivePatientCard(patient, badge, fields) {
    const card = document.createElement('li');
    card.className = 'archive-patient-card';
    const header = document.createElement('div');
    header.className = 'archive-patient-heading';
    const title = document.createElement('h3');
    title.textContent = patient.name;
    appendPatientIdentity(title, patient.identity);
    const category = badge.cloneNode(true);
    if (!category.classList.contains('triage')) category.textContent = 'Keine Sichtungskategorie';
    header.append(title, category);

    const details = document.createElement('dl');
    for (const [label, value] of fields) {
      const field = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = label;
      const description = document.createElement('dd');
      description.textContent = value;
      field.append(term, description);
      details.append(field);
    }
    card.append(header, details);
    if (patient.triage_decisions?.length) card.append(archiveDecisionHistory(patient));
    return card;
  }

  function renderArchiveReport(report) {
    el('archiveReportTitle').textContent = report?.title ?? 'Übungsbericht';
    el('archiveReportState').textContent = report ? (report.active ? 'Aktiv' : 'Inaktiv') : '';
    for (const [id, key] of [['archiveReportCreated', 'created_at'], ['archiveReportEnded', 'ended_at'],
      ['archiveReportArrival', 'arrived_at']]) {
      const field = el(id);
      const stamp = report?.[key];
      const display = archiveTimestamp(stamp);
      field.textContent = '–';
      if (display) {
        const time = document.createElement('time');
        time.dateTime = stamp;
        time.textContent = display;
        field.replaceChildren(time);
      }
    }
    const rows = [];
    const cards = [];
    for (const patient of report?.patients ?? []) {
      const row = document.createElement('tr');
      const name = document.createElement('th');
      name.scope = 'row';
      name.textContent = patient.name;
      appendPatientIdentity(name, patient.identity);
      const category = document.createElement('td');
      const label = categoryLabels[patient.category];
      const badge = document.createElement('span');
      badge.className = label ? 'triage ' + patient.category : 'muted';
      badge.textContent = label ?? '–';
      category.append(badge);
      row.append(name, category);
      const fields = [
        ['Verlaufsstatus', api.labels[patient.status] ?? '–'],
        ['Patientenuhr', Number.isFinite(patient.elapsed) ? api.clock(patient.elapsed) : '–'],
        ['Erstkontakt', eventTime(patient, 'first_contact')],
        ['Erste Sichtung', eventTime(patient, 'first_triage')],
        ['Sichtung erfasst durch', firstTriageSource(patient)],
        ['Dokumentierte Maßnahmen', actionTimes(patient) || '–']
      ];
      for (const [, text] of fields) {
        const cell = document.createElement('td');
        cell.textContent = text;
        row.append(cell);
      }
      rows.push(row);
      if (patient.triage_decisions?.length) {
        const detailRow = document.createElement('tr');
        const detailCell = detailRow.insertCell();
        detailCell.colSpan = row.cells.length;
        detailCell.append(archiveDecisionHistory(patient));
        rows.push(detailRow);
      }
      cards.push(archivePatientCard(patient, badge, fields));
    }
    el('archiveReportPatients').replaceChildren(...rows);
    el('archiveReportCards').replaceChildren(...cards);
    el('archiveReportEmpty').hidden = Boolean(rows.length);
    el('archiveReportTable').hidden = !rows.length;
    el('archiveReportCards').hidden = !cards.length;
    el('archiveReportContent').hidden = !report;
    el('exportArchiveCsv').hidden = !report;
  }

  function archiveReportStatus(text = '') {
    const status = el('archiveReportStatus');
    status.textContent = text;
    status.hidden = !text;
  }

  function openArchiveReport(report, { shared = false, refresh = null, returnFocus = null } = {}) {
    archiveReportView = { report, refresh, returnFocus };
    el('archiveRuns').hidden = shared;
    commandSheet.setReport(shared ? null : report.id);
    el('archiveReportAccess').textContent = shared ? 'Freigegebene Übung · Lesezugriff' : 'Archivbericht · Lesezugriff';
    el('refreshArchiveReport').hidden = !refresh;
    el('refreshArchiveReport').disabled = false;
    archiveReportStatus();
    renderArchiveReport(report);
    const dialog = el('archiveReportDialog');
    if (!dialog.open) dialog.showModal();
  }

  function clearArchiveReport() {
    const returnFocus = archiveReportView?.returnFocus;
    archiveReportView = null;
    commandSheet.setReport(null);
    archiveReportStatus();
    renderArchiveReport(null);
    returnFocus?.focus();
  }

  function closeArchiveReport() {
    if (!archiveReportView) return;
    el('archiveReportDialog').close();
    clearArchiveReport();
  }

  el('closeArchiveReport').addEventListener('click', closeArchiveReport);
  el('archiveReportDialog').addEventListener('close', () => {
    if (archiveReportView && !el('archiveReportDialog').open) clearArchiveReport();
  });
  el('refreshArchiveReport').addEventListener('click', async (event) => {
    const view = archiveReportView;
    if (!view?.refresh) return;
    const button = event.currentTarget;
    button.disabled = true;
    archiveReportStatus('Bericht wird aktualisiert …');
    try {
      const report = await view.refresh();
      if (archiveReportView !== view || !el('archiveReportDialog').open) return;
      renderArchiveReport(report);
      view.report = report;
      archiveReportStatus();
    } catch {
      if (archiveReportView !== view || !el('archiveReportDialog').open) return;
      view.report = null;
      renderArchiveReport(null);
      archiveReportStatus('Die Freigabe ist nicht verfügbar oder konnte nicht geladen werden.');
    } finally {
      if (archiveReportView === view) button.disabled = false;
    }
  });

  function csvCell(value) {
    let text = String(value ?? '');
    if (/^(?:[\u0000-\u001f]|[\s\u200b]*[=+\-@＝＋－＠])/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }

  el('exportArchiveCsv').addEventListener('click', () => {
    const report = archiveReportView?.report;
    if (!report) return;
    const headings = ['Übung', 'Übungsstatus', 'Angelegt', 'Beendet', 'Eintreffen', 'Patient', 'Sichtungskategorie',
      'Verlaufsstatus', 'Patientenuhr (s)', 'Erste Sichtung nach Eintreffen (s)', 'Erstkontakt', 'Erste Sichtung', 'Sichtung erfasst durch', 'Erstversorgung', 'Erstkontakt nach Eintreffen (s)', 'Erstversorgung nach Eintreffen (s)',
      'Betreuung übernommen', 'Betreuung nach Eintreffen (s)', report.triage_mode === 'exam' ? 'Gespräch beendet' : 'SK Schwarz im Übungsmodell festgestellt',
      report.triage_mode === 'exam' ? 'Gesprächsende nach Eintreffen (s)' : 'Feststellung nach Eintreffen (s)',
      ...(report.triage_mode === 'exam' ? [] : ['Gespräch beendet', 'Gesprächsende nach Eintreffen (s)']), 'Sichtungsentscheidungen'];
    const exerciseInfo = [report.title, report.active ? 'Aktiv' : 'Inaktiv', archiveTimestamp(report.created_at),
      archiveTimestamp(report.ended_at), archiveTimestamp(report.arrived_at)];
    const rows = report.patients.map((patient) => [...exerciseInfo, patient.name, categoryLabels[patient.category],
      api.labels[patient.status], patient.elapsed, patient.first_triage_seconds, archiveTimestamp(patient.first_contact_at),
      archiveTimestamp(patient.first_triage_at), firstTriageSource(patient), archiveTimestamp(patient.first_care_at),
      patient.first_contact_seconds, patient.first_care_seconds, archiveTimestamp(patient.first_support_at),
      patient.first_support_seconds, archiveTimestamp(patient.first_finding_at), patient.first_finding_seconds,
      ...(report.triage_mode === 'exam' ? [] : [archiveTimestamp(patient.first_conversation_at), patient.first_conversation_seconds]),
      (patient.triage_decisions ?? []).map((entry) => [
        archiveTimestamp(entry.at), 'Patientenuhr ' + api.clock(entry.elapsed),
        'Gewählt ' + categoryLabels[entry.selection], 'Soll bei Auswahl ' + categoryLabels[entry.target],
        ...(report.triage_mode === 'exam' ? [entry.action_at ? examAction(entry) + ' · ' + archiveTimestamp(entry.action_at) : 'Nicht bestätigt'] : [])
      ].join(' · ')).join('\n')]);
    if (!rows.length) rows.push([...exerciseInfo, ...Array(headings.length - exerciseInfo.length).fill('')]);
    const csv = [headings, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
    const filename = report.title.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-/, '').slice(0, 75).replace(/-$/, '') || 'uebung';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'moinsim-bericht-' + filename + '.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });

  async function refreshManagement() {
    const status = el('managementStatus');
    const groups = el('managementGroups');
    status.textContent = 'Übersicht wird geladen …';
    status.hidden = false;
    groups.setAttribute('aria-busy', 'true');
    try {
      const { active, inactive, templates } = await rpc({ p_action: 'list_overview' });
      for (const [id, kind, items] of [['activeExercises', 'active', active], ['inactiveExercises', 'inactive', inactive],
        ['exerciseTemplates', 'template', templates]]) {
        el(id).replaceChildren(...items.map((item) => managementCard(item, kind)));
        el(id + 'Empty').hidden = Boolean(items.length);
      }
      const select = el('exercise');
      options(select, active, 'Übung auswählen');
      select.value = exercise && active.some((item) => item.id === exercise.id) ? exercise.id : '';
      if (exercise && !select.value) {
        if (hasStationDrafts()) message('Die Übung ist nicht mehr aktiv. Lokale Stationsentwürfe sind nach der Reaktivierung wieder verfügbar.');
        renderExercise(null);
      }
      renderTemplateOptions(templates, true);
      status.hidden = true;
      groups.hidden = false;
    } catch (error) {
      status.textContent = 'Übersicht konnte nicht geladen werden.';
      throw error;
    } finally {
      groups.removeAttribute('aria-busy');
    }
  }

  async function changeExerciseLifecycle(action, id) {
    try {
      return await rpc({ p_action: action, p_session: id });
    } catch (error) {
      if (!exerciseUnavailable(error) && error.code !== '22023') throw error;
      await refreshManagement();
      message(error.message, 'managementFeedback');
      return null;
    }
  }

  el('confirmExerciseAction').addEventListener('cancel', (event) => {
    event.preventDefault();
    event.currentTarget.close('cancel');
  });

  async function confirmExerciseAction(action, item, patient) {
    if (['reset_all','close','delete'].includes(action)) {
      const session = auth?.id;
      if (await otherTabPending(item.id, action === 'delete' ? null : item.run_no)) {
        alert('In einem anderen Tab sind Beobachtungen zu dieser Übung offen. Bitte dort zuerst speichern oder verwerfen.');
        return false;
      }
      if (!session || session !== auth?.id) return false;
    }
    if (['reset_all','close','delete'].includes(action) &&
        commandSheet.pendingAll().some(d => d.id === item.id && (action === 'delete' || !d.missed))) {
      showDrafts();
      return false;
    }
    const owner = auth?.id;
    let warnings = [];
    if (action === 'close' || action === 'reset_all') {
      try {
        const data = await rpc({p_session:item.id, p_run:null}, api.report);
        if (item.run_no && item.run_no !== data.current) {
          alert('Der Durchlauf hat gewechselt. Bitte die Ansicht aktualisieren.');
          return false;
        }
        warnings = reviewWarnings(data.report, true);
      } catch {
        warnings = ['Der aktuelle Stand konnte nicht geprüft werden. Kontrolliere vor dem Beenden die offenen Maßnahmen und die Freigabe.'];
      }
      if (!owner || auth?.id !== owner) return false;
    }
    const title = 'Übung „' + item.title + '“';
    const prompt = {
      close: [title + ' deaktivieren?', 'QR-Zugänge werden gesperrt und Teamrollen beendet. Du kannst die Übung später reaktivieren.', 'Übung deaktivieren'],
      delete: [title + ' endgültig löschen?', 'Alle Durchläufe, Patienten, Beobachtungsbögen, Zeitverläufe und Berichte dieser Übung werden dauerhaft gelöscht.', 'Endgültig löschen'],
      reset_all: ['Neuen Durchlauf für ' + title + ' starten?', 'Der bisherige Bericht mit Patienten und Bogen bleibt in der Auswertung. Zeiten, Patientenverläufe und Bogen starten leer. Teamrollen enden. Besetzung und QR-Codes bleiben erhalten.', 'Neuen Durchlauf starten'],
      clear_arrival: ['Eintreffzeit für ' + title + ' zurücksetzen?', 'Nur die Referenzzeit wird entfernt. Patientenverläufe und dokumentierte Zeitpunkte bleiben erhalten.', 'Zeitmessung zurücksetzen'],
      reset: [patient && patientOptionLabel(patient) + ' zurücksetzen?', 'In der ' + title + ' werden Verlauf und Zeitpunkte dieser Person zurückgesetzt. Alle übrigen Patienten behalten ihren Stand.', 'Patient zurücksetzen']
    }[action];
    if (!prompt) throw new Error('Unbekannte Steuerungsaktion.');
    const dialog = el('confirmExerciseAction');
    if (dialog.open) return Promise.resolve(false);
    const sessionId = auth?.id;
    const [question, effect, label] = prompt;
    const notes = el('runWarnings');
    notes.hidden = !warnings.length;
    notes.replaceChildren(...warnings.map(value => {
      const line = document.createElement('p');
      line.textContent = value;
      return line;
    }));
    el('confirmActionTitle').textContent = question;
    el('confirmActionEffect').textContent = effect;
    el('applyExerciseAction').textContent = label;
    dialog.returnValue = 'cancel';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm' && auth?.id === sessionId), { once: true });
      dialog.showModal();
      el('cancelExerciseAction').focus();
    });
  }

  async function manageExercise(item, action, button) {
    if (busy) return;
    if (action === 'report') {
      void run(async () => {
        try {
          const report = await rpc({ p_action: 'archive_report', p_session: item.id });
          openArchiveReport(report, { returnFocus: button });
        } catch (error) {
          if (!exerciseUnavailable(error) && error.code !== '22023') throw error;
          await refreshManagement();
          message(error.message, 'managementFeedback');
        }
      }, 'managementFeedback');
      return;
    }
    if (action === 'share') {
      showExerciseShare(item);
      return;
    }
    if (action === 'template') {
      void run(async () => {
        if (!await confirmCarChanges()) return;
        openCreatedExercise(await rpc({ p_action: 'start_template', p_session: item.id, p_title: item.title }));
      }, 'managementFeedback');
      return;
    }
    if (action === 'deactivate') {
      requestDeactivation(item);
      return;
    }
    if (action === 'delete' && !await confirmExerciseAction('delete', item)) return;
    void run(async () => {
      if (action === 'delete') {
        if (!await changeExerciseLifecycle('delete_exercise', item.id)) return;
        await refreshManagement();
        message('Übung endgültig gelöscht.', 'managementFeedback');
      } else if (item.id === exercise?.id || await confirmCarChanges()) {
        if (action === 'open' || action === 'configure') {
          await switchExercise(item.id, action === 'configure' ? 'configuration' : 'exercise');
          if (!el('liveArea').hidden) window.scrollTo(0,0);
        }
        else {
          const next = await changeExerciseLifecycle('reactivate', item.id);
          if (!next) return;
          selectExercise(next);
          showView('exercise');
          message('Übung reaktiviert. Die vorhandenen QR-Zugänge sind wieder gültig.', 'exerciseFeedback');
        }
      }
    }, 'managementFeedback');
  }

  async function requestDeactivation(item) {
    if (!await confirmExerciseAction('close', item)) return;
    void run(async () => {
      if (exercise?.id === item.id && !await confirmCarChanges()) return;
      const closed = await changeExerciseLifecycle('close', item.id);
      showView('management');
      if (!closed) return;
      const select = el('exercise');
      Array.from(select.options).find((option) => option.value === item.id)?.remove();
      if (exercise?.id === item.id) selectExercise(null);
      await refreshManagement();
      message('Übung deaktiviert. Die QR-Zugänge sind geschlossen.', 'managementFeedback');
    }, el('managementView').hidden ? 'exerciseFeedback' : 'managementFeedback');
  }

  el('showManagement').addEventListener('click', () => {
    showView('management');
    void run(refreshManagement, 'managementFeedback');
  });
  el('refreshManagement').addEventListener('click', () => void run(refreshManagement, 'managementFeedback'));

  function shareRequest(work) {
    void run(async () => {
      try {
        await work();
      } catch (error) {
        el('shareStatus').textContent = error.message;
        if (trainerAccessLost(error)) throw error;
      }
    });
  }

  function clearExerciseShareLink() {
    currentShareEmail = '';
    el('exerciseShareLink').value = '';
    el('shareViaWhatsApp').removeAttribute('href');
    el('shareLinkActions').hidden = true;
  }

  async function refreshExerciseShares(item) {
    const shares = await rpc({ p_action: 'share_list', p_session: item.id });
    if (sharingExercise !== item || !el('shareExerciseDialog').open) return;
    el('noExerciseShares').hidden = Boolean(shares.length);
    el('exerciseShares').replaceChildren(...shares.map(({ email }) => {
      const row = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = email;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Freigabe widerrufen';
      button.className = 'action-danger';
      button.setAttribute('aria-label', 'Freigabe für ' + email + ' widerrufen');
      button.addEventListener('click', () => {
        if (busy || !confirm('Freigabe für ' + email + ' widerrufen?')) return;
        shareRequest(async () => {
          await rpc({ p_action: 'share_revoke', p_session: item.id, p_title: email });
          if (currentShareEmail === email) clearExerciseShareLink();
          await refreshExerciseShares(item);
          el('shareStatus').textContent = 'Freigabe widerrufen.';
        });
      });
      row.append(label, button);
      return row;
    }));
  }

  function showExerciseShare(item) {
    if (!item || busy) return;
    sharingExercise = item;
    clearExerciseShareLink();
    el('shareExerciseForm').reset();
    el('exerciseShares').replaceChildren();
    el('noExerciseShares').hidden = true;
    el('shareExerciseTitle').textContent = 'Für Ausbilder freigeben · ' + item.title;
    el('shareStatus').textContent = 'Freigaben werden geladen …';
    el('shareExerciseDialog').showModal();
    shareRequest(async () => {
      await refreshExerciseShares(item);
      el('shareStatus').textContent = '';
    });
  }

  el('shareCurrentExercise').addEventListener('click', () => showExerciseShare(exercise));
  el('shareConfiguredExercise').addEventListener('click', () => showExerciseShare(exercise));
  el('closeShareExercise').addEventListener('click', () => el('shareExerciseDialog').close());
  el('shareExerciseDialog').addEventListener('close', () => {
    sharingExercise = null;
    clearExerciseShareLink();
    el('exerciseShares').replaceChildren();
  });
  el('shareExerciseForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const item = sharingExercise;
    if (!item || busy) return;
    const email = el('shareEmail').value.trim();
    shareRequest(async () => {
      const share = await rpc({ p_action: 'share_create', p_session: item.id, p_title: email });
      if (sharingExercise !== item || !el('shareExerciseDialog').open) return;
      const url = new URL(trainerUrl);
      url.hash = new URLSearchParams({ share: share.token });
      currentShareEmail = share.email;
      el('exerciseShareLink').value = url.href;
      const whatsapp = new URL('https://wa.me/');
      whatsapp.searchParams.set('text', 'MoinSim – Freigegebene Übung\n' + url.href);
      el('shareViaWhatsApp').href = whatsapp.href;
      el('nativeExerciseShare').hidden = typeof navigator.share !== 'function';
      el('shareLinkActions').hidden = false;
      el('shareExerciseForm').reset();
      el('shareStatus').textContent = 'Link für ' + share.email + ' erstellt.';
      await refreshExerciseShares(item);
    });
  });
  el('nativeExerciseShare').addEventListener('click', async () => {
    const url = el('exerciseShareLink').value;
    if (!url || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({ title: 'MoinSim', text: 'Freigegebene Übung', url });
    } catch (error) {
      if (error.name !== 'AbortError') el('shareStatus').textContent = 'Teile den Link über WhatsApp oder kopiere ihn.';
    }
  });
  el('copyExerciseShare').addEventListener('click', async () => {
    const field = el('exerciseShareLink');
    try {
      await navigator.clipboard.writeText(field.value);
      el('shareStatus').textContent = 'Freigabelink kopiert.';
    } catch {
      field.focus();
      field.select();
      el('shareStatus').textContent = 'Der Link ist markiert und kann kopiert werden.';
    }
  });

  function requestedShareToken() {
    return new URLSearchParams(location.hash.slice(1)).get('share');
  }

  async function openSharedExercise(token) {
    const loadReport = () => rpc({ p_action: 'shared_report', p_title: token });
    try {
      if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('Ungültiger Freigabelink.');
      const report = await loadReport();
      if (auth) openArchiveReport(report, { shared: true, refresh: loadReport });
    } catch (error) {
      if (trainerAccessLost(error)) throw error;
      message(error.message);
    }
  }

  const showSharedLogin = () => message('Melde dich mit dem Ausbilderkonto an, für das die Übung freigegeben wurde.');
  if (requestedShareToken()) showSharedLogin();
  window.addEventListener('hashchange', () => {
    const token = requestedShareToken();
    if (!token) return;
    if (auth) {
      paintMode(false);
      void run(() => openSharedExercise(token));
    }
    else showSharedLogin();
  });

  async function openWorkspace(list) {
    options(el('exercise'), list, 'Übung auswählen');
    el('login').hidden = true;
    el('requestTrainer').hidden = true;
    el('logout').hidden = false;
    el('workspace').hidden = false;
    message('');
    renderExercise(null);
    showView('management');
    paintMode(selfRequested());
    void refreshTrainerAccess().catch(() => {});
    const shareToken = requestedShareToken();
    if (selfRequested()) {
      b3.open();
      return;
    }
    if (shareToken) await openSharedExercise(shareToken);
    await refreshManagement();
  }

  async function run(work, region) {
    if (busy) return;
    if (region) message('', region);
    busy = true;
    actionVersion++;
    const controls = document.querySelectorAll('form:not(#b3editor, #b3course) button, #logout, #exercise, #editExerciseTitle, #createCustom, #attachBus, #editCar, #editTruck, #editObject, #triageMode, #showManagement, #refreshManagement, [data-management-action]');
    for (const control of controls) control.disabled = true;
    renderPatient();
    try {
      await work();
    } catch (error) {
      if (el('workspace').hidden && el('activateTrainer').hidden) {
        el('login').hidden = false;
        el('requestTrainer').hidden = false;
      }
      handleError(error, region);
    } finally {
      busy = false;
      for (const control of controls) control.disabled = false;
      updateCarActions();
      renderPatient();
    }
  }

  function setExerciseTitleEditing(editing) {
    el('renameExerciseForm').hidden = !editing;
    el('editExerciseTitle').hidden = !exercise || editing;
    const field = el('renameExerciseTitle');
    field.setCustomValidity('');
    field.value = editing ? exercise.title : '';
    if (editing) {
      field.focus();
      field.select();
    }
  }

  function cancelExerciseTitleEditing() {
    if (busy) return;
    setExerciseTitleEditing(false);
    el('editExerciseTitle').focus();
  }

  el('editExerciseTitle').addEventListener('click', () => {
    if (exercise && !busy) setExerciseTitleEditing(true);
  });
  el('cancelExerciseTitle').addEventListener('click', cancelExerciseTitleEditing);
  el('renameExerciseTitle').addEventListener('input', (event) => event.target.setCustomValidity(''));
  el('renameExerciseForm').addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    cancelExerciseTitleEditing();
  });
  el('renameExerciseForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!exercise || busy) return;
    const field = el('renameExerciseTitle');
    const title = field.value.trim();
    if (!title) {
      field.setCustomValidity('Gib einen Namen für die Übung ein.');
      field.reportValidity();
      return;
    }
    const session = exercise.id;
    await run(async () => {
      const next = await rpc({ p_action: 'rename_exercise', p_session: session, p_title: title });
      renderExercise(next);
      setExerciseTitleEditing(false);
      message('Übung umbenannt.', 'exerciseNameFeedback');
    }, 'exerciseNameFeedback');
    if (exercise?.id === session && el('renameExerciseForm').hidden) el('editExerciseTitle').focus();
  });

  el('triageSettingsForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!exercise) return;
    const mode = el('triageMode').value;
    void run(async () => {
      const next = await rpc({ p_action: 'set_triage_mode', p_session: exercise.id, p_title: mode });
      renderExercise(next);
      el('triageMode').value = next.triage_mode ?? 'automatic';
      message(trainingModes[next.triage_mode][0] + ' gespeichert.', 'triageSettingsFeedback');
    }, 'triageSettingsFeedback');
  });

  function clearTrainerInvitation() {
    el('sendTrainerInvite').hidden = true;
    el('sendTrainerInvite').removeAttribute('href');
    el('trainerInviteLinkLabel').hidden = true;
    el('trainerInviteLink').value = '';
  }

  function renderTrainerAccessRequests(requests) {
    const list = el('trainerAccessList');
    el('trainerAccessCount').textContent = requests.length ? '(' + requests.length + ')' : '';
    list.replaceChildren(...requests.map((request) => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = request.email;
      const actions = document.createElement('div');
      actions.className = 'trainer-access-actions';
      const approve = document.createElement('button');
      const dismiss = document.createElement('button');
      approve.type = dismiss.type = 'button';
      approve.textContent = Date.parse(request.expires_at) > Date.now() ? 'Neuen Einladungslink erstellen' : 'Freigeben';
      dismiss.textContent = 'Entfernen';
      dismiss.className = 'action-secondary';
      approve.addEventListener('click', () => void run(async () => {
        clearTrainerInvitation();
        const asHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
        const code = asHex(crypto.getRandomValues(new Uint8Array(32)));
        const hash = asHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))));
        await rpc({ p_action: 'approve', p_email: request.email, p_hash: hash }, api.manageTrainerAccess);
        const invite = new URL(trainerUrl);
        invite.hash = new URLSearchParams({ einladung: code }).toString();
        const mail = new URL('https://mail.google.com/mail/');
        mail.search = new URLSearchParams({ authuser: accessOwnerEmail, view: 'cm', fs: '1', to: request.email,
          su: 'Dein Ausbilderkonto für MoinSim',
          body: 'Hallo,\n\ndein Ausbilderzugang für MoinSim ist freigegeben. Mit diesem Link kannst du dein Passwort setzen und dich anmelden:\n\n'
            + invite.href + '\n\nDer Link ist einmalig verwendbar und 72 Stunden gültig.\n\nViele Grüße\nPhilipp' }).toString();
        el('sendTrainerInvite').href = mail.href;
        el('sendTrainerInvite').hidden = false;
        el('trainerInviteLink').value = invite.href;
        el('trainerInviteLinkLabel').hidden = false;
        approve.textContent = 'Neuen Einladungslink erstellen';
        message('Einladung für ' + request.email + ' erstellt. Öffne sie in Gmail und sende sie ab.', 'trainerAccessFeedback');
      }, 'trainerAccessFeedback'));
      dismiss.addEventListener('click', () => void run(async () => {
        await rpc({ p_action: 'dismiss', p_email: request.email }, api.manageTrainerAccess);
        clearTrainerInvitation();
        await refreshTrainerAccess();
      }, 'trainerAccessFeedback'));
      actions.append(approve, dismiss);
      row.append(title, actions);
      return row;
    }));
  }

  async function refreshTrainerAccess() {
    const requests = await rpc({ p_action: 'list' }, api.manageTrainerAccess);
    el('trainerAccess').hidden = false;
    renderTrainerAccessRequests(requests);
    message(requests.length ? '' : 'Keine offenen Kontoanfragen.', 'trainerAccessFeedback');
  }

  el('reloadTrainerAccess').addEventListener('click', () => void run(refreshTrainerAccess, 'trainerAccessFeedback'));

  el('requestTrainerForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const email = el('requestTrainerEmail').value.trim();
    void run(async () => {
      await api.requestTrainerAccess(email);
      el('notifyTrainerOwner').href = 'mailto:' + accessOwnerEmail + '?subject=' + encodeURIComponent('MoinSim · Ausbilderkonto')
        + '&body=' + encodeURIComponent('Hallo Philipp,\n\nich habe ein Ausbilderkonto für ' + email + ' beantragt.');
      el('notifyTrainerOwner').hidden = false;
      message('Die Anfrage wurde entgegengenommen. Nach der Freigabe erhältst du einen Einladungslink.', 'requestTrainerFeedback');
    }, 'requestTrainerFeedback');
  });

  async function signInTrainer(email, password) {
    const data = await api.signIn(email, password);
    el('password').value = '';
    const list = await api.trainer({ p_action: 'list' }, data.access_token);
    saveSession(data, crypto.randomUUID(), Date.now() + sessionLifetime);
    await openWorkspace(list);
  }

  el('login').addEventListener('submit', (event) => {
    event.preventDefault();
    void run(() => signInTrainer(el('email').value.trim(), el('password').value));
  });

  el('activateTrainerForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const password = el('enrollmentPassword').value;
    if (password !== el('enrollmentConfirm').value) {
      message('Die beiden Passwörter stimmen nicht überein.', 'enrollmentFeedback');
      return;
    }
    void run(async () => {
      const { email } = await api.activateTrainer(enrollmentCode, password);
      el('activateTrainerForm').reset();
      el('activateTrainer').hidden = true;
      el('email').value = email;
      message('Das Passwort ist gespeichert. Du kannst dich jetzt anmelden.');
      await signInTrainer(email, password);
    }, 'enrollmentFeedback');
  });

  const draftDialog = el('draftDialog');
  let logoutReview = false;
  // Shared Web Locks act as transient, tab-scoped flags. No form contents
  // are sent to other tabs. Closing a tab automatically releases its flags.
  const draftFlags = new Map();
  const tabId = crypto.randomUUID();
  function flagName(id, run) {
    return 'moinsim:pending:' + auth?.id + ':' + id + ':' + run + ':';
  }
  function syncDraftFlags(drafts) {
    if (!navigator.locks?.query) return;
    const wanted = new Set(drafts.map(d => flagName(d.id,d.run) + tabId));
    for (const [key,release] of draftFlags) {
      if (!wanted.has(key)) {
        draftFlags.delete(key);
        release();
      }
    }
    for (const key of wanted) {
      if (draftFlags.has(key)) continue;
      const held = new Promise(resolve => draftFlags.set(key,resolve));
      navigator.locks.request(key,{mode:'shared'},() => held).catch(() => draftFlags.delete(key));
    }
  }
  async function otherTabPending(id, run) {
    if (!navigator.locks?.query || !auth) return false;
    const prefix = 'moinsim:pending:' + auth.id + ':' + (id ? id + ':' + (run ? run + ':' : '') : '');
    try {
      const flags = await navigator.locks.query();
      return [...flags.held,...flags.pending].some(f => f.name?.startsWith(prefix) && !f.name.endsWith(':' + tabId));
    } catch { return false; }
  }
  function refreshDrafts() {
    const drafts = commandSheet.pendingAll();
    syncDraftFlags(drafts);
    const count = drafts.reduce((n, d) => n + d.count, 0);
    const review = el('reviewDrafts');
    review.hidden = !count;
    review.textContent = (count === 1 ? '1 offene Eingabe' : count + ' offene Eingaben') +
      ' im Live-Training · Prüfen' + (navigator.onLine === false ? ' · Offline' : '');
    if (!draftDialog.open) return;
    const list = el('draftList');
    list.replaceChildren();
    for (const draft of drafts) {
      const row = document.createElement('div');
      const info = document.createElement('div');
      const name = document.createElement('strong');
      const status = document.createElement('small');
      name.textContent = draft.title + ' · Durchlauf ' + draft.run;
      status.textContent = (draft.writing ? 'Wird gespeichert …' :
        draft.count === 1 ? '1 offene Eingabe' : draft.count + ' offene Eingaben') +
        (draft.missed ? ' · früherer Durchlauf' : draft.team ? ' · Teamübung' : '');
      info.append(name,status);
      row.append(info);
      if (!draft.team && !draft.writing) {
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'action-secondary';
        save.textContent = 'Als Text sichern';
        save.onclick = () => commandSheet.downloadDraft(draft.id,draft.run);
        row.append(save);
      }
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = draft.missed ? 'Kopie ansehen' : draft.team ? 'Teamübungen' : 'Zum Bogen';
      open.onclick = () => {
        if (busy) return;
        draftDialog.close();
        if (draft.missed) return commandSheet.reviewMissed(draft.id,draft.run);
        void run(async () => {
          if (draft.team) {
            changeMode(false);
            el('openTeam').click();
            return;
          }
          if (draft.id !== exercise?.id) {
            if (!await confirmCarChanges()) return;
            await switchExercise(draft.id);
            if (draft.id !== exercise?.id) return;
          }
          changeMode(false);
          showView('exercise');
          if (exercise.run_no !== draft.run && commandSheet.reviewMissed(draft.id,draft.run)) return;
          commandSheet.openPending(draft.id);
        });
      };
      row.append(open);
      list.append(row);
    }
    if (!drafts.length) list.textContent = 'Keine offenen Eingaben mehr.';
    el('discardOnLogout').hidden = !logoutReview || !count;
    el('discardOnLogout').disabled = drafts.some(d => d.writing);
    el('closeDrafts').textContent = count ? 'Zurück' : 'Schließen';
  }
  function showDrafts(logout = false) {
    logoutReview = logout;
    el('draftHeading').textContent = logout ? 'Vor dem Abmelden prüfen' : 'Offene Beobachtungen';
    if (!draftDialog.open) draftDialog.showModal();
    refreshDrafts();
  }
  document.addEventListener('commandstatuschange', refreshDrafts);
  el('reviewDrafts').onclick = () => showDrafts();
  el('closeDrafts').onclick = () => draftDialog.close();
  el('discardOnLogout').onclick = () => {
    if (busy || !logoutReview || commandSheet.pendingAll().some(d => d.writing)) return;
    if (!confirm('Alle offenen Beobachtungen in diesem Tab endgültig verwerfen und abmelden?')) return;
    draftDialog.close();
    void logout(true);
  };
  function logout(discard = false) {
    if (busy || !b3.canLeave()) return;
    if (!discard && commandSheet.pendingAll().length) return showDrafts(true);
    return run(async () => {
      if (!await confirmCarChanges()) return;
      const session = auth?.id;
      if (await otherTabPending() && !confirm('In einem anderen Tab gibt es offene Beobachtungen. Beim Abmelden gehen sie verloren. Trotzdem alle Tabs abmelden?')) return;
      if (!session || session !== auth?.id) return;
      if (!discard && commandSheet.pendingAll().length) return showDrafts(true);
      signedOut(true);
    });
  }
  el('logout').addEventListener('click', () => void logout());
  el('exercise').addEventListener('change', () => {
    const id = el('exercise').value;
    el('exercise').value = exercise?.id ?? '';
    void run(async () => {
      if (id === exercise?.id || !await confirmCarChanges()) return;
      await switchExercise(id, el('configurationView').hidden ? 'exercise' : 'configuration');
    });
  });
  async function switchExercise(id, view = 'exercise') {
    const select = el('exercise');
    let next;
    try {
      next = id ? await rpc({ p_action: 'status', p_session: id }) : null;
    } catch (error) {
      if (!exerciseUnavailable(error)) throw error;
      Array.from(select.options).find((option) => option.value === id)?.remove();
      message(error.message);
      if (!el('managementView').hidden) await refreshManagement();
      return;
    }
    selectExercise(next);
    showView(next ? view : 'configuration');
  }

  function selectExercise(next) {
    const select = el('exercise');
    if (next && !Array.from(select.options).some((option) => option.value === next.id)) {
      select.add(new Option(next.title, next.id), 1);
    }
    select.value = next?.id ?? '';
    renderExercise(next);
  }

  el('saveTemplateForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!exercise) return;
    void run(async () => {
      if (!await confirmCarChanges(stationForms, true)) return;
      const template = await rpc({ p_action: 'save_template', p_session: exercise.id, p_title: el('templateTitle').value });
      for (const id of ['exerciseTemplate', 'templateToUpdate']) el(id).add(new Option(template.title, template.id), 1);
      el('templateToUpdate').value = template.id;
      el('templateSettings').hidden = false;
      el('updateTemplateForm').hidden = false;
      el('templateTitle').value = '';
      message('Übungsvorlage gespeichert.', 'templateFeedback');
    }, 'templateFeedback');
  });

  el('exerciseTemplate').addEventListener('change', () => {
    const select = el('exerciseTemplate');
    el('templateRunTitle').value = select.value ? select.selectedOptions[0].textContent : '';
  });

  el('updateTemplateForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const select = el('templateToUpdate');
    if (!exercise || !select.value) {
      message('Wähle zuerst eine Vorlage aus.', 'templateFeedback');
      return;
    }
    if (!confirm('Vorlage „' + select.selectedOptions[0].textContent + '“ mit der Besetzung aus „' + exercise.title + '“ aktualisieren?')) return;
    void run(async () => {
      if (!await confirmCarChanges(stationForms, true)) return;
      await rpc({ p_action: 'update_template', p_session: exercise.id, p_patient: select.value });
      message('Übungsvorlage aktualisiert.', 'templateFeedback');
    }, 'templateFeedback');
  });

  el('startTemplateForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const id = el('exerciseTemplate').value;
    if (!id) return;
    void run(async () => {
      if (!await confirmCarChanges()) return;
      openCreatedExercise(await rpc({ p_action: 'start_template', p_session: id, p_title: el('templateRunTitle').value }));
    }, 'templateStartFeedback');
  });
  el('create').addEventListener('submit', (event) => {
    event.preventDefault();
    const action = el('createEmptyExercise').value === 'create' ? 'create' : 'create_empty';
    void run(async () => {
      if (!await confirmCarChanges()) return;
      const created = await rpc({ p_action: action, p_title: el('exerciseTitle').value });
      openCreatedExercise(created);
      el('exerciseTitle').value = '';
    }, 'createFeedback');
  });
  function openCreatedExercise(created) {
    selectExercise(created);
    showView('configuration');
    message('Übung „' + created.title + '“ angelegt.', 'exerciseNameFeedback');
    el('configurationTitle').focus();
  }

  el('createCustom').addEventListener('click', () => {
    void run(async () => {
      const feedback = el('scenarioIssue');
      feedback.hidden = true;
      const input = el('scenarioFile');
      const file = input.files[0];
      const validator = window.TraumaScenario;
      if (file?.size > validator.MAX_BYTES) throw new Error('Die JSON-Datei ist zu groß.');
      const source = file ? await file.text() : localStorage.getItem('traumasim-editor-v1');
      if (!source) throw new Error('Speichere zuerst einen Entwurf im Szenarioeditor oder wähle eine JSON-Datei.');
      let draft;
      try { draft = JSON.parse(source); } catch { throw new Error('Der Entwurf ist keine gültige JSON-Datei.'); }
      const issue = validator.validate(draft);
      if (issue) {
        feedback.textContent = issue.message;
        feedback.hidden = false;
        return;
      }
      if (!await confirmCarChanges()) return;
      openCreatedExercise(await rpc(draft, api.createCustom));
      input.value = '';
    }, 'customFeedback');
  });
  el('attachBus').addEventListener('click', () => {
    if (!exercise) return;
    void run(async () => {
      const capacity = Number(el('busCapacity').value);
      const next = await rpc({ p_capacity: capacity, p_session: exercise.id }, api.bookBus);
      renderExercise(next);
      message('Bus mit ' + capacity + ' Personen hinzugefügt.', 'busFeedback');
    }, 'busFeedback');
  });
  const objectTypeLabels = {
    beam: 'Betonträger', skip: 'Mulde', car: 'Pkw', 'car-bike': 'Pkw und Fahrrad',
    truck: 'Lkw', bus: 'Bus', machine: 'Maschine'
  };
  const objectPositionLabels = { under: 'Unter einem Gegenstand', between: 'Zwischen Gegenständen' };
  const objectEntrapmentLabels = {
    'left-arm': 'Linker Arm', 'right-arm': 'Rechter Arm', 'both-arms': 'Beide Arme',
    'left-leg': 'Linkes Bein', 'right-leg': 'Rechtes Bein', 'both-legs': 'Beide Beine'
  };
  const cabSeats = [['driver', 'Fahrerplatz'], ['front', 'Beifahrerplatz']];
  const stationForms = [
    setupStationForm('car', 'Car', 'Pkw', [
      ...cabSeats, ['rear-left', 'Hinten links'], ['rear-center', 'Hinten Mitte'], ['rear-right', 'Hinten rechts']
    ]),
    setupStationForm('truck', 'Truck', 'Lkw', cabSeats),
    setupStationForm('object', 'Object', 'Klemmstelle', [['patient', 'Person']])
  ];

  for (const [id, labels] of [['objectType', objectTypeLabels], ['objectPosition', objectPositionLabels]]) {
    el(id).replaceChildren(...Object.entries(labels).map(([value, label]) => new Option(label, value)));
  }

  function setupStationForm(kind, suffix, title, seats) {
    const prefix = suffix.toLowerCase();
    const form = {
      kind, title, loadedNumber: '', baseline: '', editVersion: 0,
      card: el(prefix + 'Booking'), fields: el(prefix + 'Form'),
      choiceLabel: el('edit' + suffix + 'Choice'), select: el('edit' + suffix),
      attach: el('attach' + suffix), save: el('save' + suffix),
      location: el(prefix + 'Situation'), status: el(prefix + 'EditStatus'), unsaved: el(prefix + 'Unsaved')
    };
    if (kind === 'object') {
      form.objectType = el('objectType');
      form.objectPosition = el('objectPosition');
    } else {
      form.description = el(prefix + 'Description');
    }
    form.rows = seats.map(([seat, label]) => createSeatControl(form, el(prefix + 'Seats'), seat, label));
    return form;
  }

  function createSeatControl(form, container, seat, label) {
    const objectStation = form.kind === 'object';
    const group = document.createElement('fieldset');
    group.className = 'car-seat';
    group.innerHTML = `<legend>${label}</legend>
      <label>Besetzung und Verletzungsprofil
        <select class="seat-profile">
          <option value="">${objectStation ? 'Profil auswählen' : 'Leer'}</option>${objectStation ? '' : '<option value="unaffected">Nicht betroffen · Ersthelfer</option>'}
          <option value="affected">${categoryLabels.affected}</option>
          <option value="minor">Leicht verletzt · SK III</option><option value="urgent">Schwer verletzt · SK II</option>
          <option value="critical">Vital bedroht · SK I</option>
          <option value="black">${categoryLabels.black}</option>
          <option value="green-yellow">Verlauf · SK III → SK II</option>
          <option value="urgent-red">Verlauf · SK II → SK I</option>
          <option value="red-ex">Verlauf · SK I → ${categoryLabels.black}</option>
        </select>
      </label>
      <div class="seat-details" hidden>
        <label class="seat-transition-label" hidden>Kategorienwechsel ab Patientenstart
          <strong class="seat-transition-value" aria-hidden="true"></strong>
          <input class="seat-transition" type="range" min="1" max="44" step="1" disabled>
        </label>
        ${objectStation ? `<label>Eingeklemmte Körperregion
          <select class="seat-entrapment" required disabled>
            <option value="">Körperregion auswählen</option>
            ${Object.entries(objectEntrapmentLabels).map(([value, name]) => `<option value="${value}">${name}</option>`).join('')}
          </select>
        </label>` : `<label>Befreiungslage
          <select class="seat-access">
            <option value="none">Frei zugänglich</option>
            <option value="enclosed">Eingeschlossen</option>
            <option value="trapped">Eingeklemmt</option>
          </select>
        </label>
        <label class="seat-entrapment-label" hidden>Klemmstelle
          <select class="seat-entrapment" required disabled>
            <option value="">Klemmstelle auswählen</option>
            <option value="door">${form.kind === 'truck' ? 'Tür / Kabinenrahmen' : 'Tür / B-Säule'}</option>
            <option value="footwell">Fußraum / Bein</option>
            <option value="dashboard">${seat.startsWith('rear-') ? 'Sitzreihe / Vordersitz' : 'Sitz / Armaturenbrett'}</option>
            <option value="roof">Dach / Sitz</option>
          </select>
        </label>`}
        <label>Eigener Zusatz zur Patientenstory (optional)
          <input class="seat-injury" maxlength="400">
        </label>
        ${objectStation ? '' : `<div class="seat-move" hidden>
          <label>Sitzplatz wechseln
            <select class="seat-move-target"></select>
          </label>
          <button class="seat-move-button" type="button">Umsetzen oder tauschen</button>
        </div>`}
      </div>`;
    const legend = group.querySelector('legend');
    const profile = group.querySelector('.seat-profile');
    const details = group.querySelector('.seat-details');
    const transition = group.querySelector('.seat-transition');
    const transitionLabel = group.querySelector('.seat-transition-label');
    const transitionValue = group.querySelector('.seat-transition-value');
    const access = group.querySelector('.seat-access');
    const entrapment = group.querySelector('.seat-entrapment');
    const entrapmentLabel = group.querySelector('.seat-entrapment-label');
    const injury = group.querySelector('.seat-injury');
    const move = group.querySelector('.seat-move');
    const moveTarget = group.querySelector('.seat-move-target');
    const moveButton = group.querySelector('.seat-move-button');
    const row = { seat, label, profile, transition, access, entrapment, injury, move, moveTarget, moveButton, patientNumber: null };
    function showEntrapment() {
      entrapment.disabled = !profile.value || (access != null && access.value !== 'trapped');
      if (entrapmentLabel) entrapmentLabel.hidden = entrapment.disabled;
    }
    access?.addEventListener('change', showEntrapment);
    function showTransitionMinute() {
      const text = 'Minute ' + transition.value;
      transitionValue.textContent = text;
      transition.setAttribute('aria-valuetext', text);
    }
    transition.addEventListener('input', showTransitionMinute);
    profile.addEventListener('change', () => {
      if (!profile.value) {
        row.patientNumber = null;
        if (access) access.value = 'none';
        entrapment.value = '';
        injury.value = '';
      }
      legend.textContent = row.patientNumber == null
        ? label
        : label + ' · Patient ' + String(row.patientNumber).padStart(2, '0');
      if (access) {
        access.disabled = profile.value === 'unaffected';
        if (access.disabled) access.value = 'none';
      }
      details.hidden = !profile.value;
      showEntrapment();
      const defaultMinute = { 'green-yellow': 12, 'urgent-red': 6, 'red-ex': 8 }[profile.value];
      transition.disabled = transitionLabel.hidden = defaultMinute == null;
      if (defaultMinute != null) {
        transition.value = defaultMinute;
        showTransitionMinute();
      }
    });
    moveTarget?.addEventListener('change', updateCarActions);
    moveButton?.addEventListener('click', () => moveCarOccupant(form, row));
    container.append(group);
    return row;
  }

  function stationPatients(form) {
    return (exercise?.patients ?? []).filter(({model}) =>
      model?.car_number != null && (model.station_kind ?? 'car') === form.kind);
  }

  function carPatients(form, number = form.loadedNumber) {
    return number ? stationPatients(form).filter(({model}) => model.car_number === Number(number)) : [];
  }

  function updateCarChoices(changed) {
    for (const form of stationForms) {
      const previous = changed ? '' : form.select.value;
      const numbers = [...new Set(stationPatients(form).map(({model}) => model.car_number))].sort((a, b) => a - b);
      const firstOption = form.kind === 'object' ? 'Neue Klemmstelle konfigurieren' : 'Neuen ' + form.title + ' konfigurieren';
      form.select.replaceChildren(new Option(firstOption, ''),
        ...numbers.map((number) => new Option(form.title + ' ' + String(number).padStart(2, '0') + ' bearbeiten', number)));
      form.select.value = numbers.includes(Number(previous)) ? previous : '';
      form.choiceLabel.hidden = !numbers.length;
    }
    if (changed) loadCarForm();
  }

  function legacyVehicleAccess(intro) {
    if (typeof intro !== 'string') return null;
    const phrases = {
      'frei zugänglich, keine Einklemmung': 'none',
      'eingeschlossen, Ausstieg versperrt': 'enclosed',
      'im Bereich von Tür und B-Säule eingeklemmt': 'door',
      'im Bereich von Tür und Kabinenrahmen eingeklemmt': 'door',
      'mit einem Bein im deformierten Fußraum eingeklemmt': 'footwell',
      'zwischen Sitz und Armaturenbrett eingeklemmt': 'dashboard',
      'im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt': 'dashboard',
      'im Bereich von Dach und Sitz eingeklemmt': 'roof'
    };
    return Object.entries(phrases).find(([phrase]) => intro.trimEnd().endsWith(', ' + phrase + '.'))?.[1];
  }

  function printAccess(patient) {
    const model = patient.model ?? {};
    const kind = stationKind(patient);
    if (kind === 'bus') return { label: api.busAccessLabel };
    if (kind === 'object') return { label: 'Eingeklemmt', detail: objectEntrapmentLabels[model.car_entrapment] };
    let code = model.car_entrapment;
    if (code == null && ['car', 'truck'].includes(kind)) {
      code = legacyVehicleAccess(model.intro);
      if (!code && !patient.custom && patient.id === 'fahrer' && kind === 'car'
          && model.intro?.includes('Die Person am Steuer ist im Fußraum eingeklemmt.')) code = 'footwell';
    }
    if (code === 'none') return { label: 'Frei zugänglich' };
    if (code === 'enclosed') return { label: 'Eingeschlossen' };
    const detail = {
      door: kind === 'truck' ? 'Tür / Kabinenrahmen' : 'Tür / B-Säule',
      footwell: 'Fußraum / Bein',
      dashboard: (model.car_seat?.startsWith('rear-') || (!model.car_seat && /Sitzplatz hinten/i.test(model.intro)))
        ? 'Sitzreihe / Vordersitz' : 'Sitz / Armaturenbrett',
      roof: 'Dach / Sitz'
    };
    if (Object.hasOwn(detail, code)) return { label: 'Eingeklemmt', detail: detail[code] };
    return { label: 'Nicht angegeben' };
  }

  function legacyCarConfig(form, model) {
    // Older bookings stored the generated description but not the form values.
    const seat = model.name.split(' · ').at(-1);
    const separator = '. Sitzplatz ' + seat + ', ';
    const at = model.intro.lastIndexOf(separator);
    const vehicle = at < 0 ? '' : model.intro.slice(0, at);
    const entrapment = legacyVehicleAccess(model.intro) ?? 'none';
    const profile = model.progression
      ? { yellow: 'green-yellow', red: 'urgent-red', black: 'red-ex' }[model.progression.to]
      : fixedCategory(model) ?? (model.walkable ? 'minor' : model.nibpFastCycle ? 'critical' : 'urgent');
    const defaults = {
      affected: 'Keine Verletzung in dieser Übungsrolle. Die Person ist aufgewühlt.',
      minor: 'Die Person ist orientiert und klagt über eine schmerzhafte Prellung.',
      urgent: 'Die Person klagt über starke Schmerzen an einer Extremität. Verdacht auf eine Fraktur.',
      critical: 'Die Person ist blass, antwortet verzögert und wirkt zunehmend benommen.',
      'green-yellow': 'Beim Aufprall ist mein Unterschenkel gegen den Sitz vor mir gestoßen. Ein paar Schritte gingen noch, aber es tut weh.',
      'urgent-red': 'Die Person ist zunächst orientiert und klagt über Schmerzen nach einem Anprall.',
      'red-ex': 'Die Person ist blass, antwortet verzögert und wirkt zunehmend benommen.'
    };
    return {
      seat: form.rows.find((row) => row.label.toLowerCase() === seat.toLowerCase())?.seat,
      vehicle: vehicle === 'Fahrzeuglage vor Ort erkunden' ? '' : vehicle,
      profile, entrapment, injury: model.story === defaults[profile] ? '' : model.story
    };
  }

  function loadCarForm(form) {
    if (!form) {
      for (const item of stationForms) loadCarForm(item);
      return;
    }
    form.draftRaw = null;
    form.draftBound = null;
    form.loadedNumber = form.select.value;
    const patients = carPatients(form);
    form.fields.reset();
    if (form.description) {
      form.savedDescription = patients[0]?.model.car_vehicle_description ?? '';
      form.description.value = form.savedDescription;
    }
    for (const row of form.rows) fillCarSeat(row);
    form.editVersion = patients[0]?.model.car_edit_version ?? 0;
    for (const {model} of patients) {
      const config = model.car_seat ? {
        seat: model.car_seat, vehicle: model.car_vehicle, profile: model.car_profile,
        entrapment: model.car_entrapment, injury: model.car_injury
      } : legacyCarConfig(form, model);
      const row = form.rows.find((item) => item.seat === config.seat);
      if (!row) continue;
      form.location.value = config.vehicle ?? '';
      if (form.objectType) {
        form.objectType.value = model.object_type;
        form.objectPosition.value = model.object_position;
      }
      fillCarSeat(row, { ...config, patient_number: model.car_patient_number,
        transition_minute: model.progression ? model.progression.at_seconds / 60 : null });
    }
    updateCarMoveChoices(form);
    form.baseline = JSON.stringify(carFormConfig(form));
    showCarDirtyState();
    renderStationDrafts();
  }

  function fillCarSeat(row, config) {
    row.patientNumber = config?.patient_number ?? null;
    row.profile.value = config?.profile ?? '';
    const entrapment = config?.entrapment ?? (row.access ? 'none' : '');
    if (row.access) {
      row.access.value = ['none', 'enclosed'].includes(entrapment) ? entrapment : 'trapped';
      row.entrapment.value = row.access.value === 'trapped' ? entrapment : '';
    } else {
      row.entrapment.value = entrapment;
    }
    row.injury.value = config?.injury ?? '';
    row.profile.dispatchEvent(new Event('change'));
    if (config?.transition_minute != null) {
      row.transition.value = config.transition_minute;
      row.transition.dispatchEvent(new Event('input'));
    }
  }

  function updateCarMoveChoices(form) {
    for (const row of form.rows) {
      if (!row.move) continue;
      row.move.hidden = !form.loadedNumber || !row.profile.value;
      const target = row.moveTarget.value;
      row.moveTarget.replaceChildren(new Option('Zielplatz wählen', ''),
        ...form.rows.filter((other) => other !== row).map((other) =>
          new Option(other.profile.value ? 'Tauschen mit ' + other.label : other.label, other.seat)));
      row.moveTarget.value = target;
    }
    updateCarActions();
  }

  function moveCarOccupant(form, row) {
    if (!form.loadedNumber || busy || !row.profile.value) return;
    const target = form.rows.find((other) => other.seat === row.moveTarget.value);
    if (!target || target === row) return;
    const occupant = carOccupantConfig(row);
    const otherOccupant = target.profile.value ? carOccupantConfig(target) : null;
    fillCarSeat(row, otherOccupant);
    fillCarSeat(target, occupant);
    row.moveTarget.value = '';
    target.moveTarget.value = '';
    updateCarMoveChoices(form);
    showCarDirtyState();
    persistStationDraft(form);
    target.profile.focus();
  }

  function updateCarActions() {
    for (const form of stationForms) {
      const patients = carPatients(form);
      const editing = patients.length > 0;
      const started = patients.some((patient) => patient.status !== 'ready');
      form.attach.hidden = !exercise || editing;
      form.save.hidden = !editing;
      form.save.disabled = busy || started;
      for (const row of form.rows) {
        if (row.moveButton) row.moveButton.disabled = busy || !row.moveTarget.value;
      }
      form.status.hidden = !editing;
      const text = started ? 'Setze die bereits gestarteten Patienten vor dem Bearbeiten zurück.'
        : form.kind === 'object' ? 'Die Patientennummer und der QR-Code bleiben erhalten.'
          : 'Umgesetzte Insassen behalten ihre Patientennummer und ihren QR-Code. Entfernte Insassen verlieren ihren QR-Zugang. Neue Insassen erhalten einen eigenen Code.';
      if (form.status.textContent !== text) form.status.textContent = text;
    }
  }

  function carOccupantConfig(row) {
    return {
      seat: row.seat, profile: row.profile.value, injury: row.injury.value,
      ...(row.patientNumber == null ? {} : { patient_number: row.patientNumber }),
      entrapment: row.access && row.access.value !== 'trapped' ? row.access.value : row.entrapment.value,
      transition_minute: row.transition.disabled ? null : row.transition.valueAsNumber
    };
  }

  function carFormConfig(form) {
    const occupants = form.rows.filter((row) => row.profile.value).map(carOccupantConfig);
    const config = { vehicle: form.location.value, occupants };
    const description = form.description?.value.trim() ?? '';
    if (description || form.savedDescription) config.vehicle_description = description;
    if (form.kind !== 'car') config.kind = form.kind;
    if (form.objectType) {
      config.object_type = form.objectType.value;
      config.object_position = form.objectPosition.value;
    }
    return config;
  }

  function carFormIsDirty(form) {
    return form.baseline !== JSON.stringify(carFormConfig(form));
  }

  function stationDraftKey(form) {
    const accountId = trainerAccountId();
    return accountId && exercise ? stationDraftPrefix + accountId + ':' + exercise.id + ':' + form.kind : null;
  }

  function readStationDraft(form) {
    const key = stationDraftKey(form);
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      const draft = JSON.parse(raw);
      if (typeof draft?.number === 'string' && /^\d{0,2}$/.test(draft.number)
        && Number.isSafeInteger(draft.editVersion) && Array.isArray(draft.config?.occupants)
        && draft.config.occupants.every((occupant) => typeof occupant?.seat === 'string')) return { ...draft, raw };
    } catch {}
    return null;
  }

  function hasStationDrafts() {
    return stationForms.some(readStationDraft);
  }

  function clearStationDraft(form, raw = form.draftRaw) {
    const key = stationDraftKey(form);
    try {
      if (key && raw && localStorage.getItem(key) === raw) localStorage.removeItem(key);
    } catch {}
    if (raw === form.draftRaw) form.draftRaw = null;
  }

  function persistStationDraft(form) {
    const key = stationDraftKey(form);
    if (!key) return;
    if (!carFormIsDirty(form)) {
      clearStationDraft(form);
      if (form.draftBound) {
        form.draftBound = null;
        updateCarActions();
      }
    } else {
      try {
        const existing = localStorage.getItem(key);
        if (!existing || existing === form.draftRaw) {
          const raw = JSON.stringify({ number: form.loadedNumber, editVersion: form.editVersion, config: carFormConfig(form) });
          localStorage.setItem(key, raw);
          form.draftRaw = raw;
        }
      } catch {}
    }
    renderStationDrafts();
  }

  function canRestoreStationDraft(form, draft) {
    if (carFormIsDirty(form)) return false;
    if (!draft.number) return true;
    const [patient] = carPatients(form, draft.number);
    return Boolean(patient) && (patient.model.car_edit_version ?? 0) === draft.editVersion;
  }

  function restoreStationDraft(form, raw) {
    const draft = readStationDraft(form);
    if (busy) return;
    if (draft?.raw !== raw || !canRestoreStationDraft(form, draft)) {
      renderStationDrafts();
      return;
    }
    form.select.value = draft.number;
    loadCarForm(form);
    form.draftRaw = raw;
    form.draftBound = exercise.id;
    const { config } = draft;
    form.location.value = config.vehicle ?? '';
    if (form.description) form.description.value = config.vehicle_description ?? '';
    if (form.objectType) {
      form.objectType.value = config.object_type;
      form.objectPosition.value = config.object_position;
    }
    for (const row of form.rows) fillCarSeat(row, config.occupants.find((occupant) => occupant.seat === row.seat));
    updateCarMoveChoices(form);
    showCarDirtyState();
    persistStationDraft(form);
    showView('configuration');
    form.card.open = true;
    form.location.focus();
    message('Stationsentwurf wiederhergestellt. Speichere ihn bei Bedarf in dieser Übung.', form.kind + 'Feedback');
  }

  function renderStationDrafts() {
    const entries = [];
    for (const form of stationForms) {
      const draft = readStationDraft(form);
      const pending = draft && draft.raw !== form.draftRaw;
      form.card.inert = Boolean(pending) && !carFormIsDirty(form);
      if (!pending) continue;
      const entry = document.createElement('div');
      const heading = document.createElement('h3');
      heading.textContent = draft.number ? form.title + ' ' + draft.number.padStart(2, '0') : form.title + ' · neue Station';
      const restore = document.createElement('button');
      restore.type = 'button';
      restore.textContent = 'Entwurf wiederherstellen';
      restore.disabled = !canRestoreStationDraft(form, draft);
      restore.addEventListener('click', () => restoreStationDraft(form, draft.raw));
      const discard = document.createElement('button');
      discard.type = 'button';
        discard.textContent = 'Entwurf verwerfen';
        discard.className = 'action-danger';
      discard.addEventListener('click', () => {
        if (busy || !confirm('Diesen lokalen Stationsentwurf verwerfen?')) return;
        clearStationDraft(form, draft.raw);
        renderStationDrafts();
      });
      entry.append(heading, restore, discard);
      if (restore.disabled) {
        const reason = document.createElement('p');
        reason.textContent = carFormIsDirty(form)
          ? 'Schließe zuerst die aktuelle Bearbeitung dieser Stationsart ab.'
          : 'Die ursprüngliche Station wurde geändert oder entfernt.';
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Entwurfsinhalt zum Kopieren';
        const content = document.createElement('pre');
        content.className = 'story-text';
        content.textContent = JSON.stringify(draft.config, null, 2);
        details.append(summary, content);
        entry.append(reason, details);
      }
      entries.push(entry);
    }
    el('stationDrafts').replaceChildren(...entries);
    el('stationDraftRecovery').hidden = !entries.length;
  }

  function showCarDirtyState() {
    for (const form of stationForms) form.unsaved.hidden = !carFormIsDirty(form);
    if (stationForms.some(carFormIsDirty)) window.addEventListener('beforeunload', warnBeforeLeaving);
    else window.removeEventListener('beforeunload', warnBeforeLeaving);
  }

  function warnBeforeLeaving(event) {
    event.preventDefault();
    event.returnValue = '';
  }

  async function confirmCarChanges(forms = stationForms, discardNow = false) {
    const discarded = [];
    for (const form of forms) {
      if (!carFormIsDirty(form)) continue;
      const dialog = el('carChangesDialog');
      const started = carPatients(form).some((patient) => patient.status !== 'ready');
      dialog.querySelector('[data-car-choice="save"]').disabled = started;
      el('carChangesTitle').textContent = form.unsaved.textContent;
      el('carChangesMessage').textContent = started
        ? 'Ein Patient ist gestartet. Du kannst die Bearbeitung behalten oder die Änderungen verwerfen.'
        : 'Möchtest du die Änderungen vor dem Wechsel speichern?';
      dialog.returnValue = 'cancel';
      const choice = await new Promise((resolve) => {
        dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
        dialog.showModal();
      });
      if (choice === 'save') await saveCar(form);
      else if (choice !== 'discard') return false;
      else if (discardNow) {
        clearStationDraft(form);
        loadCarForm(form);
      } else discarded.push(form);
    }
    for (const form of discarded) clearStationDraft(form);
    return true;
  }

  for (const button of el('carChangesDialog').querySelectorAll('[data-car-choice]')) {
    button.addEventListener('click', () => el('carChangesDialog').close(button.dataset.carChoice));
  }
  for (const form of stationForms) {
    form.card.querySelector('summary').addEventListener('click', (event) => {
      if (form.card.open) return;
      if (busy) {
        event.preventDefault();
        return;
      }
      const others = stationForms.filter((other) => other !== form);
      const closeOthers = () => {
        for (const other of others) other.card.open = false;
      };
      if (!others.some(carFormIsDirty)) {
        closeOthers();
        return;
      }
      event.preventDefault();
      void run(async () => {
        if (!await confirmCarChanges(others, true)) return;
        closeOthers();
        form.card.open = true;
      });
    });

    form.fields.addEventListener('input', () => {
      showCarDirtyState();
      persistStationDraft(form);
    });
    form.fields.addEventListener('change', (event) => {
      if (event.target.classList.contains('seat-profile')) updateCarMoveChoices(form);
      showCarDirtyState();
      persistStationDraft(form);
    });

    form.select.addEventListener('change', () => {
      const number = form.select.value;
      form.select.value = form.loadedNumber;
      void run(async () => {
        if (number === form.loadedNumber || !await confirmCarChanges([form])) return;
        form.select.value = number;
        loadCarForm(form);
      });
    });

    form.fields.addEventListener('submit', (event) => {
      event.preventDefault();
      if (form.loadedNumber && form.save.disabled) return;
      void run(() => saveCar(form), form.kind + 'Feedback');
    });
  }

  async function saveCar(form) {
    const editNumber = Number(form.loadedNumber);
    if (!exercise) throw new Error('Wähle zuerst eine aktive Übung.');
    if (form.draftBound && form.draftBound !== exercise.id) {
      throw new Error('Dieser Stationsentwurf gehört zur ursprünglichen Übung.');
    }
    const config = carFormConfig(form);
    if (!config.occupants.length) throw new Error(form.kind === 'object'
      ? 'Wähle ein Verletzungsprofil für die Person.' : 'Wähle mindestens einen besetzten Sitzplatz.');
    if (!form.fields.reportValidity()) throw new Error('Prüfe die Angaben im Formular.');
    if (editNumber) Object.assign(config, { car_number: editNumber, edit_version: form.editVersion });
    const next = await rpc({ p_config: config, p_session: exercise.id }, api.bookCar);
    clearStationDraft(form);
    if (editNumber) {
      renderExercise(next);
      resetPreview();
      loadCarForm(form);
      message(form.kind === 'object' ? 'Änderungen an der Klemmstelle gespeichert.'
        : 'Änderungen am ' + form.title + ' gespeichert.', form.kind + 'Feedback');
      return;
    }
    renderExercise(next);
    const patients = stationPatients(form);
    const number = Math.max(...patients.map(({model}) => model.car_number));
    const first = patients.find(({model}) => model.car_number === number);
    el('choose').value = first.id;
    renderOverview();
    renderPatient();
    resetPreview();
    message(form.title + ' ' + String(number).padStart(2, '0') + ' hinzugefügt.', form.kind + 'Feedback');
    loadCarForm(form);
  }
  el('choose').addEventListener('change', () => {
    renderOverview();
    renderPatient();
    resetPreview();
  });
  for (const button of actions) {
    button.addEventListener('click', async () => {
      const action = button.dataset.action;
      if (!exercise || busy || button.disabled) return;
      if (action === 'close') {
        requestDeactivation(exercise);
        return;
      }
      const region = isExerciseAction(action) ? 'exerciseFeedback' : 'patientFeedback';
      const patient = isExerciseAction(action) ? null : selectedPatient();
      const exerciseId = exercise.id;
      const runNumber = exercise.run_no;
      if (['reset', 'reset_all', 'clear_arrival'].includes(action)) {
        if (!await confirmExerciseAction(action, exercise, patient) || exercise?.id !== exerciseId) return;
      }
      void run(async () => {
        const next = await rpc({ p_action: action, p_session: exerciseId, p_patient: patient?.id,
          p_title: action === 'reset_all' ? String(runNumber) : null });
        renderExercise(next);
        const feedback = {
          reset: 'Patientenverlauf und Zeitpunkte zurückgesetzt.',
          reset_all: 'Neuer Durchlauf gestartet. Der vorherige Bericht ist unter „Auswertung“ verfügbar.',
          start_arrival: 'Eintreffen erfasst.',
          clear_arrival: 'Eintreffzeit zurückgesetzt; Patientenzeitpunkte bleiben erhalten.',
          mark_triage: 'Sichtung erfasst.',
          pause: 'Patientenverlauf pausiert.',
          resume: 'Patientenverlauf fortgesetzt.'
        };
        message(feedback[action], region);
        if (action === 'reset_all' && !el('managementView').hidden) await refreshManagement();
      }, action === 'start_arrival' && el('activeExerciseBody').hidden ? 'message' : region);
    });
  }

  for (const [button, field, region] of [['copyLink', 'patientLink', 'patientLinkFeedback'], ['copyJoin', 'joinLink', 'joinFeedback']]) {
    el(button).addEventListener('click', async () => {
      const input = el(field);
      try {
        await navigator.clipboard.writeText(input.value);
        message('Link kopiert.', region);
      } catch {
        input.hidden = false;
        input.focus();
        input.select();
        message('Der Link ist markiert und kann kopiert werden.', region);
      }
    });
  }

  el('play').addEventListener('click', () => {
    if (previewTime >= previewDuration) previewTime = 0;
    previewTick = performance.now();
  });
  el('pause').addEventListener('click', () => { previewTick = null; });
  el('reset').addEventListener('click', resetPreview);
  el('seek').addEventListener('input', () => {
    previewTime = Number(el('seek').value) * 60;
    if (previewTick !== null) previewTick = performance.now();
    drawPreview();
  });
  setInterval(() => {
    if (arrivalClock) renderArrivalClock();
    if (previewTick === null) return;
    const now = performance.now();
    previewTime = Math.min(previewDuration, previewTime + (now - previewTick) / 1000 * Number(el('speed').value));
    previewTick = previewTime < previewDuration ? now : null;
    drawPreview();
  }, 200);
  async function poll() {
    if (!auth || document.hidden) return;
    if (lastOverviewUpdate && Date.now() - lastOverviewUpdate > 12000
      && el('overviewSync').dataset.stale !== 'true') {
      renderOverviewSync('Aktualisierung verzögert');
    }
    if (busy || polling) return;
    if (Date.now() >= auth.until) {
      signedOut(true);
      message(needsLogin().message);
      return;
    }
    if (!exercise || navigator.onLine === false) return;
    polling = true;
    const version = actionVersion;
    void commandSheet.refresh();
    try {
      const next = await rpc({ p_action: 'status', p_session: exercise.id });
      if (auth && version === actionVersion) renderExercise(next);
    } catch (error) {
      if (auth && version === actionVersion) {
        if (trainerAccessLost(error) || exerciseUnavailable(error)) handleError(error);
        else renderOverviewSync('Verbindung unterbrochen');
      }
    } finally {
      polling = false;
    }
  }

  setInterval(poll, 3000);
  window.addEventListener('offline', () => renderOverviewSync('Verbindung unterbrochen'));
  window.addEventListener('online', poll);
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('storage', (event) => {
    if (event.key?.startsWith(stationDraftPrefix)) {
      renderStationDrafts();
      return;
    }
    if ((event.key !== sessionKey && event.key !== null) || !persistentSession || !auth) return;
    if (readSession()?.id === auth.id) return;
    signedOut();
    message('Bitte die Ausbilderansicht neu laden oder erneut anmelden.');
  });

  const b3 = window.mountB3((action, data) => rpc({action,data}, (request, token) =>
    window.B3.rpc(request.action, request.data, token)));
  paintMode(selfRequested());
  const saved = readSession();
  loadCarForm();
  if (enrollmentCode !== null) {
    el('login').hidden = true;
    el('requestTrainer').hidden = true;
    el('activateTrainer').hidden = false;
    el('loginMode').hidden = true;
    el('modeTitle').textContent = 'Ausbilderkonto einrichten';
    message('Wähle ein Passwort für dein Konto.');
  } else if (saved) {
    auth = saved;
    persistentSession = true;
    if (Date.now() >= saved.until) {
      signedOut(true);
      message(needsLogin().message);
    } else {
      el('login').hidden = true;
      el('requestTrainer').hidden = true;
      message('Ausbildersitzung wird geladen …');
      void run(async () => openWorkspace(await rpc({ p_action: 'list' })));
    }
  }
})();
