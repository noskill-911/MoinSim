// Read-only views. The formation and work engine remain the only sources of availability.
window.B3Overview=(()=>{
  'use strict';
  const e=B3.esc;
  const leader='Fahrzeugführer (selbst)';
  const units=['Melder','Maschinist','Angriffstrupp','Wassertrupp','Schlauchtrupp',leader];
  const size=name=>name===leader?0:/trupp$/i.test(name)?2:1;
  const count=names=>names.reduce((sum,name)=>sum+size(name),0);
  const clock=s=>[Math.floor(s/60),s%60].map(n=>String(n).padStart(2,'0')).join(':');

  function normal(rank,people,dispatch){
    return units.map(name=>{
      const duties=rank.reasons(name).map(key=>key==='dispatch'?dispatch.duty(name):key.startsWith('person:')?people.duty(key):
        {label:key.replace(/^command:?/,'')||'Auftrag dokumentiert'});
      const due=Math.max(...duties.map(d=>d.due??Infinity));
      return {name,busy:!!duties.length,confirmed:duties.some(d=>!d.pending),
        labels:[...duties.map(d=>d.label),...(dispatch?.checks(name)||[])],waiting:duties.some(d=>d.waiting||d.due),
        left:Number.isFinite(due)?Math.max(0,Math.ceil((due-Date.now())/1000)):null};
    });
  }
  function work(m,names){
    return names.map((name,i)=>{
      const jobs=m.pendingFor(i);
      const due=Math.max(...jobs.map(j=>j.state>=6?Infinity:j.due));
      const checks=m.jobs.filter(j=>j.unit===i&&[2,5].includes(j.state));
      return {name,busy:!!jobs.length,labels:[
        ...jobs.map(j=>j.label+' · '+m.describe(j)),
        ...checks.map(j=>j.label+' · Wirkung offen')],
        left:m.active()&&Number.isFinite(due)?Math.max(0,due-m.sec):null};
    });
  }
  function board(read,rank){
    let box,timer,expanded=false;
    const simulated=!rank;
    function refresh(){
      clearTimeout(timer);
      if(!box?.isConnected)return;
      const rows=read(),total=count(rows.map(r=>r.name)),free=count(rows.filter(r=>!r.busy).map(r=>r.name));
      const next=rows.filter(r=>r.left!==null).sort((a,b)=>a.left-b.left)[0];
      const estimate=r=>r.left===0?'Bestätigung ausstehend':'vsl. frei in '+clock(r.left)+(simulated?' Einsatzzeit':'');
      const brief='Kräfte · '+free+' von '+total+' frei';
      box.querySelector('summary').innerHTML=e(brief)+(next?'<small>'+e(next.name+' · '+estimate(next))+'</small>':'');
      box.querySelector('ul').innerHTML=rows.map(r=>
        '<li class="'+(r.busy?'isBusy':'isFree')+'"><strong>'+e(r.name)+'</strong><b>'+
        (r.busy?'Gebunden':'Frei')+'</b>'+r.labels.map(s=>'<small>'+e(s)+'</small>').join('')+
        (r.left!==null?'<small class="brDue">'+estimate(r)+'</small>':'')+'</li>').join('');
      if(rows.some(r=>r.waiting))timer=setTimeout(refresh,1000);
    }
    function detach(){
      clearTimeout(timer);
      rank?.onChange(null);
      if(box){expanded=box.open;box.remove();box=null}
    }
    function mount(anchor){
      detach();
      box=document.createElement('details');
      box.open=expanded;box.className='brForces';
      box.innerHTML='<summary></summary><ul></ul><p class="sub">'+(simulated?
        'Die Einsatzzeit läuft mit den Übungsschritten. Gemeldete Aufträge können noch eine Kontrolle erfordern.':
        'Gezählt werden acht Mannschaftsmitglieder. Du selbst bist separat aufgeführt. Nur erfasste Aufträge sind sichtbar.')+'</p>';
      anchor.after(box);
      rank?.onChange(refresh);
      refresh();
    }
    return {mount,detach,snapshot:()=>read().filter(r=>r.confirmed).map(r=>r.name)};
  }

  const kinds={phase:'Einsatzphase',contact:'Erkundung',decision:'Entscheidung',order:'Auftrag und Maßnahme',report:'Rückmeldung und Übergabe'};
  function category(key){
    const type=key.split(':')[0];
    if(['ask','contact','end'].includes(type))return 'contact';
    if(['decision','choice'].includes(type))return 'decision';
    if(['medical','support','bind','command'].includes(type))return 'order';
    if(['rtw','triage','takeover','radio'].includes(type))return 'report';
    return 'phase';
  }
  // Compute transitions from historical snapshots, never from the final roster.
  function history(rows,names=units){
    let previous=[];
    return rows.map(({label,kind,busy,first,second})=>{
      const changes=[];
      if(busy){
        for(const name of previous)if(!busy.includes(name))changes.push(name+' wieder frei');
        for(const name of busy)if(!previous.includes(name))changes.push(name+' gebunden');
        previous=busy;
      }
      const total=count(names);
      const detail=changes.length?[...changes,(total-count(busy))+' von '+total+' frei'].join(' · '):'';
      return {label,kind,detail,first,second};
    });
  }
  function lines(rows){
    return rows.map(r=>r.first+'  '+r.second+'  '+kinds[r.kind]+' · '+r.label+(r.detail?' — '+r.detail:''));
  }
  function timeline(rows,caption){
    const filters={all:'Alle Ereignisse',...kinds,forces:'Kräftebindung'};
    const matches=(r,k)=>k==='all'||r.kind===k||(k==='forces'&&r.detail);
    const options=Object.entries(filters).map(([k,label])=>{
      const n=rows.filter(r=>matches(r,k)).length;
      return n?'<option value="'+k+'">'+label+' ('+n+')</option>':'';
    }).join('');
    return '<details class="brTime" open><summary>Dein Zeitverlauf · '+rows.length+' Einträge</summary>'+
      '<label class="brFilter">Anzeigen<select data-br-filter>'+options+'</select></label>'+
      '<p class="sub">'+e(caption)+'</p><ol>'+rows.map(r=>
        '<li data-kind="'+r.kind+'"'+(r.detail?' data-forces':'')+'><span>'+e(r.first)+'</span><b>'+e(r.second)+'</b>'+
        '<span><small>'+kinds[r.kind]+'</small>'+e(r.label)+(r.detail?'<strong>'+e(r.detail)+'</strong>':'')+'</span></li>'
      ).join('')+'</ol></details>';
  }
  document.addEventListener('change',event=>{
    const filter=event.target.closest('.brTime [data-br-filter]');
    if(!filter)return;
    const key=filter.value;
    for(const li of filter.closest('.brTime').querySelectorAll('li[data-kind]')){
      li.hidden=key!=='all'&&li.dataset.kind!==key&&!(key==='forces'&&li.hasAttribute('data-forces'));
    }
  });
  return {normal,work,board,category,history,timeline,lines};
})();
