(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const caseId = params.get('case') || 'vu-baum';
  const patientId = params.get('patient') || 'fahrer';
  const scenario = window.TRAUMA_CASES.find((item) => item.id === caseId);
  const preset = scenario?.patients.find((item) => item.id === patientId);
  const el = (id) => document.getElementById(id);
  const api = window.TraumaSync;

  const busStation = scenario && /^bus-(5|10)-[0-9]{2}$/.test(patientId);
  const stationKind = /^(car|truck|object)-[0-9]{2}-[0-9]{2,}$/.exec(patientId)?.[1];
  if (!preset && !busStation && !stationKind && !/^custom-[0-9a-f-]{36}$/.test(caseId)) {
    el('content').innerHTML = '<div class="panel"><h1>Patient nicht gefunden</h1><a href="index.html">Zur Übersicht</a></div>';
    return;
  }

  const defaultTitle = preset ? scenario.title : 'MoinSim';
  el('caseTitle').textContent = defaultTitle;
  el('patientTitle').textContent = preset?.name ?? 'Übungspatient';
  const storageKey = 'traumasim-access:' + caseId + ':' + patientId;
  function readLinkFragment() {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const linkCode = fragment.get('preview') || fragment.get('code');
    if (!linkCode) return false;
    history.replaceState({ traumasimPatientCode: linkCode, preview: fragment.has('preview') }, '', location.pathname + location.search);
    return true;
  }
  readLinkFragment();
  window.addEventListener('hashchange', () => {
    if (readLinkFragment()) location.reload();
  });
  // A direct link keeps its exercise on reload. A new station scan uses the joined exercise.
  const directCode = history.state?.traumasimPatientCode;
  const rejectedStationLink = history.state?.traumasimStationRejected === true;
  const preview = history.state?.preview === true;
  el('previewBanner').hidden = !preview;
  const exerciseCode = directCode || stationKind || rejectedStationLink ? null : api.exerciseCode(caseId);
  let code = directCode || exerciseCode;
  if (!stationKind && !rejectedStationLink) {
    try { code ||= sessionStorage.getItem(storageKey); } catch {}
  }
  let openPending = Boolean(code) && !preview;
  let pendingStartRevision;
  let connectionInterrupted = false;
  let lastReceived = null;
  const showJoinHint = () => {
    if (stationKind) el('joinHint').textContent = 'Scanne den einzelnen Stations-QR dieser Person vor Ort.';
    el('joinHint').hidden = false;
  };
  let snapshot = null;
  const isExam = () => snapshot?.triage_mode === 'exam';
  const canSelect = () => (snapshot?.triage_mode === 'choose' || (isExam() && !snapshot.review_released)) && snapshot.triage_selectable;
  let reviewVisible = false;
  let busy = false;
  let choice = null;
  let choiceKey = null;
  let changingChoice = false;
  let pendingChoice = null;
  let recordingChoice = false;
  let choiceMessage = '';
  const careDialog = el('careConfirmation');
  let careRevision;
  let confirmedAction;
  let careBusy = false;
  let careError = '';
  let triagePending = null;
  let triageMarking = false;
  let automaticTriageFrame = null;
  let revealTimer;
  const revealDelay = 4000;
  let animation = null;
  let waveFrameTime = null;
  let cardiacPhase = 0;
  let respPhase = 0;
  let monitor = null;
  let serverClockOffset = NaN;
  let snapshotReceivedAt = 0;
  const berlinClock = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const triageLabels = {
    red: 'SK I · Rot', yellow: 'SK II · Gelb', green: 'SK III · Grün', affected: 'SK B · Betroffene', black: 'SK Schwarz',
    unaffected: 'Nicht betroffen'
  };

  const roleActions = {
    medical: {
      field: 'first_care_at', heading: 'Medizinische Erstversorgung', button: 'Medizinische Erstversorgung eingeleitet',
      question: 'Haben zwei Einsatzkräfte die medizinische Erstversorgung eingeleitet?',
      confirm: 'Ja, Erstversorgung erfassen', recorded: 'Erstversorgung erfasst'
    },
    conversation: {
      field: 'first_conversation_at', heading: 'Gespräch', button: 'Gespräch beenden',
      question: 'Möchtest du das Gespräch mit dieser Person beenden?',
      confirm: 'Ja, Gespräch beenden', recorded: 'Gespräch beendet'
    },
    support: {
      field: 'first_support_at', heading: 'Betreuung', button: 'Betreuung übernommen',
      question: 'Habt ihr die Betreuung der betroffenen Person übernommen?',
      confirm: 'Ja, Betreuung erfassen', recorded: 'Betreuung übernommen'
    },
    finding: {
      field: 'first_finding_at', heading: 'Feststellung im Übungsmodell', button: 'SK Schwarz dokumentieren',
      question: 'Habt ihr SK Schwarz bei dieser Übungsperson festgestellt?',
      confirm: 'Ja, Feststellung dokumentieren', recorded: 'SK Schwarz dokumentiert'
    }
  };

  const examActions = {
    medical: roleActions.medical,
    support: {
      field: 'first_support_at', heading: 'Binden und Betreuen', button: 'Binden und Betreuen eingeleitet',
      question: 'Habt ihr das Binden und Betreuen der Person eingeleitet?',
      confirm: 'Ja, Betreuung erfassen', recorded: 'Binden und Betreuen eingeleitet'
    },
    finding: {
      field: 'first_finding_at', heading: 'Gespräch', button: 'Gespräch beenden',
      question: 'Möchtest du das Gespräch mit dieser Person beenden?',
      confirm: 'Ja, Gespräch beenden', recorded: 'Gespräch beendet'
    }
  };

  function resetReview() {
    reviewVisible = false;
    el('examReflection').value = '';
    el('examNextTime').value = '';
  }

  function validSelection(selection) {
    return Object.hasOwn(triageLabels, selection);
  }

  function restoreChoice() {
    if (preview || !choiceKey) return;
    try {
      const saved = JSON.parse(localStorage.getItem(choiceKey));
      if (saved?.revision === snapshot.revision && validSelection(saved.selection)
          && (!isExam() || (typeof saved.id === 'string' && saved.id))) {
        const revealAt = Number.isFinite(saved.revealAt) ? Math.min(saved.revealAt, Date.now() + revealDelay) : 0;
        if (choice?.selection !== saved.selection || choice.revealAt !== revealAt || (isExam() && saved.id !== choice.id)) {
          applyChoice({ selection: saved.selection, revealAt, id: saved.id });
        }
      } else if (saved?.revision < snapshot.revision) {
        localStorage.removeItem(choiceKey);
      }
    } catch {}
  }

  function applyChoice(nextChoice) {
    choice = nextChoice;
    resetReview();
    if (isExam()) {
      if (careDialog.open) careDialog.close();
      careError = '';
      // The action and results belong to a single decision, even within the same revision.
      for (const action of Object.values(roleActions)) snapshot[action.field] = null;
      snapshot.monitor = snapshot.vitals = snapshot.primary_survey = null;
    }
    if (snapshot.triage_mode === 'choose' || isExam()) snapshot.triage = null;
  }

  function saveChoice(selection, revealAt, id) {
    applyChoice({ selection, revealAt, id });
    if (preview || !choiceKey) return;
    try {
      const saved = JSON.parse(localStorage.getItem(choiceKey));
      if (!(saved?.revision > snapshot.revision)) {
        localStorage.setItem(choiceKey, JSON.stringify({ revision: snapshot.revision, ...choice }));
      }
    } catch {}
  }

  function clearPendingChoice() {
    pendingChoice = null;
    if (choiceKey) {
      try { sessionStorage.removeItem(choiceKey + ':pending'); } catch {}
    }
  }

  function restorePendingChoice() {
    pendingChoice = null;
    if (!choiceKey || preview) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(choiceKey + ':pending'));
      if (saved?.revision === snapshot.revision && validSelection(saved.selection)
          && typeof saved.id === 'string' && Number.isFinite(saved.revealAt)) {
        pendingChoice = saved;
        changingChoice = Boolean(choice);
        choiceMessage = 'Speicherung noch nicht bestätigt. Bitte erneut versuchen.';
      } else {
        clearPendingChoice();
      }
    } catch {}
  }

  async function recordChoice() {
    if (!pendingChoice || recordingChoice || preview || !code || connectionInterrupted
        || !canSelect()) return;
    const event = pendingChoice;
    recordingChoice = true;
    choiceMessage = 'Sichtung wird gespeichert …';
    renderTriage();
    try {
      const result = await api.studentRecordChoice({
        p_case: caseId, p_patient: patientId, p_code: code, p_seen_revision: event.revision,
        p_selection: event.selection, p_event_id: event.id
      });
      if (pendingChoice !== event) return;
      clearPendingChoice();
      // The instructor may release the comparison while a successful save is in flight.
      if (snapshot?.revision !== event.revision || (!canSelect() && !isExam())) return;
      if (result.recorded) {
        saveChoice(event.selection, event.revealAt, event.id);
        rememberReceipt(event.id);
        changingChoice = false;
        choiceMessage = '';
        render();
        el('triageOwnChoice').focus({ preventScroll: true });
        if (isExam()) void synchronize();
        else scheduleReveal();
      } else {
        choiceMessage = 'Der Übungsstand hat sich geändert. Prüfe die aktuelle Sichtung.';
        void synchronize();
      }
    } catch {
      if (pendingChoice === event) choiceMessage = 'Speicherung noch nicht bestätigt. Bitte erneut versuchen.';
    } finally {
      recordingChoice = false;
      renderTriage();
    }
  }

  function scheduleReveal() {
    clearTimeout(revealTimer);
    if (choice && choice.revealAt > Date.now()) {
      revealTimer = setTimeout(() => { if (!document.hidden) void synchronize(); }, choice.revealAt - Date.now());
    }
  }

  const ecgTrace = el('ecgTrace');
  const ecgBeatWidth = 100;
  const ecgBeat = 'h58 c1.25 0 1.75 -6 3 -6 s1.75 6 3 6 l5 10 3 -47 3 58 4 -21 c3 0 5 -7 8 -7 s5 7 8 7 h5 ';
  // A full extra beat on the left keeps the clipped trace continuous at each phase wrap.
  ecgTrace.setAttribute('d', 'M-100 45 ' + ecgBeat.repeat(7));

  function wavePath(kind, phase) {
    let path = '';
    const width = 600;
    for (let x = 0; x <= width; x += 2) {
      let position = (x / width * 6 - phase) % 1;
      if (position < 0) position += 1;
      let y;
      if (kind === 'pleth') {
        const pulse = Math.sin(Math.PI * position);
        y = 62 - 34 * Math.pow(Math.max(0, pulse), 5) - 8 * pulse;
      } else {
        y = 45 - 19 * Math.sin(2 * Math.PI * position);
      }
      path += (x === 0 ? 'M' : 'L') + x + ' ' + y.toFixed(1) + ' ';
    }
    return path;
  }
  function animateWaves(now) {
    if (!monitor) {
      animation = waveFrameTime = null;
      cardiacPhase = respPhase = 0;
      return;
    }
    const running = snapshot?.status === 'running' && !connectionInterrupted;
    const step = !running || waveFrameTime == null ? 0 : (now - waveFrameTime) / 1000;
    waveFrameTime = running ? now : null;
    // At a fixed screen position one full phase is one heartbeat or one breath.
    cardiacPhase = (cardiacPhase + step * (monitor.h ?? 0) / 60) % 1;
    respPhase = (respPhase + step * (monitor.r ?? 0) / 60) % 1;
    if (monitor.ecg) ecgTrace.setAttribute('transform', 'translate(' + cardiacPhase * ecgBeatWidth + ' 0)');
    if (monitor.o != null) el('plethTrace').setAttribute('d', wavePath('pleth', cardiacPhase));
    if (monitor.r != null) el('respTrace').setAttribute('d', wavePath('resp', respPhase));
    animation = running ? requestAnimationFrame(animateWaves) : null;
  }

  function drawClocks() {
    const now = performance.now();
    if (snapshot) {
      // Advance one tick between server reads. The server owns pauses and resets.
      const tick = !connectionInterrupted && snapshot.status === 'running' && now - snapshotReceivedAt >= 1000 ? 1 : 0;
      const elapsed = api.clock(snapshot.elapsed + tick);
      el('elapsed').textContent = elapsed;
      const monitorElapsed = el('monitorElapsed');
      if (monitorElapsed) monitorElapsed.textContent = elapsed;
    }
    const clock = el('ecgClock');
    if (!clock) return;
    clock.hidden = !monitor?.ecg;
    if (clock.hidden) return;
    const wallTime = Number.isFinite(serverClockOffset) ? serverClockOffset + now : Date.now();
    clock.textContent = berlinClock.format(wallTime);
  }

  function receiveSnapshot(data, assessedId) {
    const previousRevision = snapshot?.revision;
    const exam = data.triage_mode === 'exam';
    const nextKey = data.exercise_id ? 'traumasim:triage:' + data.exercise_id + ':' + patientId + (exam ? ':exam' : '') : null;
    const sameRun = snapshot && nextKey === choiceKey && previousRevision === data.revision;
    if (exam && (!sameRun || !assessedId || assessedId !== choice?.id)) {
      // Initial reads and late replies for an earlier decision cannot unlock this one.
      data.triage = data.monitor = data.vitals = data.primary_survey = null;
      for (const action of Object.values(roleActions)) data[action.field] = sameRun ? snapshot[action.field] : null;
    }
    if (sameRun) {
      // A read already in flight can arrive after this device confirmed an action.
      for (const action of Object.values(roleActions)) data[action.field] ??= snapshot[action.field];
    }
    snapshot = data;
    if (!sameRun) {
      closeDeviceReview();
      resetReview();
      if (careDialog.open) careDialog.close();
      careError = '';
      triagePending = null;
      choiceKey = nextKey;
      choice = null;
      changingChoice = false;
      choiceMessage = '';
      restoreChoice();
      restorePendingChoice();
      scheduleReveal();
    }
    if (!canSelect()) {
      changingChoice = false;
      if (pendingChoice && !(exam && recordingChoice)) {
        clearPendingChoice();
        choiceMessage = '';
      }
    }
    snapshotReceivedAt = performance.now();
    serverClockOffset = Date.parse(data.server_time) - snapshotReceivedAt;
    lastReceived = new Date();
  }

  async function submitTriageMark() {
    if (preview || !code || triageMarking || triagePending !== snapshot?.revision
      || snapshot.first_triage_at || snapshot.triage_mode !== 'automatic') return;
    const revision = triagePending;
    triageMarking = true;
    try {
      await api.studentMarkTriage({
        p_case: caseId, p_patient: patientId, p_code: code,
        p_seen_revision: revision, p_source: 'automatic'
      });
      if (triagePending === revision) triagePending = null;
    } catch {} finally {
      triageMarking = false;
    }
  }

  function scheduleAutomaticTriageMark() {
    if (automaticTriageFrame !== null || preview || document.hidden || connectionInterrupted
      || snapshot?.triage_mode !== 'automatic' || !snapshot.triage || snapshot.first_triage_at) return;
    // Wait for the rendered category to reach a visible frame before recording its display.
    automaticTriageFrame = requestAnimationFrame(() => {
      automaticTriageFrame = requestAnimationFrame(() => {
        automaticTriageFrame = null;
        if (document.hidden || connectionInterrupted || snapshot?.triage_mode !== 'automatic' || !snapshot.triage
          || snapshot.first_triage_at || el('triagePanel').hidden) return;
        triagePending = snapshot.revision;
        void submitTriageMark();
      });
    });
  }

  // Per-decision keys avoid lost updates across QR tabs. No QR codes, names,
  // comparison results or free text are written to this index.
  const reviewPrefix = () => 'moinsim:receipt:' + snapshot.exercise_id + ':';
  const receiptScope = () => reviewPrefix() + snapshot.run_no + ':';
  let reviewRequest = 0;
  const localReceipts = new Map();
  function rememberReceipt(id) {
    if (preview || !snapshot?.run_no || !id) return;
    const key = receiptScope() + id;
    localReceipts.set(key, patientId);
    try { localStorage.setItem(key, patientId); } catch {}
    closeDeviceReview();
  }
  function deviceReceipts() {
    const rows = new Map(localReceipts);
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(reviewPrefix())) continue;
        if (Number(key.slice(reviewPrefix().length).split(':')[0]) < snapshot.run_no) localStorage.removeItem(key);
        else if (key.startsWith(receiptScope())) rows.set(key, localStorage.getItem(key));
      }
    } catch {}
    if (choice?.id) rows.set(receiptScope() + choice.id, patientId);
    return [...rows].filter(([key]) => key.startsWith(receiptScope()))
      .map(([key, patient]) => ({patient, id:key.slice(receiptScope().length)}))
      .filter(r => r.patient && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.id));
  }
  function closeDeviceReview() {
    reviewRequest++;
    el('deviceRows').replaceChildren();
    el('deviceRows').hidden = true;
    el('deviceState').textContent = '';
    el('loadDecisions').textContent = 'Gesamtvergleich öffnen';
    el('loadDecisions').setAttribute('aria-expanded','false');
    el('loadDecisions').disabled = false;
  }
  function renderDeviceReview() {
    const allowed = !preview && snapshot?.run_no && (isExam() ? snapshot.review_released :
      snapshot.triage_mode === 'choose' && (!choice || (snapshot.triage && Date.now() >= choice.revealAt)));
    el('deviceReview').hidden = !allowed;
    if (!allowed && (!el('deviceRows').hidden || el('loadDecisions').disabled)) closeDeviceReview();
  }
  function reviewCard(row) {
    const card = document.createElement('article');
    const add = (tag, text, parent = card) => {
      const child = document.createElement(tag);
      child.textContent = text;
      parent.append(child);
      return child;
    };
    add('h3', row.name + ' · ' + berlinClock.format(Date.parse(row.at)) + ' Uhr');
    const pair = add('div','');
    pair.className = 'decision-pair';
    for (const [label, key] of [['Deine Auswahl', row.selection],['Soll bei Auswahl', row.target]]) {
      const item = add('div','',pair);
      add('small',label,item);
      add('span',triageLabels[key],item).className = 'triage ' + key;
    }
    if (isExam()) {
      const action = row.selection === 'affected' ? 'Binden und Betreuen' :
        ['black','unaffected'].includes(row.selection) ? 'Gespräch beendet' : 'Erstversorgung';
      add('p', row.action_at ? action + ' · ' + berlinClock.format(Date.parse(row.action_at)) + ' Uhr' : 'Keine Folgeaktion bestätigt.');
    }
    if (row.selection !== row.target) add('p','Welche Beobachtung hat deine Einschätzung beeinflusst?').className = 'review-prompt';
    return card;
  }
  el('loadDecisions').addEventListener('click', async () => {
    if (el('deviceReview').hidden || connectionInterrupted) return;
    if (!el('deviceRows').hidden) return closeDeviceReview();
    const request = ++reviewRequest, receipts = deviceReceipts(), rows = [];
    el('loadDecisions').disabled = true;
    el('deviceState').textContent = 'Sichtungen werden geladen …';
    try {
      for (let i = 0; i < receipts.length; i += 100) {
        const data = await api.studentReview({p_case:caseId,p_patient:patientId,p_code:code,
          p_run:snapshot.run_no,p_receipts:receipts.slice(i,i+100)});
        if (request !== reviewRequest) return;
        rows.push(...data);
      }
      rows.sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
      const count = new Set(rows.map(r => r.patient)).size;
      el('deviceState').textContent = rows.length ?
        'Durchlauf ' + snapshot.run_no + ' · ' + count + (count === 1 ? ' Person' : ' Personen') + ' · ' +
        rows.length + (rows.length === 1 ? ' Entscheidung' : ' Entscheidungen') :
        'Für diesen Durchlauf ist hier noch kein Vergleich verfügbar. Verwende denselben Browser wie bei der Sichtung.';
      el('deviceRows').replaceChildren(...rows.map(reviewCard));
      el('deviceRows').hidden = !rows.length;
      if (rows.length) {
        el('loadDecisions').textContent = 'Gesamtvergleich schließen';
        el('loadDecisions').setAttribute('aria-expanded','true');
      }
    } catch {
      if (request === reviewRequest) el('deviceState').textContent = 'Vergleich konnte nicht geladen werden. Bitte erneut versuchen.';
    } finally {
      if (request === reviewRequest) el('loadDecisions').disabled = false;
    }
  });

  function renderExam() {
    const exam = isExam();
    const released = exam && snapshot.review_released;
    const confirmed = choice && Object.values(roleActions).some(item => snapshot[item.field]);
    const reflectLearning = snapshot?.triage_mode === 'choose' && confirmed && snapshot.triage && Date.now() >= choice.revealAt;
    const status = el('examStatus');
    status.hidden = !exam;
    const message = !exam ? '' : preview ? 'Überprüfungsmodus · In der Vorschau wird keine Sichtung gespeichert.'
      : !released ? 'Überprüfungsmodus · Die Übungsleitung gibt den Vergleich später frei.'
      : choice ? 'Überprüfungsmodus · Vergleich freigegeben. Du findest ihn unter „Deine Reflexion“.'
        : 'Überprüfungsmodus · Sichtung beendet. Hier liegt keine eigene Entscheidung vor.';
    if (status.textContent !== message) status.textContent = message;
    el('examReview').hidden = preview || changingChoice || (!reflectLearning && (!exam || !choice || (!confirmed && !released)));
    const targetAvailable = released && Boolean(triageLabels[snapshot.triage?.category]);
    if (!released) reviewVisible = false;
    const note = el('examReviewStatus');
    const text = reflectLearning ? 'Vergleiche deine Auswahl mit der angezeigten Soll-Sichtung.' :
      !released ? 'Der Vergleich wird von der Übungsleitung freigegeben.'
      : !targetAvailable ? 'Die Soll-Sichtung ist für diese Entscheidung noch nicht verfügbar.'
        : reviewVisible ? 'Der Vergleich steht oben bei deiner Sichtung.' : 'Du kannst deine Sichtung jetzt vergleichen.';
    if (note.textContent !== text) note.textContent = text;
    el('showExamReview').hidden = !targetAvailable || reviewVisible;
    el('examTakeaway').hidden = !reviewVisible && !reflectLearning;
  }

  function renderTriage() {
    const exam = isExam();
    const choosing = snapshot?.triage_mode === 'choose';
    const comparing = Boolean((exam || (choosing && snapshot.triage_selectable)) && choice);
    const showButtons = canSelect() && (!choice || changingChoice);
    const result = exam ? (comparing && snapshot.review_released && reviewVisible ? snapshot.triage : null)
      : choosing && (!comparing || changingChoice || Date.now() < choice.revealAt) ? null : snapshot?.triage;
    const category = result && (result.category ?? (result.red ? 'red' : 'yellow'));
    const reason = exam || snapshot?.first_care_at ? result?.reason ?? '' : '';
    const condition = exam ? '' : result?.condition ?? (comparing ? snapshot.observation : '') ?? '';
    el('triageChoicePanel').hidden = !showButtons;
    el('triageChoicePrompt').textContent = exam
      ? preview ? 'Du kannst die Auswahl ausprobieren.' : 'Wähle deine Sichtung und bestätige anschließend die passende Maßnahme.'
      : 'Tippe auf deine Sichtungskategorie. Die Soll-SK erscheint nach vier Sekunden.';
    el('cancelTriageChange').hidden = !changingChoice || Boolean(pendingChoice);
    for (const button of el('triageChoiceButtons').children) {
      if (button.dataset.category === 'unaffected') button.hidden = false;
      button.disabled = connectionInterrupted || Boolean(pendingChoice) || recordingChoice;
    }
    el('retryChoice').hidden = !pendingChoice || recordingChoice;
    el('retryChoice').disabled = connectionInterrupted;
    el('choiceStatus').hidden = !choiceMessage;
    if (el('choiceStatus').textContent !== choiceMessage) el('choiceStatus').textContent = choiceMessage;
    el('triageObservation').hidden = !showButtons || !snapshot.observation;
    el('triageObservation').textContent = showButtons ? snapshot.observation ?? '' : '';
    el('triagePanel').hidden = !comparing && !result;
    el('triageAutoLabel').hidden = comparing;
    el('triageBox').hidden = exam && !result;
    el('triageComparison').classList.toggle('is-comparison', comparing && (!exam || Boolean(result)));
    el('triageOwnBox').hidden = !comparing;
    el('triageOwnBox').className = comparing ? 'triage ' + choice.selection : 'triage';
    el('triageOwnChoice').textContent = comparing ? triageLabels[choice.selection] : '';
    el('triageTargetLabel').hidden = !comparing || (exam && !result);
    const pending = el('triageChoicePending');
    pending.hidden = exam || !comparing || Boolean(result);
    const pendingText = changingChoice ? 'Wartet auf deine neue Auswahl' : 'Wird gleich aufgedeckt …';
    if (pending.textContent !== pendingText) pending.textContent = pendingText;
    el('changeTriageChoice').hidden = !comparing || changingChoice || !canSelect();
    el('changeTriageChoice').disabled = exam && (careBusy || connectionInterrupted);
    el('triageBox').className = 'triage' + (category ? ' ' + category : comparing ? ' pending' : '');
    const label = triageLabels[category] ?? '';
    if (el('triage').textContent !== label) el('triage').textContent = label;
    el('triageExplanation').hidden = !reason && !condition;
    el('triageReason').hidden = !reason;
    el('triageReason').textContent = reason;
    el('patientCondition').hidden = !condition;
    el('patientCondition').textContent = condition;
  }

  function revealedCareAction() {
    if (isExam()) {
      if (preview || !choice || changingChoice || !canSelect()) return null;
      if (choice.selection === 'affected') return 'support';
      if (['black', 'unaffected'].includes(choice.selection)) return 'finding';
      return 'medical';
    }
    if (preview || !snapshot?.triage || changingChoice) return null;
    if (snapshot.triage_mode === 'choose' && (!choice || Date.now() < choice.revealAt)) return null;
    const category = snapshot.triage.category ?? (snapshot.triage.red ? 'red' : 'yellow');
    if (category === 'affected') return 'support';
    if (category === 'unaffected') return 'conversation';
    if (category === 'black') return 'finding';
    return ['red', 'yellow', 'green'].includes(category) ? 'medical' : null;
  }

  function renderCare() {
    const key = revealedCareAction();
    const actions = isExam() ? examActions : roleActions;
    const action = actions[key];
    const recorded = Object.values(actions).filter(item => !preview && snapshot?.[item.field])
      .sort((a, b) => Date.parse(snapshot[a.field]) - Date.parse(snapshot[b.field]));
    const canMark = action && !snapshot[action.field];
    if (careDialog.open && (!canMark || confirmedAction !== key || connectionInterrupted)) careDialog.close();
    const incomplete = isExam() && !preview && snapshot.review_released && choice && !recorded.length;
    el('carePanel').hidden = !action && !recorded.length && !incomplete;
    el('careHeading').textContent = action?.heading ?? 'Dokumentierte Maßnahmen';
    el('markCare').hidden = !canMark;
    el('markCare').disabled = careBusy || connectionInterrupted;
    if (action) {
      el('markCare').textContent = action.button;
      el('careQuestion').textContent = action.question;
      el('confirmCare').textContent = action.confirm;
    }
    const entries = recorded.map(item => item.recorded + ' um ' + berlinClock.format(Date.parse(snapshot[item.field])) + ' Uhr.');
    if (incomplete) entries.push('Keine Maßnahme bestätigt.');
    else if (careError) entries.push(careError);
    const text = entries.join(' ');
    if (el('careStatus').textContent !== text) el('careStatus').textContent = text;
    el('careStatus').hidden = !text;
  }

  function render() {
    const careConfirmed = Boolean(snapshot?.first_care_at && (!isExam() || (choice && !changingChoice && ['red', 'yellow', 'green'].includes(choice.selection))));
    const brief = snapshot && { ...(snapshot.brief ?? preset), ...snapshot.current_voice };
    const identity = snapshot?.identity;
    el('caseTitle').textContent = brief?.title ?? defaultTitle;
    el('patientTitle').textContent = brief?.name ?? preset?.name ?? 'Übungspatient';
    const details = el('patientIdentityDetails');
    details.textContent = api.identityDetails(identity);
    details.hidden = !details.textContent;
    const source = el('patientIdentitySource');
    source.textContent = api.identitySource(identity);
    source.hidden = !identity || !careConfirmed;
    const place = snapshot && api.busLocation(patientId);
    const placeField = el('patientPlace');
    placeField.hidden = !place;
    placeField.textContent = place ? 'Auffindeort · ' + place + ' · ' + api.busAccessLabel : '';
    el('intro').textContent = careConfirmed ? brief?.intro ?? '' : '';
    const story = brief?.story ?? '';
    const questions = brief?.questions ?? '';
    if (el('story').textContent !== story) el('story').textContent = story;
    if (el('questions').textContent !== questions) el('questions').textContent = questions;
    el('patientQuestions').hidden = !questions.trim();
    el('storyPanel').hidden = !story.trim() && !questions.trim();
    api.renderPrimarySurvey(el('patientPrimarySurvey'), careConfirmed ? snapshot.primary_survey : null);
    el('startPatient').hidden = preview || snapshot?.status !== 'ready' || (isExam() && snapshot.review_released);
    renderExam();
    renderDeviceReview();
    renderTriage();
    scheduleAutomaticTriageMark();
    renderCare();
    monitor = careConfirmed ? snapshot.monitor ?? (snapshot.vitals && { ...snapshot.vitals, ecg: true }) : null;
    el('vitalsPanel').hidden = !monitor;
    el('clockPanel').hidden = !careConfirmed || Boolean(monitor && el('monitorElapsed'));
    drawClocks();
    if (!snapshot) return;

    el('syncStatus').textContent = api.labels[snapshot.status];
    if (monitor) {
      const { s, d, h, r, o, g, ecg, bp_at, bp_wall_at, bp_next_wall_at, bp_previous } = monitor;
      el('bp').textContent = s != null && d != null ? s + '/' + d : '—';
      const bpTime = el('bpTime');
      const bpPrevious = el('bpPrevious');
      const bpNext = el('bpNext');
      if (bpTime) {
        bpTime.hidden = bp_at == null;
        bpTime.textContent = bp_wall_at ? 'Messzeit ' + berlinClock.format(Date.parse(bp_wall_at))
          : bp_at != null ? 'Messzeit +' + api.clock(bp_at) + ' (Übungszeit)' : '';
      }
      if (bpPrevious) {
        bpPrevious.hidden = !bp_previous;
        bpPrevious.textContent = bp_previous ? 'Vorher ' + bp_previous.s + '/' + bp_previous.d + ' · '
          + (bp_previous.wall_at ? berlinClock.format(Date.parse(bp_previous.wall_at))
            : '+' + api.clock(bp_previous.at) + ' (Übungszeit)') : '';
      }
      if (bpNext) {
        bpNext.hidden = !bp_next_wall_at && snapshot.status !== 'paused';
        bpNext.textContent = bp_next_wall_at ? 'Nächster Messwert ' + berlinClock.format(Date.parse(bp_next_wall_at))
          : snapshot.status === 'paused' ? 'Nächste Messung pausiert' : '';
      }
      const rateLabel = el('rateLabel');
      if (rateLabel) rateLabel.textContent = ecg ? 'HF' : 'Puls';
      el('hr').textContent = h ?? '—';
      el('rr').textContent = r ?? '—';
      el('spo').textContent = o ?? '—';
      el('gcs').textContent = g ?? '—';
      ecgTrace.toggleAttribute('hidden', !ecg || !(h > 0));
      el('plethTrace').toggleAttribute('hidden', o == null || !(h > 0));
      el('respTrace').toggleAttribute('hidden', !(r > 0));
      if (animation === null) animation = requestAnimationFrame(animateWaves);
    }
  }

  async function synchronize({ revision } = {}) {
    if (!code || busy) return;
    busy = true;
    el('startPatient').disabled = true;
    el('retryConnection').disabled = true;
    const query = { p_case: caseId, p_patient: patientId, p_code: code };
    try {
      if (revision !== undefined && !preview) pendingStartRevision = revision;
      const canAssess = () => isExam() ? Boolean(choice?.id && !preview)
        : snapshot?.triage_mode === 'choose' && snapshot.triage_selectable && choice && Date.now() >= choice.revealAt;
      const assess = async () => {
        const requestedChoice = choice;
        const selected = isExam() ? requestedChoice.id : requestedChoice.selection;
        const data = await api.studentAssess({ ...query, p_selection: selected, p_seen_revision: snapshot.revision });
        if (choice !== requestedChoice && data.triage_mode === 'choose') data.triage = null;
        receiveSnapshot(data, requestedChoice.id);
      };
      const useAssessment = pendingStartRevision === undefined && canAssess();
      if (useAssessment) await assess();
      else receiveSnapshot(await api.student({ ...query, p_start_revision: pendingStartRevision }));
      pendingStartRevision = undefined;
      const firstVisit = openPending;
      openPending = false;
      if (firstVisit && snapshot.status === 'ready' && !(isExam() && snapshot.review_released)) {
        pendingStartRevision = snapshot.revision;
        receiveSnapshot(await api.student({ ...query, p_start_revision: pendingStartRevision }));
        pendingStartRevision = undefined;
      }
      if (!useAssessment && canAssess() && !snapshot.triage) await assess();
      if (!preview && !exerciseCode && !stationKind) {
        try { sessionStorage.setItem(storageKey, code); } catch {}
      }
      connectionInterrupted = false;
      el('connectionNotice').hidden = true;
      el('retryConnection').hidden = true;
      render();
    } catch (error) {
      if (error.status == null || error.status === 429 || error.status >= 500) {
        connectionInterrupted = true;
        render();
        el('connectionNotice').textContent = lastReceived
          ? 'Verbindung unterbrochen. Letzter empfangener Stand um ' + berlinClock.format(lastReceived) + ' Uhr.'
          : 'Verbindung unterbrochen. Der Patient wird geladen, sobald die Verbindung wieder da ist.';
        el('connectionNotice').hidden = false;
        el('retryConnection').hidden = false;
        return;
      }
      pendingStartRevision = undefined;
      connectionInterrupted = false;
      el('connectionNotice').hidden = true;
      el('retryConnection').hidden = true;
      if (error.code === '42501') {
        if (exerciseCode) api.clearExerciseCode(caseId, exerciseCode);
        if (directCode) {
          // Keep a rejected station entry from falling through to a different exercise on reload.
          history.replaceState(preview ? null : { traumasimStationRejected: true }, '');
          el('stationRecovery').hidden = preview;
        }
        try {
          if (!directCode || sessionStorage.getItem(storageKey) === directCode) {
            sessionStorage.removeItem(storageKey);
          }
        } catch {}
        code = null;
        if (!preview && !directCode) showJoinHint();
      } else if (error.code === 'P0002') {
        code = null;
      }
      snapshot = null;
      resetReview();
      render();
      el('syncStatus').textContent = error.message;
    } finally {
      el('startPatient').disabled = pendingStartRevision !== undefined;
      el('retryConnection').disabled = false;
      busy = false;
    }
  }

  el('showExamReview').addEventListener('click', () => {
    if (!isExam() || !snapshot.review_released || !snapshot.triage || !choice || preview) return;
    reviewVisible = true;
    render();
    el('triage').focus();
  });
  el('markCare').addEventListener('click', () => {
    const key = revealedCareAction();
    if (!key || careBusy || connectionInterrupted || snapshot[roleActions[key].field] || careDialog.open) return;
    confirmedAction = key;
    careRevision = snapshot.revision;
    careDialog.showModal();
  });
  el('cancelCare').addEventListener('click', () => careDialog.close());
  el('confirmCare').addEventListener('click', async () => {
    if (!careDialog.open) return;
    careDialog.close();
    const action = confirmedAction;
    if (!snapshot || snapshot.revision !== careRevision || action !== revealedCareAction()
        || !action || snapshot[roleActions[action].field] || careBusy || connectionInterrupted) return;
    const revision = careRevision;
    const decisionId = isExam() ? choice.id : null;
    const current = () => snapshot?.revision === revision && (!decisionId || choice?.id === decisionId);
    careBusy = true;
    careError = '';
    render();
    try {
      const result = await api.studentMarkCare({ p_case: caseId, p_patient: patientId, p_code: code, p_seen_revision: revision,
        p_action: decisionId ? action + ':' + decisionId : action });
      if (current()) {
        if (result.recorded) {
          for (const { field } of Object.values(roleActions)) {
            if (result[field]) snapshot[field] = result[field];
          }
        } else careError = 'Zeitpunkt nicht gespeichert. Bitte erneut versuchen.';
      }
    } catch {
      if (current()) careError = 'Zeitpunkt nicht gespeichert. Bitte erneut versuchen.';
    } finally {
      careBusy = false;
      render();
      void synchronize();
    }
  });
  el('startPatient').addEventListener('click', () => {
    if (snapshot?.status === 'ready') void synchronize({ revision: snapshot.revision });
  });
  el('changeTriageChoice').addEventListener('click', () => {
    changingChoice = true;
    render();
    el('triageChoiceButtons').querySelector('button[data-category="' + choice.selection + '"]').focus();
  });
  el('cancelTriageChange').addEventListener('click', () => {
    changingChoice = false;
    render();
    el('changeTriageChoice').focus();
  });
  el('triageChoiceButtons').addEventListener('click', (event) => {
    const selection = event.target.closest('button[data-category]')?.dataset.category;
    if (!canSelect() || connectionInterrupted
      || pendingChoice || recordingChoice || !validSelection(selection)) return;
    restoreChoice();
    if (choice && !changingChoice) return;
    const revealAt = isExam() ? 0 : Date.now() + revealDelay;
    if (preview) {
      saveChoice(selection, revealAt);
      changingChoice = false;
      render();
      el('triageOwnChoice').focus({ preventScroll: true });
      scheduleReveal();
      return;
    }
    pendingChoice = { selection, revealAt, revision: snapshot.revision, id: crypto.randomUUID() };
    if (choiceKey) {
      try { sessionStorage.setItem(choiceKey + ':pending', JSON.stringify(pendingChoice)); } catch {}
    }
    void recordChoice();
  });
  el('retryChoice').addEventListener('click', recordChoice);
  window.addEventListener('storage', (event) => {
    if (event.key !== choiceKey || !snapshot) return;
    const previousChoice = choice;
    restoreChoice();
    if (choice !== previousChoice) {
      render();
      scheduleReveal();
      void synchronize();
    }
  });
  el('retryConnection').addEventListener('click', () => { void synchronize(); });
  if (code) {
    void synchronize();
  } else if (rejectedStationLink) {
    el('stationRecovery').hidden = false;
    el('syncStatus').textContent = 'Patientenzugang ungültig oder abgelaufen.';
  } else {
    showJoinHint();
    el('syncStatus').textContent = 'Übungszugang erforderlich.';
  }
  setInterval(drawClocks, 1000);
  setInterval(() => { if (!document.hidden) void synchronize(); }, 2000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void synchronize(); });
})();
