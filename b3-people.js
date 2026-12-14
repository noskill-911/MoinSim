// Join old question rows to an unambiguous contact on this view only.
// Keep the original row positions for photo slots and gated discoveries.
window.B3Contacts = function(data,photos) {
  const people=data.people.map(p=>({...p,notes:[]}));
  const norm=s=>s.toLowerCase().replace(/[\s‑–-]/g,'');
  const rows=data.findings.map((row,i)=>{
    const [title,answer]=row;
    if(!people.length||photos[i])return row;
    // These combined prompts describe contact and a separate inspection.
    const mixed={
      'Lkw-Fahrer und Polizei befragen':['Lkw-Fahrer','Absicherung prüfen',1],
      'Pkw-Fahrer und Umfeld':['Pkw-Fahrer','Umfeld prüfen',1],
      'Fahrer ansprechen und Fußraum prüfen':['Fahrer','Fußraum und Airbag prüfen',1],
      'Mitarbeiter ansprechen und Lage prüfen':['Mitarbeiter','Einklemmung prüfen',2,true]
    }[title];
    const who=mixed?.[0]||title.match(/^(.+?) (?:befragen|ansprechen)$/i)?.[1];
    let matches=[];
    if(who){
      const key=norm(who).replace(/^paketboten$/,'paketbote').replace(/^einweiser$/,'einweisend');
      matches=people.filter(p=>norm(p.role).includes(key));
      if(!matches.length&&/^(person|personen|ansprechperson)$/.test(key))matches=people;
    }else if(/^(?:Unfallhergang erfragen|Hergang erfragen|Hergang und Reaktion|Verletzungen erfragen)$/i.test(title)){
      matches=people;
    }
    if(matches.length!==1)return row;
    const person=matches[0];
    if(mixed){
      const sentences=answer.trim().split(/(?<=[.!?])\s+/);
      if(sentences.length<=mixed[2])return row;
      const parts=[sentences.slice(0,mixed[2]).join(' '),sentences.slice(mixed[2]).join(' ')];
      if(mixed[3])parts.reverse();
      person.notes.push(parts[0]);
      return [mixed[1],parts[1]];
    }
    person.notes.push(answer);
    return null;
  });
  return {people,rows};
};

window.B3Crew = function(request,receive) {
  const labels={red:'SK I · Rot',yellow:'SK II · Gelb',green:'SK III · Grün',black:'SK Schwarz',
    affected:'Betroffen',unaffected:'Nicht betroffen'};
  let timeout,stopped=false;
  function observe(data){
    if(stopped)return;
    clearTimeout(timeout);
    if(data.elapsed>=30&&Object.hasOwn(labels,data.triage)){
      stopped=true;
      receive(labels[data.triage]);
      return;
    }
    // A single signed reading also delivers the report with the dialog closed.
    if(data.elapsed>=30)return;
    let retries=0;
    async function read(){
      if(stopped)return;
      try{observe(await request({op:'monitor',path:'medical',at:data.at,proof:data.proof}))}
      catch{
        if(!stopped&&retries++<2)timeout=setTimeout(read,5000);
      }
    }
    timeout=setTimeout(read,(30-data.elapsed)*1000);
  }
  return {observe,stop(){stopped=true;clearTimeout(timeout)}};
};

