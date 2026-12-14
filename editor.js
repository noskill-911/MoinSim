(function () {
  'use strict';

  const el = (id) => document.getElementById(id);
  const key = 'traumasim-editor-v1';
  const fields = ['name', 'intro', 'story', 'questions', 'secret'];
  const { MAX_PATIENTS, MAX_BYTES, MEASURES: measures, MINUTES: minutes, triageMode, validate } = window.TraumaScenario;
  const initialPoints = () => minutes.map((t) => ({ t, s: 120, d: 80, h: 80, r: 16, o: 98, g: 15 }));
  let data;
  let current = 0;
  let inputs = [];

  const examples = {
    unaffected: {
      intro: 'Die Person steht am Rand der Einsatzstelle und weist die Einsatzkräfte ein.',
      story: 'Ich habe den Unfall gesehen und helfe hier mit. Mir geht es gut.',
      questions: 'Ich war schon vor dem Unfall hier. Ich kann euch zeigen, was passiert ist.'
    },
    affected: {
      intro: 'Die Person wirkt aufgewühlt und sucht den Kontakt zu den Einsatzkräften.',
      story: 'Ich habe mich so erschrocken. Kann bitte jemand bei mir bleiben?',
      questions: 'Ich habe keine Schmerzen. Ich bekomme die Bilder gerade nicht aus dem Kopf.'
    },
    black: {
      intro: 'Die Person liegt reglos da.',
      story: 'Die Person reagiert nicht auf Ansprache. Es sind keine Atembewegungen erkennbar.',
      questions: ''
    }
  };

  // Only replace built-in text. A role change must never discard a custom scenario.
  function adaptExample(patient, mode, repair = false) {
    if (!mode) return;
    const original = window.TRAUMA_CASES[0].patients.find(item => item.id === patient.id);
    const next = mode === 'automatic' ? original : examples[mode];
    for (const key of ['intro', 'story', 'questions']) {
      const currentText = patient[key] || '';
      if (repair && currentText !== original?.[key]) continue;
      if (!currentText || currentText === original?.[key] ||
          Object.values(examples).some(example => currentText === example[key])) {
        patient[key] = next?.[key] ?? '';
      }
    }
    if (original) {
      const neutral = original.name.split(' · ')[0].replace(/^Patient /, 'Person ');
      if (patient.name === original.name || patient.name === neutral) {
        patient.name = mode === 'automatic' ? original.name : neutral;
      }
    }
  }

  function showRole(mode) {
    const fixed = Boolean(examples[mode]);
    el('mobility').hidden = fixed;
    el('walkable').disabled = mode !== 'automatic';
    el('curve').open = !fixed || inputs.some(row =>
      row.some(input => !input.validity.valid) || row[0].valueAsNumber < row[1].valueAsNumber);
    el('roleHint').textContent = fixed
      ? 'Diese Rolle hat keinen Monitor. Prüfe, ob deine eigenen Texte zur Rolle passen.'
      : 'Die Sichtung ergibt sich aus dem Übungsmodell. Prüfe die Aussage und den Vitalverlauf.';
  }

  function validDraft(draft) {
    return typeof draft?.title === 'string' && Array.isArray(draft.patients)
      && draft.patients.length >= 1 && draft.patients.length <= 100
      && draft.patients.every((patient) => patient && typeof patient.name === 'string');
  }

  function fillMissingPoints(draft) {
    for (const patient of draft.patients) {
      if (!Array.isArray(patient.points)) patient.points = initialPoints();
      const mode = triageMode(patient);
      if (examples[mode]) adaptExample(patient, mode, true);
    }
    return draft;
  }

  let baseline = null, dirty = false;
  try { baseline = localStorage.getItem(key); data = JSON.parse(baseline); } catch {}
  const loaded = validDraft(data);
  if (!loaded) data = JSON.parse(JSON.stringify(window.TRAUMA_CASES[0]));
  fillMissingPoints(data);

  function guard(event) {
    event.preventDefault();
    event.returnValue = '';
  }
  function modified(value, status) {
    dirty = value;
    if (dirty) window.addEventListener('beforeunload', guard);
    else window.removeEventListener('beforeunload', guard);
    el('draftState').textContent = status || (dirty ? 'Ungespeicherte Änderungen' : 'Entwurf gespeichert');
    message('');
  }
  modified(false, loaded
    ? 'Gespeicherter Entwurf geladen' : 'Beispiel geladen · noch nicht gespeichert');
  document.addEventListener('input', event => {
    if (!['choose','import'].includes(event.target.id)) modified(true);
  });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      el('draftState').textContent = 'Der gespeicherte Entwurf wurde in einem anderen Tab geändert. Vor dem Überschreiben prüfen.';
    }
  });

  function message(text) {
    el('message').textContent = text;
  }

  function draftStatus(text) {
    const issue = validate(data);
    message(issue ? text + ' Vor dem Übungsstart prüfen. ' + issue.message : text + ' Der Entwurf ist startbereit.');
  }

  function commit() {
    const patient = data.patients[current];
    for (const field of fields) patient[field] = el(field).value;
    patient.walkable = el('walkable').checked;
    patient.points = inputs.map((row, i) => Object.fromEntries([
      ['t', minutes[i]], ...row.map((input, j) => [measures[j][0], input.value === '' ? null : input.valueAsNumber])
    ]));
    data.title = el('caseTitle').value;
  }

  function render() {
    const patient = data.patients[current];
    el('caseTitle').value = data.title;
    el('choose').replaceChildren(...data.patients.map((item, i) => new Option(item.name || 'Patient ' + (i + 1), i)));
    el('choose').value = current;
    for (const field of fields) el(field).value = patient[field] ?? '';
    const mode = triageMode(patient);
    el('triageMode').value = mode ?? '';
    el('walkable').checked = patient.walkable === true;

    const points = Array.isArray(patient.points) ? patient.points : initialPoints();
    inputs = [];
    const rows = minutes.map((minute) => {
      const row = document.createElement('tr');
      const label = document.createElement('th');
      label.scope = 'row';
      label.textContent = minute;
      row.append(label);
      const point = points.find((item) => item?.t === minute);
      inputs.push(measures.map(([field, name, min, max]) => {
        const cell = document.createElement('td');
        const input = document.createElement('input');
        input.type = 'number';
        input.required = true;
        input.min = min;
        input.max = max;
        input.step = '1';
        input.value = point?.[field] ?? '';
        input.setAttribute('aria-label', name + ', Minute ' + minute);
        cell.append(input);
        row.append(cell);
        return input;
      }));
      return row;
    });
    el('points').replaceChildren(...rows);
    showRole(mode);
  }

  el('choose').addEventListener('change', () => {
    commit();
    current = Number(el('choose').value);
    render();
  });

  el('triageMode').addEventListener('change', () => {
    commit();
    const patient = data.patients[current];
    const mode = el('triageMode').value;
    adaptExample(patient, mode);
    patient.unaffected = mode === 'unaffected';
    patient.affected = mode === 'affected';
    patient.black = mode === 'black';
    message('');
    render();
  });

  el('add').addEventListener('click', () => {
    if (data.patients.length >= MAX_PATIENTS) return message('Eine Live-Übung unterstützt bis zu ' + MAX_PATIENTS + ' Patienten.');
    commit();
    modified(true);
    data.patients.push({ name: 'Neuer Patient ' + (data.patients.length + 1), points: initialPoints() });
    current = data.patients.length - 1;
    render();
  });

  el('remove').addEventListener('click', () => {
    if (data.patients.length <= 1) return message('Mindestens ein Patient ist erforderlich.');
    commit();
    if (!confirm('„' + (data.patients[current].name || 'Person ' + (current + 1)) + '“ aus dem Entwurf entfernen?')) return;
    modified(true);
    data.patients.splice(current, 1);
    current = Math.min(current, data.patients.length - 1);
    render();
  });

  el('checkDraft').addEventListener('click', () => {
    commit();
    const issue = validate(data);
    if (!issue) return message('Der Entwurf ist startbereit.');
    if (issue.patientIndex !== undefined && issue.patientIndex !== current) {
      current = issue.patientIndex;
      render();
    }
    const row = minutes.indexOf(issue.minute);
    const column = measures.findIndex(([field]) => field === issue.field);
    const target = inputs[row]?.[column] || el(issue.field === 'title' ? 'caseTitle' : issue.field);
    if (target) {
      if (target.closest('#curve')) el('curve').open = true;
      target.focus();
      target.scrollIntoView({block:'center'});
    }
    message(issue.message);
    el('draftState').textContent = (dirty ? 'Ungespeichert · ' : '') + issue.message;
  });

  el('save').addEventListener('click', () => {
    commit();
    try {
      if (localStorage.getItem(key) !== baseline &&
          !confirm('Der gespeicherte Entwurf wurde inzwischen geändert. Mit deiner Fassung überschreiben?')) {
        return message('Nicht überschrieben. Du kannst deine Fassung als JSON exportieren.');
      }
      const serialized = JSON.stringify(data);
      localStorage.setItem(key, serialized);
      baseline = serialized;
      modified(false);
      draftStatus('Entwurf gespeichert.');
    } catch {
      message('Der Entwurf konnte in diesem Browser nicht gespeichert werden.');
    }
  });

  el('export').addEventListener('click', () => {
    commit();
    // Keep valid scenarios importable even close to the server's byte limit.
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'moinsim-szenario.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    draftStatus('Entwurf exportiert.');
  });

  el('import').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw new Error('Die Datei ist zu groß.');
      const incoming = JSON.parse(await file.text());
      if (Array.isArray(incoming?.patients) && incoming.patients.length > MAX_PATIENTS) {
        throw new Error('Die Datei enthält ' + incoming.patients.length + ' Patienten. Maximal ' + MAX_PATIENTS + ' sind möglich.');
      }
      if (!validDraft(incoming)) throw new Error('Ungültiger Szenarioentwurf.');
      if (dirty && !confirm('Ungespeicherte Änderungen verwerfen und die Datei öffnen?')) return;
      data = fillMissingPoints(incoming);
      modified(true);
      current = 0;
      render();
      draftStatus('Entwurf importiert. Speichere ihn für die Ausbilderansicht.');
    } catch (error) {
      message('Import fehlgeschlagen. ' + error.message);
    } finally {
      event.target.value = '';
    }
  });

  render();
})();
