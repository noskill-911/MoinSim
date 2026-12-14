// One instance per B3 tab. The server verifies the care clock on every reading.
window.B3People = function(dialog, request, mark, questions) {
  'use strict';
  const {esc:e}=B3;
  const labels={red:'SK I · Rot',yellow:'SK II · Gelb',green:'SK III · Grün',black:'SK Schwarz',affected:'SK B · Betroffen',unaffected:'Nicht betroffen'};
  const paths={red:'medical',yellow:'medical',green:'medical',affected:'support',black:'end',unaffected:'end'};
  const actions={medical:'Medizinische Erstversorgung eingeleitet',support:'Binden und Betreuen eingeleitet',end:'Gespräch beenden'};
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
      if(active.choice===button.dataset.sk)return;
      const previous=active.choice;
      active.choice=button.dataset.sk;
      mark('choice:'+active.idx+':'+active.changes++,(previous?'Einordnung geändert':'Erste Einordnung')+' · '+active.role+' · '+labels[active.choice]);
      for(const b of dialog.querySelectorAll('[data-sk]'))b.setAttribute('aria-pressed',String(b===button));
      updateLinks();
      showAction(active)
    }
    if(cmd==='end'){
      active.ended=true;
      mark('end:'+active.idx,'Gespräch beendet · '+active.role);
      return close()
    }
    if(cmd==='ask'||cmd==='cancel'){
      get('bpAsk').hidden=cmd==='ask';get('bpConfirm').hidden=cmd!=='ask';
      get(cmd==='ask'?'bpYes':'bpAsk').focus()
    }
    if(cmd==='confirm')refresh('care');
    if(cmd==='retry')refresh(initialOp(active))
  });
  function reset(){
    close();entries=[]
  }
  // Results may arrive out of roster order. Keep the original index for care and review.
  function meet(step,people){
    for(const {idx,role} of people){
      entries[idx]??={idx,role,from:step,choice:null,changes:0,tickets:{}}
    }
  }
  function initialOp(x){
    return paths[x.choice]==='medical'&&x.tickets.medical?'monitor':'contact'
  }
  function textFor(x){
    const path=paths[x.choice];
    if(x.tickets[path])return path==='support'?'Betreut':'Monitor öffnen';
    return labels[x.choice]||'Ansprechen'
  }
  function updateLinks(){
    for(const x of entries){
      if(!x)continue;
      const label=document.getElementById('b3person'+x.idx);
      if(label)label.textContent=textFor(x)
    }
  }
  function links(step){
    const people=entries.filter(x=>x.from>=0&&(typeof step==='number'?step===x.from:['work','medic','handover'].includes(step)));
    if(!people.length)return '';
    return '<section class="bpLinks" aria-label="Personen vor Ort"><h3>Personen vor Ort</h3><div>'+
      people.map(x=>'<button type="button" class="action-secondary" data-b3="person:'+x.idx+'"><span>'+e(x.role)+'</span><small id="b3person'+x.idx+'">'+e(textFor(x))+'</small></button>').join('')+'</div></section>'
  }
  function open(idx){
    if(!entries[idx])return;
    close();active=entries[idx];
    dialog.innerHTML='<header><div><div class="tag" id="bpIdentity">ÜBUNGSPERSON</div><h2 id="bpRole">'+e(active.role)+'</h2></div><button data-person="close" type="button" aria-label="Person schließen">Schließen ×</button></header>'+
      '<div class="bpContent"><div id="bpPerson">Kontakt wird hergestellt …</div><div id="bpError" class="warn" role="status" hidden></div></div>';
    dialog.showModal();dialog.scrollTop=0;refresh(initialOp(active))
  }
  function describe(x,data){
    const pick=v=>'<button type="button" data-person="pick" data-sk="'+v+'" aria-pressed="'+(x.choice===v)+'">'+labels[v]+'</button>';
    get('bpIdentity').textContent=data.name+' · '+data.age+' Jahre';
    get('bpPerson').innerHTML='<p class="hint">„'+e(data.story)+'“</p>'+
      '<fieldset><legend>Deine Einordnung</legend><div class="bpChoices">'+['red','yellow','green','black'].map(pick).join('')+
      '</div><div class="bpChoices bpNonMedical">'+pick('affected')+pick('unaffected')+
      '</div><small>Du kannst deine Einordnung ändern. Der Abgleich folgt am Übungsende.</small></fieldset>'+
      '<div id="bpCare" aria-live="polite"></div>'
    const prompts=questions?.(x.idx);
    if(prompts)get('bpPerson').querySelector('fieldset').before(prompts)
  }
  function showAction(x){
    stop();
    get('bpError').hidden=true;
    const path=paths[x.choice],box=get('bpCare');
    if(!path){box.innerHTML='<p>Wähle eine Einordnung für den nächsten Schritt.</p>';return}
    if(path==='end'){box.innerHTML='<button type="button" data-person="end">'+actions.end+'</button>';return}
    if(x.tickets[path]){
      if(path==='support')box.innerHTML='<p class="good">'+actions.support+'</p>';
      else{box.textContent='Monitor wird geladen …';refresh('monitor')}
      return
    }
    box.innerHTML='<button type="button" data-person="ask" id="bpAsk">'+actions[path]+'</button>'+
      '<div id="bpConfirm" hidden><p>'+(path==='support'?'Habt ihr das Binden und Betreuen eingeleitet?':'Haben zwei Einsatzkräfte die medizinische Erstversorgung eingeleitet?')+'</p>'+
      '<div class="line"><button type="button" data-person="confirm" id="bpYes">Ja, bestätigen</button><button type="button" data-person="cancel" class="action-secondary">Abbrechen</button></div></div>'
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
  async function refresh(op){
    const x=active, id=++serial;
    clearTimeout(timer);
    if(!x||!dialog.open)return;
    const path=op==='contact'?'contact':paths[x.choice];
    const pending=x.starting;
    if(op==='care'&&(!['medical','support'].includes(path)||x.tickets[path]))return;
    if(op==='care'&&get('bpYes')){
      dialog.querySelector('fieldset').disabled=true;
      get('bpYes').disabled=true;get('bpConfirm').querySelector('[data-person="cancel"]').disabled=true
    }
    try{
      // Closing the window during confirmation must not lose the start time.
      if(op==='care'&&!pending){
        x.starting=request({idx:x.idx,op,path}).then(data=>{
          x.tickets[path]={at:data.at,proof:data.proof};
          if(entries.includes(x)){
            mark(path+':'+x.idx,actions[path]+' · '+x.role);
            updateLinks()
          }
          return data
        }).finally(()=>{x.starting=null})
      }
      const data=await (x.starting||request({idx:x.idx,op,path,...x.tickets[path]}));
      if(id!==serial||!dialog.open)return;
      get('bpError').hidden=true;
      if(!get('bpCare')){
        describe(x,data);
        mark('contact:'+x.idx,'Erstkontakt · '+x.role)
      }
      dialog.querySelector('fieldset').disabled=false;
      if(op==='contact'||path==='support')return showAction(x);
      get('bpCare').removeAttribute('aria-live');
      paint(data);
      if(op==='care')get('bpCare').scrollIntoView({block:'nearest'});
      const due=[5,25,40,45,50,70,90].find(s=>s>data.elapsed);
      const delay=Math.min(data.elapsed<25?5:3,due?due-data.elapsed:3);
      if(!document.hidden)timer=setTimeout(()=>refresh('monitor'),delay*1000)
    }catch(err){
      if(id!==serial||!dialog.open)return;
      clearInterval(tick);
      if(/gesperrt|abgelaufen|unbekannt|Stand der Lage|erneut als Ausbilder|aktualisiert|freigegeben/i.test(err.message)){
        get('bpPerson').replaceChildren()
      }
      if(get('bpYes')){dialog.querySelector('fieldset').disabled=false;get('bpYes').disabled=false;get('bpConfirm').querySelector('[data-person="cancel"]').disabled=false;get('bpConfirm').hidden=true;get('bpAsk').hidden=false;}
      const note=get('bpError');
      note.hidden=false;note.innerHTML='<p>'+e(err.message)+'</p><button type="button" data-person="retry">Erneut laden</button>';
      if(get('bpStatus')){get('bpStatus').textContent='Verbindung unterbrochen · letzte Messung';get('bpTrace').hidden=true;}
      if(!get('bpCare'))get('bpPerson').textContent=''
    }
  }
  document.addEventListener('visibilitychange',()=>{
    if(!active||!dialog.open)return;
    if(document.hidden){clearTimeout(timer);clearInterval(tick)}
    else if(initialOp(active)==='monitor')refresh('monitor')
  });
  function performed(x){
    const done=Object.keys(x.tickets).map(path=>actions[path]);
    if(x.ended)done.push('Gespräch beendet');
    return done.join(' · ')||'Keine Aktion bestätigt'
  }
  function review(targets){
    if(!entries.length||!targets?.length)return '';
    return '<h3>Einordnung und Versorgung</h3>'+entries.map(x=>
      '<div class="tile"><b>'+e(x.role)+'</b><br>Deine Einordnung · '+(labels[x.choice]||'Keine Auswahl')+
      '<br>Übungsvorgabe · '+e(labels[targets[x.idx]]||'Offen')+
      '<br><small>'+e(performed(x))+'</small></div>').join('')
  }
  return {open,close,reset,meet,links,review,isOpen:()=>dialog.open}
};
