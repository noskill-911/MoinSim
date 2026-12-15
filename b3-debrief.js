// A read-only review of the handover snapshot. Never infer intent from a missing click.
(function(scope){
'use strict';
const clock=sec=>[Math.floor(sec/60),sec%60].map(n=>String(n).padStart(2,'0')).join(':');
const stamp=sec=>'+'+clock(sec);
const timed=(sec,text)=>stamp(sec)+' · '+text;
const reserveSeconds=60;

function freePeriods(events,units,start,end){
  if(start===undefined)return [];
  const periods=[];
  for(const name of units){
    let since=0;
    function finish(sec){
      const from=Math.max(start,since);
      if(since!==null&&sec-from>=reserveSeconds)periods.push({name,from,to:sec});
    }
    for(const {sec,busy} of events){
      if(!busy)continue;
      if(busy.includes(name)){finish(sec);since=null}
      else since??=sec;
    }
    finish(end);
  }
  return periods.sort((a,b)=>(b.to-b.from)-(a.to-a.from));
}

function analyse({at,simulated,events,units,jobs,people,messages,initial}){
  const facts=[],decisions=[],orders=[],changes=[],checks=new Map(),done=new Map();
  let transfer;
  if(initial)facts.push(timed(0,initial));
  const types=new Set(['issue','check','cancel','replace','radio']);
  const views=new Set(),issued=new Set();
  // Insertion order disambiguates reports and decisions within the same second.
  for(const row of events){
    const {sec,label,key='',meta={}}=row;
    const type=key.split(':')[0],action=meta.action;
    const personal=['bind','medical','support'].includes(type);
    const order=personal||action==='issue';
    const choice=types.has(action)||personal||['choice','decision','radio'].includes(type)||key==='rtw:start';
    if(choice){
      decisions.push({text:timed(sec,label),limit:facts.length,sec});
      if(order)orders.push(timed(sec,label));
    }
    if(key==='rtw:start')transfer=timed(sec,label);
    if(key==='rtw:done')transfer=null;
    if(action==='issue')issued.add(meta.job);
    if(action==='change')changes.push({text:timed(sec,label),label,sec,next:decisions.length});
    if(action==='check'&&meta.state===3)checks.set(meta.job,sec);
    if(action==='done')done.set(meta.job,sec);
    const image=meta.view!==undefined&&!views.has(meta.view);
    if(image)views.add(meta.view);
    if(meta.incoming||(meta.fact&&meta.view===undefined)||image||['contact','ask','triage','takeover'].includes(type)||
       key==='rtw:done'||row.kind==='contact'||action==='change'){
      facts.push(timed(sec,[label,meta.fact].filter(Boolean).join(' · ')));
    }
  }
  const start=simulated?0:events.find(row=>row.meta?.arrival)?.sec;
  const periods=freePeriods(events,units,start,at);
  const unread=messages.filter(x=>!x.read);
  const pending=[],effects=[],open=[],verified=[];
  if(transfer)pending.push(transfer+' · Übernahme noch ausstehend');
  for(const j of jobs){
    if(j.state===4)continue;
    const text=(simulated&&!issued.has(j.id)?'Übernommener Auftrag · ':'')+j.label+' · '+j.status;
    if(j.state!==3)pending.push(text);
    if([2,5].includes(j.state)){
      const line=done.has(j.id)?timed(done.get(j.id),text):text;
      open.push(line);effects.push(line);
    }else if(j.state===3){
      const t=checks.get(j.id);
      const line=t===undefined?text:timed(t,text)+(done.has(j.id)?' · '+clock(t-done.get(j.id))+' nach der Meldung':'');
      verified.push(line);effects.push(line);
    }
  }
  for(const person of people){
    const text=person.label+' · '+person.status;
    if(person.state!=='Übergeben'||person.effect==='Wirkung offen')pending.push(text);
    if(person.effect==='Wirkung kontrolliert'){
      const t=checks.get(person.key),line=t===undefined?text:timed(t,text);
      verified.push(line);effects.push(line);
    }else if((person.ready&&person.state!=='Übergeben')||person.effect==='Wirkung offen'){
      const line=person.effect?text:text+' · Keine Kontrolle vermerkt';
      open.push(line);effects.push(line);
    }
  }
  const sections=[];
  const add=(title,rows,empty,question)=>sections.push({title,rows,empty,question});
  const focus=[];
  if(changes.length){
    const lines=changes.map(x=>{
      const next=decisions[x.next];
      return x.text+' — '+(next?'Nächste erfasste Entscheidung nach '+clock(next.sec-x.sec)+' · '+next.text:
        'Bis zur Übergabe ist keine weitere Entscheidung vermerkt.');
    });
    add('Reaktion auf die Lageänderung',lines,'','Welche Priorität hat sich verändert? Welche Aufträge konnten bestehen bleiben?');
    focus.push(lines.at(-1)+' Welche Priorität hatte diese Veränderung?');
  }
  const unconfirmed=unread.find(row=>row.label!==changes.at(-1)?.label);
  if(unconfirmed)focus.push('Empfang offen · '+timed(unconfirmed.sec,unconfirmed.label)+' — Was folgte auf diese Meldung?');
  if(open.length)focus.push(open[0]+' — Woran war die Wirkung erkennbar?');
  if(transfer&&focus.length<3)focus.push(transfer+' — Wer war bis zur Übernahme zuständig?');
  if(verified.length&&focus.length<3)focus.push(verified[0]+' — Welche Beobachtung hat die Wirkung bestätigt?');
  if(periods.length&&focus.length<3){
    const {name,from,to}=periods[0];
    focus.push(name+' · '+clock(to-from)+' frei — Welche Überlegung sprach für diese Reserve oder einen anderen Einsatz?');
  }
  if(!focus.length&&pending.length)focus.push(pending[0]+' — Was musste der Führungsdienst dazu wissen?');
  if(!focus.length)focus.push((orders[0]||'Bis zur Übergabe ist kein eigener Auftrag vermerkt.')+' — Wie wurden die Prioritäten gesetzt?');
  add('Eigene Aufträge und Personenmaßnahmen',orders,'Kein eigener Auftrag vermerkt.',
    'Welche Gefahr bestimmte die Reihenfolge? Welche anderen Aufträge wären vertretbar gewesen?');
  add('Trupprückmeldungen',messages.map(x=>timed(x.sec,x.label)+' — '+(x.read?'Empfang bestätigt um '+stamp(x.readAt):'Empfang offen')),
    'Keine eingegangene Meldung erfasst.','Welche Meldung erforderte eine Reaktion? Was wurde mündlich veranlasst?');
  add('Wirkungskontrolle',effects,'Bis zur Übergabe ist keine Kontrolle oder Durchführungsmeldung vermerkt.',
    'Wie wurde die Wirkung festgestellt? Wo war eine erneute Kontrolle nötig?');
  add('Freie Kräfte ab '+(simulated?'Übernahme':'Eintreffen'),periods.map(x=>x.name+' · '+stamp(x.from)+' bis '+stamp(x.to)+' · '+clock(x.to-x.from)+' frei'),
    'Kein durchgehender freier Zeitraum ab einer Minute erfasst.',
    'Welche Einheit blieb bewusst als Reserve frei? Die Minute dient nur als Anzeigefilter.');
  add('Offene Aufgaben bei Übergabe',pending,'Keine laufende Aufgabe oder offene Wirkung vermerkt.',
    'Wer war bei der Übergabe wofür zuständig? Was musste der Führungsdienst noch nachhalten?');
  const intro='Übergabe bei '+stamp(at)+' · '+(simulated?'simulierte Einsatzzeit ab Übernahme':'Übungszeit ab Depesche')+
    '. Grundlage sind die erfassten Aktionen. Mündliche Absprachen können den Verlauf ergänzen.';
  const metrics=[['Eigene Teilaufträge',orders.length],['Empfang offen',unread.length],['Kontrolle offen',open.length]];
  return {intro,metrics,focus,sections,facts,decisions};
}

const title='Führungsentscheidungen im Rückblick';
const prompt='Welche Informationen waren für den Entschluss ausschlaggebend?';
function asText({intro,metrics,focus,sections,facts,decisions}){
  const lines=[title,intro,...metrics.map(([label,n])=>label+' · '+n),'',...focus,'','Informationsstand im Verlauf'];
  let from=0;
  for(const {text,limit} of decisions){
    lines.push(...facts.slice(from,limit).map(x=>'Information · '+x),'Entscheidung · '+text);
    from=limit;
  }
  lines.push(...facts.slice(from).map(x=>'Information · '+x),prompt,'');
  for(const group of sections)lines.push(group.title,...(group.rows.length?group.rows:[group.empty]),group.question,'');
  return lines;
}
function asHtml({intro,metrics,focus,sections,facts,decisions}){
  const e=scope.B3.esc;
  const list=rows=>'<ul>'+rows.map(s=>'<li>'+e(s)+'</li>').join('')+'</ul>';
  const context=decisions.length?'<details class="bfContext"><summary>Informationsstand zum Entscheidungszeitpunkt</summary>'+
    '<label>Entscheidung auswählen<select data-bf-choice>'+decisions.map(({text,limit},i)=>
      '<option value="'+limit+'">'+(i+1)+'. '+e(text)+'</option>').join('')+'</select></label>'+
    '<strong data-bf-selected>'+e(decisions[0].text)+'</strong><p class="sub">Bis dahin angezeigte Informationen und eingegangene Meldungen</p>'+
    '<ul>'+facts.map((line,i)=>'<li'+(i>=decisions[0].limit?' hidden':'')+'>'+e(line)+'</li>').join('')+'</ul>'+
    '<p data-bf-empty'+(decisions[0].limit?' hidden':'')+'>Keine frühere Information erfasst.</p><p>'+prompt+'</p></details>':'';
  return '<section class="bfReview" aria-label="'+title+'"><h3>'+title+'</h3><p class="sub">'+e(intro)+'</p>'+
    '<div class="bfMetrics">'+metrics.map(([label,n])=>'<div><b>'+n+'</b>'+label+'</div>').join('')+'</div>'+
    '<h4>Für die Nachbesprechung</h4>'+list(focus)+context+sections.map(g=>'<details><summary>'+e(g.title)+' · '+g.rows.length+
    '</summary>'+(g.rows.length?list(g.rows):'<p>'+e(g.empty)+'</p>')+'<p>'+e(g.question)+'</p></details>').join('')+'</section>';
}
if(typeof document!=='undefined')document.addEventListener('change',ev=>{
  const field=ev.target;
  if(!field.matches('[data-bf-choice]'))return;
  const root=field.closest('.bfContext'),limit=Number(field.value);
  root.querySelector('[data-bf-selected]').textContent=field.selectedOptions[0].textContent.replace(/^\d+\. /,'');
  root.querySelectorAll('li').forEach((li,i)=>li.hidden=i>=limit);
  root.querySelector('[data-bf-empty]').hidden=!!limit;
});
scope.B3Debrief=input=>{
  const model=analyse(input);
  return {html:()=>asHtml(model),lines:asText(model)};
};
if(typeof module!=='undefined')module.exports=analyse;
})(globalThis);