// One instance per B3 tab. The server verifies the care clock on every reading.
window.B3People = function(dialog, request, mark, questions) {
  'use strict';
  const {esc:e}=B3;
  const labels={affected:'Betroffen',unaffected:'Nicht betroffen',injured:'Verletzt'};
  const paths={affected:'support',unaffected:'end',injured:'medical'};
  const crews=['Angriffstrupp','Wassertrupp','Schlauchtrupp'];
  const units={medical:crews,support:['Melder',...crews,'Maschinist']};
  const actions={medical:'Medizinische Erstversorgung eingeleitet',support:'Binden oder Betreuen eingeleitet',end:'Gespräch beenden'};
  const titles={X:'Blutung',A:'Atemweg',B:'Atmung',C:'Kreislauf',D:'Bewusstsein',E:'Untersuchung'};
  const metrics=[['h','Puls','/min',25],['o','SpO₂','%',25],['r','AF','/min',40],['g','GCS','/15',45],['s','Blutdruck','mmHg',70]];
  const time=s=>[Math.floor(s/60),s%60].map(n=>String(n).padStart(2,'0')).join(':');
  const get=id=>dialog.querySelector('#'+id);
  let entries=[], active, timer, tick, serial=0;
  function stop(){
    ++serial;
    clearTimeout(timer);clearInterval(tick);
  }
  function close(){
    stop();active=null;
    if(dialog.open)dialog.close();
    dialog.replaceChildren()
  }
  dialog.addEventListener('cancel',ev=>{ev.preventDefault();close()});
  dialog.addEventListener('click',ev=>{
    const button=ev.target.closest('button');
    if(!button)return;
    const cmd=button.dataset.person;
    if(cmd==='close')return close();
    if(!active)return;
    if(cmd==='pick'){
      if(active.choice===button.dataset.assessment)return;
      const previous=active.choice;
      active.choice=button.dataset.assessment;
      mark('choice:'+active.idx+':'+active.changes++,(previous?'Einordnung geändert':'Erste Einordnung')+' · '+active.role+' · '+labels[active.choice]);
      for(const b of dialog.querySelectorAll('[data-assessment]'))b.setAttribute('aria-pressed',String(b===button));
      updateLinks();
      showAction(active)
    }
    if(cmd==='end'){
      active.ended=true;
      mark('end:'+active.idx,'Gespräch beendet · '+active.role);
      return close()
    }
    if(cmd==='ask'||cmd==='cancel'){
      get('bpAssign').hidden=true;
      get('bpAsk').hidden=cmd==='ask';get('bpConfirm').hidden=cmd!=='ask';
      get(cmd==='ask'?'bpYes':'bpAsk').focus()
    }
    if(cmd==='confirm'){
      get('bpConfirm').hidden=true;
      get('bpAssign').hidden=false;
      get('bpAssign').querySelector('button').focus();
    }
    if(cmd==='assign')refresh('care',button.dataset.unit);
    if(cmd==='retry')refresh(initialOp(active))
  });
  function freeze(){entries.forEach(x=>{x.frozen=true;x.crew?.stop()})}
  function reset(){
    close();freeze();entries=[]
  }
  // Results may arrive out of roster order. Keep the original index for care and review.
  function meet(step,people){
    for(const {idx,role,notes=[]} of people){
      entries[idx]??={idx,role,notes,from:step,choice:null,changes:0,tickets:{},units:{}}
    }
  }
  function initialOp(x){
    return x.tickets.medical?'monitor':'contact'
  }
  function linkBody(x){
    const lines=[];
    if(x.units.support)lines.push('Betreut durch '+x.units.support);
    if(x.units.medical){
      lines.push('Medizinisch erstversorgt durch '+x.units.medical);
      lines.push(x.report?'Trupprückmeldung · '+x.report:'Rückmeldung ausstehend');
    }
    const action=x.units.medical?'Monitor öffnen':lines.length?'Kontakt öffnen':labels[x.choice]||'Ansprechen';
    return lines.map(line=>'<span>'+e(line)+'</span>').join('')+'<strong>'+e(action)+'</strong>';
  }
  function updateLinks(){
    for(const x of entries){
      if(!x)continue;
      const label=document.getElementById('b3person'+x.idx);
      if(label)label.innerHTML=linkBody(x)
    }
  }
  function links(step){
    const people=entries.filter(x=>x.from>=0&&(typeof step==='number'?step===x.from:['work','medic','handover'].includes(step)));
    if(!people.length)return '';
    return '<section class="bpLinks" aria-label="Personen vor Ort"><h3>Personen vor Ort</h3><div>'+
      people.map(x=>'<button type="button" class="action-secondary" data-b3="person:'+x.idx+'"><span>'+e(x.role)+'</span><small aria-live="polite" id="b3person'+x.idx+'">'+linkBody(x)+'</small></button>').join('')+'</div></section>'
  }
  function open(idx){
    if(!entries[idx])return;
    close();active=entries[idx];
    dialog.innerHTML='<header><div><div class="tag" id="bpIdentity">ÜBUNGSPERSON</div><h2 id="bpRole">'+e(active.role)+'</h2></div><button data-person="close" type="button" aria-label="Person schließen">Schließen ×</button></header>'+
      '<div class="bpContent"><div id="bpPerson">Kontakt wird hergestellt …</div><div id="bpError" class="warn" role="status" hidden></div></div>';
    dialog.showModal();dialog.scrollTop=0;refresh(initialOp(active))
  }
  function describe(x,data){
    const pick=v=>'<button type="button" data-person="pick" data-assessment="'+v+'" aria-pressed="'+(x.choice===v)+'">'+labels[v]+'</button>';
    get('bpIdentity').textContent=data.name+' · '+data.age+' Jahre';
    const notes=x.notes.map(note=>note.replace(/„([^“]+)“/g,(quote,words)=>data.story.includes(words)?'':quote).trim()).filter(Boolean);
    get('bpPerson').innerHTML='<p class="hint">„'+e(data.story)+'“</p>'+
      notes.map(note=>'<p class="bpNote">'+e(note)+'</p>').join('')+
      '<fieldset><legend>Deine Einschätzung als Führungskraft</legend><div class="bpChoices">'+Object.keys(labels).map(pick).join('')+
      '</div><small>Du kannst deine Einschätzung ändern.</small></fieldset>'+
      '<p id="bpReport" role="status" hidden></p><div id="bpCare" aria-live="polite"></div>';
    report(x);
    const prompts=questions?.(x.idx);
    if(prompts)get('bpPerson').querySelector('fieldset').before(prompts)
  }
  function report(x){
    if(x!==active||!get('bpReport')||!x.tickets.medical)return;
    const node=get('bpReport');
    node.hidden=false;
    node.textContent=x.units.medical+(x.report?' meldet · '+x.report:' · Erstversorgung läuft. Rückmeldung steht aus.');
    node.className=x.report?'hint':'sub';
  }
  function startCare(x,path,unit){
    if(x.starting)return x.starting;
    x.starting=request({idx:x.idx,op:'care',path}).then(data=>{
      if(!entries.includes(x)||x.frozen)return data;
      x.tickets[path]={at:data.at,proof:data.proof};
      x.units[path]=unit;
      mark(path+':'+x.idx,unit+' · '+actions[path]+' · '+x.role);
      if(path==='medical'){
        x.crew=B3Crew(p=>request({...p,idx:x.idx}),label=>{
          x.report=label;
          mark('triage:'+x.idx,unit+' meldet · '+x.role+' · '+label);
          report(x);updateLinks();
        });
        x.crew.observe(data);
        report(x);
      }
      updateLinks();
      return data;
    }).finally(()=>{x.starting=null});
    return x.starting;
  }
  async function order(role,path,unit){
    if(!units[path]?.includes(unit))return false;
    const matches=entries.filter(x=>x.role===role);
    if(matches.length!==1)return false;
    const x=matches[0];
    if(x.starting)await x.starting;
    if(!entries.includes(x)||x.frozen)return false;
    if(x.tickets[path])return x.units[path]===unit;
    await startCare(x,path,unit);
    if(active===x&&get('bpCare'))showAction(x);
    return true;
  }
  function showAction(x){
    stop();
    get('bpError').hidden=true;
    const path=paths[x.choice],box=get('bpCare');
    if(!path){box.innerHTML='<p>Wähle eine Einordnung für den nächsten Schritt.</p>';return}
    if(path==='end'){box.innerHTML='<button type="button" data-person="end">'+actions.end+'</button>';return}
    if(x.tickets[path]){
      if(path==='support')box.innerHTML='<p class="good">'+actions.support+' · '+e(x.units.support)+'</p>';
      else{box.textContent='Monitor wird geladen …';refresh('monitor')}
      return
    }
    box.innerHTML='<button type="button" data-person="ask" id="bpAsk">'+actions[path]+'</button>'+
      '<div id="bpConfirm" hidden><p>'+(path==='support'?'Habt ihr das Binden oder Betreuen eingeleitet?':'Haben zwei Einsatzkräfte die medizinische Erstversorgung eingeleitet?')+'</p>'+
      '<div class="line"><button type="button" data-person="confirm" id="bpYes">Ja, bestätigen</button><button type="button" data-person="cancel" class="action-secondary">Abbrechen</button></div></div>'+
      '<div id="bpAssign" hidden><p><strong>Wer übernimmt '+(path==='medical'?'die medizinische Erstversorgung':'das Binden oder Betreuen')+'?</strong></p><div class="line">'+
      units[path].map(unit=>'<button type="button" data-person="assign" data-unit="'+unit+'">'+unit+'</button>').join('')+
      '<button type="button" data-person="cancel" class="action-secondary">Abbrechen</button></div></div>'
  }
  function buildMonitor(){
    get('bpCare').innerHTML='<section class="bpMonitor" aria-label="Patientenmonitor"><div class="bpHeadline"><strong>Monitor</strong><span>Seit Erstversorgung <time id="bpTime"></time></span></div>'+
      '<div class="bpValues">'+metrics.map(([k,title,unit])=>'<div class="bpValue bpV'+k+'"><span>'+title+'</span><strong id="bpV'+k+'">–</strong><small>'+unit+'</small></div>').join('')+'</div>'+
      '<div id="bpTrace" hidden><span>EKG · Simulation</span><svg viewBox="0 0 480 48" aria-hidden="true"><g>'+Array.from({length:6},(_,i)=>'<path transform="translate('+i*96+' 0)" d="M0 30H11 Q16 22 21 30 H28 L32 35 36 4 41 43 46 30 H55 Q65 15 75 30 H96"/>').join('')+'</g></svg></div>'+
      '<div id="bpStatus"></div></section><h3>xABCDE</h3><dl class="bpSurvey">'+Object.entries(titles).map(([k,t])=>'<dt><b>'+k+'</b> '+t+'</dt><dd id="bpF'+k+'">Befund wird erhoben …</dd>').join('')+'</dl>'
  }
  function set(node,value){
    if(node.textContent===value)return;
    node.textContent=value;
    if(value!=='–'&&node.animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
      node.animate([{opacity:.7},{opacity:1}],{duration:480})
  }
  function paint(data){
    const m=data.monitor;
    if(!get('bpTime'))buildMonitor();
    for(const [k] of metrics)set(get('bpV'+k),m[k]==null?'–':k==='s'?m.s+'/'+m.d:String(m[k]));
    for(const k of Object.keys(titles))if(data.findings[k])set(get('bpF'+k),data.findings[k]);
    get('bpTrace').hidden=!m.ecg;
    if(m.ecg)get('bpTrace').style.setProperty('--beat',60/m.h+'s');
    const sent=Date.now();
    const next=[[25,'Puls und SpO₂'],[40,'Atemfrequenz'],[45,'GCS'],[70,'Blutdruck'],[90,'EKG']].find(([at])=>at>data.elapsed);
    const clock=()=>{
      const sec=data.elapsed+Math.max(0,Math.floor((Date.now()-sent)/1000));
      get('bpTime').textContent=time(sec);
      get('bpStatus').textContent=next?next[1]+(next[0]>sec?' in '+(next[0]-sec)+' s':' wird geladen …'):'Letzte Blutdruckmessung bei '+time(m.bp_at)
    };
    clearInterval(tick);clock();tick=setInterval(clock,1000)
  }
  async function refresh(op,unit){
    const x=active;
    if(op==='care'&&(!units[paths[x?.choice]]?.includes(unit)||x.starting||x.tickets[paths[x.choice]]))return;
    const id=++serial;
    clearTimeout(timer);
    if(!x||!dialog.open)return;
    const path=op==='contact'?'contact':op==='monitor'?'medical':paths[x.choice];
    if(op==='care'&&get('bpYes')){
      dialog.querySelector('fieldset').disabled=true;
      get('bpCare').querySelectorAll('button').forEach(b=>b.disabled=true)
    }
    try{
      // Closing the window during confirmation must not lose the start time.
      if(op==='care')startCare(x,path,unit);
      const data=await (x.starting||request({idx:x.idx,op,path,...x.tickets[path]}));
      if(id!==serial||!dialog.open)return;
      get('bpError').hidden=true;
      const opening=!get('bpCare');
      if(opening){
        describe(x,data);
        mark('contact:'+x.idx,'Erstkontakt · '+x.role)
      }
      dialog.querySelector('fieldset').disabled=false;
      if(op==='contact'||path==='support')return showAction(x);
      get('bpCare').removeAttribute('aria-live');
      if(op==='monitor'&&data.triage)x.crew?.observe(data);
      paint(data);
      if(op==='care'||op==='monitor'&&opening)get('bpReport').scrollIntoView({block:'start'});
      const due=[5,25,40,45,50,70,90].find(s=>s>data.elapsed);
      const delay=Math.min(data.elapsed<25?5:3,due?due-data.elapsed:3);
      if(!document.hidden)timer=setTimeout(()=>refresh('monitor'),delay*1000)
    }catch(err){
      if(id!==serial||!dialog.open)return;
      clearInterval(tick);
      if(/gesperrt|abgelaufen|unbekannt|Stand der Lage|erneut als Ausbilder|aktualisiert|freigegeben/i.test(err.message)){
        get('bpPerson').replaceChildren()
      }
      if(get('bpYes')){dialog.querySelector('fieldset').disabled=false;showAction(x)}
      const note=get('bpError');
      note.hidden=false;note.innerHTML='<p>'+e(err.message)+'</p><button type="button" data-person="retry">Erneut laden</button>';
      if(get('bpStatus')){get('bpStatus').textContent='Verbindung unterbrochen · letzte Messung';get('bpTrace').hidden=true;}
      if(!get('bpCare'))get('bpPerson').textContent=''
    }
  }
  document.addEventListener('visibilitychange',()=>{
    if(!active||!dialog.open)return;
    if(document.hidden){clearTimeout(timer);clearInterval(tick)}
    else if(get('bpTime'))refresh('monitor')
  });
  function performed(x){
    const done=Object.keys(x.tickets).map(path=>x.units[path]+' · '+actions[path]);
    if(x.ended)done.push('Gespräch beendet');
    return done.join(' · ')||'Keine Aktion bestätigt'
  }
  function review(targets){
    if(!entries.length||!targets?.length)return '';
    return '<h3>Einordnung und Versorgung</h3>'+entries.map(x=>
      '<div class="tile"><b>'+e(x.role)+'</b><br>Deine Einordnung · '+(labels[x.choice]||'Keine Auswahl')+
      '<br>Übungsvorgabe · '+e(labels[targets[x.idx]]||(['red','yellow','green','black'].includes(targets[x.idx])?'Verletzt':'Offen'))+
      (x.report?'<br>Rückmeldung des Trupps · '+e(x.report):x.tickets.medical?'<br>Rückmeldung ausstehend':'')+
      '<br><small>'+e(performed(x))+'</small></div>').join('')
  }
  return {open,close,reset,freeze,order,meet,links,review,isOpen:()=>dialog.open}
};
