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
window.B3People = function(dialog, request, mark, questions, roster) {
  'use strict';
  const {esc:e}=B3;
  const labels={unaffected:'Nicht betroffen',affected:'Betroffen',injured:'Verletzt'};
  const paths={affected:'support',unaffected:'end',injured:'medical'};
  const crews=['Angriffstrupp','Wassertrupp','Schlauchtrupp'];
  const helpers=['Fahrzeugführer (selbst)','Melder',...crews,'Maschinist'];
  const units={medical:crews,bind:helpers,support:helpers};
  const actions={medical:'Medizinische Erstversorgung beauftragt',bind:'Binden eingeleitet',support:'Betreuen eingeleitet',end:'Gespräch beenden'};
  const titles={X:'Blutung',A:'Atemweg',B:'Atmung',C:'Kreislauf',D:'Bewusstsein',E:'Untersuchung'};
  const metrics=[['h','Puls','/min',25],['o','SpO₂','%',25],['r','AF','/min',40],['g','GCS','/15',45],['s','Blutdruck','mmHg',70]];
  const time=s=>[Math.floor(s/60),s%60].map(n=>String(n).padStart(2,'0')).join(':');
  const get=id=>dialog.querySelector('#'+id);
  let entries=[], rtw, active, timer, tick, serial=0;
  function stop(){
    ++serial;
    clearTimeout(timer);clearInterval(tick);
  }
  function cancelChoice(){
    if(active&&!active.starting&&!active.tickets.bind&&!active.tickets.support)active.help=null;
  }
  function close(){
    cancelChoice();stop();active=null;
    if(dialog.open)dialog.close();
    dialog.replaceChildren()
  }
  dialog.addEventListener('cancel',ev=>{ev.preventDefault();close()});
  dialog.addEventListener('click',ev=>{
    const button=ev.target.closest('button');
    if(!button||button.disabled)return;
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
    if(cmd==='ask')ask(button.dataset.path);
    if(cmd==='cancel'){
      cancelChoice();showAction(active);
      get('bpCare').querySelector('[data-path="'+button.dataset.path+'"]')?.focus();
    }
    if(cmd==='confirm'){
      get('bpConfirm').hidden=true;
      get('bpAssign').hidden=false;
      get('bpAssign').querySelector('button:enabled')?.focus();
    }
    if(cmd==='assign')refresh('care',button.dataset.unit,button.dataset.path);
    if(cmd==='retry')refresh(initialOp(active))
  });
  function freeze(){
    clearInterval(rtw?.clock);
    entries.forEach(x=>{x.frozen=true;x.crew?.stop();clearInterval(x.countdown);clearTimeout(x.handoff)});
  }
  function reset(){
    close();freeze();entries=[];rtw=null
  }
  // Results may arrive out of roster order. Keep the original index for care and review.
  function meet(step,people){
    for(const {idx,role,notes=[]} of people){
      entries[idx]??={idx,role,notes,from:step,choice:null,changes:0,tickets:{},units:{}}
    }
  }
  function initialOp(x){
    return x.tickets.medical&&(x.crew||!transferred(x))?'monitor':'contact'
  }
  function linkBody(x){
    const lines=[];
    if(rtw?.patient===x)lines.push(rtw.done?'Übernommen durch '+rtw.unit:'Übergabe an '+rtw.unit+' läuft');
    if(!x.crew&&x.units.bind)lines.push('Gebunden durch '+x.units.bind);
    if(!x.crew&&x.units.support)lines.push('Betreut durch '+x.units.support);
    if(x.crew){
      lines.push((transferred(x)?'Erstversorgung zuvor durch ':'Medizinisch erstversorgt durch ')+x.units.medical);
      lines.push(x.report?'Trupprückmeldung · '+x.report:'Rückmeldung ausstehend');
    }
    const action=x.crew?'Monitor öffnen':x.due||lines.length?'Kontakt öffnen':labels[x.choice]||'Ansprechen';
    const wait=x.due?'<span id="b3wait'+x.idx+'">'+e(responding(x))+'</span>':'';
    return lines.map(line=>'<span>'+e(line)+'</span>').join('')+wait+'<strong>'+e(action)+'</strong>';
  }
  function updateLinks(){
    roster?.()?.notify?.();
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
      '<fieldset><legend>Deine Ersteinschätzung als Führungskraft</legend><div class="bpChoices">'+Object.keys(labels).map(pick).join('')+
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
    node.textContent=x.due?responding(x):x.units.medical+(x.report?' meldet · '+x.report:' · Erstversorgung läuft. Rückmeldung steht aus.')+
      (x.released?.length?' · Bei Übernahme freigegeben · '+x.released.join(', '):'');
    if(rtw?.patient===x)node.textContent=rtw.done?transferLine()+(x.report?' · '+x.report:''):node.textContent+' · '+transferLine();
    node.className=x.report?'hint':'sub';
  }
  const bridge=['Melder','Fahrzeugführer (selbst)'];
  const unitKey=(x,path)=>'person:'+x.idx+':'+path;
  // Only expose the assignment, never monitor data or unrevealed findings.
  function duty(key){
    const [,idx,path]=key.split(':'),x=entries[idx];
    if(!x?.units[path])return {label:'Bestätigung ausstehend',pending:true};
    const medical=path==='medical';
    const label=({medical:'Erstversorgung',bind:'Binden',support:'Betreuen'})[path]+' · '+x.role;
    if(medical&&rtw?.patient===x&&!rtw.done)return {label:label+' · Übergabe an '+rtw.unit,due:rtw.due};
    if(x.due)return medical?{label:label+' · '+(Date.now()<x.due?'Übernahme in '+remaining(x):'Bestätigung ausstehend'),waiting:true}
      :{label:label+' · bis zur Übernahme',due:x.due};
    return {label};
  }
  const remaining=x=>time(Math.max(0,Math.ceil((x.due-Date.now())/1000)));
  const responding=x=>x.units.medical+(x.due>Date.now()?' · Übernahme in '+remaining(x):' · Übernahme wird abgefragt …');
  function optionsFor(x,path){
    if(path==='medical')return crews;
    return x.choice==='injured'||x.tickets.medical?bridge:helpers;
  }
  function updateOptions(){
    const box=get('bpAssign');
    if(!box||!active||active.starting)return;
    for(const button of box.querySelectorAll('[data-unit]')){
      const unit=button.dataset.unit;
      const busy=roster?.()?.occupied(unit);
      button.disabled=!!busy;
      button.textContent=unit+(busy?' · im Einsatz':'');
    }
  }
  function waitForCrew(x,seconds){
    x.due=Date.now()+seconds*1000;
    clearInterval(x.countdown);
    clearTimeout(x.handoff);
    x.countdown=setInterval(()=>{
      if(x===active&&get('bpReport'))report(x);
      const note=document.getElementById('b3wait'+x.idx);
      if(note)note.textContent=responding(x);
    },1000);
    async function check(){
      if(x.frozen||!x.due)return;
      try{
        const data=await request({idx:x.idx,op:'monitor',...x.tickets.medical});
        if(x.frozen||!x.due)return;
        if(data.pending)return waitForCrew(x,data.pending);
        if(!data.monitor)throw Error('Keine Rückmeldung');
        takeover(x,data);
        if(x===active&&get('bpCare'))showAction(x);
      }catch{
        if(!x.frozen&&x.due){
          x.handoff=setTimeout(check,5000);
          if(active===x&&get('bpReport'))get('bpReport').textContent='Übernahme wird erneut abgefragt …';
        }
      }
    }
    x.handoff=setTimeout(check,seconds*1000);
  }
  function takeover(x,data){
    if(x.frozen||x.crew||transferred(x))return;
    clearInterval(x.countdown);clearTimeout(x.handoff);x.due=null;
    const unit=x.units.medical;
    x.released=[];
    for(const path of ['bind','support']){
      const helper=x.units[path];
      if(!helper)continue;
      roster?.()?.release(helper,unitKey(x,path));
      if(!roster?.()?.occupied(helper))x.released.push(helper);
    }
    const message=x.released.length?' · Wieder frei · '+x.released.join(', '):'';
    x.crew=B3Crew(p=>request({...p,idx:x.idx,...x.tickets.medical}),label=>{
      x.report=label;
      mark('triage:'+x.idx,unit+' meldet · '+x.role+' · '+label);
      report(x);updateLinks();
    });
    mark('takeover:'+x.idx,unit+' übernimmt die Erstversorgung · '+x.role+message);
    x.crew.observe(data);
    report(x);updateLinks();updateOptions();
  }
  // One RTW per exercise. Only the medical assignment for this patient ends.
  function transferLine(){
    if(!rtw)return '';
    const {patient:x,unit,done,result}=rtw;
    return done?unit+' hat '+x.role+' übernommen.'+result:
      x.role+' · Übergabe an '+unit+' · Noch '+remaining(rtw)+
      (x.units.medical?' · '+x.units.medical+' bleibt bis zur Übernahme gebunden.':'');
  }
  function transferPanel(stage,unit){
    if(rtw)return '<p class="hint" id="bpTransfer" role="timer">'+e(transferLine())+'</p>';
    if(stage!=='medic'||!unit)return '';
    const known=entries.filter(x=>x.from>=0);
    if(!known.length)return '<p>Es wurde noch keine Person angetroffen.</p>';
    return '<section class="tile" id="bpTransfer"><label for="bpPatient">Welchen Patienten soll der '+e(unit)+' übernehmen?</label>'+
      '<select id="bpPatient" required><option value="">Person auswählen</option>'+
      known.map(x=>'<option value="'+x.idx+'">'+e(x.role)+'</option>').join('')+'</select>'+
      '<p class="sub">Die Übergabe dauert zwei Minuten. Ein eingesetzter Trupp bleibt bis zur Übernahme gebunden.</p>'+
      '<button type="button" data-b3="transfer">Übergabe starten</button></section>';
  }
  function updateTransfer(){
    if(!rtw||rtw.patient.frozen||rtw.done)return;
    const {patient:x,unit}=rtw;
    if(Date.now()>=rtw.due){
      clearInterval(rtw.clock);
      rtw.done=true;
      if(x.due){
        clearInterval(x.countdown);clearTimeout(x.handoff);x.due=null;
      }
      const team=x.units.medical;
      if(team){
        const rank=roster?.();
        rank?.release(team,unitKey(x,'medical'));
        rtw.result=' '+team+(rank?.occupied(team)?' bleibt anderweitig eingesetzt.':' ist wieder frei.');
      }
      mark('rtw:done',transferLine());
      updateLinks();updateOptions();
      if(active===x&&get('bpCare')&&!x.crew)showAction(x);
    }
    const node=document.getElementById('bpTransfer');
    if(node){
      node.textContent=transferLine();
      if(rtw.done){node.className='good';node.setAttribute('role','status')}
    }
    if(x===active)report(x);
  }
  function startTransfer(idx,unit){
    const x=entries[idx];
    if(rtw||!unit||!x||x.from<0||x.frozen)return false;
    rtw={patient:x,unit,due:Date.now()+120000,done:false,result:''};
    mark('rtw:start','Übergabe an '+unit+' begonnen · '+x.role+(x.units.medical?' · '+x.units.medical:''));
    rtw.clock=setInterval(updateTransfer,1000);
    updateLinks();updateTransfer();
    return true;
  }
  const transferred=x=>rtw?.patient===x&&rtw.done;
  function assignments(){
    return entries.flatMap(x=>Object.entries(x.units).map(([path,unit])=>{
      const key=unitKey(x,path),medical=path==='medical';
      const active=roster().reasons(unit).includes(key);
      const label=unit+' · '+({medical:'Erstversorgung',bind:'Binden',support:'Betreuen'})[path]+' · '+x.role;
      const state=!active?'Übergeben':medical&&!x.crew?'Auftrag erteilt':'In Durchführung';
      return {key,label,state,ready:state!=='Auftrag erteilt'};
    }));
  }
  function selectedHelp(x){
    return x.tickets.bind?'bind':x.tickets.support?'support':x.help||null;
  }
  function assistance(role){
    const matches=entries.filter(x=>x.role===role);
    return matches.length===1?selectedHelp(matches[0]):null;
  }
  function conflicts(x,path){
    const taken=selectedHelp(x);
    return (path==='bind'||path==='support')&&taken&&taken!==path;
  }
  function startCare(x,path,unit){
    if(conflicts(x,path))throw Error('Pro Person ist nur Binden oder Betreuen möglich.');
    if(x.starting)return x.starting;
    const medical=path==='medical';
    const route=medical?'dispatch':'support';
    const rank=roster?.(),key=unitKey(x,path);
    if(rank?.occupied(unit))throw Error('Diese Funktion ist bereits im Einsatz.');
    // Reserve the one non-medical action before the first asynchronous request.
    if(!medical)x.help=path;
    rank?.assign(unit,key);
    x.starting=Promise.resolve().then(()=>request({idx:x.idx,op:'care',path:route})).then(data=>{
      if(!entries.includes(x)||x.frozen)return data;
      if(transferred(x)||(!medical&&x.crew)){rank?.release(unit,key);return data}
      x.tickets[path]={at:data.at,proof:data.proof,path:route};
      x.units[path]=unit;
      mark(path+':'+x.idx,unit+' · '+actions[path]+' · '+x.role);
      if(medical){
        if(data.pending)waitForCrew(x,data.pending);
        else takeover(x,data);
        report(x);
      }
      updateLinks();
      return data;
    }).catch(err=>{if(!medical&&!x.tickets[path])x.help=null;rank?.release(unit,key);throw err}).finally(()=>{x.starting=null;updateOptions()});
    return x.starting;
  }
  async function order(role,path,unit){
    if(!units[path]?.includes(unit))return false;
    const matches=entries.filter(x=>x.role===role);
    if(matches.length!==1)return false;
    const x=matches[0];
    while(x.starting)await x.starting;
    if(!entries.includes(x)||x.frozen||transferred(x))return false;
    if(x.tickets[path])return x.units[path]===unit;
    if(conflicts(x,path)||x.crew||!optionsFor(x,path).includes(unit)||roster?.()?.occupied(unit))return false;
    await startCare(x,path,unit);
    if(active===x&&get('bpCare'))showAction(x);
    return true;
  }
  function showAction(x,selection){
    stop();
    get('bpError').hidden=true;
    const path=paths[x.choice],box=get('bpCare');
    if(x.crew){
      box.textContent='Monitor wird geladen …';refresh('monitor');return
    }
    if(transferred(x)){box.textContent=transferLine();return}
    if(!path&&!x.due){box.innerHTML='<p>Wähle eine Einordnung für den nächsten Schritt.</p>';return}
    if(path==='end'&&!x.due){box.innerHTML='<button type="button" data-person="end">'+actions.end+'</button>';return}
    const choices=['bind','support'];
    if(path==='medical'&&!x.due)choices.push('medical');
    box.innerHTML='<div class="line">'+choices.map(key=>{
      if(x.tickets[key])return '<p class="good">'+actions[key]+' · '+e(x.units[key])+'</p>';
      const pending=selection===key;
      const blocked=conflicts(x,key);
      const state=blocked?' disabled aria-disabled="true" class="bpExcluded"':pending?' disabled aria-pressed="true"':'';
      return '<button type="button" data-person="ask" data-path="'+key+'"'+state+'>'+
        (key==='medical'?'Medizinische Erstversorgung einleiten':blocked?(key==='bind'?'Binden':'Betreuen')+' · gesperrt':actions[key])+'</button>';
    }).join('')+'</div><div id="bpDecision"></div>';
  }
  function ask(path){
    if(transferred(active)||conflicts(active,path)||active.starting||active.crew)return;
    if(path==='bind'||path==='support')active.help=path;
    showAction(active,path);
    const task={bind:'das Binden',support:'das Betreuen',medical:'die medizinische Erstversorgung'}[path];
    const question=path==='medical'?'Habt ihr die medizinische Erstversorgung befohlen? Der Trupp übernimmt nach einer Minute.':'Habt ihr '+task+' eingeleitet?';
    const cancel='<button type="button" data-person="cancel" data-path="'+path+'" class="action-secondary">Abbrechen</button>';
    get('bpDecision').innerHTML='<div id="bpConfirm"><p>'+question+'</p>'+
      '<div class="line"><button type="button" data-person="confirm" id="bpYes">Ja, bestätigen</button>'+cancel+'</div></div>'+
      '<div id="bpAssign" hidden><p><strong>Wer übernimmt '+task+'?</strong></p><div class="line">'+
      optionsFor(active,path).map(unit=>'<button type="button" data-person="assign" data-path="'+path+'" data-unit="'+unit+'">'+unit+'</button>').join('')+cancel+'</div></div>';
    updateOptions();get('bpYes').focus();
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
  async function refresh(op,unit,action){
    const x=active;
    if(!x||!dialog.open)return;
    if(op==='care'&&(transferred(x)||conflicts(x,action)||!optionsFor(x,action).includes(unit)||x.starting||x.crew||x.tickets[action]||
        (action==='medical'?x.choice!=='injured':!x.due&&!['injured','affected'].includes(x.choice))))return;
    const id=++serial;
    clearTimeout(timer);
    const path=op==='contact'?'contact':op==='monitor'?'medical':action;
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
        mark('contact:'+x.idx,'Erstkontakt · '+x.role,{fact:[data.story,...x.notes].filter(Boolean).join(' · ')})
      }
      dialog.querySelector('fieldset').disabled=false;
      if(path!=='medical'||data.pending||(transferred(x)&&!x.crew))return showAction(x);
      if(!data.monitor)throw Error('Monitor nicht verfügbar. Bitte erneut laden.');
      if(!x.crew)takeover(x,data);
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
    if(!document.hidden)updateTransfer();
    if(!active||!dialog.open)return;
    if(document.hidden){clearTimeout(timer);clearInterval(tick)}
    else if(get('bpTime'))refresh('monitor')
  });
  function performed(x){
    const done=Object.keys(x.tickets).map(path=>x.units[path]+' · '+actions[path]);
    if(x.due)done.push('Übernahme ausstehend');
    if(x.crew)done.push('Erstversorgung übernommen'+(x.released.length?' · Freigegeben · '+x.released.join(', '):''));
    if(rtw?.patient===x)done.push(transferLine());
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
  return {assignments,updateOptions,duty,open,close,reset,freeze,order,assistance,meet,links,transferPanel,startTransfer,transferLine,review,isOpen:()=>dialog.open}
};
