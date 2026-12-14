'use strict';

window.createCommandSheet = function createCommandSheet(call) {
  const el = id => document.getElementById(id);
  const vehicles = { hlf1: 'HLF 1', dlk: 'Drehleiter', hlf2: 'HLF 2', gwr2: 'GWR-2' };
  const recipients = ['Melder', vehicles.hlf1, vehicles.dlk, vehicles.hlf2, vehicles.gwr2];
  const measures = {
    binding: 'Binden', support: 'Betreuen',
    medical: 'Medizinische Erstversorgung', rolling: 'Gegen Wegrollen sichern',
    sliding: 'Gegen Wegrutschen sichern', fire: 'Brandschutz sicherstellen',
    stabilization: 'Stabilisieren', traffic: 'Verkehr absichern', technical: 'Technische Rettung',
    pneumatic: 'Pneumatik', hydraulic: 'Hydraulik'
  };
  const counted = ['medical', 'technical'];
  const methods = ['pneumatic', 'hydraulic'];
  const slots = [1, 2, 3];
  const sessions = new Map();
  const missed = new Map();
  let active = null;
  let showing = false;
  let reportId = null;
  let reportRequest = 0;
  let listedOrders = '';
  const orderForm = el('commandOrdersForm');

  function node(tag, text) {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    return item;
  }

  function button(label, data) {
    const item = node('button', label);
    item.type = 'button';
    item.className = 'action-secondary';
    Object.assign(item.dataset, data);
    return item;
  }

  function ea(number, sheet) {
    return 'EA ' + number + (sheet.sections[number].name ? ' · ' + sheet.sections[number].name : '');
  }

  function newOrder() {
    return { id: crypto.randomUUID(), expected: null, recipient: '', task: '' };
  }

  function activeOrderIds(sheet) {
    return sheet.order_ids.filter(id => Object.hasOwn(sheet.orders, id));
  }

  function measureCount(section, key) {
    return section[key + '_count'] ?? Number(Boolean(section.measures[key]));
  }

  function visibleMeasures(section) {
    return Object.keys(measures).filter(key => {
      if (counted.includes(key)) return measureCount(section, key) > 0;
      return section.measures[key] && (!methods.includes(key) || measureCount(section, 'technical') > 0);
    });
  }

  function inactiveSections(sheet) {
    return slots.filter(n => n > sheet.section_count && (sheet.sections[n].name ||
      Object.values(sheet.sections[n].measures).some(Boolean) || counted.some(key => measureCount(sheet.sections[n], key) > 0) ||
      Object.values(sheet.vehicles).includes(n)));
  }

  let owner = {}, inTeam = false, previousView = false, split = false;
  function setExercise(next, targets = []) {
    owner = { next, targets };
    if (!inTeam) activate(next, targets);
  }

  function enterTeam(next, targets) {
    if (!inTeam) previousView = { showing, split };
    inTeam = true;
    activate(next, targets);
    switchView(true);
  }

  function leaveTeam() {
    if (!inTeam) return;
    if (active) {
      // A team member must load a fresh, authorized sheet when returning.
      active.generation++;
      active.sheet = null;
      if (!pending(active.id, active.run)) sessions.delete(active.id);
    }
    inTeam = false;
    activate(owner.next, owner.targets);
    switchView(previousView.showing, previousView.split);
  }

  function activate(next, targets = []) {
    const run = next?.run_no ?? 1;
    const old = next && sessions.get(next.id);
    if (old && old.run !== run) {
      if (old.run > run) return;
      // Preserve unfinished entries from each run separately, without replaying them.
      if (pending(old.id, old.run)) missed.set(copyKey(old), old);
      sessions.delete(old.id);
    }
    const restart = active && active.id === next?.id && active.run !== run;
    const keepOpen = restart && showing;
    const title = next ? next.title + ' · Durchlauf ' + run : '';
    if (!restart && active && next?.id === active.id) {
      el('commandExerciseTitle').textContent = title;
      active.title = next.title;
      active.targets = targets;
      if (showing && active.sheet) renderRecon(active);
      notifyPending();
      return;
    }
    active = null;
    showing = false;
    if (next) {
      if (!sessions.has(next.id)) sessions.set(next.id, { id: next.id, run, team:inTeam, queue: [], sheet: null, section: 1, generation: 0,
        reading: false, writing: false, order: newOrder(), names: {}, readError: '', notice: '' });
      active = sessions.get(next.id);
      active.title = next.title;
      active.targets = targets;
    }
    listedOrders = '';
    el('reconExtra').open = false;
    el('commandExerciseTitle').textContent = title;
    el('commandNavigation').hidden = !active;
    switchView(keepOpen);
  }

  const wide = matchMedia('(min-width: 62rem)');
  wide.addEventListener('change', () => { if (!wide.matches && split) switchView(true); });
  el('showSplit').addEventListener('click', () => switchView(true, true));
  function switchView(open, dual = false) {
    showing = Boolean(active && open);
    el('commandSheet').hidden = !showing;
    if (!inTeam) {
      split = Boolean(dual && wide.matches && active);
      el('exerciseView').classList.toggle('live-split', split);
      el('showSplit').setAttribute('aria-pressed', String(split));
    }
    el('patientWorkspace').hidden = showing && !split;
    el('showLivePatients').setAttribute('aria-pressed', String(!showing));
    el('showCommandSheet').setAttribute('aria-pressed', String(showing && !split));
    if (showing) {
      render();
      void refresh();
    } else notifyPending();
  }

  function assignFormText(input, value) {
    if (input.value !== value) input.value = value;
  }

  // Saved target lines and written instructions can coexist in the same order.
  function reconAssignments(sheet) {
    const result = new Map(recipients.map(recipient => [recipient, { selected: new Set(), other: 0 }]));
    for (const id of activeOrderIds(sheet)) {
      const {recipient, task} = sheet.orders[id];
      const assignment = result.get(recipient);
      if (!assignment) continue;
      let hasOther = false;
      for (const line of task.split(/\r\n|\r|\n/)) {
        const text = line.trim();
        if (!text) continue;
        const match = /^(Umfeld|Beispiel-Pkw|Bus · (?:5|10) Personen|(?:PKW|Lkw|Einklemmung) (?=[0-9]*[1-9])[0-9]{2,}) erkunden$/.exec(text);
        if (match) assignment.selected.add(match[1]);
        else hasOther = true;
      }
      if (hasOther) assignment.other++;
    }
    return result;
  }

  const reconRows = el('reconRows');
  const reconControls = new Map();
  for (const recipient of recipients) {
    const row = reconRows.insertRow();
    row.dataset.recipient = recipient;
    const title = node('th', recipient);
    title.scope = 'row';
    const cell = node('td');
    const group = node('div');
    group.className = 'recon-options';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Erkundungsziele für ' + recipient);
    const other = node('small');
    other.className = 'recon-other';
    cell.append(group, other);
    row.append(title, cell);
    reconControls.set(recipient, { row, group, other });
  }

  function renderRecon(state) {
    const assignments = reconAssignments(state.sheet);
    const available = [...state.targets, 'Umfeld'];
    for (const [recipient, { row, group, other }] of reconControls) {
      const { selected, other: otherCount } = assignments.get(recipient);
      row.hidden = recipient === vehicles.gwr2 && !state.sheet.include_gwr2;
      const options = [...new Set(['', ...available, ...selected])];
      const signature = JSON.stringify(options);
      if (group.dataset.options !== signature) {
        const focused = document.activeElement;
        const restoreFocus = group.contains(focused);
        const existing = new Map(Array.from(group.children, btn => [btn.dataset.reconTarget, btn]));
        group.replaceChildren(...options.map(target => {
          if (existing.has(target)) return existing.get(target);
          const btn = button(target || 'Frei', { recipient, reconTarget: target });
          btn.setAttribute('aria-label', recipient + ' · ' + (target || 'Keine Erkundungsziele'));
          return btn;
        }));
        group.dataset.options = signature;
        if (restoreFocus) (focused.isConnected ? focused : group.firstElementChild).focus({preventScroll:true});
      }
      for (const btn of group.children) {
        const target = btn.dataset.reconTarget;
        const pressed = String(target ? selected.has(target) : !selected.size);
        if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
      }
      const notes = [];
      if (otherCount) notes.push(otherCount === 1 ? '1 Freitextauftrag' : otherCount + ' Freitextaufträge');
      const retired = [...selected].filter(target => !available.includes(target));
      if (retired.length) notes.push('Nicht mehr im Szenario: ' + retired.join(', '));
      const note = notes.join(' · ');
      other.hidden = !note;
      if (other.textContent !== note) other.textContent = note;
    }
  }

  function renderOrders(state) {
    const { sheet, order } = state;
    const ids = activeOrderIds(sheet);
    const signature = JSON.stringify([state.id, ids, sheet.orders]);
    if (signature !== listedOrders) {
      listedOrders = signature;
      el('commandOrders').replaceChildren(...ids.map(id => {
        const entry = sheet.orders[id];
        const li = node('li');
        const text = node('div');
        text.append(node('strong', entry.recipient), node('p', entry.task));
        const actions = node('div');
        actions.className = 'command-row-actions';
        for (const [action, label] of [['editOrder','Bearbeiten'],['deleteOrder','Entfernen']]) {
          const btn = button(label, { [action]: id });
          btn.setAttribute('aria-label', label + ' · Auftrag an ' + entry.recipient);
          actions.append(btn);
        }
        li.append(text, actions);
        return li;
      }));
      el('commandOrders').hidden = !ids.length;
    }
    const selector = el('commandRecipientSelect');
    const gwr = selector.querySelector('[value="GWR-2"]');
    gwr.hidden = gwr.disabled = !sheet.include_gwr2;
    const custom = order.other || (order.recipient && (!recipients.includes(order.recipient) || (order.recipient === vehicles.gwr2 && !sheet.include_gwr2)));
    selector.value = custom ? '__other' : order.recipient;
    el('commandOtherRecipient').hidden = !custom;
    const recipient = orderForm.elements.recipient;
    recipient.disabled = !custom;
    recipient.required = Boolean(custom);
    assignFormText(recipient, custom ? order.recipient : '');
    assignFormText(orderForm.elements.task, order.task);
    el('commandOrderSave').textContent = order.expected ? 'Änderungen speichern' : 'Auftrag hinzufügen';
    el('commandCancelOrder').hidden = !(order.expected || order.other || order.recipient || order.task);
  }

  function render() {
    if (!active || !showing) return notifyPending();
    const { sheet, writing, readError } = active;
    el('commandRetry').hidden = !readError;
    el('pendingBox').hidden = !active.queue.length;
    el('pendingText').textContent = 'Beim Abgleich bleibt die Erfassungszeit erhalten.';
    el('sendQueue').disabled = writing || navigator.onLine === false;
    el('discardQueue').disabled = writing;
    el('commandJumps').hidden = !sheet;
    el('commandInputs').hidden = !sheet;
    el('commandInputs').disabled = writing || !sheet?.editable;
    el('commandGwrChoice').hidden = !sheet;
    el('commandGwr2').disabled = writing || !sheet?.editable;
    el('undoSheet').disabled = writing || !sheet?.editable || !sheet.undo_id || Boolean(active.queue.length) || navigator.onLine === false;
    if (!sheet) return updateStatus();
    window.MoinLeadership.render(el('commandLeadership'),sheet,
      (key, value) => save(['leadership',key], value, sheet.leadership?.[key] ?? null), active.targets, writing);
    active.section = Math.min(active.section, sheet.section_count);
    el('commandGwr2').checked = sheet.include_gwr2;
    for (const btn of el('commandCount').children) btn.setAttribute('aria-pressed', String(+btn.dataset.count === sheet.section_count));
    const names = slots.filter(n => n <= sheet.section_count && sheet.sections[n].name).map(n => ea(n, sheet));
    const legend = el('commandSectionNames');
    const signature = JSON.stringify(names);
    if (legend.dataset.names !== signature) {
      legend.replaceChildren(...names.map(name => node('li', name)));
      legend.dataset.names = signature;
      legend.hidden = !names.length;
    }
    for (const row of el('commandVehicles').children) {
      const key = row.dataset.row;
      row.hidden = key === 'gwr2' && !sheet.include_gwr2;
      const number = sheet.vehicles[key];
      for (const btn of row.querySelectorAll('button')) {
        const target = +btn.dataset.to;
        btn.hidden = target > sheet.section_count;
        btn.setAttribute('aria-pressed', String(target === (number > sheet.section_count ? 0 : number || 0)));
        btn.title = vehicles[key] + ' · ' + (target ? ea(target,sheet) : 'Nicht zugeordnet');
      }
    }
    const hidden = inactiveSections(sheet);
    el('commandRetained').hidden = !hidden.length && (sheet.include_gwr2 || !sheet.vehicles.gwr2);
    el('commandRetained').textContent = [
      hidden.length ? hidden.map(n => 'EA ' + n).join(', ') + ' ausgeblendet. Beim Erhöhen der Abschnittszahl erscheinen die Einträge wieder.' : '',
      !sheet.include_gwr2 && sheet.vehicles.gwr2 ? 'Die Zuordnung des GWR-2 bleibt für die erneute Auswahl gespeichert.' : ''
    ].filter(Boolean).join(' ');
    const nameSelector = el('commandNameSection');
    if (nameSelector.options.length !== sheet.section_count) {
      nameSelector.replaceChildren(...slots.slice(0, sheet.section_count).map(n => new Option('EA ' + n, n)));
    }
    nameSelector.value = active.section;
    const section = sheet.sections[active.section];
    assignFormText(el('commandSectionName'), active.names[active.section]?.value ?? section.name);
    el('commandNameForm').querySelector('button').disabled = writing || !active.names[active.section];
    renderMatrix(sheet);
    renderRecon(active);
    renderOrders(active);
    updateStatus();
  }

  async function refresh() {
    const state = active;
    if (!state || !showing || (!inTeam && el('exerciseView').hidden) || state.reading || state.writing) return;
    if (state.queue.length) {
      if (!state.blocked) await flush(state);
      return;
    }
    state.reading = true;
    const generation = state.generation;
    try {
      const result = await call({ p_session: state.id, p_change: null });
      if (state.generation !== generation) return;
      if (state.run !== result.run_no) {
        if (state === active) activate({id: state.id, title:state.title, run_no:result.run_no}, state.targets);
        return;
      }
      state.sheet = result;
      state.readError = '';
      // Another observer may already have filled a goal since our last view.
      if (state.goalDraft && state === active && showing && result.editable) {
        const suggestion = state.goalDraft;
        delete state.goalDraft;
        render();
        window.MoinLeadership.focusGoal(el('commandLeadership'),suggestion);
      }
    } catch (error) {
      if (state.generation === generation) state.readError = 'Bogen konnte nicht aktualisiert werden. ' + error.message;
    } finally {
      state.reading = false;
      if (active === state) render();
    }
  }

  // Keep the owner's offline edits in this tab only. Never replay a different run.
  function stage(state, path, value, expected, onSuccess, observed_at) {
    if (state.team || !path || ['orders','recon_targets'].includes(path[0])) {
      state.notice = 'Für diese Änderung ist eine Verbindung erforderlich.';
      render();
      return;
    }
    const sheet = state.sheet;
    if (path[0] === 'leadership') sheet.leadership ??= {};
    const parent = path.slice(0,-1).reduce((obj, key) => obj[key], sheet);
    const key = path.at(-1);
    parent[key] = value;
    if (key === 'technical_count' || key === 'medical_count') parent.measures[key.split('_')[0]] = value > 0;
    state.queue.push({path, value, expected, run_no:state.run, observed_at, queued:true});
    onSuccess?.(state);
    if (!state.blocked) state.notice = '';
    render();
  }

  async function flush(state) {
    if (!state?.queue.length || state.writing || state !== active || state.team || navigator.onLine === false) return;
    state.generation++;
    state.writing = true;
    state.readError = state.notice = '';
    render();
    try {
      while (state.queue.length && state === active && !inTeam) {
        const response = await call({p_session:state.id,p_change:state.queue[0]});
        if (response.run_no !== state.run) {
          if (state === active) activate({id:state.id,title:state.title,run_no:response.run_no},state.targets);
          return;
        }
        state.queue.shift();
        if (!state.queue.length) {
          state.blocked = false;
          state.sheet = response;
          state.notice = '';
        }
      }
    } catch (error) {
      state.blocked = true;
      if (error.code === '40001' && state === active) {
        try {
          const fresh = await call({p_session:state.id,p_change:null});
          if (state === active && fresh.run_no > state.run) {
            activate({id:state.id,title:state.title,run_no:fresh.run_no},state.targets);
            return;
          }
        } catch { /* Keep the queue available for a manual retry. */ }
      }
      state.notice = 'Abgleich angehalten. ' + error.message + ' Bitte den Stand vor dem Verwerfen der offenen Einträge prüfen.';
    } finally {
      state.writing = false;
      if (state === active) render();
      else updateStatus();
    }
  }

  function draftLines(s) {
    if (s.team) return ['Frühere Team-Eingaben können hier nicht angezeigt werden.'];
    const lines = [];
    if (orderDraft(s.order)) lines.push('Auftrag · ' + s.order.recipient + ' · ' + s.order.task);
    for (const [n,draft] of Object.entries(s.names)) lines.push('EA ' + n + ' · Bezeichnung · ' + draft.value);
    for (const [key,text] of window.MoinLeadership.draftEntries(draftSheet(s))) {
      lines.push(window.MoinLeadership.label(key) + ' · ' + text);
    }
    for (const change of s.queue) {
      const [group,key,field,measure] = change.path;
      const title = group === 'vehicles' ? vehicles[key] : group === 'sections' ?
        'EA ' + key + ' · ' + (measures[measure ?? field.replace('_count','')] || 'Bezeichnung') :
        group === 'leadership' ? window.MoinLeadership.label(key) :
        group === 'include_gwr2' ? 'GWR-2' : 'Abschnittszahl';
      const value = group === 'leadership' ? window.MoinLeadership.format(key,change.value) :
        typeof change.value === 'boolean' ? (change.value ? 'Ja' : 'Nein') :
        group === 'vehicles' ? (change.value ? 'EA ' + change.value : 'Frei') : change.value ?? 'Entfernt';
      const time = new Date(change.observed_at).toLocaleString('de-DE',{timeZone:'Europe/Berlin', timeZoneName:'short'});
      lines.push(time + ' · ' + title + ' · ' + value);
    }
    return lines;
  }

  function downloadDraft(id,run) {
    const s = [...sessions.values(), ...missed.values()].find(s => s.id === id && s.run === Number(run));
    if (!s || s.team || s.writing) return false;
    const lines = draftLines(s);
    if (!lines.length) return false;
    const heading = ['MoinSim · Lokale Eingaben · Speicherung nicht bestätigt', s.title + ' · Durchlauf ' + s.run, ''];
    const blob = new Blob(['\uFEFF', [...heading,...lines].join('\r\n')], {type:'text/plain;charset=utf-8'});
    const link = node('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'MoinSim-Entwurf-Durchlauf-' + s.run + '.txt';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    return true;
  }

  function reviewMissed(id, run) {
    const copies = [...missed.values()].filter(s => s.id === id && (run == null || s.run === Number(run)));
    if (!copies.length) return false;
    const dialog = el('offlineReview');
    el('offlineTitle').textContent = 'Lokale Eingaben · ' + copies[0].title;
    const root = el('offlineSummary');
    root.replaceChildren(node('p','Diese Angaben wurden nicht in den nächsten Durchlauf übernommen. Bei Bedarf vor dem Verwerfen separat notieren.'));
    for (const old of copies) {
      root.append(node('h3','Durchlauf ' + old.run));
      for (const line of draftLines(old)) root.append(node('p',line));
      const remove = button('Lokale Kopie von Durchlauf ' + old.run + ' verwerfen', {});
      remove.disabled = old.writing;
      remove.addEventListener('click', () => {
        if (!confirm('Lokale Eingaben von Durchlauf ' + old.run + ' dauerhaft verwerfen?')) return;
        missed.delete(copyKey(old));
        window.MoinLeadership.discardDrafts(draftSheet(old));
        if (!reviewMissed(id,run)) {
          root.replaceChildren();
          dialog.close();
        }
        updateStatus();
      });
      root.append(remove);
    }
    if (!dialog.open) dialog.showModal();
    return true;
  }
  el('reviewOffline').addEventListener('click', () => reviewMissed(active?.id));
  el('closeOffline').addEventListener('click', () => el('offlineReview').close());
  el('sendQueue').addEventListener('click', () => void flush(active));
  el('discardQueue').addEventListener('click', () => {
    if (!active || active.writing || !confirm('Noch nicht bestätigte Änderungen in diesem Tab verwerfen und den gespeicherten Stand laden?')) return;
    active.queue = [];
    active.blocked = false;
    active.sheet = null;
    active.notice = '';
    render();
    void refresh();
  });
  window.addEventListener('offline', () => { render(); notifyPending(); });
  window.addEventListener('online', () => {
    render();
    notifyPending();
    if (active?.queue.length && !active.blocked) void flush(active);
    else void refresh();
  });
  window.addEventListener('beforeunload', event => {
    if (pendingAll().length) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  async function save(path, value, expected, onSuccess, onConflict) {
    const state = active;
    if (!state?.sheet?.editable || state.writing) return;
    const observed_at = new Date().toISOString();
    if (navigator.onLine === false || state.queue.length) {
      state.generation++;
      stage(state,path,value,expected,onSuccess,observed_at);
      if (state.queue.length && !state.blocked) await flush(state);
      return;
    }
    state.writing = true;
    state.generation++;
    state.readError = state.notice = '';
    render();
    try {
      const change = path ? {path,value,expected} : {undo:value};
      const response = await call({ p_session: state.id, p_change: {...change, run_no:state.run, observed_at, queued:false} });
      if (response.run_no !== state.run) {
        if (state === active) activate({id:state.id,title:state.title,run_no:response.run_no},state.targets);
        return;
      }
      if (state.team && state !== active) return;
      state.sheet = response;
      onSuccess?.(state);
      state.notice = '';
    } catch (error) {
      if ((navigator.onLine === false || error.message.includes('momentan nicht erreichbar')) && !state.team && path && !['orders','recon_targets'].includes(path[0])) {
        stage(state,path,value,expected,onSuccess,observed_at);
        state.blocked = true;
        state.notice = 'Verbindung unterbrochen. Bei erneuter Verbindung bitte abgleichen.';
        return;
      }
      state.notice = 'Speichern nicht bestätigt. Bitte erneut versuchen. ' + error.message;
      if (error.code === '40001') {
        try {
          const fresh = await call({ p_session: state.id, p_change: null });
          if (state.run !== fresh.run_no) {
            if (state === active) activate({id:state.id,title:state.title,run_no:fresh.run_no},state.targets);
            return;
          }
          state.sheet = fresh;
          onConflict?.(state);
          state.notice = 'Der Eintrag wurde auf einem anderen Gerät geändert. Prüfe den aktuellen Stand vor dem erneuten Speichern.';
        } catch { state.readError = 'Geänderter Stand konnte nicht geladen werden. Bitte erneut laden.'; }
      }
    } finally {
      state.writing = false;
      if (state === active) render();
      else updateStatus();
    }
  }

  for (const n of slots) el('commandCount').append(button(String(n), { count: n }));
  for (const [key,label] of Object.entries(vehicles)) {
    const row = node('div');
    row.className = 'command-vehicle';
    row.dataset.row = key;
    const control = node('div');
    control.className = 'command-segments command-assignment';
    control.setAttribute('role','group');
    control.setAttribute('aria-label',label + ' zuordnen');
    for (const n of [0,...slots]) {
      const btn = button(n ? 'EA ' + n : 'Frei', { vehicle:key, to:n });
      control.append(btn);
    }
    row.append(node('strong',label),control);
    el('commandVehicles').append(row);
  }
  const matrix = el('commandMatrix');
  const header = matrix.tHead.rows[0];
  const measureRows = new Map();

  for (const n of slots) {
    const cell = node('th');
    cell.scope = 'col';
    cell.append(node('strong', 'EA ' + n), node('span'), node('small'));
    header.append(cell);
  }
  for (const [key, label] of Object.entries(measures)) {
    const row = matrix.tBodies[0].insertRow();
    const title = node('th', label);
    title.scope = 'row';
    row.append(title);
    if (methods.includes(key)) row.className = 'command-method';
    measureRows.set(key, row);
    for (const n of slots) {
      const cell = row.insertCell();
      if (counted.includes(key)) {
        const stepper = node('div');
        stepper.className = 'command-stepper';
        const value = node('output');
        Object.assign(value.dataset, { counter: key, section: n });
        value.setAttribute('aria-label', label + ' · EA ' + n);
        const change = step => {
          const btn = button(step > 0 ? '+' : '−', { counter: key, step, section: n });
          btn.setAttribute('aria-label', label + ' · EA ' + n + (step > 0 ? ' um eins erhöhen' : ' um eins verringern'));
          return btn;
        };
        stepper.append(change(-1), value, change(1));
        cell.append(stepper);
      } else {
        const wrap = node('label');
        const input = node('input');
        input.type = 'checkbox';
        Object.assign(input.dataset, { measure: key, section: n });
        input.setAttribute('aria-label', label + ' · EA ' + n);
        wrap.append(input);
        cell.append(wrap);
      }
    }
  }

  function renderMatrix(sheet) {
    const sections = slots.slice(0, sheet.section_count);
    for (const n of slots) {
      const column = header.cells[n];
      column.hidden = n > sheet.section_count;
      const section = sheet.sections[n];
      column.children[1].textContent = section.name;
      column.children[2].textContent = Object.keys(vehicles)
        .filter(k => (k !== 'gwr2' || sheet.include_gwr2) && sheet.vehicles[k] === n)
        .map(k => vehicles[k]).join(' · ');
    }
    for (const [key, row] of measureRows) {
      const method = methods.includes(key);
      row.hidden = method && !sections.some(n => measureCount(sheet.sections[n], 'technical') > 0);
      for (const n of slots) {
        const cell = row.cells[n];
        cell.hidden = n > sheet.section_count;
        const section = sheet.sections[n];
        if (counted.includes(key)) {
          const count = measureCount(section, key);
          const value = cell.querySelector('output');
          if (value.value !== String(count)) value.value = String(count);
          cell.querySelector('[data-step="-1"]').disabled = count === 0;
          cell.querySelector('[data-step="1"]').disabled = count === Number.MAX_SAFE_INTEGER;
        } else {
          const input = cell.querySelector('input');
          input.disabled = method && measureCount(section, 'technical') === 0;
          input.checked = !input.disabled && section.measures[key];
        }
      }
    }
  }

  el('showLivePatients').addEventListener('click', () => switchView(false));
  el('showCommandSheet').addEventListener('click', () => switchView(true));
  el('undoSheet').addEventListener('click', () => {
    const id = active?.sheet?.undo_id;
    if (id && confirm('Letzte gespeicherte Änderung am Bogen rückgängig machen? Das kann auch ein Eintrag eines anderen Beobachters sein.')) {
      void save(null,id);
    }
  });
  el('commandRetry').addEventListener('click', refresh);
  el('commandJumps').addEventListener('click', event => {
    const target = event.target.closest('[data-jump]')?.dataset.jump;
    if (target) { el(target).focus({preventScroll:true}); el(target).scrollIntoView({block:'start'}); }
  });
  el('commandCount').addEventListener('click', event => {
    const btn = event.target.closest('[data-count]');
    if (btn && +btn.dataset.count !== active.sheet.section_count)
      void save(['section_count'], +btn.dataset.count, active.sheet.section_count);
  });
  el('commandGwr2').addEventListener('change', event => { void save(['include_gwr2'], event.target.checked, active.sheet.include_gwr2); });
  el('commandNameSection').addEventListener('change', event => {
    active.section = Number(event.target.value);
    render();
  });

  function assignVehicle(btn) {
    if (!btn || btn.hidden || !active?.sheet || active.writing) return;
    const { vehicle, to } = btn.dataset;
    const value = Number(to) || null;
    if (value !== active.sheet.vehicles[vehicle]) void save(['vehicles',vehicle],value,active.sheet.vehicles[vehicle]);
  }
  // The segmented selector supports a tap, keyboard click, or a horizontal drag across one row.
  let drag = null;
  let dragged = false;
  el('commandVehicles').addEventListener('pointerdown', event => {
    const btn = event.target.closest('[data-vehicle]');
    dragged = false;
    if (btn && event.isPrimary && event.button === 0) drag = { id:event.pointerId, x:event.clientX, vehicle:btn.dataset.vehicle };
  });
  el('commandVehicles').addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const start = drag;
    drag = null;
    if (Math.abs(event.clientX - start.x) < 10) return;
    dragged = true;
    const btn = document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-vehicle]');
    if (btn?.dataset.vehicle === start.vehicle) assignVehicle(btn);
  });
  el('commandVehicles').addEventListener('pointercancel', () => { drag = null; });
  el('commandVehicles').addEventListener('click', event => {
    if (!dragged || event.detail === 0) assignVehicle(event.target.closest('[data-vehicle]'));
    dragged = false;
  });
  matrix.addEventListener('change', event => {
    const { measure, section } = event.target.dataset;
    if (measure) void save(['sections', section, 'measures', measure], event.target.checked, Boolean(active.sheet.sections[section].measures[measure]));
  });
  matrix.addEventListener('click', event => {
    const btn = event.target.closest('button[data-counter]');
    if (!btn || btn.disabled) return;
    const { counter, step, section } = btn.dataset;
    const count = measureCount(active.sheet.sections[section], counter);
    void save(['sections', section, counter + '_count'], count + Number(step), count);
  });

  el('commandSectionName').addEventListener('input', event => {
    const n = active.section;
    const draft = active.names[n] ?? { expected:active.sheet.sections[n].name };
    draft.value = event.target.value;
    if (draft.value === active.sheet.sections[n].name) delete active.names[n];
    else active.names[n] = draft;
    render();
  });
  el('commandNameForm').addEventListener('submit', event => {
    event.preventDefault();
    const n = active.section;
    const draft = active.names[n];
    if (draft) void save(['sections',String(n),'name'], draft.value.trim(),draft.expected,
      state => { delete state.names[n]; },
      state => { draft.expected = state.sheet.sections[n].name; });
  });
  el('commandRecipientSelect').addEventListener('change', event => {
    active.order.other = event.target.value === '__other';
    active.order.recipient = active.order.other ? '' : event.target.value;
    renderOrders(active);
    updateStatus();
    if (active.order.other) orderForm.elements.recipient.focus();
  });
  function changeRecon(recipient, expected, target, source) {
    if (!active?.sheet?.editable || active.writing || (recipient === vehicles.gwr2 && !active.sheet.include_gwr2)) return;
    const next = new Set(expected);
    if (source !== undefined) {
      if (source === target || (source && !next.delete(source))) return;
      if (target) next.add(target);
    } else if (!target) next.clear();
    else if (!next.delete(target)) next.add(target);
    if (target && next.has(target) && !expected.has(target) && target !== 'Umfeld' && !active.targets.includes(target)) return;
    if (next.size === expected.size && [...next].every(value => expected.has(value))) return;
    const state = active;
    const {row, group} = reconControls.get(recipient);
    const focused = document.activeElement;
    const hadFocus = group.contains(focused);
    void save(['recon_targets', recipient], [...next], [...expected]).then(() => {
      if (hadFocus && state === active && showing && !row.hidden && !el('exerciseView').hidden && document.activeElement === document.body) {
        (focused.isConnected ? focused : group.firstElementChild).focus({preventScroll:true});
      }
    });
  }

  let reconDrag = null;
  let suppressReconClick = false;
  reconRows.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    reconDrag = null;
    suppressReconClick = false;
    const btn = event.target.closest('button[data-recon-target]');
    if (!btn || !active?.sheet || active.writing) return;
    const {recipient, reconTarget} = btn.dataset;
    reconDrag = { state: active, id: event.pointerId, x: event.clientX, y: event.clientY,
      recipient, source: reconTarget, expected: reconAssignments(active.sheet).get(recipient).selected };
  });
  reconRows.addEventListener('pointerup', event => {
    if (reconDrag?.id !== event.pointerId) return;
    const start = reconDrag;
    reconDrag = null;
    const distance = Math.abs(event.clientX - start.x);
    if (Math.max(distance, Math.abs(event.clientY - start.y)) < 10) return;
    suppressReconClick = true;
    if (distance < Math.abs(event.clientY - start.y) || active !== start.state) return;
    const btn = document.elementFromPoint(event.clientX, event.clientY)?.closest('button[data-recon-target]');
    if (btn?.dataset.recipient === start.recipient) changeRecon(start.recipient, start.expected, btn.dataset.reconTarget, start.source);
  });
  reconRows.addEventListener('pointercancel', event => {
    if (reconDrag?.id === event.pointerId) {
      reconDrag = null;
      suppressReconClick = true;
    }
  });
  reconRows.addEventListener('click', event => {
    const btn = event.target.closest('button[data-recon-target]');
    if (btn && active?.sheet && (!suppressReconClick || event.detail === 0)) {
      const {recipient, reconTarget} = btn.dataset;
      changeRecon(recipient, reconAssignments(active.sheet).get(recipient).selected, reconTarget);
    }
    suppressReconClick = false;
  });
  orderForm.addEventListener('input', updateStatus);
  el('commandLeadership').addEventListener('input', updateStatus);
  el('commandLeadership').addEventListener('click', updateStatus);
  orderForm.elements.recipient.addEventListener('input', () => {
    active.order.other = true;
    active.order.recipient = orderForm.elements.recipient.value;
    el('commandCancelOrder').hidden = false;
  });
  orderForm.elements.task.addEventListener('input', () => {
    active.order.task = orderForm.elements.task.value;
    el('commandCancelOrder').hidden = false;
  });
  orderForm.addEventListener('submit', event => {
    event.preventDefault();
    const draft = active.order;
    const value = { recipient:draft.recipient.trim(), task:draft.task.trim() };
    if (!value.recipient || !value.task) {
      active.notice = 'Bitte Empfänger und Erkundungsauftrag eintragen.';
      render();
      return;
    }
    void save(['orders',draft.id],value,draft.expected,
      state => { state.order = newOrder(); },
      state => { draft.expected = state.sheet.orders[draft.id] ?? null; });
  });
  el('commandCancelOrder').addEventListener('click', () => { active.order = newOrder(); render(); });
  el('commandOrders').addEventListener('click', event => {
    const btn = event.target.closest('button');
    if (!btn) return;
    const id = btn.dataset.editOrder || btn.dataset.deleteOrder, order = active.sheet.orders[id];
    if (!order) return;
    if (btn.dataset.editOrder) {
      const draft = active.order;
      if ((draft.recipient || draft.task) && draft.id !== id && !confirm('Ungespeicherten Auftragsentwurf verwerfen?')) return;
      if (draft.id !== id) active.order = { id, expected:order, ...order };
      render();
      el('commandRecipientSelect').focus();
    } else if (confirm('Erkundungsauftrag an „' + order.recipient + '“ entfernen?')) {
      void save(['orders',id],null,order,state => { if (state.order.id === id) state.order = newOrder(); });
    }
  });

  function showReport(sheet) {
    const body = el('archiveCommandBody');
    body.replaceChildren(node('h3','Erkundungsaufträge'));
    const orders = activeOrderIds(sheet);
    if (orders.length) {
      const list = node('ol');
      for (const id of orders) {
        const entry = sheet.orders[id], item = node('li');
        item.append(node('strong',entry.recipient),document.createTextNode(' · ' + entry.task));
        list.append(item);
      }
      body.append(list);
    } else body.append(node('p','Keine Erkundungsaufträge erfasst.'));
    body.append(node('h3','Einsatzabschnitte'));
    function section(n, parent) {
      const block = node('section');
      const assigned = Object.keys(vehicles).filter(k => (k !== 'gwr2' || sheet.include_gwr2) && sheet.vehicles[k] === n);
      block.append(node('h4',ea(n,sheet)),node('p',assigned.length ? assigned.map(k => vehicles[k]).join(' · ') : 'Keine Fahrzeuge zugeordnet.'));
      const items = visibleMeasures(sheet.sections[n]);
      if (items.length) {
        const list = node('ul');
        for (const key of items) {
          const detail = counted.includes(key) ? ' · ' + measureCount(sheet.sections[n], key) + ' ×' : '';
          list.append(node('li', measures[key] + detail));
        }
        block.append(list);
      } else block.append(node('p','Keine Maßnahmen erfasst.'));
      parent.append(block);
    }
    for (let n=1;n<=sheet.section_count;n++) section(n,body);
    const free = Object.keys(vehicles).filter(k => (k !== 'gwr2' || sheet.include_gwr2) &&
      (!sheet.vehicles[k] || sheet.vehicles[k] > sheet.section_count));
    if (free.length) body.append(node('p','Ohne aktiven Abschnitt: ' + free.map(k=>vehicles[k]).join(' · ')));
    const hidden = inactiveSections(sheet);
    if (hidden.length) {
      const extra = node('details');
      extra.append(node('summary','Ausgeblendete Abschnitte'));
      hidden.forEach(n=>section(n,extra));
      body.append(extra);
    }
    const leadership = node('div');
    window.MoinLeadership.render(leadership,sheet,null);
    if (leadership.textContent) body.append(node('h3','Zugführung'),leadership);
  }

  async function loadReport() {
    const id = reportId;
    const generation = ++reportRequest;
    if (!id || !el('archiveCommand').open) return;
    const body = el('archiveCommandBody');
    body.textContent = 'Bogen wird geladen …';
    try {
      const sheet = await call({p_session:id,p_change:null});
      if (generation === reportRequest && id === reportId) showReport(sheet);
    } catch (error) {
      if (generation === reportRequest && id === reportId) body.textContent = 'Bogen konnte nicht geladen werden. ' + error.message;
    }
  }
  el('archiveCommand').addEventListener('toggle', loadReport);
  function setReport(id) {
    reportId = id;
    reportRequest++;
    const panel = el('archiveCommand');
    panel.open = false;
    panel.hidden = !id;
    el('archiveCommandBody').replaceChildren();
  }
  const copyKey = s => s.id + ':' + s.run;
  const draftSheet = s => s.sheet ?? {session_id:s.id, run_no:s.run};
  function orderDraft(order) {
    return order.recipient !== (order.expected?.recipient ?? '') || order.task !== (order.expected?.task ?? '');
  }

  function draftCount(s) {
    const sheet = draftSheet(s);
    return Object.keys(s.names).length + Number(orderDraft(s.order)) +
      window.MoinLeadership.draftEntries(sheet).length;
  }

  function pendingAll() {
    const items = [];
    function add(s, held) {
      const count = s.queue.length + draftCount(s) || Number(s.writing);
      if (count) items.push({id:s.id, title:s.title, run:s.run, count, writing:s.writing, missed:held, team:s.team});
    }
    sessions.forEach(s => add(s,false));
    missed.forEach(s => add(s,true));
    return items;
  }
  function pending(id, run) {
    return pendingAll().some(s => s.id === id && (run == null || s.run === Number(run)));
  }
  let published = '';
  function notifyPending() {
    for (const [key,s] of missed) {
      if (!s.writing && !s.queue.length && !draftCount(s)) missed.delete(key);
    }
    const signature = JSON.stringify([navigator.onLine, pendingAll()]);
    if (signature !== published) {
      published = signature;
      document.dispatchEvent(new Event('commandstatuschange'));
    }
  }

  function updateStatus() {
    notifyPending();
    if (!active || !showing) return;
    const {sheet, writing, readError, notice, queue} = active;
    const drafts = draftCount(active);
    const offline = navigator.onLine === false;
    const held = [...missed.values()].filter(s => s.id === active.id).length;
    el('reviewOffline').hidden = !held;
    const messages = [];
    if (offline) messages.push('Offline.');
    if (writing) messages.push('Speichert …');
    else if (readError || notice) messages.push(readError || notice);
    else if (!sheet) messages.push('Bogen wird geladen …');
    else if (offline && inTeam) messages.push('Zum Speichern bitte wieder verbinden.');
    else if (!offline && !queue.length && !drafts && !held) messages.push('Alle Änderungen gespeichert.');
    if (queue.length) messages.push(queue.length === 1 ? '1 Änderung vorgemerkt.' : queue.length + ' Änderungen vorgemerkt.');
    if (drafts) messages.push(drafts === 1 ? '1 offener Entwurf.' : drafts + ' offene Entwürfe.');
    if (drafts || queue.length) messages.push('Tab geöffnet lassen.');
    if (held) messages.push('Frühere Eingaben bitte prüfen.');
    const status = el('commandStatus');
    status.dataset.state = offline ? 'offline' : readError || notice || active.blocked ? 'error' :
      drafts || queue.length || held ? 'pending' : writing || !sheet ? 'loading' : 'saved';
    const message = messages.join(' ');
    if (status.textContent !== message) status.textContent = message;
  }

  function openPending(id) {
    if (!active || active.id !== id || inTeam) return false;
    const first = Number(Object.keys(active.names)[0]);
    if (first) active.section = first;
    switchView(true);
    el('reconExtra').open = orderDraft(active.order);
    el('commandSheet').scrollIntoView({block:'start'});
    return true;
  }
  function clearDrafts() {
    sessions.clear();
    missed.clear();
    active = null;
    owner = {};
    el('offlineSummary').replaceChildren();
    el('offlineReview').close();
    window.MoinLeadership.clearDrafts();
    el('commandLeadership').replaceChildren();
    notifyPending();
  }
  function openGoal(id,run,suggestion) {
    if (inTeam || !active || active.id !== id || active.run !== run) return;
    active.goalDraft = suggestion;
    switchView(true);
  }
  return { setExercise, refresh, setReport, enterTeam, leaveTeam, pending, pendingAll, openPending, reviewMissed, downloadDraft, clearDrafts, openGoal };
};
