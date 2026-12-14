'use strict';

window.MoinLeadership = (() => {
  const statuses = {
    observed: 'Beobachtet', partial: 'Teilweise', missed: 'Ausgeblieben', unknown: 'Nicht beurteilbar'
  };
  const command = {
    recon: 'Erkundung', danger: 'Gefahrenbeurteilung', decision: 'Entschluss', orders: 'Befehlsgebung',
    organization: 'Einsatzorganisation', communication: 'Kommunikation', requests: 'Nachforderung',
    control: 'Kontrolle', conduct: 'Führungsverhalten'
  };
  const reports = {
    arrival_report: 'Eintreffmeldung', initial_report: 'Erste Lagemeldung',
    qualified_report: 'Qualifizierte Lagemeldung', followup_report: 'Weitere Lagemeldung',
    final_report: 'Abschlussmeldung'
  };
  const resources = {
    rtw: 'RTW', nef: 'NEF', hlf: 'HLF', gwr2: 'GWR-2', command: 'Führungsdienst',
    police: 'Polizei', other: 'Sonstige'
  };
  const questions = {
    strengths: 'Was ist gut gelungen?', improvements: 'Was würden wir beim nächsten Mal ändern?',
    alternatives: 'Welche anderen Handlungsoptionen gab es?'
  };
  const goals = { goal_1: 'Lernziel 1', goal_2: 'Lernziel 2', goal_3: 'Lernziel 3' };
  const slots = [1, 2, 3];
  const hazards = window.MoinCommandReview.hazards;
  const labels = { ...command, ...reports, ...questions, ...goals, other_label: 'Sonstige Kräfte oder Mittel' };
  for (const [key, name] of Object.entries(resources)) labels[key] = 'Nachforderung · ' + name;
  for (const n of slots) {
    for (const [key, name] of Object.entries(hazards)) labels['hazard_' + key + '_' + n] = 'EA ' + n + ' · Gefahr · ' + name;
    labels['hazard_other_' + n] = 'EA ' + n + ' · Weitere Gefahren';
    labels['leader_' + n] = 'EA ' + n + ' · Abschnittsleitung';
    labels['location_' + n] = 'EA ' + n + ' · Einsatzort';
    labels['patients_' + n] = 'EA ' + n + ' · Patienten';
  }
  const label = key => Object.hasOwn(labels, key) ? labels[key] : key;
  function format(key, value) {
    if (value == null || value === '') return '–';
    if (key.startsWith('hazard_') && value === true) return 'Erkannt';
    if ((Object.hasOwn(command, key) || Object.hasOwn(reports, key)) && Object.hasOwn(statuses, value)) {
      return statuses[value];
    }
    return String(value);
  }

  function node(tag, value, className) {
    const item = document.createElement(tag);
    if (value != null) item.textContent = value;
    if (className) item.className = className;
    return item;
  }
  function action(text, name, onClick) {
    const btn = node('button', text, 'action-secondary');
    btn.type = 'button';
    btn.setAttribute('aria-label', name);
    btn.addEventListener('click', onClick);
    return btn;
  }
  function sectionName(sheet, n) {
    const name = sheet.sections?.[n]?.name;
    return 'EA ' + n + (name ? ' · ' + name : '');
  }
  function summary(root, sheet) {
    const data = sheet.leadership ?? {};
    root.replaceChildren();
    root.classList.add('lead-summary');
    function group(title, fields) {
      const entries = node('dl');
      for (const [key, name] of Object.entries(fields)) {
        if (data[key] == null || data[key] === '') continue;
        const row = node('div');
        row.append(node('dt', name), node('dd', format(key, data[key])));
        entries.append(row);
      }
      if (!entries.childElementCount) return;
      const block = node('div');
      block.append(node('h4', title), entries);
      root.append(block);
    }
    for (const n of slots) {
      group(sectionName(sheet, n) + (n > sheet.section_count ? ' (ausgeblendet)' : ''), {
        ['leader_' + n]: 'Abschnittsleitung', ['location_' + n]: 'Einsatzort', ['patients_' + n]: 'Patienten',
        ...Object.fromEntries(Object.entries(hazards).map(([k,name])=>['hazard_'+k+'_'+n,name])),
        ['hazard_other_'+n]: 'Weitere Gefahren'
      });
    }
    group('Führungsaufgaben', command);
    group('Lagemeldungen', reports);
    group('Nachgeforderte Kräfte und Mittel', { ...resources, other_label: labels.other_label });
    group('Nachbesprechung', { ...questions, ...goals });
  }

  // Keep unsaved text in memory only, scoped to a single exercise run.
  const drafts = new Map();
  const editors = new WeakMap();
  const run = sheet => JSON.stringify([sheet.session_id, sheet.run_no]);
  function build(root, sheet) {
    const id = run(sheet);
    const state = { id, update: [], groups: [] };
    const pending = drafts.get(id) ?? new Map();
    drafts.set(id, pending);
    const value = key => state.data[key] ?? null;
    function save(key, next) {
      if (!state.busy && value(key) !== next) state.onChange(key, next);
    }
    root.classList.remove('lead-summary');
    root.replaceChildren(node('p', 'Antippen speichert die Auswahl. Erneut antippen hebt sie auf. Freitext bitte einzeln speichern. Nur Funktionen oder Rufnamen eintragen.', 'muted small'));

    function panel(title, keys, open = false) {
      const box = node('details', null, 'lead-panel');
      box.open = open;
      const heading = node('summary', title);
      const note = node('span');
      heading.append(note);
      box.append(heading);
      root.append(box);
      state.groups.push(() => {
        const filled = keys.filter(k => value(k) != null && value(k) !== '').length;
        const unsaved = keys.some(k => pending.has(k));
        note.textContent = (filled === 1 ? ' · 1 Eintrag' : filled ? ' · ' + filled + ' Einträge' : '') +
          (unsaved ? ' · Entwurf' : '');
      });
      return box;
    }
    function statusPanel(title, fields) {
      const box = panel(title, Object.keys(fields), fields === reports);
      for (const [key, name] of Object.entries(fields)) {
        const row = node('div', null, 'lead-status');
        const choices = node('div');
        choices.setAttribute('role', 'group');
        choices.setAttribute('aria-label', name);
        for (const [code, text] of Object.entries(statuses)) {
          const btn = action(text, name + ' · ' + text, () => save(key, value(key) === code ? null : code));
          state.update.push(() => btn.setAttribute('aria-pressed', String(value(key) === code)));
          choices.append(btn);
        }
        row.append(node('strong', name), choices);
        box.append(row);
      }
    }
    function counter(key, name) {
      const row = node('div', null, 'lead-counter');
      const count = node('output');
      count.setAttribute('aria-label', label(key));
      const minus = action('−', label(key) + ' verringern', () => save(key, Math.max(0, value(key) - 1)));
      const plus = action('+', label(key) + ' erhöhen', () => save(key, Math.min(999, (value(key) ?? 0) + 1)));
      row.append(node('strong', name), minus, count, plus);
      state.update.push(() => {
        const amount = value(key) ?? 0;
        count.textContent = String(amount);
        minus.disabled = amount <= 0;
        plus.disabled = amount >= 999;
      });
      return row;
    }
    function textField(key, name, multiline = false, choices = null) {
      const row = node('div', null, 'lead-field');
      const field = node('label', name);
      const input = node(multiline ? 'textarea' : 'input');
      if (multiline) input.rows = 2;
      input.maxLength = multiline ? 600 : 100;
      input.autocomplete = 'off';
      input.setAttribute('aria-label', label(key));
      field.append(input);
      const actions = node('div', null, 'lead-actions');
      const message = node('span');
      message.setAttribute('role', 'status');
      const commit = action('Speichern', label(key) + ' speichern', () => {
        const next = input.value.trim() || null;
        if (next === value(key)) {
          pending.delete(key);
          update();
          state.groups.forEach(fn => fn());
        } else {
          pending.get(key).submitted = next;
          save(key, next);
        }
      });
      const cancel = action('Verwerfen', 'Entwurf verwerfen · ' + label(key), () => {
        pending.delete(key);
        update();
        state.groups.forEach(fn => fn());
      });
      actions.append(message, commit, cancel);
      row.append(field, actions);
      function update() {
        const current = value(key);
        const draft = pending.get(key);
        if (draft && (draft.text === (current ?? '') || draft.submitted === current)) pending.delete(key);
        const next = pending.get(key)?.text ?? current ?? '';
        if (input.value !== next) input.value = next;
        actions.hidden = !pending.has(key);
        if (choices) for (const btn of choices.children) btn.disabled = pending.has(key);
        const conflict = draft && draft.base !== current && pending.has(key);
        message.textContent = conflict ? 'Geänderter Stand · ' + format(key, current) : 'Entwurf';
        commit.textContent = conflict ? 'Überschreiben' : 'Speichern';
        commit.setAttribute('aria-label', label(key) + ' ' + commit.textContent.toLowerCase());
      }
      input.addEventListener('input', () => {
        const base = pending.has(key) ? pending.get(key).base : value(key);
        pending.set(key, { text: input.value, base });
        update();
        state.groups.forEach(fn => fn());
      });
      state.update.push(update);
      return row;
    }
    const danger = panel('Erkannte Gefahren je Einsatzabschnitt', Object.keys(labels).filter(k=>k.startsWith('hazard_')), true);
    const cards = node('div',null,'lead-grid');
    danger.append(node('p','Was hat die Zugführung erkannt oder benannt? Maßnahmen oben getrennt eintragen.','muted small'),cards);
    for (const n of slots) {
      const card = node('div',null,'lead-area');
      const heading = node('h4');
      const choices = node('div',null,'lead-targets');
      card.append(heading,choices,textField('hazard_other_'+n,'Weitere Gefahren'));
      cards.append(card);
      state.update.push(()=>{
        card.hidden = n > state.sheet.section_count;
        heading.textContent = sectionName(state.sheet,n);
      });
      for (const [code,name] of Object.entries(hazards)) {
        const key = 'hazard_'+code+'_'+n;
        const btn = action(name,label(key),()=>save(key,value(key) ? null : true));
        btn.dataset.hazard = key;
        state.update.push(()=>btn.setAttribute('aria-pressed',String(value(key) === true)));
        choices.append(btn);
      }
    }
    const eaKeys = slots.flatMap(n => ['leader_' + n, 'location_' + n, 'patients_' + n]);
    const sections = panel('Abschnittsleitung und Einsatzorte', eaKeys);
    const area = node('div', null, 'lead-grid');
    sections.append(area);
    for (const n of slots) {
      const block = node('div', null, 'lead-area');
      const heading = node('h4');
      const key = 'location_' + n;
      const choices = node('div', null, 'lead-targets');
      block.append(heading, textField('leader_' + n, 'Abschnittsleitung'), textField(key, 'Einsatzort', false, choices),
        choices, counter('patients_' + n, 'Patienten'));
      area.append(block);
      let signature = '';
      state.update.push(() => {
        block.hidden = n > state.sheet.section_count;
        heading.textContent = sectionName(state.sheet, n);
        const next = JSON.stringify(state.targets);
        if (next !== signature) {
          signature = next;
          choices.replaceChildren(...state.targets.map(target =>
            action(target, label(key) + ' · ' + target, () => save(key, value(key) === target ? null : target))));
        }
        for (const btn of choices.children) {
          btn.disabled = pending.has(key);
          btn.setAttribute('aria-pressed', String(value(key) === btn.textContent));
        }
      });
    }
    statusPanel('Lagemeldungen', reports);
    const requests = panel('Nachgeforderte Kräfte und Mittel', [...Object.keys(resources), 'other_label'], true);
    const counters = node('div', null, 'lead-grid');
    for (const [key, name] of Object.entries(resources)) counters.append(counter(key, name));
    requests.append(counters, textField('other_label', labels.other_label));
    statusPanel('Führungsaufgaben', command);
    const debrief = panel('Nachbesprechung und Lernziele', [...Object.keys(questions), ...Object.keys(goals)]);
    debrief.dataset.goals = '';
    for (const fields of [questions, goals]) {
      if (fields === goals) debrief.append(node('p','Mein Ziel für den nächsten Durchlauf · Was mache ich konkret und woran erkennt ihr das? Gespeicherte Ziele sind im Ausbilderbericht sichtbar.','muted small'));
      const grid = node('div', null, 'lead-grid');
      for (const [key, question] of Object.entries(fields)) {
        const field = textField(key, question, true);
        if (fields === goals) field.querySelector('textarea').dataset.goal = key;
        grid.append(field);
      }
      debrief.append(grid);
    }
    const hint = node('p',null,'muted small');
    hint.setAttribute('role','status');
    debrief.append(hint);
    state.focusGoal = suggestion => {
      debrief.open = true;
      const inputs = [...debrief.querySelectorAll('[data-goal]')];
      const free = inputs.find(el=>!el.value && !pending.has(el.dataset.goal));
      const existing = suggestion && inputs.find(el=>el.value === suggestion);
      const input = existing || free || inputs[0];
      hint.textContent = '';
      if (suggestion && !existing) {
        if (free) {
          free.value = suggestion;
          free.dispatchEvent(new Event('input'));
        } else hint.textContent = 'Alle Lernziele sind belegt. Vorschlag zum Vergleichen · '+suggestion;
      }
      input.focus({preventScroll:true});
      input.scrollIntoView({block:'center'});
    };
    editors.set(root, state);
    return state;
  }
  function render(root, sheet, onChange, targets = [], busy = false) {
    if (!onChange) {
      editors.delete(root);
      summary(root, sheet);
      return;
    }
    let state = editors.get(root);
    if (!state || state.id !== run(sheet) || !root.childElementCount || !drafts.has(state.id)) state = build(root, sheet);
    Object.assign(state, { sheet, onChange, busy, targets: [...new Set([...targets, 'Umfeld'])], data: sheet.leadership ?? {} });
    state.update.forEach(fn => fn());
    state.groups.forEach(fn => fn());
  }
  return { render, label, format, focusGoal: (root,suggestion)=>editors.get(root)?.focusGoal(suggestion),
    hasDrafts: sheet => !!sheet && Boolean(drafts.get(run(sheet))?.size),
    draftEntries: sheet => sheet ? [...(drafts.get(run(sheet)) ?? [])].map(([key,d]) => [key,d.text]) : [],
    discardDrafts: sheet => drafts.delete(run(sheet)),
    clearDrafts: () => drafts.clear() };
})();
