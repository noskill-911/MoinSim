(() => {
  'use strict';
  const {esc, number, date, button} = B3;
  const modes = [
    {key:'guide', name:'Geführt', hint:'Mit Leitfragen'},
    {key:'exam', name:'Prüfung', hint:'Ohne Leitfragen'}
  ];
  const ratings = {
    done:'Ohne Einschätzung', safe:'Sicher beherrscht',
    again:'Noch unsicher', practice:'Trainingsbedarf'
  };
  const rating = result => ratings[result.rating] || ratings.done;
  const current = (item, result) => result && String(result.rev) === String(item.rev);
  const count = result => Math.max(1, Number(result.count) || 1);
  const when = result => result.date && Number.isFinite(Date.parse(result.date))
    ? '<time datetime="'+esc(result.date)+'">'+esc(date(result.date))+'</time>' : '';

  function summary(cases, learning, mode) {
    const results = cases.map(item => {
      const result = learning[item.no]?.[mode.key];
      return current(item, result) ? result : null;
    }).filter(Boolean);
    const total = results.reduce((sum, result) => sum + count(result), 0);
    return '<div><strong>'+mode.name+'</strong><span>'+mode.hint+'</span>'+
      '<b>'+results.length+' von '+cases.length+(cases.length === 1 ? ' Lage' : ' Lagen')+'</b>'+
      '<progress aria-label="'+mode.name+' abgeschlossene Lagen" value="'+results.length+'" max="'+cases.length+'"></progress>'+
      '<span>'+total+(total === 1 ? ' Abschluss' : ' Abschlüsse')+'</span></div>';
  }

  function history(item, result) {
    if (!result) return '<span>Noch offen</span>';
    const old = !current(item, result);
    const tone = old ? '' : ({safe:'good',again:'caution',practice:'bad'}[result.rating] || '');
    return (old ? '<strong>Neue Fassung</strong><span>Stand '+esc(result.rev)+'</span>' : '')+
      '<span class="'+esc(tone)+'">'+esc(rating(result))+'</span>'+
      '<span>'+count(result)+'× abgeschlossen</span>'+when(result);
  }

  function legacyNote(item, result) {
    if (!result) return '';
    const time = when(result);
    return '<div class="bd-legacy">Früherer Abschluss · Modus unbekannt · '+
      (current(item, result) ? '' : 'Stand '+esc(result.rev)+' · neue Fassung verfügbar · ')+
      esc(rating(result))+(time ? ' · '+time : '')+'</div>';
  }

  function tile(item, results = {}, legacy) {
    const title = 'Lage '+esc(number(item.no));
    return '<section class="tile bd-case"><div><span class="tag">'+title+' · Stand '+esc(item.rev)+'</span>'+
      '<h4>'+esc(item.label)+'</h4></div>'+modes.map(mode =>
        '<div class="bd-mode" role="group" aria-label="'+title+' · '+mode.name+'">'+
        button(mode.key+':'+item.no, mode.name, mode.key === 'guide')+
        history(item, results[mode.key])+'</div>'
      ).join('')+legacyNote(item, legacy)+'</section>';
  }

  function recommendations(cases, learning) {
    const picks = [];
    for (const item of cases) {
      for (const mode of modes) {
        const result = learning[item.no]?.[mode.key];
        if (!result) continue;
        const old = !current(item, result);
        if (!old && !['again','practice'].includes(result.rating)) continue;
        const reason = old ? 'Neue Fassung' : rating(result);
        picks.push(button(mode.key+':'+item.no, 'Lage '+number(item.no)+' · '+mode.name+' · '+reason));
      }
    }
    return picks.length ? '<details class="bd-repeat"><summary>Zum Wiederholen · '+picks.length+
      '</summary><div>'+picks.join('')+'</div></details>' : '';
  }

  window.MoinDashboard = (home, linkHtml) => {
    const cases = home.cases;
    const learning = home.learning || {};
    const progress = home.progress || {};
    const group = (title, key) => {
      const list = cases.filter(item => item.group === key);
      return list.length ? '<section class="bd-group"><h3>'+title+'</h3>'+
        list.map(item => tile(item, learning[item.no], progress[item.no])).join('')+'</section>' : '';
    };
    const stats = cases.length
      ? '<div class="bd-summary">'+modes.map(mode => summary(cases, learning, mode)).join('')+'</div>'+
        '<p class="sub">Es zählen nur Abschlüsse der aktuellen Fassung. Bei jeder Lage seht ihr Datum und Selbsteinschätzung des letzten Abschlusses je Modus.</p>'
      : '<p>Für diesen Lehrgang sind noch keine Lagen freigegeben.</p>';
    return '<div class="bd"><h2>Meine Selbsttrainingslagen</h2>'+stats+linkHtml+
      '<div class="line">'+(cases.length ? button('random','Zufällige Prüfung',true) : '')+button('home','Aktualisieren')+'</div>'+
      recommendations(cases, learning)+group('Führungsvorgang','th')+group('Taktische Ausrichtung','tactic')+
      '<div class="nav"><a href="./">MoinSim</a>'+button('forget','Zugang auf diesem Gerät entfernen')+'</div></div>';
  };
})();
