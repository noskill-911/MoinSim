// Tab-local speaking and documentation flow. Only the work phase has a simulation.
window.B3Commands = function(options) {
 'use strict';
 const {record,engine,config,afterOrder}=options;
 const e=B3.esc;
 const units=config?.units || ['Melder','Maschinist','Angriffstrupp','Wassertrupp','Schlauchtrupp'];
 const groups=[
   ['Erkundung und Führung',{look:'Erkunden',search:'Umfeld kontrollieren',message:'Information einholen',observe:'Verlauf beobachten',guide:'Nachrückende Kräfte einweisen',ready:'Bereitstellung melden'}],
   ['Personen',{bind:'Ansprechperson binden',support:'Betreuen',care:'Medizinische Erstversorgung',assist:'Rettungsdienst unterstützen'}],
   ['Sicherung',{road:'Verkehr absichern',chocks:'Gegen Wegrollen sichern',slide:'Gegen Wegrutschen sichern',stabilize:'Stabilisieren',fuel:'Betriebsstoffe sichern',drain:'Straßeneinlauf schützen'}],
   ['Brandschutz',{fire:'Brandschutz aufbauen',water:'Wasserversorgung herstellen'}],
   ['Technische Rettung',{tech:'Zugang vorbereiten',tools:'Rettungsgeräte vorbereiten',rescue:'Technische Rettung einleiten'}],
   ['Organisation und Geräte',{space:'Arbeitsbereich ordnen',other:'Ablage einrichten',transport:'Gerät bereitstellen',protect:'Sichtschutz vorbereiten',lighting:'Beleuchtung vorbereiten',workarea:'Rettungsweg freihalten'}]
 ];
 const defaults=Object.assign({},...groups.map(g=>g[1]));
 const labels=config?Object.fromEntries(Object.entries(config.actions).map(([k,v])=>[k,v[0]])):defaults;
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
   '<p class="sub">Nur eigene Einträge. Welche Aufträge waren eindeutig? Wo hätten Ziel oder Rückmeldung präziser sein können?</p>';
 function mount(host,{stage,guide,open,targets=[]}){
   const trip=stage==='trip',early=stage==='arrival';
   const [heading,topics]=briefings[trip?'trip':'work'];
   const key=trip?'trip':'work';
   const phase=trip?'Anfahrt':early?'Eintreffen':stage==='change'?'Lageänderung':'Arbeitsphase';
   const fields=[
     ['Mittel',['Funkgerät','Verkehrsleitmaterial','Beleuchtungsgerät','Rettungsgeräte','Sanitätsmaterial']],
     ['Ziel',[...new Set([...targets,'Einsatzstelle','Umfeld','Arbeitsbereich'])]],
     ['Weg',['Über die Fahrbahn','Über den Gehweg','Über den Zugang']],
     ['Rückmeldung',['Nach Erkundung','Bei Veränderung','Nach Abschluss']]
   ];
   let state=open||'home';
   const blank=()=>({unit:null,tasks:[],opts:[],note:'',replace:false,spoken:false});
   let draft=drafts.get(stage)||blank();
   const pending=()=>engine?.jobs.filter(j=>j.unit===draft.unit&&[0,1,6].includes(j.state))||[];
   const find=sel=>host.querySelector(sel);
   const sequence=()=>draft.tasks.map((k,i)=>'<div class="bcRow"><span>'+(i+1)+'. '+e(labels[k])+'</span>'+
     (i?button('up:'+i,'↑'):'')+(i<draft.tasks.length-1?button('down:'+i,'↓'):'')+button('remove:'+i,'×')+'</div>').join('');
   function assignedHelp(){
     return stage==='work'&&draft.opts[1]?options.assistance?.(draft.opts[1]):null;
   }
   function syncHelp(){
     const taken=assignedHelp();
     for(const key of ['bind','support']){
       const input=find('[name=wpTask][value="'+key+'"]');
       if(!input)continue;
       const opposite=key==='bind'?'support':'bind';
       input.disabled=!input.checked&&(taken===opposite||draft.tasks.includes(opposite));
     }
   }
   host.onfocusin=syncHelp;
   function refresh(){
     syncHelp();
     const box=find('.bcSequence');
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
   function catalog(){
     return '<h3>'+e(units[draft.unit])+' · Auftrag dokumentieren</h3><p class="sub">Nur Gesprochenes markieren. Mehrere Aufgaben lassen sich anschließend sortieren.</p>'+
       groups.map(([title,group])=>{
         const keys=Object.keys(group).filter(k=>Object.hasOwn(labels,k));
         return keys.length?'<details class="bcGroup"><summary>'+e(title)+'<span></span></summary><div class="bcGrid">'+keys.map(k=>
          '<label><input type="checkbox" name="wpTask" value="'+e(k)+'"'+(draft.tasks.includes(k)?' checked':'')+'> '+e(labels[k])+'</label>').join('')+'</div></details>':'';
       }).join('')+
       '<h4>Reihenfolge</h4><div class="bcSequence" aria-live="polite"></div>'+
       '<div class="bcGrid">'+fields.map(([name,options],i)=>'<label>'+name+'<select data-part="'+i+'"><option value="">Keine Angabe</option>'+
         options.map(t=>'<option'+(draft.opts[i]===t?' selected':'')+'>'+e(t)+'</option>').join('')+'</select></label>').join('')+'</div>'+
       '<label>Freier Auftrag oder Ergänzung<input id="wp-free" maxlength="200" placeholder="Z. B. Ausführungssignal" value="'+e(draft.note)+'"></label>'+
       (engine?'<small>Nur ausgewählte Aufgaben wirken in der Simulation. Ein Auftrag nur im Freitext bleibt zur Klärung offen.</small>':'<small>Die Dokumentation bleibt bis zur Auswertung in diesem Tab.</small>')+
       (pending().length?'<label class="bcReplace"><input id="wp-replace" type="checkbox"'+(draft.replace?' checked':'')+'> Laufenden Auftrag ausdrücklich ablösen</label>':'')+
       '<p hidden role="alert"></p><div class="line">'+button('submit','Auftrag vermerken',true)+button('speak','Zum Wortlaut')+button('discard','Verwerfen')+'</div>';
   }
   function content(){
     const start=button('unit',early?'Vorbefehl geben':'Befehl geben',true);
     const resume=draft.spoken?button('resume','Dokumentation fortsetzen',true):start;
     if(state==='home')return (early?'':'<h3>'+heading+'</h3><p>'+(checks.has(key)?'Einweisung gesprochen.':'Sprechen Sie frei. Was muss Ihre Mannschaft jetzt wissen?')+'</p>')+
       '<div class="line">'+(early?'':checks.has(key)?button('check','Einweisung überprüfen'):button('brief','Einweisung gesprochen',true))+resume+'</div>'+
       (history.length?'<small>'+history.length+(history.length===1?' Befehl':' Befehle')+' dokumentiert</small>':'');
     if(state==='check')return '<h3>Was haben Sie angesprochen?</h3><p class="sub">Freiwillige Selbstkontrolle</p>'+
       topics.map((t,i)=>'<label class="bcTopic"><input type="checkbox" data-topic="'+i+'"'+(checks.get(key).has(i)?' checked':'')+'> '+e(t)+'</label>').join('')+
       '<div class="line">'+resume+button('home','Fertig')+'</div>';
     if(state==='unit')return '<h3>Auftrag an</h3><div class="bcGrid">'+units.map((u,i)=>button('to:'+i,u)).join('')+'</div>'+button('home','Zurück');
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
   host.oninput=ev=>{if(ev.target.id==='wp-free')draft.note=ev.target.value};
   host.onchange=ev=>{
     const x=ev.target;
     if(x.name==='wpTask'){
       draft.tasks=x.checked?[...draft.tasks,x.value]:draft.tasks.filter(k=>k!==x.value);
       refresh();
     }else if(x.hasAttribute('data-topic'))checks.get(key)[x.checked?'add':'delete'](Number(x.dataset.topic));
     else if(x.hasAttribute('data-part')){draft.opts[Number(x.dataset.part)]=x.value;syncHelp()}
     else if(x.id==='wp-replace')draft.replace=x.checked;
   };
   host.onclick=ev=>{
     const b=ev.target.closest('[data-cmd]');if(!b)return;
     const [act,n]=b.dataset.cmd.split(':'),i=Number(n);
     if(act==='brief'){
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
       const {unit,tasks,opts,note,replace}=draft;
       const taken=assignedHelp();
       const conflict=tasks.includes('bind')&&(tasks.includes('support')||taken==='support')||
         tasks.includes('support')&&taken==='bind';
       const error=conflict?'Pro Person ist nur Binden oder Betreuen möglich. Bitte die Auswahl prüfen.':engine?engine.order(unit,tasks,tasks.length?'':note,replace):(!tasks.length&&!note.trim()?'Bitte Auftrag auswählen oder frei ergänzen.':'');
       if(error){const alert=find('[role=alert]');alert.hidden=false;alert.textContent=error;alert.scrollIntoView({block:'nearest'});return}
       const text=[phase,units[unit],tasks.map(k=>labels[k]).join(' → '),...fields.map(([name],i)=>opts[i]?name+' – '+opts[i]:''),note.trim()].filter(Boolean).join(' · ');
       history.push(text);mark('Dokumentiert · '+text);
       const individual=stage==='work'&&options.isPerson?.(opts[1]);
       const careTasks=individual?tasks.filter(k=>['bind','support','care'].includes(k)):[];
       for(const task of careTasks)options.assign(opts[1],task==='care'?'medical':task,units[unit]);
       if(!careTasks.length||tasks.length!==careTasks.length)options.committed?.(units[unit]);
       drafts.delete(stage);draft=blank();
       if(afterOrder)afterOrder(unit);
       else {draw('home');host.insertAdjacentHTML('afterbegin','<p role="status">Auftrag vermerkt · '+e(units[unit])+'</p>')}
     }else draw(act);
   };
   draw();
 }
 return {mount,review,lines,get count(){return history.length},briefed:key=>checks.has(key),unfinished:key=>drafts.has(key)};
};
