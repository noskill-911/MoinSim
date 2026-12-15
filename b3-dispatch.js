// The same job states drive both exercises. Only Lage 10 follows elapsed time.
// No simulated delay here controls a person, a monitor or an ambulance handoff.
window.B3Dispatch=function(options){
  'use strict';
  const {engine,rank,people,attempt}=options;
  const e=B3.esc,simulated=!!engine;
  const messages=[],effects=new Map();
  let m=engine,names=options.units,box,timer,expanded=false,origin,seq=0,frozen=false,summary=[],handoff,debrief;
  const seconds=()=>simulated?m.sec:attempt.now();
  function log(label,kind,meta){
    if(simulated)m.record(label,kind,false,meta);
    else attempt.mark('dispatch:'+seq++,label,kind,meta);
  }
  function receive(label){
    if(frozen)return;
    messages.push({label,stamp:m.clock(seconds()),read:false,sec:seconds()});
    draw();
  }
  function event(entry,incoming){
    if(!simulated){
      for(const [i,name] of names.entries()){
        const assigned=rank.reasons(name).includes('dispatch');
        if(m.pendingFor(i).length){if(!assigned)rank.assign(name,'dispatch')}
        else if(assigned)rank.release(name,'dispatch');
      }
      rank.notify();people.updateOptions();
      log(entry.label,entry.kind,entry.meta);
    }
    if(incoming)receive(entry.label);
    else if(!simulated||entry.kind==='decision')draw();
  }
  // Exercise timings in seconds. A free-text order has no automatic outcome.
  function setup(units,labels){
    names=units;
    const duration={look:20,search:40,message:25,observe:30,guide:20,ready:15,assist:30,road:45,
      chocks:25,slide:40,settle:45,stabilize:65,fuel:45,drain:30,fire:50,fireDouble:65,
      fireTriple:80,water:80,tech:50,space:25,other:35,transport:25,protect:40,lighting:40,workarea:35};
    const actions=Object.fromEntries(Object.entries(labels).map(([code,label])=>[
      code,[label,duration[code]??(code.startsWith('prepare-')?40:60),
        code.startsWith('perform-')?[code.replace('perform-','prepare-')]:[]]
    ]));
    m=B3WorkEngine({units,actions,initial:[]});
    m.listen(event);
  }
  if(simulated)m.listen(event);
  function sync(){
    if(simulated||frozen||origin===undefined)return;
    const target=Math.floor((Date.now()-origin)/1000);
    // Catch up after a background tab, including each intervening report.
    while(m.sec<target)m.advance(target-m.sec);
  }
  function schedule(){
    clearTimeout(timer);
    if(simulated||frozen||origin===undefined||!box?.isConnected)return;
    const next=Math.min(...m.jobs.map(j=>j.state===0?j.start:j.state===1?j.due:Infinity));
    if(Number.isFinite(next))timer=setTimeout(()=>{sync();schedule()},Math.max(1,origin+next*1000-Date.now()));
  }
  function duty(name){
    const tasks=m.pendingFor(names.indexOf(name));
    const due=Math.max(...tasks.map(j=>j.state>=6?Infinity:j.due));
    return {label:tasks.map(j=>j.label+' · '+m.describe(j)+(j.note?' · '+j.note:'')).join(' → '),
      due:origin!==undefined&&Number.isFinite(due)?origin+1000*due:undefined};
  }
  function checks(name){
    return m.jobs.filter(j=>j.unit===names.indexOf(name)&&[2,5].includes(j.state)).map(j=>j.label+' · Wirkung offen');
  }
  function issue(unit,tasks,note,replace,personal){
    sync();
    const name=names[unit];
    if(rank.reasons(name).some(k=>k.startsWith('person:')))return name+' ist noch bei einer Person eingesetzt.';
    if(personal.length){
      if(personal.length!==1||tasks.length!==1)return 'Den Personenauftrag bitte einzeln erteilen. Weitere Aufgaben brauchen eine verfügbare Einheit.';
      if(m.pendingFor(unit).length)return 'Die Einheit ist noch gebunden. Den laufenden Auftrag zuerst abschließen oder aufheben.';
      if(personal.includes('care')&&unit<2)return 'Für die Erstversorgung bitte einen Trupp wählen.';
      return '';
    }
    if(tasks.some(k=>['bind','support','care'].includes(k)))return 'Bitte eine angetroffene Person zuordnen oder die Maßnahme direkt bei der Person einleiten.';
    const error=m.order(unit,tasks,tasks.length?'':note,replace);
    if(!error&&tasks.length&&note.trim()){
      m.jobs.at(-1).note=note.trim();rank.notify();
    }
    schedule();
    return error;
  }
  function person(key,label){
    if(frozen)return;
    if(/^(takeover|triage):|^rtw:done$/.test(key))receive(label);
    else draw();
  }

  const btn=(id,label)=>'<button type="button" class="action-secondary" data-dispatch="'+e(id)+'">'+label+'</button>';
  function controls(j){
    if(!m.active()||j.state===3||j.state===4)return '';
    const action=(id,label)=>simulated?'<button type="button" class="action-secondary" data-work="'+id+':'+j.id+'">'+label+'</button>':btn(id+':'+j.id,label);
    if(j.state===2||j.state===5)return action('ok','Wirkung bestätigt')+(j.state===2?action('open','Wirkung offen'):'');
    if(j.state>=6)return j.code==='custom'?action('resume','Ausführung mündlich geklärt'):action('resume','Voraussetzungen erneut prüfen');
    return '';
  }
  const contacts=()=>people?.assignments()||[];
  const contactState=row=>row.state+(effects.has(row.key)?' · '+effects.get(row.key):'');
  function rows(){
    return [
      ...m.jobs.filter(j=>j.state!==4).map(j=>({
        label:m.line(j)+(j.note?' · '+j.note:''),state:m.describe(j),level:j.state,
        hint:j.state>=6&&m.reason(j)?'Voraussetzung offen · '+m.reason(j):'',
        buttons:controls(j)+(!simulated&&m.pendingFor(j.unit)[0]===j?btn('cancel:'+j.unit,'Auftragsfolge aufheben'):'')
      })),
      ...contacts().map(row=>({label:row.label,state:contactState(row),level:1,
        buttons:row.ready&&!effects.has(row.key)?btn('verified:'+row.key,'Wirkung bestätigt')+btn('unclear:'+row.key,'Wirkung offen'):
          effects.get(row.key)==='Wirkung offen'?btn('verified:'+row.key,'Wirkung bestätigt'):''}))
    ];
  }
  function draw(){
    if(!box?.isConnected)return;
    const jobs=rows(),unread=messages.filter(x=>!x.read),last=unread.at(-1);
    const open=jobs.filter(j=>[2,5,6,7].includes(j.level)||j.state.endsWith('Wirkung offen')).length;
    box.hidden=!jobs.length&&!messages.length;
    box.classList.toggle('hasNews',!!last);
    const title='Aufträge und Meldungen';
    const totals=[open?open+' offen':'',last?unread.length+' neu':''].filter(Boolean).join(' · ');
    box.querySelector('summary').innerHTML=title+(totals?' <small>'+totals+'</small>':'');
    const live=box.querySelector('[role=status]');
    const alert=last?last.label:'';
    if(live.textContent!==alert)live.textContent=alert;
    const inbox=messages.map((x,i)=>'<li><small>+'+x.stamp+(x.read?' · Bestätigt':' · Neu')+'</small>'+
      e(x.label)+(x.read?'':btn('read:'+i,'Verstanden'))+'</li>').reverse();
    const tasks=jobs.map(j=>'<li><strong>'+e(j.label)+'</strong><span class="bdState s'+j.level+'">'+e(j.state)+'</span>'+
      (j.hint?'<small>'+e(j.hint)+'</small>':'')+(j.buttons?'<div class="line">'+j.buttons+'</div>':'')+'</li>');
    const focused=box.contains(document.activeElement)?document.activeElement.dataset.dispatch:null;
    box.querySelector('.bdBody').innerHTML=(inbox.length?'<h3>Trupprückmeldungen</h3><ul class="bdInbox">'+inbox.join('')+'</ul>':'')+
      (tasks.length?'<h3>Auftragsstand</h3><p class="sub">Wirkung vor Ort prüfen und den Befund mündlich beschreiben. „Verstanden“ bestätigt nur den Empfang.</p><ul>'+tasks.join('')+'</ul>':'');
    if(focused)(box.querySelector('[data-dispatch="'+focused+'"]')||box.querySelector('summary')).focus({preventScroll:true});
  }
  function click(ev){
    const button=ev.target.closest('[data-dispatch]');
    if(!button||frozen)return;
    const [action,...parts]=button.dataset.dispatch.split(':'),id=parts.join(':'),i=Number(id);
    sync();
    let error='';
    if(action==='read'){
      const x=messages[i];if(!x||x.read)return;
      x.read=true;x.readAt=seconds();log('Empfang bestätigt · '+x.label,'decision',{action:'ack'});
    }else if(action==='verified'||action==='unclear'){
      const row=contacts().find(x=>x.key===id);
      if(!row?.ready)return;
      const result=action==='verified'?'Wirkung kontrolliert':'Wirkung offen';
      effects.set(id,result);log(row.label+' · '+result,'decision',{action:'check',job:id,state:action==='verified'?3:5});
    }else if(action==='cancel'){
      if(!confirm('Alle laufenden Teilaufträge für '+names[i]+' aufheben?'))return;
      m.cancel(i);
    }else error=m.check(i,action==='ok');
    draw();schedule();
    box.querySelector('.bdHint').textContent=error||'';
  }
  function detach(){
    clearTimeout(timer);
    if(box){expanded=box.querySelector('details').open;box.remove();box=null}
  }
  function mount(anchor,arrived=true){
    detach();frozen=false;
    if(!simulated&&arrived)origin??=Date.now();
    box=document.createElement('section');box.className='bdDispatch';
    box.innerHTML='<details><summary></summary><p class="bdHint" role="alert"></p><div class="bdBody"></div></details>'+
      '<div role="status" aria-live="polite"></div>';
    box.querySelector('details').open=expanded;
    box.onclick=click;anchor.after(box);
    sync();rank?.notify();draw();schedule();
  }
  function handover(){
    sync();
    // Keep an independent snapshot. Acknowledgements during follow-up questions
    // and callbacks during reflection must not rewrite the handover.
    handoff={at:seconds(),events:simulated?m.log.slice():attempt.trace(),
      jobs:m.jobs.map(j=>({id:j.id,label:m.line(j)+(j.note?' · '+j.note:''),state:j.state,status:m.describe(j)})),
      people:contacts().map(row=>({...row,status:contactState(row),effect:effects.get(row.key)})),
      messages:messages.map(x=>({...x}))};
  }
  function freeze(){
    if(frozen)return;
    if(!handoff)handover();
    sync();frozen=true;clearTimeout(timer);
    debrief=B3Debrief({...handoff,units:names,simulated,initial:options.initial});
    summary=[...rows().map(j=>j.label+' · '+j.state),...messages.filter(x=>!x.read).map(x=>'Empfang offen · '+x.label)];
  }
  function review(){
    freeze();
    return summary.length?'<h3>Auftragsstand bei Abschluss</h3><ul>'+summary.map(s=>'<li>'+e(s)+'</li>').join('')+'</ul>':'';
  }
  return {setup,issue,pendingFor:i=>m.pendingFor(i),occupied:name=>rank.occupied(name),
    failed(label){log(label,'report',{incoming:true});receive(label)},mount,detach,freeze,review,handover,
    analysis:()=>debrief.html(),
    lines:()=>[...debrief.lines,...(summary.length?['Auftragsstand bei Abschluss',...summary,'']:[])],person,receive,duty,checks};
};
