'use strict';

window.createCommandSheet = function createCommandSheet(call) {
  const el = id => document.getElementById(id);
  const vehicles = { hlf1: 'HLF 1', dlk: 'Drehleiter', hlf2: 'HLF 2', gwr2: 'GWR-2' };
  const recipients = ['Melder', vehicles.hlf1, vehicles.hlf2, vehicles.dlk, vehicles.gwr2];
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

  function setExercise(next, targets = []) {
    if (active && next?.id === active.id) {
      el('commandExerciseTitle').textContent = next.title;
      active.targets = targets;
      if (showing && active.sheet) renderTargets(active);
      return;
    }
    active = null;
    showing = false;
    if (next) {
      if (!sessions.has(next.id)) sessions.set(next.id, { id: next.id, sheet: null, section: 1, generation: 0,
        reading: false, writing: false, order: newOrder(), names: {}, readError: '', notice: '' });
      active = sessions.get(next.id);
      active.targets = targets;
    }
    listedOrders = '';
    el('commandExerciseTitle').textContent = next?.title ?? '';
    el('commandNavigation').hidden = !active;
    switchView(false);
  }

  function switchView(open) {
    showing = Boolean(active && open);
    el('commandSheet').hidden = !showing;
    el('patientWorkspace').hidden = showing;
    el('showLivePatients').setAttribute('aria-pressed', String(!showing));
    el('showCommandSheet').setAttribute('aria-pressed', String(showing));
    if (showing) {
      render();
      void refresh();
    }
  }

  function assignFormText(input, value) {
    if (input.value !== value) input.value = value;
  }

  function renderTargets(state) {
    const group = el('commandTargets');
    const targets = [...state.targets, 'Umfeld'];
    const signature = JSON.stringify(targets);
    if (group.dataset.targets !== signature) {
      group.replaceChildren(...targets.map(target => button(target, { target })));
      group.dataset.targets = signature;
    }
    const lines = state.order.task.split('\n').map(line => line.trim());
    for (const btn of group.children) {
      btn.setAttribute('aria-pressed', String(lines.includes(btn.dataset.target + ' erkunden')));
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
    if (!sheet.include_gwr2 && order.recipient === vehicles.gwr2 && !order.other && !order.expected) order.recipient = '';
    const custom = order.other || (order.recipient && (!recipients.includes(order.recipient) || (order.recipient === vehicles.gwr2 && !sheet.include_gwr2)));
    selector.value = custom ? '__other' : order.recipient;
    el('commandOtherRecipient').hidden = !custom;
    const recipient = orderForm.elements.recipient;
    recipient.disabled = !custom;
    recipient.required = Boolean(custom);
    assignFormText(recipient, custom ? order.recipient : '');
    assignFormText(orderForm.elements.task, order.task);
    renderTargets(state);
    el('commandOrderSave').textContent = order.expected ? 'Änderungen speichern' : 'Auftrag hinzufügen';
    el('commandCancelOrder').hidden = !(order.expected || order.other || order.recipient || order.task);
  }

  function render() {
    if (!active || !showing) return;
    const { sheet, writing, readError, notice } = active;
    const message = writing ? 'Speichert …' : readError || notice || (!sheet ? 'Bogen wird geladen …' : '');
    if (el('commandStatus').textContent !== message) el('commandStatus').textContent = message;
    el('commandRetry').hidden = !readError;
    el('commandJumps').hidden = !sheet;
    el('commandInputs').hidden = !sheet;
    el('commandInputs').disabled = writing || !sheet?.editable;
    el('commandGwrChoice').hidden = !sheet;
    el('commandGwr2').disabled = writing || !sheet?.editable;
    if (!sheet) return;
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
    renderOrders(active);
  }

  async function refresh() {
    const state = active;
    if (!state || !showing || el('exerciseView').hidden || state.reading || state.writing) return;
    state.reading = true;
    const generation = state.generation;
    try {
      const result = await call({ p_session: state.id, p_change: null });
      if (state.generation !== generation) return;
      state.sheet = result;
      state.readError = '';
    } catch (error) {
      if (state.generation === generation) state.readError = 'Bogen konnte nicht aktualisiert werden. ' + error.message;
    } finally {
      state.reading = false;
      if (active === state) render();
    }
  }

  async function save(path, value, expected, onSuccess, onConflict) {
    const state = active;
    if (!state?.sheet?.editable || state.writing) return;
    state.writing = true;
    state.generation++;
    state.readError = state.notice = '';
    render();
    try {
      state.sheet = await call({ p_session: state.id, p_change: { path, value, expected } });
      onSuccess?.(state);
      state.notice = 'Gespeichert.';
    } catch (error) {
      state.notice = 'Speichern nicht bestätigt. Bitte erneut versuchen. ' + error.message;
      if (error.code === '40001') {
        try {
          state.sheet = await call({ p_session: state.id, p_change: null });
          onConflict?.(state);
          state.notice = 'Der Eintrag wurde auf einem anderen Gerät geändert. Prüfe den aktuellen Stand vor dem erneuten Speichern.';
        } catch { state.readError = 'Geänderter Stand konnte nicht geladen werden. Bitte erneut laden.'; }
      }
    } finally {
      state.writing = false;
      if (state === active) render();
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
    if (active.order.other) orderForm.elements.recipient.focus();
  });
  el('commandTargets').addEventListener('click', event => {
    const btn = event.target.closest('[data-target]');
    if (!btn) return;
    const text = btn.dataset.target + ' erkunden';
    const lines = active.order.task.split('\n');
    const task = lines.some(line => line.trim() === text)
      ? lines.filter(line => line.trim() !== text).join('\n')
      : (active.order.task ? active.order.task.replace(/\n*$/, '\n') : '') + text;
    if (task.length > orderForm.elements.task.maxLength) {
      active.notice = 'Der Erkundungsauftrag darf höchstens 600 Zeichen enthalten.';
      render();
      return;
    }
    active.order.task = task;
    renderOrders(active);
  });
  orderForm.elements.recipient.addEventListener('input', () => {
    active.order.other = true;
    active.order.recipient = orderForm.elements.recipient.value;
    el('commandCancelOrder').hidden = false;
  });
  orderForm.elements.task.addEventListener('input', () => {
    active.order.task = orderForm.elements.task.value;
    renderTargets(active);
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
  return { setExercise, refresh, setReport, clearDrafts() { sessions.clear(); } };
};
