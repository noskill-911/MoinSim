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
    const open=modes.some(mode=>!current(item,results[mode.key]));
    const repeat=modes.some(mode=>{
      const result=results[mode.key];
      return result&&(!current(item,result)||['again','practice'].includes(result.rating));
    });
    const title = 'Lage '+esc(number(item.no));
    return '<section class="tile bd-case" data-no="'+esc(item.no)+'" data-open="'+open+'" data-repeat="'+repeat+'"><div><span class="tag">'+title+' · Stand '+esc(item.rev)+'</span>'+
      '<h4>'+esc(item.label)+'</h4></div>'+modes.map(mode =>
        '<div class="bd-mode" role="group" aria-label="'+title+' · '+mode.name+'">'+
        button(mode.key+':'+item.no, mode.name, mode.key === 'guide')+
        history(item, results[mode.key])+'</div>'
      ).join('')+legacyNote(item, legacy)+'</section>';
  }

  // Retain only the current tab's filters. No participant data goes into the URL.
  let term='',filter='all';
  window.bindDashboard = (root,returnNo) => {
    const search=root.querySelector('#bdSearch');
    if(!search)return;
    const groups=root.querySelectorAll('.bd-group');
    const filters=root.querySelectorAll('[data-filter]');
    const reset=root.querySelector('#bdReset');
    function apply(){
      const q=term.trim().toLowerCase();
      let count=0;
      for(const group of groups){
        let shown=0;
        for(const row of group.querySelectorAll('.bd-case')){
          const haystack=[group.querySelector('h3').firstChild.textContent,'Lage '+number(row.dataset.no),row.querySelector('h4').textContent].join(' ').toLowerCase();
          const match=/^\d+$/.test(q)?Number(q)===Number(row.dataset.no):q.split(/\s+/).every(t=>haystack.includes(t));
          row.hidden=!match||(filter!=='all'&&row.dataset[filter]!=='true');
          if(!row.hidden)shown++;
        }
        group.hidden=!shown;
        group.querySelector('h3 small').textContent=' ('+shown+')';
        count+=shown;
      }
      for(const b of filters)b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
      reset.hidden=!!count;
    }
    search.value=term;
    search.oninput=()=>{term=search.value;apply()};
    for(const b of filters)b.onclick=()=>{filter=b.dataset.filter;apply()};
    reset.querySelector('button').onclick=()=>{search.value=term='';filter='all';apply();search.focus()};
    apply();
    if(returnNo){
      const currentRow=Array.from(root.querySelectorAll('.bd-case:not([hidden])')).find(row=>Number(row.dataset.no)===Number(returnNo));
      if(currentRow){
        const heading=currentRow.querySelector('h4');
        heading.tabIndex=-1;heading.focus({preventScroll:true});
        currentRow.scrollIntoView({block:'nearest'});
      }
    }
  };

  window.MoinDashboard = (home, linkHtml) => {
    const cases = home.cases;
    const learning = home.learning || {};
    const progress = home.progress || {};
    const group = (title, key) => {
      const list = cases.filter(item => item.group === key);
      return list.length ? '<section class="bd-group"><h3>'+title+'<small></small></h3>'+
        list.map(item => tile(item, learning[item.no], progress[item.no])).join('')+'</section>' : '';
    };
    const stats = cases.length
      ? '<div class="bd-summary">'+modes.map(mode => summary(cases, learning, mode)).join('')+'</div>'+
        '<div class="bd-tools"><input id="bdSearch" type="search" aria-label="Lage suchen" placeholder="Nummer, Titel oder Bereich" autocomplete="off">'+
        '<div class="bd-filter" role="group" aria-label="Lagen filtern">'+
        [['all','Alle'],['open','Offen'],['repeat','Wiederholen']].map(([key,label])=>'<button type="button" class="action-secondary" data-filter="'+key+'">'+label+'</button>').join('')+
        '</div></div><div id="bdReset" role="status" hidden>Keine passende Lage. <button class="action-secondary" type="button">Alle anzeigen</button></div>'
      : '<p>Für diesen Lehrgang sind noch keine Lagen freigegeben.</p>';
    return '<div class="bd"><div class="bd-head"><h2>Meine Lagen</h2>'+(cases.length ? button('random','Zufällige Prüfung') : '')+'</div>'+
      linkHtml+stats+group('Führungsvorgang','th')+group('Taktische Ausrichtung','tactic')+
      '<p class="sub">Offen bedeutet, dass mindestens ein Modus der aktuellen Fassung noch fehlt. Unter „Wiederholen“ findest du neue Fassungen und Lagen mit Trainingsbedarf oder Unsicherheit.</p>'+
      '<div class="nav">'+button('home','Aktualisieren')+button('forget','Zugang auf diesem Gerät entfernen')+'</div></div>';
  };
})();
