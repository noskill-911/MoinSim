(function () {
  'use strict';

  const namespace = 'http://www.w3.org/2000/svg';
  const ink = '#526170';
  const seatNames = {
    driver: 'Fahrer', front: 'Beifahrer', 'rear-left': 'hinten links',
    'rear-center': 'hinten Mitte', 'rear-right': 'hinten rechts'
  };
  const carPositions = {
    driver: [82, 147], front: [178, 147], 'rear-left': [72, 245],
    'rear-center': [130, 245], 'rear-right': [188, 245]
  };
  // The positions follow TraumaSync.busLocation. They denote discovery sites,
  // including the aisle, doors and floor beside seats.
  const busPositions = [
    [58, 91], [98, 147], [130, 249], [188, 342], [202, 229],
    [103, 207], [183, 249], [184, 100], [66, 342], [187, 371]
  ];

  function svgElement(tag, attributes = {}, text) {
    const element = document.createElementNS(namespace, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function label(x, y, text, attributes = {}) {
    return svgElement('text', { x, y, 'text-anchor': 'middle', fill: ink,
      'font-family': 'sans-serif', 'font-size': 12, ...attributes }, text);
  }

  function createTorso({ halfPage = false } = {}) {
    const svg = svgElement('svg', {
      viewBox: '0 0 400 640', class: 'print-person-torso', 'aria-hidden': 'true', focusable: 'false'
    });
    svg.dataset.halfPage = String(halfPage);
    const body = svgElement('g', {
      fill: '#f0f3f5', stroke: '#c4ccd3', 'stroke-width': 3, 'stroke-linejoin': 'round'
    });
    body.append(
      svgElement('path', { d: 'M165 142 L164 176 Q145 185 112 192 Q76 198 61 235 '
        + 'L26 377 Q21 398 36 405 Q54 413 63 392 L102 286 L111 374 '
        + 'Q115 424 103 470 L89 568 Q86 600 119 609 L281 609 Q314 600 311 568 '
        + 'L297 470 Q285 424 289 374 L298 286 L337 392 Q346 413 364 405 '
        + 'Q379 398 374 377 L339 235 Q324 198 288 192 Q255 185 236 176 '
        + 'L235 142 Z' }),
      svgElement('ellipse', { cx: 200, cy: 91, rx: 55, ry: 72 }),
      svgElement('path', { d: 'M145 209 Q200 232 255 209 M200 235 L200 371 '
        + 'M130 451 Q200 478 270 451 M105 554 Q200 577 295 554', fill: 'none',
      'stroke-width': 2, stroke: '#dce2e7' })
    );
    svg.append(body);
    return svg;
  }

  function orientation(svg) {
    svg.append(
      label(130, 18, 'FRONT', { 'font-size': 17, 'font-weight': 700 }),
      svgElement('path', { d: 'M130 47 V27 M123 34 L130 27 L137 34',
        fill: 'none', stroke: ink, 'stroke-width': 2 }),
      label(42, 48, 'Links', { 'font-size': 15 }), label(218, 48, 'Rechts', { 'font-size': 15 })
    );
  }

  function seat(svg, x, y, width = 38, height = 50, transverse = false) {
    const group = svgElement('g', { fill: '#f1f3f5', stroke: '#98a3ad', 'stroke-width': 1.5 });
    group.append(svgElement('rect', { x, y, width, height, rx: 5 }));
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    const arrow = transverse
      ? 'M' + (centerX - 10) + ' ' + centerY + ' H' + (centerX + 10)
        + ' M' + (centerX + 4) + ' ' + (centerY - 5) + ' L' + (centerX + 10)
        + ' ' + centerY + ' L' + (centerX + 4) + ' ' + (centerY + 5)
      : 'M' + centerX + ' ' + (centerY + 10) + ' V' + (centerY - 10)
        + ' M' + (centerX - 5) + ' ' + (centerY - 4) + ' L' + centerX
        + ' ' + (centerY - 10) + ' L' + (centerX + 5) + ' ' + (centerY - 4);
    group.append(svgElement('path', { d: arrow, fill: 'none', stroke: ink }));
    svg.append(group);
  }

  function locationPoint(svg, position, number) {
    const [x, y] = position;
    const marker = svgElement('g', { 'data-location-marker': '', 'data-x': x, 'data-y': y });
    marker.append(
      svgElement('circle', { cx: x, cy: y, r: 12, fill: 'white', stroke: 'white', 'stroke-width': 4 }),
      svgElement('circle', { cx: x, cy: y, r: 10, fill: '#202830', stroke: '#202830',
        'stroke-width': 1.5, class: 'print-location-point' }),
      label(x, y + 4, number, { fill: 'white', 'font-size': 11, 'font-weight': 700,
        class: 'print-location-number' })
    );
    svg.append(marker);
  }

  function carMap(svg, seatCode, number) {
    svg.append(
      svgElement('rect', { x: 41, y: 62, width: 178, height: 278, rx: 33,
        fill: 'white', stroke: ink, 'stroke-width': 2.5 }),
      svgElement('path', { d: 'M60 106 Q130 92 200 106 M58 301 Q130 312 202 301 '
        + 'M51 127 V275 M209 127 V275', fill: 'none', stroke: '#aeb8c1', 'stroke-width': 2 })
    );
    seat(svg, 62, 120, 40, 54);
    seat(svg, 158, 120, 40, 54);
    seat(svg, 52, 218, 40, 54);
    seat(svg, 110, 218, 40, 54);
    seat(svg, 168, 218, 40, 54);
    svg.append(
      svgElement('circle', { cx: 82, cy: 108, r: 9, fill: 'white', stroke: ink, 'stroke-width': 2 })
    );
    locationPoint(svg, carPositions[seatCode], number);
  }

  function busMap(svg, position, number) {
    svg.append(
      svgElement('rect', { x: 44, y: 58, width: 172, height: 340, rx: 14,
        fill: 'white', stroke: ink, 'stroke-width': 2.5 }),
      svgElement('path', { d: 'M54 68 H206 M114 160 V375 M144 160 V375',
        fill: 'none', stroke: '#b7c0c8', 'stroke-width': 1.5 }),
      svgElement('path', { d: 'M44 79 V105', stroke: 'white', 'stroke-width': 5 }),
      svgElement('path', { d: 'M47 79 H61 V105 H47', fill: 'none', stroke: '#8a97a3', 'stroke-width': 1.5 })
    );
    seat(svg, 59, 76, 35, 42);
    svg.append(svgElement('circle', { cx: 76, cy: 68, r: 7, fill: 'white', stroke: ink, 'stroke-width': 1.5 }));
    seat(svg, 58, 122, 49, 22, true);
    for (const y of [177, 266, 328]) {
      seat(svg, 60, y, 35, 40);
      seat(svg, 165, y, 35, 40);
    }
    for (const y of [85, 225, 362]) {
      svg.append(
        svgElement('path', { d: 'M216 ' + y + ' v28', stroke: 'white', 'stroke-width': 5 }),
        svgElement('path', { d: 'M213 ' + y + ' h-17 v28 h17', fill: 'none',
          stroke: '#8a97a3', 'stroke-width': 1.5 })
      );
    }
    locationPoint(svg, busPositions[position - 1], number);
  }

  function carSeat(patient, requestedSeat, kind) {
    const candidate = requestedSeat ?? patient.model?.car_seat;
    if (Object.hasOwn(carPositions, candidate)) return candidate;
    const text = (candidate ?? patient.model?.name?.split(' · ').at(-1) ?? '').replace(/platz$/i, '').toLowerCase();
    const match = Object.keys(seatNames).find((key) => seatNames[key].toLowerCase() === text);
    if (match) return match;
    if (kind === 'car' && patient.id === 'fahrer') return 'driver';
    if (kind === 'car' && patient.id === 'beifahrer') return 'front';
    return null;
  }

  function createLocation(patient, { kind, seat: requestedSeat } = {}) {
    if (!patient) return null;
    const bus = /^bus-(5|10)-(\d{2})$/.exec(patient.id);
    const model = patient.model ?? {};
    const stationKind = kind ?? model.station_kind ?? (bus ? 'bus' : model.car_number != null ? 'car' : null);
    const isBus = stationKind === 'bus' && bus && Number(bus[2]) >= 1 && Number(bus[2]) <= Number(bus[1]);
    const seatCode = stationKind === 'car' ? carSeat(patient, requestedSeat, stationKind) : null;
    if (!isBus && !seatCode) return null;
    const place = isBus ? window.TraumaSync?.busLocation(patient.id) : seatNames[seatCode];
    if (!place) return null;
    const figure = document.createElement('figure');
    figure.className = 'print-location';
    const svg = svgElement('svg', { viewBox: isBus ? '0 0 260 410' : '0 0 260 350',
      class: 'print-location-map', role: 'img', 'aria-label': (isBus ? 'Bus' : 'Pkw')
        + ' von oben. Markierter Ort: ' + place + '. Links und rechts in Fahrtrichtung.', focusable: 'false' });
    orientation(svg);
    const patientNumber = model.car_patient_number ?? { fahrer: 1, beifahrer: 2 }[patient.id];
    const number = isBus ? bus[2] : patientNumber == null ? '' : String(patientNumber).padStart(2, '0');
    if (isBus) busMap(svg, Number(bus[2]), number);
    else carMap(svg, seatCode, number);
    const caption = document.createElement('figcaption');
    caption.textContent = (isBus ? 'Auffindeort' : 'Sitzplatz') + ' · ' + place;
    figure.append(svg, caption);
    return figure;
  }

  window.TraumaPrintPerson = Object.freeze({ createTorso, createLocation });
})();
