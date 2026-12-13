(() => {
 'use strict';
 const {esc:e,number:num,date,button:b,rpc,hex,asset,copy}=B3;
 const $=id=>document.getElementById(id),root=$('b3main'),msg=$('b3msg'),state=$('b3state'),zoom=$('b3zoom');
 const params=new URLSearchParams(location.hash.slice(1)),invite=params.get('kurs'),preview=params.get('vorschau');
 if(preview){
   $('b3back').href='trainer.html?bereich=selbsttraining';
   $('b3back').textContent='‹ ZU DEN B3-LAGEN';
   $('b3mode').textContent='Ausbildervorschau · B3';
   document.title='MoinSim · Ausbildervorschau · Lage '+num(preview)
 }
 const storage='moinsim:b3:v1';
 function read(k){try{return localStorage.getItem(k)}catch{return null}}
 function write(k,v){try{if(v)localStorage.setItem(k,v);else localStorage.removeItem(k)}catch{}}
 let key=params.get('zugang')||read(storage),home,course,mode='guide',item,step=0,steps=[],busy=false,review,epoch=0;
 const urls=[];
 const labels={done:'Bearbeitet',safe:'Sicher beherrscht',again:'Noch unsicher',practice:'Trainingsbedarf'};
 const call=(action,args={})=>rpc(action,{...args,key});
 let attempt;
 const people=B3People($('bpDialog'),payload=>sessionCall('person',{...payload,no:item.n,rev:item.rev}),(id,label)=>attempt?.mark(id,label));
 function sessionCall(action,p){
   if(!preview)return call(action,p);
   const token=JSON.parse(read('traumasim:trainer-session')||'null')?.access_token;
   if(!token)throw new Error('Bitte erneut als Ausbilder anmelden.');
   return rpc(action,p,token)
 }
 function url(){return location.origin+location.pathname+'#zugang='+key}
 function reset(){
   epoch++;people.close();zoom.close();zoom.lastElementChild.replaceChildren();root.querySelectorAll('video').forEach(v=>v.pause());
   while(urls.length)URL.revokeObjectURL(urls.pop());msg.hidden=true;
 }
 function show(html){
   reset();root.innerHTML=html;window.scrollTo(0,0);
   const h=root.querySelector('h2');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}
 }
 function notice(t){msg.hidden=false;msg.textContent=t;msg.scrollIntoView({block:'nearest'})}
 function cleanup(t){
   attempt=item=home=review=null;state.textContent='Technische Hilfeleistung';
   show('<h2>Trainingszugang</h2><p>'+e(t)+'</p><p>Öffnet euren persönlichen Link oder scannt den Lehrgangs-QR der Übungsleitung. Ein Ausbilderkonto ist nicht erforderlich.</p>'+b('retry','Erneut versuchen')+' <a href="./">MoinSim</a>');
 }
 async function run(fn){
   if(busy)return;busy=true;root.setAttribute('aria-busy','true');msg.hidden=true;
   try{await fn()}catch(err){
     if(/gesperrt|abgelaufen|unbekannt|freigeschaltet|ungültig|Freischaltung am|Zugang fehlt/i.test(err.message))cleanup(err.message);
     else{if(!root.querySelector('button'))cleanup('Das Training konnte nicht geladen werden.');notice(err.message)}
   }finally{busy=false;root.removeAttribute('aria-busy')}
 }
 async function init(){
   if(preview){
     const t=JSON.parse(read('traumasim:trainer-session')||'null');
     if(!t?.access_token||Date.now()>=t.until)return cleanup('Bitte zuerst die Ausbilderansicht öffnen.');
     const data=await rpc('read',{no:Number(preview)},t.access_token);
     item={...data.body,rev:data.rev};review={...data.feedback,targets:data.targets};state.textContent='Selbsttraining · kein Teilnehmerplatz belegt';
     start();return;
   }
   if(invite&&!params.has('zugang')){
     try{course=await rpc('preview',{invite})}catch(err){
       if(!key)throw err;
       show('<h2>Lehrgangszugang</h2><p>'+e(err.message)+'</p>'+b('resume','Gespeicherten Zugang öffnen',true));return
     }
     const saved=read(storage+':'+course.id);
     if(saved){key=saved;return dashboard()}
     show('<div class="tag">PERSÖNLICHER ZUGANG</div><h2>'+e(course.label)+'</h2><p>Trainiert die Führung bei der technischen Hilfeleistung in eurem eigenen Tempo. Die Aufgaben löst ihr mündlich. Am Ende könnt ihr euch Notizen machen.</p><p class="hint">Bei Aktivierung jetzt gültig bis '+date(course.until)+' Uhr. Die Frist beginnt mit der Aktivierung.</p><p>Es werden ein zufälliger Zugangsschlüssel und euer Lernstand verwendet. Speichert den persönlichen Link nach dem Start. Wer ihn besitzt, kann euren Zugang nutzen.</p>'+b('activate','Persönlichen Zugang aktivieren',true));return
   }
   if(key)return dashboard();
   cleanup('Auf diesem Gerät ist noch kein Zugang gespeichert.');
 }
 function saveLink(){
   write(storage,key);write(storage+':'+home.id,key);
   try{history.replaceState(null,'',url())}catch{}
 }
 function status(d){state.textContent=d.label+' · Zugang '+d.member+' · gültig bis '+date(d.until)+' Uhr'}
 const linkBox=()=>'<details><summary>Persönlichen Link speichern</summary><p>Als Lesezeichen speichern oder für das eigene Zweitgerät kopieren. Bitte nicht weitergeben.</p><input aria-label="Persönlicher Link" id="personal" readonly value="'+e(url())+'">'+b('copy','Link kopieren')+'</details>';
 const progress=c=>home.progress[c.no]?.rev===c.rev?home.progress[c.no].rating:null;
 async function dashboard(data){
   home=data||await call('home');overview=null;attempt=null;item=null;review=null;saveLink();status(home);
   const done=home.cases.filter(progress).length;
   const picks=home.cases.filter(c=>['again','practice'].includes(progress(c))||(!progress(c)&&home.progress[c.no]));
   const tile=c=>{
     const rating=progress(c),updated=!rating&&home.progress[c.no];
     return '<section class="tile"><span class="tag">LAGE '+num(c.no)+' · STAND '+c.rev+'</span><h3>'+e(c.label)+'</h3><p><span class="'+({safe:'good',again:'caution',practice:'bad'}[rating]||'sub')+'">'+(updated?'Aktualisiert':labels[rating]||'Noch offen')+'</span></p><div class="line">'+b('guide:'+c.no,'Geführt',true)+b('exam:'+c.no,'Prüfung')+'</div></section>'
   };
   const group=(title,list)=>list.length?'<h3>'+title+'</h3><div class="grid">'+list.map(tile).join('')+'</div>':'';
   show('<h2>Meine Selbsttrainingslagen</h2><p>'+done+' von '+home.cases.length+' Lagen im aktuellen Stand bearbeitet</p><progress value="'+done+'" max="'+Math.max(home.cases.length,1)+'"></progress>'+linkBox()+
    '<p>Geführt übt ihr mit Leitfragen. In der Prüfungssimulation bearbeitet ihr dieselbe Lage selbstständig. Die Selbstkontrolle folgt jeweils am Ende.</p><div class="line">'+(home.cases.length?b('random','Zufällige Prüfung',true):'')+b('home','Aktualisieren')+'</div>'+
    (picks.length?'<details><summary>Zum Wiederholen · '+picks.length+'</summary><div class="grid">'+picks.map(tile).join('')+'</div></details>':'')+
    group('Führungsvorgang',home.cases.filter(c=>c.group==='th'))+group('Taktische Ausrichtung',home.cases.filter(c=>c.group==='tactic'))+
    (home.cases.length?'':'<p>Für diesen Lehrgang sind noch keine Lagen freigegeben.</p>')+
    '<div class="nav"><a href="./">MoinSim</a>'+b('forget','Zugang auf diesem Gerät entfernen')+'</div>');
   if(data||read(storage)!==key)root.querySelector('details').open=true
 }
 let overview;
 function start(){
   overview=null;people.reset();attempt=B3Review(item.n);step=0;steps=['dep'];
   if(item.group==='th')steps.push('trip');
   steps.push(0);
   if(item.group==='th')steps.push('explore');
   for(let i=1;i<item.media.length;i++)steps.push(i);
   if(item.group==='th'){
     steps.push('work');
     if(item.medic)steps.push('medic');
     steps.push('handover');
     if(!item.endAtHandover)steps.push('end')
   }
   steps.push('discussion');render()
 }
 const list=arr=>'<ol>'+arr.map(t=>'<li>'+e(t)+'</li>').join('')+'</ol>';
 const hint=t=>'<p class="hint">'+e(t)+'</p>';
 function render(){
   const d=item,s=steps[step],guide=mode==='guide',th=d.group==='th';
   const task=(intro,arr)=>hint(intro)+(guide?list(arr):'');
   const photo=i=>'<button type="button" class="photo z'+Number(d.zoom?.[i]||0)+'" data-b3="zoom" disabled>Bild wird geladen …</button><p class="sub" hidden>'+d.n+'.'+Number(d.nums[i])+' · Bild '+(i+1)+' von '+d.media.length+'</p>'+
      (i===1&&d.video?'<div id="clip">'+b('clip','Film ansehen')+'</div>':'');
   const view=s==='explore'?0:s;
   const exploring=th&&(s==='explore'||typeof s==='number'&&s>0);
   let title,body;
   if(s==='dep'){
     title='Einsatzdepesche';
     body='<div class="tag">ÜBUNG · FEUERWEHR HAMBURG</div><dl>'+[['Einsatzbeginn',d.start],['Einsatznummer',d.id],['Einsatzstichwort',d.keyword],['Einsatzort',[d.street,d.city,d.area].filter(Boolean).join(' · ')],['Adressobjekt',[d.obj,d.building,d.floor].filter(Boolean).join(' · ')],['Zusatzinformationen',d.info],['Anfahrtstraßen',d.route],['Alarmierung',d.engine+' · '+d.alarm],...(d.units?[['Mitalarmiert',d.units]]:[])].map(([k,v])=>'<dt>'+k+'</dt><dd>'+e(v)+'</dd>').join('')+'</dl>'
   }else if(s==='trip'){
     title='Anfahrtsphase';body=(d.radio?'<h3>Funkspruch der Leitstelle</h3>':'')+task(d.radio||d.info,['Informiert die Mannschaft im Wortlaut über Einsatzort, Meldung und offene Fragen.','Welches Messgerät nehmt ihr selbst mit? Was klärt ihr über Funk?',d.approach||'Welche Befehle erteilt ihr auf der Anfahrt?','Ist eine Wasserversorgung erforderlich? Wo ist die geeignete Entnahmestelle?','Nehmt ihr einen vorhandenen Melder beim Eintreffen zur Erkundung mit?'])
   }else if(s==='explore'){
     title='Erkundung';body=photo(0)+task('Erkundet die Lage mündlich. Öffnet eine Auskunft erst nach der zugehörigen Frage.', ['Welchen Bereich wollt ihr zuerst prüfen?','Wen sprecht ihr an und was fragt ihr im Wortlaut?','Wer erkundet welchen Bereich? Wann erwartet ihr eine Rückmeldung?']);
   }else if(s==='work'){
     title='Erste Arbeitsphase';body=task('Führt die erste Arbeitsphase bis zur Rückmeldung durch.', ['Weist die Trupps in Lage, Gefahren und Einsatzziel ein.','Erteilt die Befehle im Wortlaut. Wer soll was, womit, wo und auf welchem Weg tun?','Gebt der Leitstelle als 05-HLF-1 eine Rückmeldung. Was liegt vor, was läuft und welche Kräfte braucht ihr?','Reicht '+(d.keyword||'THK')+' aus? Fordert eine nötige Alarmstichworterhöhung separat an.'])+'<h3>Weitere Arbeitsphasen</h3><p>Was bleibt zu tun? Fasst kurz zusammen, wer die nächsten Maßnahmen übernimmt.</p>'
   }else if(s==='medic'){
     title='Rettungsdienst einweisen';body=task(d.medic,[
       'Wo empfangt ihr den Rettungsdienst und wie erreicht er die Einsatzstelle?',
       'Welche Befunde und Gefahren sind bekannt? Welche Maßnahmen laufen bereits?',
       'Wie stimmt ihr das weitere Vorgehen ab?'
     ])
   }else if(s==='handover'){
     title='Übergabe';body=task(d.handover||'Der Führungsdienst trifft ein. Übergebt den Einsatz im Wortlaut.', ['Vorgefundene Lage und Änderungen','Eingeleitete Maßnahmen und bestätigte Wirkung','Offene Maßnahmen und Zuständigkeiten','Verbleibende Gefahren und wirksame Sicherungen','Führung ausdrücklich übergeben und eigenen Auftrag klären.'+(d.medic?'':' Bei Bedarf Rettungsdienst einweisen.')])
   }else if(s==='end'){
     title='Einsatzende';body=task('Schließt euren Einsatz im Wortlaut ab.', ['Ist euer Auftrag erfüllt?','An wen übergebt ihr die Einsatzstelle? Welche Restgefahren nennt ihr?','Ist das Fahrzeug einsatzbereit?','Sprecht die Abschlussmeldung. Endet nur euer Auftrag oder der gesamte Einsatz?'])
   }else if(s==='discussion'){
     title='Nachbesprechung';body=attempt.discussion()+
       '<details><summary>Fragen für das gemeinsame Gespräch</summary>'+list(['Welche Erkenntnis war entscheidend?','Woran erkennt ihr, dass eure Maßnahmen erfolgreich sind?','Was würdet ihr beim nächsten Mal anders machen?'])+'</details>'
   }else{
     title=s===0?(th?'Eintreffphase':'Ausgangslage'):s===1&&d.event?'Lageänderung':th?'Erkundung':'Beurteilung';
     body=photo(s);
     if(!th)body+=s===0?'<p>'+e(d.story)+'</p>'+hint('Beurteilt die Ausgangslage und formuliert euren ersten Entschluss.'):s===d.media.length-1?'<p>'+e(d.facts)+'</p>'+hint(d.task):'';
     else if(!s)body+=task('Beurteilt die Lage beim Eintreffen.', ['Ist die vorläufige Fahrzeugaufstellung geeignet? Zeigt und begründet den Standort.','Was muss sofort geschehen? Sprecht den Vorbefehl aus.','Auf welche Gefahren müsst ihr sofort reagieren?','Welche Sicherungsmaßnahmen sind nötig? Wen beauftragt ihr?']);
     else if(s===1&&d.event)body+='<div id="b3change"></div>';
     else if(guide)body+='<p>Was habt ihr hier erkannt? Was müsst ihr noch klären?</p>'
   }
   if(exploring)body+='<div id="b3findings"></div>';
   else if(typeof s!=='number')body+=people.links(s);
   const next=steps[step+1],gate=next===1&&d.event;
   const label=gate?'Entschluss steht':({trip:'Anfahrtsphase',explore:'Erkundung',work:'Erste Arbeitsphase',medic:'Rettungsdienst',handover:'Übergabe',end:'Einsatzende',discussion:'Nachbesprechung'}[next]||(next===undefined?'Abschließen & auswerten':next===0?'Eintreffen':'Weiter erkunden'));
   show('<div class="tag">LAGE '+num(d.n)+' · '+(guide?'GEFÜHRT':'PRÜFUNG')+' · '+(step+1)+' / '+steps.length+'</div><h2>'+title+'</h2>'+body+'<div class="nav">'+(step?b('back','Zurück'):'')+b('next',label+' →',true)+'</div>'+(!preview?b('home','Zur Lagenauswahl'):b('toggle',guide?'Zur Prüfungssimulation':'Zur geführten Ansicht')));
   if(typeof view==='number')loadImage(view,exploring,guide,title);
   else if(s!=='discussion')attempt.mark('step:'+step,title)
 }
 function media(file){
   return asset(sessionCall,file,{no:item.n,rev:item.rev})
 }
 function make(blob){const u=URL.createObjectURL(blob);urls.push(u);return u}
 function explore(view){
   if(!preview)return call('explore',{no:item.n,rev:item.rev,view});
   return {
     caption:item.captions[item.nums.indexOf(view)],change:view===item.nums[1]?item.change:null,
     findings:(item.findings||[]).filter(row=>(row[2]??item.nums.at(-1))===view),
     people:(item.patients||[]).flatMap((p,idx)=>p.view===view?[{idx,role:p.role}]:[])
   }
 }
 async function loadImage(s,exploring,guide,title){
   const id=epoch,box=root.querySelector('.photo'),next=root.querySelector('[data-b3=next]');
   const view=item.nums[s],file=item.media[s];
   next.disabled=true;
   try{
    const blob=s===0&&overview?overview:await media(file);
    if(epoch!==id)return;
    const img=new Image();img.alt='Lage '+item.no+' · Ansicht '+view;img.src=make(blob);await img.decode();
    if(epoch!==id)return;
    if(s===0)overview=blob;
    box.replaceChildren(img);box.disabled=false;box.nextElementSibling.hidden=false;
    let caption=item.captions[s];
    if(exploring){
      const panel=$('b3findings');
      panel.textContent='Erkundung wird geladen …';
      const data=await explore(view);
      if(epoch!==id)return;
      caption=data.caption;
      if($('b3change'))$('b3change').innerHTML=hint(data.change)+(guide?'<p>Welche Aufträge ändert ihr jetzt? Was meldet ihr der Leitstelle?</p>':'');
      people.meet(s,data.people);
      panel.innerHTML=data.findings.map(([k,v],i)=>'<details><summary>'+e(guide?k:'Auskunft '+(i+1))+'</summary><p>'+e(v)+'</p></details>').join('')+people.links(s);
      panel.querySelectorAll('details').forEach((el,i)=>{
        el.ontoggle=()=>{
          if(el.open&&epoch===id)attempt.mark('ask:'+view+':'+i,'Auskunft · '+data.findings[i][0])
        }
      })
    }
    if(guide&&caption)box.nextElementSibling.append(' · '+caption);
    attempt.mark('step:'+step,title+' · Bild '+item.n+'.'+view);
    next.disabled=false;
   }catch(err){
    if(epoch!==id)return;
    if(box.querySelector('img'))$('b3findings').innerHTML=b('reload','Erkundung erneut laden');
    else{box.textContent='Bild erneut laden';box.dataset.b3='reload';box.disabled=false}
    notice(err.message)
   }
 }
 function self(f){
   const g=f.guide;
   attempt.remember(root);
   show('<div class="tag">SELBSTKONTROLLE · LAGE '+num(item.n)+'</div><h2>'+e(item.title||'Auswertung')+'</h2>'+attempt.timeline()+hint(g[0])+people.review(f.targets)+'<h3>Entscheidende Beobachtungen</h3>'+list(f.points)+'<h3>Abgleich mit eurem Vorgehen</h3>'+list(g.slice(2,5))+'<p><b>Vertretbare Alternative</b><br>'+e(g[5])+'</p><p class="warn"><b>Kritischer Punkt</b><br>'+e(g[6])+'</p>'+hint(g[7])+attempt.rating(preview))
 }
 async function act(cmd){
   const [action,v]=cmd.split(':');
   if(action==='retry')return location.reload();
   if(action==='resume'||action==='home')return dashboard();
   if(action==='activate'){
     const cache=storage+':pending:'+course.id;
     key=read(cache)||hex(crypto.getRandomValues(new Uint8Array(32)));write(cache,key);
     const data=await rpc('activate',{invite,key});await dashboard(data);write(cache,'');return
   }
   if(action==='forget'){
     if(!confirm('Habt ihr den persönlichen Link gespeichert? Ohne ihn ist kein Wiedereinstieg möglich.'))return;
     write(storage,'');write(storage+':'+home.id,'');location.replace(location.pathname);return
   }
   if(action==='copy')return notice(await copy($('personal')));
   if(['guide','exam','random'].includes(action)){
     const no=action==='random'?home.cases[Math.floor(Math.random()*home.cases.length)].no:Number(v);
     mode=action==='guide'?'guide':'exam';item=await call('case',{no,staged:true});return start()
   }
   if(action==='person')return people.open(Number(v));
   if(action==='zoom'){zoom.lastElementChild.className=root.querySelector('.photo').className.replace('photo','');zoom.lastElementChild.replaceChildren(root.querySelector('.photo img').cloneNode());zoom.showModal();return}
   if(action==='clip'){
     const el=$('clip');el.textContent='Film wird geladen …';
     try{const blob=await media(item.video);if(!el.isConnected)return;const video=document.createElement('video');video.controls=true;video.playsInline=true;video.muted=true;video.src=make(blob);el.replaceChildren(video);video.play().catch(()=>{})}catch(err){el.innerHTML=b('clip','Film erneut laden');throw err}return
   }
   if(action==='reload')return render();
   if(action==='reloadcase')return start();
   if(action==='toggle'){attempt.remember(root);mode=mode==='guide'?'exam':'guide';return render()}
   if(action==='back'&&step>0){attempt.remember(root);attempt.resume();step--;return render()}
   if(action==='next'){
     if(!root.querySelector('[data-b3=next]')||root.querySelector('[data-b3=next]').disabled)return;
     if(steps[step+1]===1&&item.event){
       if(!confirm('Habt ihr euren ersten Entschluss formuliert und begründet?'))return;
       attempt.mark('decision','Erster Entschluss bestätigt')
     }
     if(step===steps.length-1){const f=preview?review:await call('finish',{no:item.n,rev:item.rev});steps=[];return self(f)}
     if(!preview)await call('status');step++;render()
   }
   if(action==='report')return attempt.report(root);
   if(action==='rate'&&!preview){
     const rating=root.querySelector('[name="brRating"]:checked')?.value;
     if(!rating){root.querySelector('[name="brRating"]').focus();return notice('Bitte wähle deine Einschätzung oder gehe ohne neue Einschätzung zurück.')}
     await call('rate',{no:item.n,rev:item.rev,rating});await dashboard()
   }
 }
 root.onclick=ev=>{const btn=ev.target.closest('[data-b3]');if(btn)run(()=>act(btn.dataset.b3))};
 zoom.querySelector('button').onclick=()=>zoom.close();
 document.addEventListener('keydown',ev=>{
   if(people.isOpen()||zoom.open||ev.target.matches('input,textarea,video')||ev.altKey||ev.ctrlKey||ev.metaKey||ev.repeat)return;
   const cmd=ev.key==='ArrowRight'?'next':ev.key==='ArrowLeft'?'back':null;
   if(cmd&&root.querySelector('[data-b3='+cmd+']')){ev.preventDefault();run(()=>act(cmd))}
 });
 let touch;
 root.addEventListener('touchstart',ev=>{touch=!people.isOpen()&&ev.touches.length===1&&!ev.target.closest('video,input,textarea,summary')?ev.touches[0]:null},{passive:true});
 root.addEventListener('touchend',ev=>{
   if(!touch||people.isOpen())return;const dx=ev.changedTouches[0].clientX-touch.clientX,dy=ev.changedTouches[0].clientY-touch.clientY;touch=null;
   const cmd=dx<0?'next':'back';
   if(Math.abs(dx)>65&&Math.abs(dx)>2*Math.abs(dy)&&root.querySelector('[data-b3='+cmd+']')){if(ev.cancelable)ev.preventDefault();run(()=>act(cmd))}
 },{passive:false});
 const check=()=>{if(!document.hidden&&home&&!busy)run(async()=>{if(!item)return dashboard();status(await call('status'))})};
 document.addEventListener('visibilitychange',check);
 setInterval(()=>{if(item&&home)check()},60000);
 run(init)
})();