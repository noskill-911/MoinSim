(function () {
  'use strict';

  const dateFormat = new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin'
  });

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function shortText(value, limit = 180) {
    const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    if (text.length <= limit) return text;
    const prefix = text.slice(0, limit + 1);
    const sentenceEnd = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('! '), prefix.lastIndexOf('? '));
    if (sentenceEnd >= limit / 2) return prefix.slice(0, sentenceEnd + 1) + ' …';
    const wordEnd = prefix.lastIndexOf(' ');
    return prefix.slice(0, wordEnd > 0 ? wordEnd : limit).trimEnd() + ' …';
  }

  function initialCategory(patient, helpers) {
    const model = patient.model ?? {};
    const fixed = helpers.fixedCategory(model);
    if (fixed) return fixed;
    if (model.progression) return model.progression.from;
    const first = model.points?.[0];
    return first ? helpers.categoryForVitals(patient, first) : null;
  }

  function categoryLabel(category, helpers) {
    return helpers.categoryLabels[category] ?? 'Noch keine Kategorie';
  }

  function buildSituation(exercise, helpers) {
    const groups = new Map();
    const briefings = new Set();
    const stations = new Map();
    for (const patient of exercise.patients) {
      const key = helpers.stationGroup(patient);
      groups.set(key, helpers.stationKind(patient));
      const model = patient.model ?? {};
      if (!stations.has(key)) {
        const place = [model.car_vehicle_description, model.car_vehicle].filter(Boolean).join(' · ');
        if (place) stations.set(key, helpers.stationGroupName(key) + ' · ' + place);
      }
      const briefing = model.bus_briefing;
      if (typeof briefing === 'string' && briefing.trim()) briefings.add(briefing.trim());
    }
    const labels = { car: ['Pkw', 'Pkw'], truck: ['Lkw', 'Lkw'], bus: ['Bus', 'Busse'],
      object: ['Einklemmungsstelle', 'Einklemmungsstellen'] };
    const parts = [];
    for (const [kind, [singular, plural]] of Object.entries(labels)) {
      const count = [...groups.values()].filter((value) => value === kind).length;
      if (count) parts.push(count + ' ' + (count === 1 ? singular : plural));
    }
    const others = exercise.patients.filter((patient) => helpers.stationKind(patient) === 'other').length;
    if (others) parts.push(others + (others === 1 ? ' weitere Person' : ' weitere Personen'));
    const total = exercise.patients.length;
    const composition = 'Zusammenstellung · ' + [...parts, total + (total === 1 ? ' Person insgesamt' : ' Personen insgesamt')].join(', ') + '.';
    const authored = typeof exercise.briefing === 'string' && exercise.briefing.trim() ? exercise.briefing : [...briefings].join(' ');
    const setting = authored || [...stations.values()].join('. ');
    return [composition, setting ? shortText(setting, 420) : ''].filter(Boolean).join(' ');
  }

  function appendPatientRow(body, patient, helpers) {
    const model = patient.model ?? {};
    const station = helpers.stationLabel(patient);
    const row = element('tr');
    const name = element('th', null, 'instructor-patient-name');
    name.scope = 'row';
    name.append(element('strong', helpers.stationGroupName(helpers.stationGroup(patient)) + ' · ' + station.label));
    const patientName = patient.identity?.name || helpers.patientName(patient.id);
    if (patient.identity?.name || (helpers.stationKind(patient) === 'other' && patientName !== station.label)) {
      name.append(element('span', patientName));
    }
    const location = [station.detail, station.place ? (station.placeLabel ?? 'Auffindeort') + ' · ' + station.place : '']
      .filter(Boolean).join(' · ');
    if (location) name.append(element('span', shortText(location, 140), 'instructor-patient-location'));
    row.append(name, element('td', categoryLabel(initialCategory(patient, helpers), helpers)));

    const course = element('td', null, 'instructor-patient-course');
    const elapsed = Number.isFinite(patient.elapsed) ? Math.max(0, patient.elapsed) : 0;
    course.append(element('p', (helpers.statusLabels[patient.status] ?? patient.status ?? '–')
      + ' · Patientenuhr ' + helpers.clock(elapsed)));
    if (patient.category) course.append(element('p', 'Aktuell · ' + categoryLabel(patient.category, helpers)));
    const progression = helpers.fixedCategory(model) ? null : model.progression;
    if (progression && Number.isFinite(progression.at_seconds)) {
      course.append(element('p', 'Geplant · ' + categoryLabel(progression.from, helpers) + ' → '
        + categoryLabel(progression.to, helpers) + ' bei ' + helpers.clock(progression.at_seconds)));
    } else {
      const forecast = helpers.forecastLabel(patient);
      if (forecast && (!forecast.startsWith('Start · ') || forecast.includes('→'))) course.append(element('p', forecast));
    }
    const condition = progression && elapsed >= progression.at_seconds
      ? patient.station_stories?.after?.condition : patient.station_stories?.before?.condition;
    if (condition) course.append(element('p', shortText(condition, 140)));
    row.append(course);

    const description = helpers.printPatientDescription(patient);
    const notes = element('td', null, 'instructor-patient-notes');
    const complaint = description.story || description.description;
    if (complaint) notes.append(element('p', 'Zu Beginn · ' + shortText(complaint)));
    const hint = model.secret || description.additional;
    if (hint) notes.append(element('p', 'Hinweis · ' + shortText(hint)));
    if (!notes.childElementCount) notes.textContent = '–';
    row.append(notes);
    body.append(row);
  }

  function buildSheet({ exercise, trainerUrl, helpers, printedAt = new Date() }) {
    const sheet = element('section', null, 'instructor-sheet');
    const header = element('header', null, 'instructor-sheet-header');
    const heading = element('div');
    const exerciseTitle = element('p');
    exerciseTitle.append(element('strong', exercise.title));
    heading.append(element('p', 'Vorbereitung und Übungssteuerung', 'instructor-sheet-label'),
      element('h2', 'Ausbilderübersicht'), exerciseTitle,
      element('p', 'Für die Ausbilder vorgesehen. Enthält geplante Patientenverläufe.'));

    const login = new URL('trainer.html', trainerUrl);
    login.username = '';
    login.password = '';
    login.search = '';
    login.hash = '';
    const qr = element('div', null, 'instructor-login');
    const image = element('div', null, 'instructor-login-qr');
    helpers.drawQr(image, login.href, 'QR-Code zur Ausbilderanmeldung');
    qr.append(image, element('p', 'Ausbilderanmeldung'));
    header.append(heading, qr);

    const reference = element('p', null, 'instructor-sheet-reference');
    const stamp = new Date(exercise.server_time ?? printedAt);
    const stampText = Number.isFinite(stamp.getTime()) ? dateFormat.format(stamp) + ' Uhr (Berlin)' : 'unbekannt';
    reference.textContent = 'Stand ' + stampText + '. Zeitangaben und geplante Wechsel beziehen sich auf die jeweilige '
      + 'Patientenuhr ab Patientenstart. Die aktuellen Werte gelten für diesen Ausdruck.';
    sheet.append(header, element('p', buildSituation(exercise, helpers), 'instructor-sheet-situation'), reference);

    const table = element('table', null, 'instructor-patients');
    table.append(element('caption', 'Patienten und geplanter Verlauf · Übungsmodell'));
    const head = element('thead');
    const titles = element('tr');
    for (const text of ['Station / Name', 'Anfangs-SK', 'Stand / geplanter Verlauf', 'Beschwerde zu Beginn / Ausbilderhinweis']) {
      const cell = element('th', text);
      cell.scope = 'col';
      titles.append(cell);
    }
    head.append(titles);
    const body = element('tbody');
    for (const patient of exercise.patients) appendPatientRow(body, patient, helpers);
    table.append(head, body);
    sheet.append(table);
    return sheet;
  }

  window.TraumaInstructorPrint = Object.freeze({ buildSheet });
})();
