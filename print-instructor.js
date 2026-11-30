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

  function categoryCell(patient, helpers, progression) {
    const cell = element('td', null, 'instructor-patient-course');
    const fixed = helpers.fixedCategory(patient.model ?? {});
    const categories = [];
    if (fixed) categories.push(fixed);
    else if (progression) categories.push(progression.from, progression.to);
    else {
      for (const point of patient.model?.points ?? []) {
        const category = helpers.categoryForVitals(patient, point);
        if (category !== categories.at(-1)) categories.push(category);
      }
    }
    if (!categories.length && patient.category) categories.push(patient.category);
    const line = element('p');
    for (const [index, category] of categories.entries()) {
      if (index) line.append(' → ');
      const label = helpers.categoryLabels[category]?.split(' · ')[0] ?? 'Unbekannt';
      line.append(element('strong', label, 'print-sk'));
    }
    if (!categories.length) line.textContent = 'Nicht angegeben';
    cell.append(line);
    if (progression && Number.isFinite(progression.at_seconds)) {
      const seconds = progression.at_seconds;
      cell.append(element('p', seconds % 60 === 0 ? 'Ab Minute ' + seconds / 60 : 'Ab ' + helpers.clock(seconds)));
    } else if (categories.length > 1) cell.append(element('p', 'Laut Vitalverlauf'));
    if (patient.status !== 'ready' && patient.category && (categories.length > 1 || !categories.includes(patient.category))) {
      cell.append(element('p', 'Aktuell · ' + (helpers.categoryLabels[patient.category] ?? 'Unbekannt').split(' · ')[0]));
    }
    return cell;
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

  // Omit the standard vehicle-location sentences only from generated station stories.
  const vehicleLocationSentences = new Set([
    'Die Person sitzt auf dem Fahrerplatz.', 'Die Person sitzt auf dem Beifahrerplatz.',
    'Die Person sitzt hinten links.', 'Die Person sitzt hinten in der Mitte.', 'Die Person sitzt hinten rechts.',
    'Die Person ist frei zugänglich.', 'Der Ausstieg ist versperrt.', 'Die Person ist eingeschlossen.',
    'Die Person ist im Bereich von Tür und B-Säule eingeklemmt.',
    'Die Person ist im Bereich von Tür und Kabinenrahmen eingeklemmt.',
    'Ein Bein ist im deformierten Fußraum eingeklemmt.',
    'Die Person ist zwischen Sitz und Armaturenbrett eingeklemmt.',
    'Die Person ist im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt.',
    'Die Person ist im Bereich von Dach und Sitz eingeklemmt.'
  ]);

  function initialComplaint(patient, description, kind, access) {
    const story = description.story || description.description;
    if (!story || !['car', 'truck'].includes(kind) || access.label === 'Nicht angegeben'
        || patient.station_stories?.before?.story !== story) return story;
    const sentences = story.split(/(?<=\.)\s+/);
    while (vehicleLocationSentences.has(sentences[0])) sentences.shift();
    return sentences.join(' ');
  }

  function instructorHint(model, description) {
    const hint = model.secret || description.additional;
    if (!model.car_profile || !model.story || !hint?.endsWith('. ' + model.story)) return hint;
    const prefix = hint.slice(0, -model.story.length - 1);
    const vehicle = /^(?:Pkw|Lkw) \d+ · ([^·]+) · (.+\.)$/.exec(prefix);
    const object = /^Einklemmung \d+ · (.+\.)$/.exec(prefix);
    if ((vehicle && model.intro?.endsWith('Sitzplatz ' + vehicle[1] + ', ' + vehicle[2]))
        || (object && model.intro?.endsWith(object[1]))) return model.story;
    return hint;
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
    const access = helpers.printAccess(patient);
    const accessCell = element('td');
    accessCell.append(element('strong', access.label));
    if (access.detail) accessCell.append(element('p', access.detail));

    const progression = helpers.fixedCategory(model) ? null : model.progression;
    row.append(name, accessCell, categoryCell(patient, helpers, progression));

    const description = helpers.printPatientDescription(patient);
    const notes = element('td', null, 'instructor-patient-notes');
    const elapsed = Number.isFinite(patient.elapsed) ? Math.max(0, patient.elapsed) : 0;
    const condition = progression && elapsed >= progression.at_seconds
      ? patient.station_stories?.after?.condition : patient.station_stories?.before?.condition;
    if (condition) notes.append(element('p', shortText(condition, 140), 'instructor-condition'));
    const complaint = initialComplaint(patient, description, helpers.stationKind(patient), access);
    if (complaint && complaint !== condition) notes.append(element('p', 'Zu Beginn · ' + shortText(complaint)));
    const hint = instructorHint(model, description);
    if (hint && hint !== complaint && hint !== condition) notes.append(element('p', 'Hinweis · ' + shortText(hint)));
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
    reference.textContent = 'Stand ' + stampText + '. Wechselzeiten gelten ab dem ersten Patientenaufruf. SK I = Rot, SK II = Gelb, SK III = Grün, SK B = Betroffene.';
    sheet.append(header, element('p', buildSituation(exercise, helpers), 'instructor-sheet-situation'), reference);

    const table = element('table', null, 'instructor-patients');
    table.append(element('caption', 'Patienten und geplanter Verlauf · Übungsmodell'));
    const head = element('thead');
    const titles = element('tr');
    for (const text of ['Station / Name', 'Befreiungslage', 'SK-Verlauf', 'Zustand / Ausbilderhinweis']) {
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
