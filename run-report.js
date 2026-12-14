'use strict';

(() => {
  const vehicles = { hlf1: 'HLF 1', dlk: 'Drehleiter', hlf2: 'HLF 2', gwr2: 'GWR-2' };
  const measures = {
    binding: 'Binden', support: 'Betreuen', medical: 'Medizinische Erstversorgung',
    rolling: 'Gegen Wegrollen sichern', sliding: 'Gegen Wegrutschen sichern',
    fire: 'Brandschutz sicherstellen', stabilization: 'Stabilisieren', traffic: 'Verkehr absichern',
    technical: 'Technische Rettung', pneumatic: 'Pneumatik', hydraulic: 'Hydraulik'
  };
  const sk = {
    red: 'SK I · Rot', yellow: 'SK II · Gelb', green: 'SK III · Grün',
    black: 'SK Schwarz', affected: 'SK B · Betroffene', unaffected: 'Nicht betroffen'
  };
  const status = { ready: 'Bereit', running: 'Läuft', paused: 'Pausiert', finished: 'Beendet' };
  const source = { student_choice: 'Eigene SK-Auswahl', automatic: 'Automatische SK-Anzeige', instructor: 'Ausbilder' };
  const contacts = {
    first_contact: 'Erstkontakt', first_triage: 'Erste Sichtung', first_care: 'Erstversorgung',
    first_support: 'Betreuung', first_conversation: 'Gespräch beendet', first_finding: 'SK Schwarz festgestellt'
  };
  const berlin = new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Berlin'
  });
  const stamp = at => Number.isFinite(Date.parse(at)) ? berlin.format(Date.parse(at)) : '–';
  const displayName = p => [p.name || p.id, p.identity?.name].filter(Boolean).join(' · ');
  function clock(seconds) {
    if (!Number.isFinite(seconds)) return '–';
    const n = Math.abs(Math.trunc(seconds));
    return (seconds < 0 ? '−' : '') + String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  }
  function node(tag, text, style) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (style) item.className = style;
    return item;
  }
  function table(parent, title, labels, rows) {
    if (!rows.length) return;
    const frame = node('div', null, 'run-scroll');
    frame.setAttribute('role', 'region');
    frame.setAttribute('aria-label', title);
    frame.tabIndex = 0;
    const tab = node('table');
    tab.append(node('caption', title));
    const header = tab.createTHead().insertRow();
    for (const label of labels) {
      const col = node('th', label);
      col.scope = 'col';
      header.append(col);
    }
    const body = tab.createTBody();
    for (const cells of rows) {
      const tr = body.insertRow();
      const first = node('th', cells[0]);
      first.scope = 'row';
      tr.append(first);
      for (const value of cells.slice(1)) tr.insertCell().append(value ?? '');
    }
    frame.append(tab);
    parent.append(frame);
    return body;
  }

  function describe(event, people) {
    const [branch, key, field, measure] = event.path;
    const {value, previous} = event;
    const change = (format = v => v || '–') =>
      [previous, value].map(v => v == null ? '–' : format(v)).join(' → ');
    const toggle = v => v ? 'Ja' : 'Nein';
    switch (branch) {
      case 'patient': return [people.get(key) || key, value];
      case 'leadership': return [window.MoinLeadership.label(key), change(v => window.MoinLeadership.format(key, v))];
      case 'recon_targets': return ['Erkundung · ' + key, change(v => v?.join(' + ') || 'Frei')];
      case 'orders': return ['Erkundungsauftrag', change(v => v ? v.recipient + ' · ' + v.task : '–')];
      case 'vehicles': return [vehicles[key], change(v => v ? 'EA ' + v : 'Frei')];
      case 'section_count': return ['Einsatzabschnitte', change(String)];
      case 'include_gwr2': return ['GWR-2 dabei', change(toggle)];
      case 'sections': {
        const ea = 'EA ' + key + ' · ';
        if (field === 'name') return [ea + 'Bezeichnung', change()];
        if (field === 'measures') return [ea + measures[measure], change(toggle)];
        return [ea + measures[field.replace('_count', '')], change(String)];
      }
      default: return ['Beobachtung', String(value ?? '–')];
    }
  }

  function observationTime(event) {
    const saved = Number.isFinite(Date.parse(event.at)) ? event.at : null;
    const observed = !event.clock_fallback && Number.isFinite(Date.parse(event.observed_at)) ? event.observed_at : null;
    const at = observed || saved;
    const basis = !at ? 'Zeit unbekannt' : observed ? 'Erfassungszeit' :
      event.clock_fallback ? 'Speicherzeit · Gerätezeit unplausibel' : 'Nur Speicherzeit';
    const source = basis + (event.queued ? ' · nachträglich synchronisiert' : '');
    return { at, observed, saved, source };
  }

  function exportRows(rows, run, pending) {
    function cell(value) {
      let text = String(value ?? '');
      if (/^(?:[\u0000-\u001f]|[\s\u200b]*[=+\-@＝＋－＠])/u.test(text)) text = "'" + text;
      return '"' + text.replaceAll('"', '""') + '"';
    }
    const csv = rows.map(row => row.map(cell).join(';')).join('\r\n') + '\r\n';
    const link = node('a');
    link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], {type:'text/csv;charset=utf-8'}));
    link.download = 'moinsim-durchlauf-' + run + (pending ? '-vorlaeufig' : '') + '.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  // A fixed-position modal is often cropped to one page. Print in normal document flow.
  function clearPrint() {
    document.getElementById('msRunPrint')?.remove();
  }
  window.addEventListener('beforeprint', () => {
    clearPrint();
    const content = document.querySelector('#runDialog[open] #runContent > .ms-run');
    if (!content) return;
    const copy = content.cloneNode(true);
    copy.id = 'msRunPrint';
    for (const row of copy.querySelectorAll('tbody tr[hidden]')) row.hidden = false;
    document.body.append(copy);
  });
  window.addEventListener('afterprint', clearPrint);

  window.renderRunReport = function renderRunReport(root, data, options = {}) {
    const { report, sheet, run_no: run, reason, events = [] } = data;
    const patients = report.patients || [];
    const people = new Map(patients.map(p => [p.id, displayName(p)]));
    const arrival = Date.parse(report.arrived_at);
    const relative = at => Math.floor((Date.parse(at) - arrival) / 1000);
    const time = at => Number.isFinite(arrival) ? clock(relative(at)) : stamp(at);
    const state = reason === 'midnight' ? 'Tageswechsel' : reason === 'manual' ? 'Vor Neustart' :
      report.active ? 'Laufender Durchlauf' : 'Abgeschlossen';
    const pending = options.pending === true;
    const reportStatus = pending ? 'Vorläufig · offene Eingaben fehlen' : 'Gespeicherter Stand';
    const csv = [['Übung', 'Durchlauf', 'Bereich', 'Bezug', 'Eintrag', 'Datum und Uhrzeit (Berlin)',
      'Sekunden ab Eintreffen', 'Gewählte SK', 'Soll-SK bei Auswahl', 'Patientenuhr (s)',
      'Erfasst (Berlin)', 'Gespeichert (Berlin)', 'Zeitgrundlage', 'Berichtsstand']];
    function record(group, label, value, at, decision, observation) {
      const delta = relative(at);
      csv.push([report.title, run, group, label, value, at ? stamp(at) : '',
        Number.isFinite(delta) ? delta : '', sk[decision?.selection], sk[decision?.target], decision?.elapsed,
        observation?.observed ? stamp(observation.observed) : '', observation?.saved ? stamp(observation.saved) : '',
        observation?.source, reportStatus]);
    }
    const content = node('article', null, 'ms-run');
    const actions = node('div', null, 'run-actions');
    function exportReport(kind) {
      if (kind === 'pdf') window.print();
      if (kind === 'csv') exportRows(csv, run, pending);
    }
    for (const [label, kind] of [['Drucken / PDF', 'pdf'], ['CSV herunterladen', 'csv']]) {
      const button = node('button', label);
      button.type = 'button';
      if (actions.childElementCount) button.className = 'action-secondary';
      button.addEventListener('click', () => options.onExport ? options.onExport(kind) : exportReport(kind));
      actions.append(button);
    }
    const title = node('header');
    title.append(node('p', 'MoinSim · Durchlauf ' + run + ' · ' + state, 'run-kicker'), node('h2', report.title), actions);
    const facts = node('dl', null, 'run-facts');
    record('Übung', 'Status', state);
    const exam = report.triage_mode === 'exam';
    const mode = {automatic:'Demonstration',choose:'Lernmodus',exam:'Überprüfungsmodus'}[report.triage_mode];
    if (mode) {
      record('Übung','Trainingsmodus',mode);
      title.append(node('p',mode + (exam ? (report.review_released_at ?
        ' · Auflösung freigegeben am ' + stamp(report.review_released_at) : ' · Keine Auflösung freigegeben') : '')));
    }
    for (const [label, value, at] of [
      ['Eintreffen', stamp(report.arrived_at), report.arrived_at],
      [report.ended_at ? 'Ende' : 'Stand', stamp(report.ended_at || new Date().toISOString()), report.ended_at],
      ['Erstkontakt', patients.filter(p => p.first_contact_at).length + ' von ' + patients.length],
      ['Erste Sichtung', patients.filter(p => p.first_triage_at).length + ' von ' + patients.length]
    ]) {
      const fact = node('div');
      fact.append(node('dt', label), node('dd', value));
      facts.append(fact);
      record('Übung', label, value, at);
    }
    content.append(title);
    if (pending) {
      const notice = node('p', null, 'run-provisional');
      notice.setAttribute('role', 'status');
      notice.append(node('strong', 'Vorläufiger Bericht'), 'Offene Eingaben im Beobachtungsbogen fehlen. Nach dem Speichern erneut exportieren.');
      content.append(notice);
    }
    content.append(facts);
    function block(heading) {
      const section = node('section');
      section.append(node('h3', heading));
      content.append(section);
      return section;
    }

    const review = window.MoinCommandReview.analyze({events,sheet,measures,observationTime,arrival,clock,stamp});
    const focus = block('Zugführung im Rückblick');
    focus.className = 'run-review';
    const milestones = node('div',null,'run-milestones');
    for (const {name,when,detail,basis,entry} of review.milestones) {
      const card = node('div');
      card.append(node('span',name),node('strong',when),node('span',detail));
      if (basis) card.append(node('small',basis));
      milestones.append(card);
      record('Zeitvergleich',name,[when,detail,basis].filter(Boolean).join(' · '),
        entry?.observation.at || (name === 'Eintreffen' ? report.arrived_at : null),null,entry?.observation);
    }
    focus.append(milestones,node('p',(Number.isFinite(arrival) ? 'Minuten und Sekunden ab Eintreffen.' :
      'Ohne Eintreffzeit gelten Hamburger Ortszeiten.')+' Verglichen werden die ersten datierten Einträge im Bogen. Erfassung und Ausführung können zeitlich auseinanderliegen.'));
    if (review.interval) {
      const span = 'Abstand zwischen Auftrag und Maßnahme · '+review.duration;
      focus.append(node('strong',span));
      record('Zeitvergleich','Abstand Auftrag und Maßnahme',review.interval);
    }
    if (review.comparisons.length) {
      table(focus,'Gefahren und Maßnahmen in den aktiven Abschnitten',['Abschnitt','Erkannte Gefahr','Eingetragene Maßnahme'],
        review.comparisons.map(c=>{
          const ea = 'EA '+c.n;
          const danger = c.recognized || c.custom ? c.name : 'Keine Angabe';
          const result = c.custom ? 'Im Gespräch zuordnen' : c.marked ? c.measure : 'Kein passender Eintrag';
          record('Gefahren und Maßnahmen',ea,danger+' · '+result);
          return [ea,danger,result];
        }));
      focus.append(node('p','Die Übersicht vergleicht Einträge im selben Abschnitt. Andere Lösungen oder Maßnahmen in einem anderen Abschnitt bitte im Gespräch ergänzen.'));
    } else focus.append(node('p','Kein Vergleich möglich. Im Beobachtungsbogen können Gefahren und zugehörige Maßnahmen je Abschnitt getrennt erfasst werden.'));
    focus.append(node('h4','Fragen für die Nachbesprechung'));
    const prompts = node('ol',null,'run-questions');
    for (const [question,suggestion] of review.suggestions) {
      const item = node('li');
      item.append(node('span',question));
      record('Reflexion','Leitfrage',question);
      if (options.onGoal) {
        const draft = node('button','Lernziel vorschlagen','action-secondary');
        draft.type = 'button';
        draft.setAttribute('aria-label','Lernziel vorschlagen · '+question);
        draft.addEventListener('click',()=>options.onGoal(suggestion));
        item.append(draft);
      }
      prompts.append(item);
    }
    focus.append(prompts);
    if (options.onGoal) focus.append(node('p','Ein Vorschlag öffnet einen bearbeitbaren Entwurf im Beobachtungsbogen. Erst „Speichern“ übernimmt ihn in den Bericht.','run-draft-tip'));
    for (const n of [1,2,3]) {
      const goal = sheet.leadership?.['goal_'+n];
      if (!goal) continue;
      const save = node('button','Lernziel '+n+' mitnehmen','action-secondary');
      save.type = 'button';
      save.addEventListener('click',()=>{
        const a = node('a');
        const text = 'Mein Lernziel für den nächsten Durchlauf\n\n'+goal+'\n\nWoran erkenne ich beim nächsten Mal, dass es gelungen ist?\n';
        a.href = URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
        a.download = 'moinsim-lernziel-'+n+'.txt';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      });
      const line = node('div',null,'run-goal');
      line.append(node('span',goal),save);
      focus.append(line);
    }

    const command = block('01 · Erkundung und Einsatzabschnitte');
    const orders = (sheet.order_ids || []).map(id => sheet.orders[id]).filter(Boolean);
    if (!orders.length) command.append(node('p', 'Keine Erkundungsaufträge erfasst.'));
    table(command, 'Erkundungsaufträge', ['Auftrag an', 'Auftrag'], orders.map(o => {
      record('Erkundung', o.recipient, o.task);
      return [o.recipient, o.task];
    }));
    record('Fahrzeuge', 'GWR-2 dabei', sheet.include_gwr2 ? 'Ja' : 'Nein');
    const units = Object.keys(vehicles).filter(k => k !== 'gwr2' || sheet.include_gwr2);
    const assignments = units.map(k => {
      const n = sheet.vehicles[k];
      const label = n && n <= sheet.section_count ? 'EA ' + n : 'Frei';
      record('Fahrzeuge', vehicles[k], label);
      return [vehicles[k], label];
    });
    const eaRows = [];
    for (const [n, section] of Object.entries(sheet.sections)) {
      const hidden = Number(n) > sheet.section_count;
      const assigned = units.filter(k => sheet.vehicles[k] === Number(n)).map(k => vehicles[k]);
      const count = key => section[key + '_count'] ?? Number(!!section.measures[key]);
      const items = Object.keys(measures)
        .filter(k => count(k) && (!['pneumatic', 'hydraulic'].includes(k) || count('technical')))
        .map(k => measures[k] + (['medical', 'technical'].includes(k) ? ' × ' + count(k) : ''));
      if (hidden && !section.name && !assigned.length && !items.length) continue;
      const label = ['EA ' + n, section.name, hidden ? 'ausgeblendet' : ''].filter(Boolean).join(' · ');
      record('Einsatzabschnitt', label, assigned.join(', ') || 'Keine Fahrzeuge');
      for (const item of items) record('Maßnahmen', label, item);
      eaRows.push([label, assigned.join(', ') || '–', items.join('\n') || '–']);
    }
    table(command, 'Abschnitte im Vergleich', ['Abschnitt', 'Fahrzeuge', 'Maßnahmen'], eaRows);
    const free = assignments.filter(a => a[1] === 'Frei').map(a => a[0]);
    if (free.length) command.append(node('p', 'Ohne aktiven Abschnitt · ' + free.join(', ')));

    const leadership = block('02 · Zugführung und Nachbesprechung');
    const summary = node('div');
    window.MoinLeadership.render(summary, sheet, null, []);
    leadership.append(summary);
    if (!summary.textContent.trim()) leadership.append(node('p', 'Keine weiteren Beobachtungen erfasst.'));
    for (const [key, value] of Object.entries(sheet.leadership || {})) {
      record('Zugführung', window.MoinLeadership.label(key), window.MoinLeadership.format(key, value));
    }

    const patientBlock = block('03 · Patienten und Sichtung');
    const timing = Number.isFinite(arrival);
    const timingNote = timing ? 'Zeit ab Eintreffen in Minuten und Sekunden. Ein Minuszeichen kennzeichnet frühere Ereignisse.' :
      'Eintreffen wurde nicht erfasst. Alle Zeiten sind Ortszeiten in Hamburg.';
    patientBlock.append(node('p', timingNote));
    const sequence = [];
    function add(at, label, value, decision, observation, topic = label === 'Übung' ? 'run' : 'triage', privateNote = false) {
      const millis = Date.parse(at);
      if (Number.isFinite(millis) || observation) {
        sequence.push({ at, label, value, decision, observation, topic, privateNote, sortTime: Number.isFinite(millis) ? millis : Infinity });
      }
    }
    add(report.arrived_at, 'Übung', 'Eintreffen');
    if (exam) add(report.review_released_at,'Übung','Auflösung freigegeben');
    for (const event of events) {
      const [subject, detail] = describe(event, people);
      const observation = observationTime(event);
      const branch = event.path[0];
      const topic = branch === 'patient' ? 'triage' : ['orders','recon_targets'].includes(branch) ? 'recon' :
        branch === 'sections' && event.path[2] !== 'name' ? 'measures' : 'command';
      const requestCount = ['rtw','nef','hlf','gwr2','command','police','other'].includes(event.path[1])
        && Number.isInteger(event.value) && (event.previous == null || Number.isInteger(event.previous));
      add(observation.at, subject, (event.undone ? 'Rückgängig · ' : '') + detail, null, observation, topic,
        branch === 'leadership' && !requestCount);
    }
    const patientRows = [], choices = [];
    for (const patient of patients) {
      const label = displayName(patient);
      const current = [sk[patient.category] || '–', status[patient.status] || '–', 'Patientenuhr ' + clock(patient.elapsed)].join('\n');
      record('Patienten', label, current, null, {elapsed:patient.elapsed});
      const actions = [];
      const decisions = patient.triage_decisions || [];
      const origin = patient.first_triage_at ? source[patient.first_triage_source] || 'Unbekannt' : '';
      for (const [field, original] of Object.entries(contacts)) {
        const description = exam && field === 'first_finding' ? 'Gespräch beendet' : original;
        const at = patient[field + '_at'];
        if (!at) continue;
        if (field === 'first_triage') {
          if (!decisions.some(d => Date.parse(d.at) === Date.parse(at))) add(at, label, description + ' · ' + origin);
          record('Sichtungsquelle', label, origin, at);
        } else {
          if (!exam || field === 'first_contact' || !decisions.some(d => d.action_at === at)) add(at, label, description);
          if (field !== 'first_contact') actions.push(description + ' · ' + time(at));
        }
      }
      patientRows.push([label, current, time(patient.first_contact_at), [time(patient.first_triage_at), origin].filter(Boolean).join('\n'),
        actions.join('\n') || '–']);
      for (const decision of decisions) {
        const chosen = sk[decision.selection] || '–';
        const expected = sk[decision.target] || '–';
        const action = decision.selection === 'affected' ? 'Binden und Betreuen' :
          ['unaffected','black'].includes(decision.selection) ? 'Gespräch beendet' : 'Erstversorgung';
        const note = decision.action_at ? action + ' · ' + time(decision.action_at) : 'Nicht bestätigt';
        choices.push([label, time(decision.at), clock(decision.elapsed), chosen, expected, ...(exam ? [note] : [])]);
        if (exam) {
          record('Folgeaktion',label,note,decision.action_at,decision);
          add(decision.action_at,label,action + ' · Auswahl ' + chosen,decision);
        }
        const first = Date.parse(decision.at) === Date.parse(patient.first_triage_at);
        add(decision.at, label, (first ? 'Erste Sichtung · ' + origin + ' · ' : '') +
          'Gewählt ' + chosen + ' / Soll ' + expected, decision);
      }
    }
    if (!patientRows.length) patientBlock.append(node('p', 'Keine Patienten im Durchlauf.'));
    table(patientBlock, 'Patientenstand', ['Patient', 'SK und Verlauf', 'Erstkontakt', 'Erste Sichtung', 'Maßnahmen'], patientRows);
    if (!choices.length) patientBlock.append(node('p', 'Keine einzelnen SK-Entscheidungen dokumentiert.'));
    table(patientBlock, 'Sichtungsentscheidungen zum Zeitpunkt der Auswahl',
      ['Patient', timing ? 'Ab Eintreffen' : 'Ortszeit', 'Patientenuhr', 'Gewählt', 'Soll bei Auswahl', ...(exam ? ['Folgeaktion'] : [])], choices);

    const timeline = block('04 · Gemeinsamer Zeitverlauf');
    add(report.ended_at, 'Übung', 'Ende des Durchlaufs');
    sequence.sort((a, b) => a.sortTime === b.sortTime ? 0 : a.sortTime - b.sortTime);
    if (!sequence.length) timeline.append(node('p', 'Keine Ereignisse mit Zeitangabe erfasst.'));
    else {
      timeline.append(node('p', 'Beobachtungen sind nach Erfassungszeit sortiert. Fehlt eine verlässliche Gerätezeit, gilt die Speicherzeit. Einträge ohne Zeit stehen am Ende.'));
      const guide = node('div', null, 'run-guide');
      const filters = node('div', null, 'run-filters');
      filters.setAttribute('role','group');
      filters.setAttribute('aria-label','Zeitverlauf filtern');
      const question = node('strong');
      const count = node('p');
      count.setAttribute('role', 'status');
      guide.append(filters, question, count);
      timeline.append(guide);
      const body = table(timeline, 'Ereignisse in zeitlicher Reihenfolge',
        timing ? ['Ab Eintreffen', 'Ortszeit', 'Bezug', 'Ereignis'] : ['Ortszeit', 'Bezug', 'Ereignis'],
        sequence.map(({at, label, value, decision, observation}) => {
          record('Zeitverlauf', label, value, at, decision, observation);
          const entry = node('span', value);
          if (observation) {
            const note = observation.source +
              (observation.observed && observation.saved ? ' · gespeichert ' + stamp(observation.saved) : '');
            entry.append(node('span', note, 'run-time-note'));
          }
          return [...(timing ? [time(at)] : []), stamp(at), label, entry];
        }));
      const topics = [
        ['all','Gesamtverlauf',review.prompts.all],
        ['recon','Erkundung',review.prompts.recon],
        ['command','Führung & Abschnitte',review.prompts.command || 'Wie habt ihr die Kräfte aufgeteilt? Wann war eine Anpassung erforderlich?'],
        ['measures','Maßnahmen',review.prompts.measures],
        ['triage','Sichtung','Was war bei der jeweiligen Sichtung bekannt? Wann folgte die erste Maßnahme?'],
        ['difference','Abweichungen','Welche Beobachtung erklärt die andere Einschätzung? Wie würdet ihr heute entscheiden?']
      ];
      const graph = window.MoinDebrief({
        sequence, topics, time, run, pending, title:report.title,
        locked:exam && !report.review_released_at
      });
      guide.append(graph.view);
      for (const [key,label,prompt] of topics) {
        const button = node('button',label);
        button.type = 'button';
        button.dataset.focus = key;
        const matches = event => key === 'all' || event.topic === key ||
          (key === 'difference' && event.decision && event.decision.selection !== event.decision.target);
        const total = sequence.filter(matches).length;
        if (!total && key !== 'all') continue;
        button.addEventListener('click', () => {
          for (const tab of filters.children) tab.setAttribute('aria-pressed',String(tab === button));
          for (const [i,event] of sequence.entries()) body.rows[i].hidden = !matches(event);
          question.textContent = prompt;
          graph.filter(key, sequence.filter(matches));
          count.textContent = total + ' von ' + sequence.length + ' Ereignissen · PDF und CSV enthalten den Gesamtverlauf.';
        });
        filters.append(button);
      }
      filters.firstElementChild.click();
      const nav = node('nav',null,'run-filters');
      nav.setAttribute('aria-label','Nachbesprechung');
      nav.append(graph.launch);
      for (const [target,label] of [[focus,'Zugführung im Rückblick'],[timeline,'Zeitverlauf besprechen'],[command,'Erkundung & Abschnitte'],
        [leadership,'Beobachtungsbogen'],[patientBlock,'Sichtungen vergleichen']]) {
        const jump = node('button',label);
        jump.type = 'button';
        jump.addEventListener('click', () => {
          target.tabIndex = -1;
          target.focus({preventScroll:true});
          target.scrollIntoView({block:'start'});
        });
        nav.append(jump);
      }
      facts.after(nav);
      if (graph.notice) nav.after(graph.notice);
    }
    root.replaceChildren(content);
    return { export: exportReport };
  };
})();
