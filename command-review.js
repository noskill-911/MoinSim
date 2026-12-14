'use strict';

// Keep the full history in the timeline. Only effective changes contribute to milestones.
window.MoinCommandReview = (() => {
  const hazards = {
    rolling:'Wegrollen', sliding:'Wegrutschen', fire:'Brandgefahr',
    stabilization:'Instabilität', traffic:'Fließender Verkehr'
  };
  function effective(events) {
    const kept = [];
    const latest = new Map();
    for (const event of events) {
      const key = JSON.stringify(event.path);
      if (event.undone) {
        const index = latest.get(key);
        if (index != null) kept[index] = null;
        latest.delete(key);
      } else {
        latest.set(key,kept.length);
        kept.push(event);
      }
    }
    return kept.filter(Boolean);
  }
  function analyze({events, sheet, measures, observationTime, arrival, clock, stamp}) {
    const orders = [], actions = [];
    for (const event of effective(events)) {
      const [group,key,field,flag] = event.path;
      const {value,previous} = event;
      let list, label;
      if (group === 'recon_targets' && Array.isArray(value)) {
        const added = value.filter(t=>!(previous || []).includes(t));
        if (!added.length) continue;
        list = orders;
        label = key+' · '+added.join(' + ');
      } else if (group === 'orders' && value?.task && !previous?.task) {
        list = orders;
        label = value.recipient+' · '+value.task;
      } else if (group === 'sections') {
        const toggle = field === 'measures' && value === true && !previous;
        const count = ['technical_count','medical_count'].includes(field) && value > (previous ?? 0);
        if (!toggle && !count) continue;
        const code = toggle ? flag : field.replace('_count','');
        if (!measures[code] || ['pneumatic','hydraulic'].includes(code)) continue;
        list = actions;
        label = 'EA '+key+' · '+measures[code];
      } else continue;
      const observation = observationTime(event);
      const recipient = group === 'recon_targets' ? key : value?.recipient;
      const unit = ['Melder','HLF 1','Drehleiter','HLF 2','GWR-2'].includes(recipient) ? recipient : '';
      list.push({label, observation, unit, ms:Date.parse(observation.at)});
    }
    const first = list => list.filter(x=>Number.isFinite(x.ms)).sort((a,b)=>a.ms-b.ms)[0];
    const order = first(orders), action = first(actions);
    const origin = Number.isFinite(arrival);
    const delta = (a,b) => clock(Math.trunc((b-a)/1000));
    const data = sheet.leadership || {};
    const comparisons = [];
    for (let n=1;n<=sheet.section_count;n++) {
      const flags = sheet.sections[n]?.measures || {};
      for (const [k,name] of Object.entries(hazards)) {
        if (data['hazard_'+k+'_'+n] !== true && !flags[k]) continue;
        comparisons.push({n, name, measure:measures[k], recognized:data['hazard_'+k+'_'+n] === true, marked:!!flags[k]});
      }
      if (data['hazard_other_'+n]) comparisons.push({n, name:data['hazard_other_'+n], custom:true});
    }
    function milestone(name,entry,list,stored) {
      const at = entry?.observation.at;
      return {name, entry, when:entry ? (origin ? delta(arrival,entry.ms) : stamp(at)) :
          (list.length || stored ? 'Zeit unbekannt' : 'Kein Eintrag'),
        detail:entry?.label || list[0]?.label || '',
        basis:[entry?.observation.source,list.some(x=>!Number.isFinite(x.ms)) ? 'Zeitangaben unvollständig' : ''].filter(Boolean).join(' · ')};
    }
    const recorded = Object.values(sheet.sections).some(s=>s.technical_count || s.medical_count ||
      Object.entries(s.measures || {}).some(([k,v])=>v && !['pneumatic','hydraulic'].includes(k)));
    const milestones = [
      {name:'Eintreffen',when:origin ? '00:00' : 'Kein Eintrag',detail:origin ? stamp(new Date(arrival).toISOString()) : ''},
      milestone('Erster Erkundungsauftrag',order,orders,sheet.order_ids?.length),
      milestone('Erste Maßnahme im Abschnitt',action,actions,recorded)
    ];
    // Projected questions use only fixed terms, never notes or free-form hazard names.
    const prompts = {};
    let interval = '';
    let duration = '';
    if (order && action) {
      interval = delta(Math.min(order.ms,action.ms),Math.max(order.ms,action.ms));
      const seconds = Math.trunc(Math.abs(order.ms-action.ms)/1000);
      duration = seconds < 60 ? seconds+' s' : Math.floor(seconds/60)+' min '+seconds%60+' s';
      if (!seconds) prompts.all = 'Auftrag und Maßnahme sind zeitgleich erfasst. Was lief parallel?';
      else if (action.ms < order.ms) prompts.all = 'Die Maßnahme wurde '+duration+' vor dem Auftrag erfasst. Was war zu diesem Zeitpunkt schon bekannt?';
      else prompts.all = 'Zwischen Auftrag und Maßnahme liegen '+duration+'. Welche Rückmeldung hat eure Entscheidung beeinflusst?';
      if (orders.concat(actions).some(x=>!Number.isFinite(x.ms))) prompts.all = 'Die Zeitangaben sind lückenhaft. Was geschah zuerst und was lief parallel?';
      else if (origin && Math.min(order.ms,action.ms)<arrival) prompts.all = 'Ein Eintrag liegt vor dem Eintreffen. Was wurde schon auf der Anfahrt entschieden und was erst vor Ort?';
    } else if (!order && !action) prompts.all = 'Wie verlief der erste Erkundungsauftrag bis zur ersten Maßnahme? Welche Angaben fehlen im Bogen?';
    else if (!order) prompts.all = 'Für den ersten Auftrag fehlt eine Zeit. Auf welche Erkenntnisse stützte sich die erste Maßnahme?';
    else prompts.all = 'Welche Maßnahme folgte auf den Erkundungsauftrag und wann wurde sie veranlasst?';
    const recipient = order?.unit ? ' an '+(order.unit === 'Melder' ? 'den Melder' : order.unit) : '';
    prompts.recon = order ? 'Erster Auftrag'+recipient+' · Welche Rückmeldung habt ihr erwartet und wie hat sie euer Lagebild verändert?' :
      'Wer sollte welche Information liefern und wie kam sie zur Zugführung zurück?';
    const gap = comparisons.find(c=>!c.custom && c.recognized && !c.marked);
    const reverse = comparisons.find(c=>!c.custom && !c.recognized);
    const pair = gap || reverse || comparisons.find(c=>!c.custom);
    if (pair) {
      const where = 'EA '+pair.n+' · ';
      prompts.measures = gap ? where+pair.name+' wurde benannt. Wie wurde damit umgegangen und wo wurde das festgehalten?' :
        reverse ? where+'„'+pair.measure+'“ ist eingetragen. Welche Beobachtung führte dazu?' :
        where+pair.name+' wurde benannt. Woran habt ihr die Wirkung der Maßnahme erkannt?';
    } else prompts.measures = 'Welche Gefahr hatte in welchem Abschnitt Vorrang? Wie habt ihr die Wirkung eurer Maßnahmen überprüft?';
    if (sheet.section_count>1) prompts.command = 'Ihr habt '+sheet.section_count+' Einsatzabschnitte gebildet. Welche Rückmeldungen mussten zwischen ihnen ausgetauscht werden?';
    const suggestions = [
      [prompts.all,'Beim nächsten Durchlauf benenne ich beim ersten Entschluss, welche Beobachtung dafür ausschlaggebend ist.'],
      [prompts.recon,'Ich nenne beim ersten Erkundungsauftrag Empfänger, Erkundungsziel und erwartete Rückmeldung.'],
      [prompts.measures, pair ? 'Ich benenne die Gefahr im Abschnitt, ordne ihr eine Maßnahme zu und frage nach deren Wirkung.' :
        'Ich frage in jedem Abschnitt nach den erkannten Gefahren und lasse mir die Wirkung der Maßnahmen zurückmelden.']
    ];
    if (data.control === 'partial' || data.control === 'missed') suggestions.push([
      'An welcher Stelle hätte eine gezielte Rückfrage das Lagebild verändert?',
      'Ich vereinbare beim Erteilen eines Auftrags, wann ich eine Rückmeldung erwarte, und frage gezielt nach.'
    ]);
    return {milestones,comparisons,prompts,suggestions,interval,duration};
  }
  return {hazards,analyze};
})();
