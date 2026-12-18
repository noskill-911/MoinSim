// Tab-local speaking and documentation flow for both clocks.
window.B3Commands = function(options) {
 'use strict';
 const {record,engine,config,afterOrder,dispatch}=options;
 const e=B3.esc;
 const units=config?.units || ['Melder','Maschinist','Angriffstrupp','Wassertrupp','Schlauchtrupp'];
 const fireLevels=['fire','fireDouble','fireTriple'];
 const personal=['bind','support','care'];
 const tools={hydraulic:'Hydraulisches Rettungsgerät',pneumatic:'Pneumatisches Rettungsgerät',pry:'Brechwerkzeug'};
 const rescueTasks=Object.fromEntries(['prepare','perform'].flatMap(stage=>Object.entries(tools).map(([id,label])=>[
   stage+'-'+id,(stage==='prepare'?'Technische Rettung an der Geräteablage vorbereiten':'Technische Rettung durchführen')+' · '+label
 ])));
 const groups=[
   ['Erkundung und Führung',{look:'Erkunden',search:'Umfeld kontrollieren',message:'Information einholen',observe:'Verlauf beobachten',guide:'Nachrückende Kräfte einweisen',ready:'Bereitstellung melden'}],
   ['Personen',{bind:'Binden',support:'Betreuen',care:'Medizinische Erstversorgung',assist:'Rettungsdienst unterstützen'}],
   [engine?'Sicherung':'Sicherungsmaßnahmen',{road:'Verkehrsabsicherung',chocks:'Gegen Wegrollen sichern',slide:'Gegen Wegrutschen sichern',settle:'Gegen Nachsacken sichern',stabilize:'Stabilisierungsmaßnahmen',fuel:'Betriebsstoffe sichern',drain:'Straßeneinlauf schützen'}],
   ['Brandschutz',{fire:'Einfacher Brandschutz',fireDouble:'Zweifacher Brandschutz',fireTriple:'Dreifacher Brandschutz',water:'Wasserversorgung herstellen'}],
   ['Technische Rettung',engine?{tech:'Zugang vorbereiten',tools:'Rettungsgeräte vorbereiten',rescue:'Technische Rettung einleiten'}:{tech:'Zugang vorbereiten',...rescueTasks}],
   ['Organisation und Geräte',{space:'Arbeitsbereich ordnen',other:'Ablage einrichten',transport:'Gerät bereitstellen',protect:'Sichtschutz vorbereiten',lighting:'Beleuchtung vorbereiten',workarea:'Rettungsweg freihalten'}]
 ];
 const defaults=Object.assign({},...groups.map(g=>g[1]));
 const labels=config?Object.fromEntries(Object.entries(config.actions).map(([k,v])=>[k,v[0]])):defaults;
 dispatch?.setup(units,labels);
 const extra=Object.keys(labels).filter(k=>!Object.hasOwn(defaults,k));
 if(extra.length)groups.push(['Weitere Aufträge',Object.fromEntries(extra.map(k=>[k,labels[k]]))]);
 const briefings={
   trip:['Mannschaft auf der Anfahrt informieren',['Einsatzort und Stichwort','Meldung der Leitstelle','Offene Fragen','Vorbereitende Aufträge']],
   work:['Mannschaft einweisen',['Gesicherte Erkenntnisse und offene Fragen','Personen und Gefahren','Einsatzziel','Raumordnung und Zugänge','Besonderheiten']]
 };
 const history=[],drafts=new Map(),checks=new Map();
 let serial=0;
 const mark=text=>record('command:'+serial++,text);
 const button=(act,text,main=false)=>'<button type="button" class="'+(main?'':'action-secondary')+'" data-cmd="'+e(act)+'">'+e(text)+'</button>';
 const lines=()=>[...Array.from(checks,([key,set])=>{
   const [label,topics]=briefings[key];
   return label+' · '+(set.size?'Selbstkontrolle · '+[...set].map(i=>topics[i]).join(', '):'gesprochen · keine Selbstkontrolle vermerkt');
 }),...history];
 const review=()=>'<h3>Einweisung und Befehle</h3>'+(lines().length?'<ol class="bcReview">'+lines().map(t=>'<li>'+e(t)+'</li>').join('')+'</ol>':'<p>Keine Einweisung und kein Befehl dokumentiert.</p>')+
   '<p class="sub">Nur eigene Einträge. Welche Aufträge waren eindeutig?'+(engine?' Wo hätten Ziel oder Rückmeldung präziser sein können?':'')+'</p>';
 function mount(host,{stage,guide,open,targets=[],people=[]}){
   const trip=stage==='trip';
   const [heading,topics]=briefings[trip?'trip':'work'];
   const key=trip?'trip':'work';
   const phase=trip?'Anfahrt':stage==='change'?'Lageänderung':'Arbeitsphase';
   const fields=engine?[
     ['Mittel',['Funkgerät','Verkehrsleitmaterial','Beleuchtungsgerät','Rettungsgeräte','Sanitätsmaterial']],
     ['Ziel',[...new Set([...targets,'Einsatzstelle','Umfeld','Arbeitsbereich'])]],
     ['Weg',['Über die Fahrbahn','Über den Gehweg','Über den Zugang']],
     ['Rückmeldung',['Nach Erkundung','Bei Veränderung','Nach Abschluss']]
   ]:[];
   let state=open||'home';
   const blank=()=>({unit:null,tasks:[],opts:[],person:'',note:'',replace:false,spoken:false});
   let draft=drafts.get(stage)||blank();
   const pending=()=>(engine||dispatch)?.pendingFor(draft.unit)||[];
   const find=sel=>host.querySelector(sel);
   const sequence=()=>draft.tasks.map((k,i)=>'<div class="bcRow"><span>'+(i+1)+'. '+e(labels[k])+'</span>'+
     (i?button('up:'+i,'↑'):'')+(i<draft.tasks.length-1?button('down:'+i,'↓'):'')+button('remove:'+i,'×')+'</div>').join('');
   function assignedHelp(){
     return draft.person?options.assistance?.(draft.person):null;
   }
   function syncHelp(){
     const taken=assignedHelp();
     host.querySelectorAll('.bcPeople button').forEach((b,i)=>{
       const assigned=options.assistance?.(people[i]);
       const opposite=assigned==='bind'?'support':assigned==='support'?'bind':null;
       b.disabled=draft.person!==people[i]&&!!opposite&&draft.tasks.includes(opposite);
     });
     for(const key of ['bind','support']){
       const input=find('[name=wpTask][value="'+key+'"]');
       if(!input)continue;
       const opposite=key==='bind'?'support':'bind';
       input.disabled=!input.checked&&(taken===opposite||draft.tasks.includes(opposite));
     }
   }
   host.onfocusin=syncHelp;
   function refresh(){
     const recipients=find('.bcPeople');
     const relevant=draft.tasks.some(k=>personal.includes(k));
     if(!relevant||!people.includes(draft.person))draft.person='';
     if(recipients){
       recipients.hidden=!relevant;
       recipients.querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',String(people[i]===draft.person)));
     }
     syncHelp();
     const box=find('.bcSequence');
     if(!engine)box.parentElement.hidden=!draft.tasks.length;
     box.innerHTML=sequence()||'<small>Auftrag auswählen oder frei ergänzen.</small>';
     box.querySelectorAll('button').forEach(b=>{
       const [act,i]=b.dataset.cmd.split(':');
       b.setAttribute('aria-label',labels[draft.tasks[i]]+' '+({up:'vorziehen',down:'nach hinten',remove:'entfernen'})[act]);
     });
     host.querySelectorAll('.bcGroup').forEach(g=>{
       const count=g.querySelectorAll('input:checked').length;
       g.querySelector('span').textContent=count?' ('+count+')':'';
     });
   }
   function taskBox(key,label){
     return '<label><input type="checkbox" name="wpTask" value="'+e(key)+'"'+(draft.tasks.includes(key)?' checked':'')+'> '+e(label)+'</label>';
   }
   function groupOptions(keys){
     const grid=rows=>'<div class="bcGrid">'+rows.join('')+'</div>';
     let html=grid(keys.filter(k=>engine||!Object.hasOwn(rescueTasks,k)).map(k=>taskBox(k,labels[k])));
     if(!engine&&keys.includes('prepare-hydraulic')){
       for(const [stage,title] of [['prepare','An der Geräteablage vorbereiten'],['perform','Durchführen']]){
         html+='<fieldset class="bcRescue"><legend>'+title+'</legend>'+
          grid(Object.entries(tools).map(([id,label])=>taskBox(stage+'-'+id,label)))+'</fieldset>';
       }
     }
     if(!engine&&keys.includes('care')&&people.length){
       html+='<div class="bcPeople" hidden><small>Person zuordnen</small><div class="line">'+
         people.map((role,i)=>button('person:'+i,role)).join('')+'</div></div>';
     }
     return html;
   }
   function catalog(){
     return '<h3>'+e(units[draft.unit])+' · Auftrag dokumentieren</h3><p class="sub">Nur Gesprochenes markieren. Mehrere Aufgaben lassen sich anschließend sortieren.</p>'+
       '<input type="search" class="bcSearch" aria-label="Auftrag suchen" placeholder="Auftrag suchen" autocomplete="off">'+
       '<p class="sub bcNone" role="status" hidden>Kein Treffer. Suchbegriff ändern oder löschen.</p>'+
       groups.map(([title,group])=>{
         const keys=Object.keys(group).filter(k=>Object.hasOwn(labels,k));
         return keys.length?'<details class="bcGroup"><summary>'+e(title)+'<span></span></summary>'+groupOptions(keys)+'</details>':'';
       }).join('')+
       '<div><h4>'+(engine?'Reihenfolge':'Auftrag')+'</h4><div class="bcSequence" aria-live="polite"></div></div>'+
       (fields.length?'<div class="bcGrid">'+fields.map(([name,options],i)=>'<label>'+name+'<select data-part="'+i+'"><option value="">Keine Angabe</option>'+
         options.map(t=>'<option'+(draft.opts[i]===t?' selected':'')+'>'+e(t)+'</option>').join('')+'</select></label>').join('')+'</div>':'')+
       '<label>'+(engine?'Freier Auftrag oder Ergänzung':'Freier Auftrag (optional)')+'<input id="wp-free" maxlength="200" value="'+e(draft.note)+'"></label>'+
       (engine?'<small>Nur ausgewählte Aufgaben wirken in der Simulation. Ein Auftrag nur im Freitext bleibt zur Klärung offen.</small>':'<small>Die Dokumentation bleibt bis zur Auswertung in diesem Tab.</small>')+
       (pending().length?'<label class="bcReplace"><input id="wp-replace" type="checkbox"'+(draft.replace?' checked':'')+'> Laufenden Auftrag ausdrücklich ablösen</label>':'')+
       '<p hidden role="alert"></p><div class="line">'+button('submit','Auftrag vermerken',true)+button('speak','Zum Wortlaut')+button('discard','Verwerfen')+'</div>';
   }
   function unitList(){
     return '<h3>Befehl an</h3><div class="bcGrid bcUnits">'+units.map((u,i)=>
       button('to:'+i,u+(dispatch?.occupied(u)||engine?.pendingFor(i).length?' · gebunden':''))).join('')+'</div>';
   }
   function content(){
     const resume=draft.spoken?button('resume','Dokumentation fortsetzen',true):unitList();
     if(state==='home')return ('<h3>'+heading+'</h3><p>'+(checks.has(key)?'Einweisung gesprochen.':'Sprechen Sie frei. Was muss Ihre Mannschaft jetzt wissen?')+'</p>')+
       '<div class="line">'+(checks.has(key)?button('check','Einweisung überprüfen'):button('brief','Einweisung gesprochen',true))+'</div>'+resume+
       (history.length?'<small>'+history.length+(history.length===1?' Befehl':' Befehle')+' dokumentiert</small>':'');
     if(state==='check')return '<h3>Was haben Sie angesprochen?</h3><p class="sub">Freiwillige Selbstkontrolle</p>'+
       topics.map((t,i)=>'<label class="bcTopic"><input type="checkbox" data-topic="'+i+'"'+(checks.get(key).has(i)?' checked':'')+'> '+e(t)+'</label>').join('')+
       '<div class="line">'+button('home','Einweisung abschließen')+'</div>'+resume;
     if(state==='unit')return unitList()+button('home','Zurück');
     if(state==='speak')return '<h3>'+e(units[draft.unit])+'</h3>'+
       (pending().length?'<p class="warn">Laufender Auftrag · '+pending().map(j=>e(j.label)).join(' · ')+'</p>':'')+
       '<p>Sprechen Sie Ihren Befehl jetzt im Wortlaut. Es erfolgt keine Tonaufnahme.</p>'+
       (guide?'<details><summary>Befehlsschema</summary>Einheit · Auftrag · Mittel · Ziel · Weg. Bei Bedarf Ausführungssignal.</details>':'')+
       '<div class="line">'+button('spoken','Befehl gesprochen',true)+button('unit','Einheit wechseln')+'</div>';
     return catalog();
   }
   function draw(next){
     if(next)state=next;
     host.innerHTML=content();
     if(state==='catalog')refresh();
     if(next){host.focus({preventScroll:true});host.scrollIntoView({block:'start'})}
   }
   host.oninput=ev=>{
     if(ev.target.id==='wp-free')draft.note=ev.target.value;
     if(!ev.target.matches('.bcSearch'))return;
     const term=ev.target.value.trim().toLowerCase();
     let found=false;
     for(const g of host.querySelectorAll('.bcGroup')){
       if(term&&!g.hasAttribute('data-open'))g.dataset.open=String(g.open);
       let any=false;
       for(const entry of g.querySelectorAll('label')){
         const name=labels[entry.querySelector('input').value];
         const words=(g.querySelector('summary').firstChild.textContent+' '+name).toLowerCase();
         entry.hidden=!term.split(/\s+/).every(t=>words.includes(t));
         if(!entry.hidden)any=true;
       }
       for(const field of g.querySelectorAll('fieldset'))field.hidden=!field.querySelector('label:not([hidden])');
       g.hidden=!any;
       if(term)g.open=any;
       else if(g.hasAttribute('data-open')){
         g.open=g.dataset.open==='true'||!!g.querySelector('input:checked');
         delete g.dataset.open;
       }
       found||=any;
     }
     find('.bcNone').hidden=found;
   };
   host.onchange=ev=>{
     const x=ev.target;
     if(x.name==='wpTask'){
       if(!engine&&x.checked&&fireLevels.includes(x.value)){
         draft.tasks=draft.tasks.filter(k=>!fireLevels.includes(k));
         for(const level of fireLevels)find('[name=wpTask][value="'+level+'"]').checked=level===x.value;
       }
       draft.tasks=x.checked?[...draft.tasks,x.value]:draft.tasks.filter(k=>k!==x.value);
       refresh();
     }else if(x.hasAttribute('data-topic'))checks.get(key)[x.checked?'add':'delete'](Number(x.dataset.topic));
     else if(x.hasAttribute('data-part')){draft.opts[Number(x.dataset.part)]=x.value;syncHelp()}
     else if(x.id==='wp-replace')draft.replace=x.checked;
   };
   host.onclick=async ev=>{
     const b=ev.target.closest('[data-cmd]');if(!b||b.disabled)return;
     const [act,n]=b.dataset.cmd.split(':'),i=Number(n);
     if(act==='person'){
       draft.person=draft.person===people[i]?'':people[i];refresh();
     }else if(act==='brief'){
       checks.set(key,new Set());mark(phase+' · Einweisung gesprochen');draw(guide?'check':'home');
     }else if(act==='to'){
       if(draft.unit!==i){
         if(draft.spoken&&!confirm('Einheit wechseln und die bisherige Eingabe für diesen Befehl verwerfen?'))return;
         drafts.delete(stage);draft=blank();
       }
       draft.unit=i;draw('speak');
     }else if(act==='spoken'){
       if(!draft.spoken)mark(phase+' · '+units[draft.unit]+' · Befehl gesprochen');
       draft.spoken=true;drafts.set(stage,draft);draw('catalog');
     }else if(act==='resume')draw('catalog');
     else if(act==='discard'){
       if(!confirm('Diese Dokumentation verwerfen?'))return;
       drafts.delete(stage);draft=blank();draw('home');
     }else if(['up','down','remove'].includes(act)){
       const [k]=draft.tasks.splice(i,1);
       const pos=i+(act==='up'?-1:1);
       if(act==='remove')Array.from(host.querySelectorAll('[name=wpTask]')).find(x=>x.value===k).checked=false;
       else draft.tasks.splice(pos,0,k);
       refresh();
       (find('[data-cmd="remove:'+Math.min(draft.tasks.length-1,act==='remove'?i:pos)+'"]')||host).focus({preventScroll:true});
     }else if(act==='submit'){
       const {unit,tasks,opts,person,note,replace}=draft;
       const taken=assignedHelp();
       const conflict=tasks.includes('bind')&&(tasks.includes('support')||taken==='support')||
         tasks.includes('support')&&taken==='bind';
       const careTasks=person?tasks.filter(k=>personal.includes(k)):[];
       const error=conflict?'Pro Person ist nur Binden oder Betreuen möglich. Bitte die Auswahl prüfen.':
         engine?engine.order(unit,tasks,tasks.length?'':note,replace):
         dispatch?dispatch.issue(unit,tasks,note,replace,careTasks):
         (!tasks.length&&!note.trim()?'Bitte Auftrag auswählen oder frei ergänzen.':'');
       if(error){const alert=find('[role=alert]');alert.hidden=false;alert.textContent=error;alert.scrollIntoView({block:'nearest'});return}
       const text=[phase,units[unit],tasks.map(k=>labels[k]+(person&&personal.includes(k)?' · '+person:'')).join(' → '),...fields.map(([name],i)=>opts[i]?name+' – '+opts[i]:''),note.trim()].filter(Boolean).join(' · ');
       if(careTasks.length){
         const task=careTasks[0];
         const buttons=Array.from(host.querySelectorAll('button,input,select')).filter(el=>!el.disabled);
         buttons.forEach(el=>el.disabled=true);
         let done=false;
         try{done=await options.assign(person,task==='care'?'medical':task,units[unit])}
         catch{ /* Keep the draft and the original assignment for another attempt. */ }
         finally{buttons.forEach(el=>el.disabled=false)}
         if(!done){
           const message=units[unit]+' · '+labels[task]+' · '+person+' · Durchführung nicht bestätigt. Zuständigkeit bei der Person prüfen.';
           dispatch?.failed(message);
           const alert=find('[role=alert]');alert.hidden=false;alert.textContent=message;
           return;
         }
       }
       history.push(text);
       mark('Dokumentiert · '+text);
       drafts.delete(stage);draft=blank();
       if(afterOrder)afterOrder(unit);
       else {draw('home');host.insertAdjacentHTML('afterbegin','<p role="status">Auftrag vermerkt · '+e(units[unit])+'</p>')}
     }else draw(act);
   };
   draw();
 }
 return {mount,review,lines,get count(){return history.length},briefed:key=>checks.has(key),unfinished:key=>drafts.has(key)};
};
