// All selections belong to one local attempt. Use only roles from a loaded view.
window.B3Recon = function () {
  'use strict';
  const points = [
    ['Personen','Wen seht ihr? Wer kann Auskunft geben und wer braucht Hilfe?'],
    ['Objekt','Welches Fahrzeug, Gebäude oder Gelände ist betroffen?'],
    ['Optische Schadenlage im Arbeitsbereich','Welche Schäden sind erkennbar? Was ist noch nicht einsehbar?'],
    ['Absperrbereich','Wo verlaufen die Grenzen und wer hält sich dort auf?'],
    ['Zugänge','Welche Wege sind erreichbar? Was versperrt den Zugang?'],
    ['Arbeits- und Aufstellflächen','Wo ist Platz für Einsatzkräfte, Fahrzeuge und Gerät?'],
    ['Wasserversorgung','Ist eine Wasserversorgung erforderlich? Welche Möglichkeiten gibt es?']
  ].map(([label,hint],i)=>({label:(i+1)+'. '+label,hint}));
  const wording = {
    event:'Was ist passiert?',
    health:'Wie geht es Ihnen? Sind Sie verletzt?',
    others:'Sind weitere Personen anwesend?',
    parked:'Ist das Fahrzeug gebremst? Ist es abgestellt?',
    load:'Was ist geladen?',
    drive:'Wie wird das Fahrzeug angetrieben?',
    area:'Ist die Umgebung sicher?',
    risks:'Gibt es weitere Gefahren für mich und meine Einsatzkräfte?',
    staff:'Sind Betriebsangehörige oder Sicherheitsbeauftragte vor Ort?'
  };
  function questions(role) {
    role=role.replace(/[-‐‑–\s]+(?=fahr)/gi,'');
    const driver = /fahrer|paketbot|fahrzeugführ/i.test(role) && !/beifahr|radfahr|rollerfahr|scooterfahr/i.test(role);
    const freight = /lkw|sattelzug|transporter|lieferwagen|paketbot|stapler/i.test(role);
    const workplace = /mitarbeit|beschäftigt|stapler|einweis|verkäuf|betreiber|betrieb|sicherheitsbeauftrag/i.test(role);
    const brief = /unter den |kundin am |rollerfahr|scooterfahr|radfahr|eingeklemmt|\bverletzte/i.test(role);
    const keys = ['event','health','others'];
    if (driver) {
      keys.push('parked');
      if (freight) keys.push('load');
      keys.push('drive');
    }
    if (!brief) keys.push('area','risks');
    if (workplace && !brief) keys.push('staff');
    return keys.map(key=>({key,label:wording[key]}));
  }

  const contacts = new Map();
  function remember(id,role) {
    if (!contacts.has(id)) contacts.set(id,{role,rows:questions(role)});
    return contacts.get(id);
  }
  function element(tag,text) {
    const el=document.createElement(tag);
    if (text) el.textContent=text;
    return el;
  }
  function checklist(title,rows,kind,help) {
    const box=element('details'),head=element('summary',title),info=element('span');
    box.className='b3-checklist';
    box.dataset.checklist=kind;
    info.setAttribute('aria-live','polite');
    head.append(info);
    box.append(head,element('p',help));
    const refresh=()=>{info.textContent=rows.filter(row=>row.checked).length+' / '+rows.length};
    for (const row of rows) {
      const field=element('label'),input=element('input'),body=element('span',row.label);
      input.type='checkbox';
      input.checked=!!row.checked;
      if (row.key) input.dataset.question=row.key;
      if (row.hint) body.append(element('small',row.hint));
      input.addEventListener('change',()=>{row.checked=input.checked;refresh()});
      field.append(input,body);
      box.append(field);
    }
    refresh();
    return box;
  }
  let presented=false;
  function overview() {
    presented=true;
    const box=checklist('7 Punkte der Erkundung',points,'points',
      'Fasst eure Ergebnisse mündlich zusammen. Was ist gesichert, was bleibt offen? Markiert die besprochenen Punkte freiwillig.');
    box.open=true;
    return box;
  }
  function conversation(id) {
    const contact=contacts.get(id);
    return contact && checklist('Fragen an '+contact.role,contact.rows,'questions',
      'Stellt passende Fragen mündlich und hakt sie ab. Was klären die Aussage und die bisherigen Auskünfte? Was bleibt offen?');
  }
  function scene(container,item,index,guide) {
    // Tactical cases have narrative contacts instead of patient dialogs.
    const visible=index===0 ? item.story : index===item.media.length-1 ? item.facts : '';
    let role;
    if (/\bBetreiber\b/i.test(visible)) role='Betreiber';
    else if (/Frau im Rollstuhl/i.test(visible) && /Mann/i.test(visible)) role='Personen am Stellplatz';
    if (!role) return;
    const id='scene-'+index;
    remember(id,role);
    if (guide) container.append(conversation(id));
  }
  function review(container,guide,complete=true) {
    const includePoints=!guide&&complete&&!presented;
    if(!contacts.size&&!includePoints)return;
    const group=element('section');
    group.className='b3-recon-review';
    group.append(element('h3','Erkundung im Rückblick'),element('p',guide ?
      'Welche Beobachtung hat euren Entschluss verändert? Ergänzt eure Markierungen für die Reflexion.' :
      'Geht die Punkte im Rückblick durch. Welche Fragen habt ihr gestellt?'));
    if(includePoints)group.append(overview());
    for (const id of contacts.keys()) group.append(conversation(id));
    group.append(element('small','Freiwillig · nur für diesen Durchlauf und euren eigenen Download. Keine Bewertung.'));
    container.append(group);
  }
  function lines() {
    const list=rows=>rows.map(r=>(r.checked?'[x] ':'[ ] ')+r.label);
    return ['Erkundung im Rückblick · eigene Markierungen',...(presented?['7 Punkte der Erkundung',...list(points),'']:[]),
      ...[...contacts.values()].flatMap(c=>['Fragen an '+c.role,...list(c.rows),''])];
  }
  return {remember,overview,shown:()=>presented,conversation,scene,review,lines};
};
