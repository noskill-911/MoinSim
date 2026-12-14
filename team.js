'use strict';

window.MoinTeam = (() => {
  const byId = id => document.getElementById(id);
  const roles = {
    guest: 'Gast · Patienten ansehen',
    observer: 'Beobachtung · Bogen bearbeiten',
    patient: 'Patientensteuerung · Soll-SK ändern'
  };
  const categories = {
    automatic: 'Automatischer Verlauf', green: 'SK III · Grün', yellow: 'SK II · Gelb',
    red: 'SK I · Rot', affected: 'SK B · Betroffene', black: 'SK Schwarz', unaffected: 'Nicht betroffen'
  };
  const states = { ready: 'Bereit', running: 'Läuft', paused: 'Pausiert', finished: 'Beendet' };
  const time = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  const stamp = at => at ? time.format(new Date(at)) : '–';
  let call, sheet, dialog, current;

  function node(tag, value = '', className = '') {
    const item = document.createElement(tag);
    item.textContent = value;
    item.className = className;
    return item;
  }

  function button(label, click, style = 'action-secondary') {
    const item = node('button', label, style);
    item.type = 'button';
    item.addEventListener('click', click);
    return item;
  }

  function restoreSheet() {
    if (!current?.anchor) return;
    current.anchor.replaceWith(byId('commandSheet'));
    current.anchor = null;
    sheet.leaveTeam();
  }

  function dispose() {
    clearTimeout(current?.timer);
    restoreSheet();
    current = null;
    dialog?.replaceChildren();
  }

  function clear() {
    if (dialog?.open) dialog.close();
    dispose();
  }

  function page(title, back = false) {
    dispose();
    const head = node('div', '', 'team-head');
    const heading = node('h2', title);
    heading.id = 'teamTitle';
    heading.tabIndex = -1;
    if (back) head.append(button('‹ Teamübungen', inbox));
    head.append(heading, button('Schließen', clear));
    const status = node('p', 'Lädt …', 'team-status');
    status.setAttribute('role', 'status');
    const body = node('div', '', 'team-content');
    current = { heading, status, body, cards: new Map() };
    dialog.append(head, status, body);
    dialog.setAttribute('aria-labelledby', heading.id);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    heading.focus({ preventScroll: true });
    return current;
  }

  function row(title, subtitle, ...actions) {
    const item = node('li', '', 'team-row');
    const label = node('div');
    label.append(node('strong', title), node('div', subtitle, 'muted small'));
    item.append(label, ...actions);
    return item;
  }

  function manage(exercise) {
    if (!exercise) return;
    const view = page('Übungsteam · ' + exercise.title);
    const area = node('fieldset', '', 'team-manage');
    const email = node('input');
    email.type = 'email';
    email.required = true;
    email.maxLength = 254;
    email.placeholder = 'name@beispiel.de';
    const role = node('select');
    for (const [key, label] of Object.entries(roles)) role.add(new Option(label, key));
    const form = node('form', '', 'team-grant');
    const mailLabel = node('label', 'Ausbilderkonto');
    const roleLabel = node('label', 'Rolle');
    mailLabel.append(email);
    roleLabel.append(role);
    form.append(mailLabel, roleLabel, node('button', 'Zugang speichern'));
    const list = node('ul', '', 'team-list');
    area.append(form, node('h3', 'Erteilte Zugänge'), list);
    view.body.append(node('p', 'Der Zugang gilt für diesen Durchlauf bis zur Deaktivierung oder zum Tageswechsel. Das Team findet ihn mit dem bestätigten Ausbilderkonto unter „Teamübungen“. Es wird keine E-Mail versendet.'), area);

    async function update(action, address, permission) {
      if (view !== current || view.pending) return;
      view.pending = area.disabled = true;
      view.status.textContent = action === 'members' ? 'Lädt …' : 'Speichert …';
      try {
        const members = await call(action, exercise.id, address, permission);
        if (view !== current) return;
        if (action !== 'members') form.reset();
        view.status.textContent = action === 'members' ? '' : 'Teamzugänge aktualisiert.';
        list.replaceChildren();
        if (!members.length) list.append(node('li', 'Noch keine Teamzugänge.', 'muted'));
        for (const member of members) {
          list.append(row(member.email, roles[member.role], button('Rolle ändern', () => {
            email.value = member.email;
            role.value = member.role;
            role.focus();
          }), button('Entziehen', () => {
            if (confirm('Zugang für ' + member.email + ' entziehen?')) void update('revoke', member.email);
          }, 'action-danger')));
        }
      } catch (error) {
        if (view !== current) return;
        view.status.replaceChildren('Teamzugänge bitte prüfen. ' + error.message + ' ',
          button('Neu laden', () => update('members')));
      } finally {
        view.pending = area.disabled = false;
      }
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      const address = email.value.trim();
      if (confirm('Zugang zu „' + exercise.title + '“ für ' + address + ' speichern?\n' + roles[role.value])) {
        void update('grant', address, role.value);
      }
    });
    void update('members');
  }

  async function inbox() {
    const view = page('Teamübungen');
    try {
      const invitations = await call('inbox');
      if (view !== current) return;
      const list = node('ul', '', 'team-list');
      for (const item of invitations) {
        list.append(row(item.title, roles[item.role], button('Öffnen', () => live(item.id), '')));
      }
      view.status.textContent = invitations.length ? '' : 'Aktuell ist keine Übung für dein Konto freigegeben.';
      view.body.append(list);
    } catch (error) {
      if (view === current) view.status.textContent = 'Teamübungen nicht verfügbar. ' + error.message;
    }
    if (view === current) view.body.append(button('Aktualisieren', inbox));
  }

  function card(view, id, editable) {
    const root = node('article', '', 'team-card');
    const name = node('h3');
    const status = node('span', '', 'muted small');
    const sk = node('span');
    const choice = node('p');
    const events = node('dl');
    const result = { root, name, status, sk, choice, events };
    root.append(name, status, node('div', 'Soll-SK', 'muted small'), sk, choice, events);
    if (editable) {
      const select = node('select');
      for (const [key, label] of Object.entries(categories)) select.add(new Option(label, key));
      const apply = button('Übernehmen', () => {
        if (!apply.disabled && view === current && !view.writing) {
          const p = result.data;
          void view.load(id, { category: select.value, revision: p.revision, version: p.category_version });
        }
      }, '');
      const editor = node('div', '', 'team-edit');
      editor.append(select, apply);
      root.append(editor);
      select.addEventListener('change', () => { apply.disabled = select.value === result.committed; });
      Object.assign(result, { select, apply });
    }
    return result;
  }

  function patients(view, data) {
    const visible = new Set(data.patients.map(p => p.id));
    for (const [id, item] of view.cards) {
      if (visible.has(id)) continue;
      item.root.remove();
      view.cards.delete(id);
    }
    for (const p of data.patients) {
      if (!view.cards.has(p.id)) {
        const item = card(view, p.id, data.role === 'patient');
        view.cards.set(p.id, item);
        view.grid.append(item.root);
      }
      const item = view.cards.get(p.id);
      item.name.textContent = p.name || p.id;
      item.status.textContent = [p.id, states[p.status], window.TraumaSync.clock(p.elapsed),
        p.manual_category ? 'manuell' : 'automatisch'].join(' · ');
      item.sk.className = 'triage ' + p.category;
      item.sk.textContent = categories[p.category] ?? '–';
      const last = p.triage_decisions?.at(-1);
      item.choice.textContent = 'Letzte Trupp-SK · ' + (last ? categories[last.selection] + ' um ' + stamp(last.at) : '–');
      const times = [
        ['Erstkontakt', p.first_contact_at], ['Erste Sichtung', p.first_triage_at],
        ['Erstversorgung', p.first_care_at], ['Betreuung', p.first_support_at], ['Gespräch beendet', p.first_conversation_at], [data.triage_mode === 'exam' ? 'Gespräch beendet' : 'Feststellung SK Schwarz', p.first_finding_at]
      ];
      item.events.replaceChildren(...times.filter(([, at], i) => at || i < 3)
        .flatMap(([label, at]) => [node('dt', label), node('dd', stamp(at))]));
      if (!item.select) continue;
      const version = [data.run_no, p.revision, p.category_version].join('/');
      item.select.setAttribute('aria-label', 'Soll-SK für ' + item.name.textContent);
      if (version !== item.version) {
        if (item.data && item.select.value !== item.committed && !view.writing) {
          view.status.textContent = item.name.textContent + ' wurde geändert. Bitte die neue Vorgabe prüfen.';
        }
        item.version = version;
        item.select.value = item.committed = p.manual_category ?? 'automatic';
      }
      item.data = p;
      item.apply.disabled = item.select.value === item.committed;
    }
    view.empty.hidden = visible.size > 0;
  }

  function show(view, data) {
    if (!Object.hasOwn(roles, data.role) || data.active === false) throw new Error('Zugang beendet.');
    if (view.role !== data.role) {
      restoreSheet();
      view.cards.clear();
      view.body.replaceChildren();
      view.role = data.role;
      view.context = null;
      view.info = node('p', '', 'muted small');
      view.body.append(view.info);
      if (data.role === 'observer') {
        const form = byId('commandSheet');
        view.anchor = document.createComment('commandSheet');
        form.before(view.anchor);
        view.body.append(form);
      } else {
        view.grid = node('div', '', 'team-grid');
        view.empty = node('p', 'Noch keine Patienten angelegt.');
        view.body.append(view.grid, view.empty);
      }
    }
    view.heading.textContent = data.title + ' · Durchlauf ' + data.run_no;
    view.info.textContent = roles[data.role] + ' · Eintreffen ' + stamp(data.arrived_at)
      + ' · Stand ' + stamp(Date.now()) + ' Uhr';
    if (data.role !== 'observer') return patients(view, data);
    const context = JSON.stringify([data.run_no, data.title, data.targets]);
    if (view.context !== context) {
      sheet.enterTeam(data, data.targets || []);
      view.context = context;
    }
    void sheet.refresh();
  }

  function live(id) {
    const view = page('Live-Übung', true);
    view.load = async (patient, request) => {
      if (current !== view || view.writing) return;
      clearTimeout(view.timer);
      // An explicit change can overtake an older poll. Only the newest reply may render.
      const token = view.token = {};
      view.writing = Boolean(request);
      let retry = false;
      if (view.writing) {
        view.body.inert = true;
        view.status.textContent = 'Speichert …';
      }
      try {
        const data = request ? await call('category', id, null, null, patient, request) : await call('live', id);
        if (current !== view || token !== view.token) return;
        if (request || !view.role || view.body.hidden) view.status.textContent = request ? 'Verlauf übernommen.' : '';
        view.body.hidden = false;
        show(view, data);
        view.failures = 0;
      } catch (error) {
        if (current !== view || token !== view.token) return;
        view.body.hidden = true;
        retry = error.transient || error.status === 429 || error.status >= 500;
        if (retry) view.failures = Math.min((view.failures || 0) + 1, 4);
        view.status.replaceChildren((request ? 'Änderung nicht bestätigt. ' : 'Live-Stand nicht verfügbar. ') +
          error.message + (retry ? ' Der Stand wird automatisch neu abgerufen. ' : ' '),
          button('Stand neu laden', () => view.load()));
      } finally {
        if (current === view && token === view.token) {
          view.writing = view.body.inert = false;
          // Retry reads only. A lost write acknowledgement may still mean success.
          if (!view.body.hidden || retry) view.timer = setTimeout(() => view.load(),
            retry ? 3000 * 2 ** (view.failures - 1) : 3000);
        }
      }
    };
    void view.load();
  }

  function init(rpc, getExercise, commandSheet) {
    if (dialog) return;
    call = rpc;
    sheet = commandSheet;
    dialog = byId('teamDialog');
    dialog.addEventListener('close', () => { if (!dialog.open) dispose(); });
    byId('manageTeam').addEventListener('click', () => manage(getExercise()));
    byId('openTeam').addEventListener('click', inbox);
  }

  return { init, clear };
})();
