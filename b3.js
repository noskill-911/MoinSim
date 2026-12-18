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
 const draftView=!!preview&&params.get('draft')==='1';
 function activeCase(){return {no:item.n,rev:item.rev,attempt:item.attempt}}
 const call=(action,args={})=>rpc(action,{...args,key});
 let attempt,recon,stopWork,commands,formation,forces,dispatch;
 const encountered=new Map(),revealed=new Set();
 const people=B3People($('bpDialog'),payload=>sessionCall('person',{...payload,no:item.n,rev:item.rev}),
   (id,label,meta)=>{attempt?.mark(id,label,undefined,meta);dispatch?.person(id,label)},idx=>mode==='guide' && recon?.conversation(idx),()=>formation);
 function sessionCall(action,p){
   if(!preview)return call(action,{...activeCase(),...p});
   const token=JSON.parse(read('traumasim:trainer-session')||'null')?.access_token;
   if(!token)throw new Error('Bitte erneut als Ausbilder anmelden.');
   return rpc(action,draftView?{...p,draft:true,token:item.draftToken}:p,token)
 }
 function url(){return location.origin+location.pathname+'?v=22#zugang='+key}
 const disclosure='<p class="b3-disclosure">Die dargestellte Einsatzlage ist frei erfunden und dient ausschließlich Ausbildungszwecken. Die als KI-generiert gekennzeichneten Szenenbilder und Videos wurden mithilfe künstlicher Intelligenz erstellt. Eine Darstellung tatsächlicher Schadensereignisse oder eine Zuschreibung von Verantwortlichkeiten an reale Personen oder Unternehmen ist nicht beabsichtigt.</p>';
 function mark(box,origin){
   box.dataset.origin=origin;
   const label=origin==='ai'?'ÜBUNG · KI-GENERIERT':origin==='edited'?'ÜBUNG · KI-BEARBEITET':'ÜBUNG · FIKTIVE LAGE';
   let strip=box.previousElementSibling;
   if(!strip?.classList.contains('b3-origin')){
     strip=document.createElement('span');strip.className='b3-origin';box.before(strip);
   }
   strip.textContent=label;
 }
 function reset(){
   stopWork?.();stopWork=null;formation?.detach();forces?.detach();dispatch?.detach();
   epoch++;people.close();zoom.close();zoom.lastElementChild.replaceChildren();root.querySelectorAll('video').forEach(v=>v.pause());
   while(urls.length)URL.revokeObjectURL(urls.pop());msg.hidden=true;
 }
 function show(html){
   reset();root.innerHTML=html;window.scrollTo(0,0);
   const h=root.querySelector('h2');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}
 }
 function notice(t){msg.hidden=false;msg.textContent=t;msg.scrollIntoView({block:'nearest'})}
 function cleanup(t){
   people.reset();recon=attempt=item=home=review=null;state.textContent='Technische Hilfeleistung';
   show('<h2>Trainingszugang</h2><p>'+e(t)+'</p><p>Öffnet euren persönlichen Link oder scannt den Lehrgangs-QR der Übungsleitung. Ein Ausbilderkonto ist nicht erforderlich.</p>'+b('retry','Erneut versuchen')+' <a href="./">MoinSim</a>');
 }
 async function run(fn){
   if(busy)return;busy=true;root.setAttribute('aria-busy','true');msg.hidden=true;
   try{await fn()}catch(err){
     if(!preview&&home&&/nicht mehr freigegeben|Fassung wurde zurückgezogen/i.test(err.message)){
       people.reset();item=attempt=null;show('<h2>Lage zurückgezogen</h2><p>'+e(err.message)+'</p>'+b('home','Zur Lagenauswahl',true))
     }else if(/gesperrt|abgelaufen|unbekannt|freigeschaltet|ungültig|Freischaltung am|Zugang fehlt/i.test(err.message))cleanup(err.message);
     else{if(!root.querySelector('button'))cleanup('Das Training konnte nicht geladen werden.');notice(err.message)}
   }finally{busy=false;root.removeAttribute('aria-busy')}
 }
 async function init(){
   if(preview){
     const t=JSON.parse(read('traumasim:trainer-session')||'null');
     if(!t?.access_token||Date.now()>=t.until)return cleanup('Bitte zuerst die Ausbilderansicht öffnen.');
     const data=await rpc('read',{no:Number(preview),draft:draftView},t.access_token);
     item={...data.body,phaseImages:data.phaseImages,rev:data.rev,draftToken:data.draft?.token};review={...data.feedback,targets:data.targets};
     state.textContent=(draftView?'Entwurf':'Vorschau')+' · V'+data.rev+' · kein Teilnehmerplatz belegt';
     start();return;
   }
   if(invite&&!params.has('zugang')){
     try{course=await rpc('preview',{invite})}catch(err){
       if(!key)throw err;
       show('<h2>Lehrgangszugang</h2><p>'+e(err.message)+'</p>'+b('resume','Gespeicherten Zugang öffnen',true));return
     }
     const saved=read(storage+':'+course.id);
      if(saved){
        key=saved;
        try{return await dashboard()}
        catch(err){
          if(!/^(Zugang unbekannt\.|Zugang abgelaufen oder beendet\.|Persönlicher Zugang fehlt\.)/.test(err.message))throw err;
          show('<h2>'+e(course.label)+'</h2><p>'+e(err.message)+'</p>'+
            '<p>Entferne den ungültigen Link für diesen Lehrgang auf diesem Gerät. Erst wenn du danach einen neuen Zugang aktivierst, wird ein Platz belegt.</p>'+
            b('clearExpired','Ungültigen Link entfernen und zum Lehrgang',true)+b('retry','Erneut prüfen'));
          return
        }
      }
     show('<div class="tag">PERSÖNLICHER ZUGANG</div><h2>'+e(course.label)+'</h2><p>Trainiert die Führung bei der technischen Hilfeleistung in eurem eigenen Tempo. Die Aufgaben löst ihr mündlich. Am Ende könnt ihr euch Notizen machen.</p><p class="hint">Bei Aktivierung jetzt gültig bis '+date(course.until)+' Uhr. Die Frist beginnt mit der Aktivierung.</p><p>Pro Abschluss werden Lage, Fassung, Trainingsmodus, Abschlusszeit und die freiwillige Selbsteinschätzung gespeichert. Notizen bleiben auf dem Gerät. Speichert den persönlichen Link nach dem Start. Wer ihn besitzt, kann euren Zugang nutzen.</p>'+b('activate','Persönlichen Zugang aktivieren',true));return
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
 async function dashboard(data){
   const returnNo=item?.n;
   home=data||await call('home');people.reset();overview=null;recon=attempt=null;item=null;review=null;saveLink();status(home);
   show(window.MoinDashboard(home,linkBox()));
   window.bindDashboard?.(root,returnNo);
   if(data||read(storage)!==key)root.querySelector('#personal').closest('details').open=true
 }
 let overview,showSummary=false,started=false;
 function leaveExercise(){
   return preview||!item||!started||root.querySelector('.brRating')||
     confirm('Laufende Übung verlassen? Dieser Durchlauf wird nicht als Abschluss gespeichert. Bereits abgeschlossene Lagen bleiben erhalten.');
 }
 $('b3back').addEventListener('click',ev=>{
   if(!ev.ctrlKey&&!ev.metaKey&&!ev.shiftKey&&!leaveExercise())ev.preventDefault();
 });
 function start(){
   started=item.phase?.version===1;
   encountered.clear();revealed.clear();showSummary=false;
   forces?.detach();forces=null;dispatch?.detach();dispatch=null;
   commands=null;formation=B3Formation();
   if(item.phase?.version===1){
     reset();steps=[];overview=null;people.reset();attempt=recon=null;
     const current=epoch,scenario=item;
     stopWork=B3WorkView(root,item,{
       person:p=>sessionCall('person',{...activeCase(),idx:0,...p}),
       guide:mode==='guide',preview,explore:i=>explore(scenario.nums[i]),
       contact:async()=>{const p=await sessionCall('person',{...activeCase(),idx:0,op:'contact',path:'contact'});
         return {...p,role:scenario.patients?.[0]?.role||'Fahrer'}},
       disclosure,mark,
       photo:async i=>{const blob=await media(scenario.media[i]);return {url:epoch===current?make(blob):'',origin:blob.origin}},
       zoom:img=>{if(img)openZoom(img.closest('.photo'))},
       finish:()=>preview?review:call('finish',activeCase()),
       error:err=>notice(err.message),
       restart:()=>preview?start():run(()=>act(mode+':'+scenario.n))
     });
     return;
   }
   overview=null;people.reset();
   if(item.group==='th')forces=B3Overview.board(()=>B3Overview.normal(formation,people,dispatch),formation);
   attempt=B3Review(item.n,forces?.snapshot);recon=B3Recon();step=0;steps=['dep'];
   if(item.group==='th'&&Number(item.n)===10)dispatch=B3Dispatch({rank:formation,people,attempt,initial:[item.keyword,item.info].filter(Boolean).join(' · ')});
   if(dispatch)commands=B3Commands({record:attempt.mark,dispatch,assistance:people.assistance,
     assign:(role,path,unit)=>people.order(role,path,unit)});
   if(item.group==='th')steps.push('trip');
   steps.push(0);
   if(item.group==='th')steps.push('explore');
   for(let i=1;i<item.media.length;i++)steps.push(i);
   if(item.group==='th'){
     steps.push('work');
     if(commands)steps.push('radio');
     if(item.medic)steps.push('medic');
     steps.push('handover');
     if(!item.endAtHandover)steps.push('end')
   }
   steps.push('discussion');render()
 }
 const list=arr=>'<ol>'+arr.map(t=>'<li>'+e(t)+'</li>').join('')+'</ol>';
 const hint=t=>'<p class="hint">'+e(t)+'</p>';
 function ambulance(){
   return Number(item.n)===10?'25 RTW Anton':'RTW'
 }
 function render(){
   const d=item,s=showSummary?'summary':steps[step],guide=mode==='guide',th=d.group==='th';
   const task=(intro,arr)=>hint(intro)+(guide?list(arr):'');
   const photo=i=>'<button type="button" class="photo z'+Number(d.phaseImages?.['view:'+d.nums[i]]?0:d.zoom?.[i]||0)+'" data-b3="zoom" disabled>Bild wird geladen …</button><p class="sub" hidden>'+d.n+'.'+Number(d.nums[i])+' · Bild '+(i+1)+' von '+d.media.length+'</p>'+
      (i===1&&d.video?'<div id="clip">'+b('clip','Film ansehen')+'</div>':'');
   const view=s==='explore'||(commands&&s==='work')?0:s;
   const exploring=th&&(s==='explore'||typeof s==='number'&&s>0);
   let title,body;
   if(s==='dep'){
     title='Einsatzdepesche';
     body='<div class="tag">ÜBUNG · FEUERWEHR HAMBURG</div><dl>'+[['Einsatzbeginn',d.start],['Einsatznummer',d.id],['Einsatzstichwort',d.keyword],['Einsatzort',[d.street,d.city,d.area].filter(Boolean).join(' · ')],['Adressobjekt',[d.obj,d.building,d.floor].filter(Boolean).join(' · ')],['Zusatzinformationen',d.info],['Anfahrtstraßen',d.route],['Alarmierung',d.engine+' · '+d.alarm],...(d.units?[['Mitalarmiert',d.units]]:[])].map(([k,v])=>'<dt>'+k+'</dt><dd>'+e(v)+'</dd>').join('')+'</dl>'
   }else if(s==='trip'){
     title='Anfahrtsphase';body=(d.radio?'<h3>Funkspruch der Leitstelle</h3>':'')+task(d.radio||d.info,['Informiert die Mannschaft im Wortlaut über Einsatzort, Meldung und offene Fragen.','Welches Messgerät nehmt ihr selbst mit? Was klärt ihr über Funk?',d.approach||'Welche Befehle erteilt ihr auf der Anfahrt?','Ist eine Wasserversorgung erforderlich? Wo ist die geeignete Entnahmestelle?','Nehmt ihr einen vorhandenen Melder beim Eintreffen zur Erkundung mit?'])
   }else if(s==='explore'){
     title='Erkundung';body=photo(0)+task('Sprecht Personen direkt an. Öffnet weitere Auskünfte nach der mündlichen Erkundung.', ['Welchen Bereich wollt ihr zuerst prüfen?','Wen sprecht ihr an und was fragt ihr im Wortlaut?','Wer erkundet welchen Bereich? Wann erwartet ihr eine Rückmeldung?']);
   }else if(s==='summary'){
     title='Erkundung abgeschlossen';
     body='<div id="b3Summary"></div>';
   }else if(commands&&s==='work'){
     title='Erste Arbeitsphase';
     body=(d.phaseImages?.work?'<details><summary>Übersicht der Einsatzstelle</summary>'+photo(0)+'</details>':photo(0))+task('Weisen Sie Ihre Mannschaft in die erkundete Lage ein und erteilen Sie Ihre Befehle.', ['Was ist gesichert, was ist noch offen?','Welche Aufgaben haben Vorrang? Welche weiteren Maßnahmen planen Sie?']);
   }else if(commands&&s==='radio'){
     title='Rückmeldung an die Leitstelle';
     body=task('Geben Sie der Leitstelle als '+(d.engine||'05-HLF-1')+' eine Rückmeldung im Wortlaut.', ['Was liegt vor, welche Maßnahmen laufen und welche weiteren Kräfte brauchen Sie?'])+
       '<div class="line">'+b('reported','Rückmeldung gesprochen',true)+'</div><p id="bc-radio" role="status" hidden></p>';
   }else if(s==='work'){
     title='Erste Arbeitsphase';body=task('Führt die erste Arbeitsphase bis zur Rückmeldung durch.', ['Weist die Trupps in Lage, Gefahren und Einsatzziel ein.','Erteilt die Befehle im Wortlaut. Wer soll was, womit, wo und auf welchem Weg tun?','Gebt der Leitstelle als '+(d.engine||'05-HLF-1')+' eine Rückmeldung. Was liegt vor, welche Maßnahmen laufen und welche weiteren Kräfte braucht ihr?'])+'<h3>Weitere Arbeitsphasen</h3><p>Was bleibt zu tun? Fasst kurz zusammen, wer die nächsten Maßnahmen übernimmt.</p>'
   }else if(s==='medic'){
     title='Rettungsdienst einweisen';body=task(d.medic,[
       'Wo empfangt ihr den Rettungsdienst und wie erreicht er die Einsatzstelle?',
       'Welche Befunde und Gefahren sind bekannt? Welche Maßnahmen laufen bereits?',
       'Wie stimmt ihr das weitere Vorgehen ab?'
     ])
   }else if(s==='handover'){
     const service=d.phaseImages?.handover?.label?.match(/\b[BC]-Dienst\b/)?.[0]||'Führungsdienst';
     title='Übergabe';body=task(d.handover||'Der '+service+' trifft ein. Übergebt den Einsatz im Wortlaut.', ['Vorgefundene Lage und Änderungen','Eingeleitete Maßnahmen und bestätigte Wirkung','Offene Maßnahmen und Zuständigkeiten','Verbleibende Gefahren und wirksame Sicherungen','Führung ausdrücklich übergeben und eigenen Auftrag klären.'+(d.medic?'':' Bei Bedarf Rettungsdienst einweisen.')])
   }else if(s==='end'){
     title='Einsatzende';body=task('Schließt euren Einsatz im Wortlaut ab.', ['Ist euer Auftrag erfüllt?','An wen übergebt ihr die Einsatzstelle? Welche Restgefahren nennt ihr?','Ist das Fahrzeug einsatzbereit?','Sprecht die Abschlussmeldung. Endet nur euer Auftrag oder der gesamte Einsatz?'])
   }else if(s==='discussion'){
     dispatch?.freeze();
     title='Nachbesprechung';body=(dispatch?.analysis()||'')+attempt.discussion()+(commands?dispatch.review()+commands.review():'')+
       '<details><summary>Fragen für das gemeinsame Gespräch</summary>'+list(['Welche Erkenntnis war entscheidend?','Woran erkennt ihr, dass eure Maßnahmen erfolgreich sind?','Was würdet ihr beim nächsten Mal anders machen?'])+'</details>'
   }else{
     title=s===0?(th?'Eintreffphase':'Ausgangslage'):s===1&&d.event?'Lageänderung':th?'Erkundung':'Beurteilung';
     body=photo(s);
     if(!th)body+=s===0?'<p>'+e(d.story)+'</p>'+hint('Beurteilt die Ausgangslage und formuliert euren ersten Entschluss.'):s===d.media.length-1?'<p>'+e(d.facts)+'</p>'+hint(d.task):'';
     else if(!s)body+=task('Beurteilt die Lage beim Eintreffen.', ['Ist die vorläufige Fahrzeugaufstellung geeignet? Zeigt und begründet den Standort.',commands?'Was muss sofort geschehen? Wen sprecht ihr zuerst an?':'Was muss sofort geschehen? Sprecht den Vorbefehl aus.','Auf welche Gefahren müsst ihr sofort reagieren?','Welche Sicherungsmaßnahmen sind nötig? Wen beauftragt ihr?']);
     else if(s===1&&d.event)body+='<div id="b3change"></div>';
     else if(guide)body+='<p>Was habt ihr hier erkannt? Was müsst ihr noch klären?</p>'
   }
   const phaseImage=['trip','work','medic','handover'].includes(s)&&d.phaseImages?.[s];
   if(phaseImage)body='<div id="b3phaseImage"></div>'+body;
   if(s==='dep')body=disclosure+body;
   const commandStep=commands&&['trip','work','radio','medic','handover'].includes(s);
   if(commandStep){
     const form='<section class="bc tile" tabindex="-1" id="bc-stage"></section>';
     body+=['trip','work'].includes(s)?form:'<details><summary>Folgeauftrag erteilen</summary>'+form+'</details>';
   }
   if(d.medic&&['medic','handover','end','discussion','work','radio'].includes(s))body+=people.transferPanel(s,ambulance());
   if(exploring)body+='<div id="b3findings"></div>';
   else if(typeof s!=='number')body+=people.links(s);
   const next=steps[step+1],gate=next===1&&d.event;
   const complete=guide&&!showSummary&&!recon.shown()&&s===d.media.length-1;
   const label=complete?'Erkundung abschließen':gate?'Entschluss steht':({trip:'Anfahrtsphase',explore:'Erkundung',work:'Erste Arbeitsphase',radio:'Rückmeldung',medic:'Rettungsdienst',handover:'Übergabe',end:'Einsatzende',discussion:'Nachbesprechung'}[next]||(next===undefined?'Abschließen & auswerten':next===0?'Eintreffen':'Weiter erkunden'));
   show('<div class="tag">LAGE '+num(d.n)+' · V'+d.rev+' · '+(guide?'GEFÜHRT':'PRÜFUNG')+' · '+(step+1)+' / '+steps.length+'</div><progress class="b3Progress" aria-label="Fortschritt in der Lage" max="'+steps.length+'" value="'+(step+1)+'"></progress><h2>'+title+'</h2>'+body+'<div class="nav b3Step">'+(step?b('back','Zurück'):'')+b('next',label+' →',true)+'</div>'+(!preview?b('home','Zur Lagenauswahl'):b('toggle',guide?'Zur Prüfungssimulation':'Zur geführten Ansicht')));
   if(s!=='dep'&&s!=='discussion'){
     forces?.mount(root.querySelector('h2'));
     dispatch?.mount(root.querySelector('.brForces'),s!=='trip');
   }
   if(s==='work'&&phaseImage&&d.phaseImages['work:front']&&d.phaseImages['work:back']){
     const id=epoch;
     formation.mount($('b3phaseImage'),d.phaseImages,async file=>{
       const blob=await media(file);
       if(id!==epoch)throw Error('Ansicht gewechselt');
       const img=new Image();img.dataset.origin=blob.origin;img.src=make(blob);await img.decode();return img;
     },openZoom,mark);
   }else if(phaseImage)extraPhoto($('b3phaseImage'),phaseImage,title);
   if(commandStep){
     commands.mount($('bc-stage'),{stage:s,guide,people:s==='trip'?[]:[...encountered.values()],
       open:['trip','work'].includes(s)?'home':commands.unfinished(s)?'catalog':'unit'});
   }
   if(typeof view==='number')loadImage(view,exploring,guide,title);
   else if(s!=='discussion'){
     if(showSummary)$('b3Summary').append(recon.overview());
     attempt.mark(showSummary?'summary':'step:'+step,title,undefined,{fact:s==='trip'?d.radio:s==='medic'?d.medic:undefined})
   }
 }
 function media(file){
   return asset(sessionCall,file,activeCase())
 }
 function make(blob){const u=URL.createObjectURL(blob);urls.push(u);return u}
 function explore(view){
   if(!preview)return call('explore',{...activeCase(),view});
   return {
     caption:item.captions[item.nums.indexOf(view)],change:view===item.nums[1]?item.change:null,
     findings:(item.findings||[]).filter(row=>(row[2]??item.nums.at(-1))===view),
     people:(item.patients||[]).flatMap((p,idx)=>p.view===view?[{idx,role:p.role}]:[])
   }
 }
 // Optional images load only at the associated step or on opening a finding.
 // A missing image must never block the spoken exercise or the text finding.
 function extraPhoto(parent,entry,alt){
   if(parent.querySelector('.photo'))return;
   const id=epoch,box=document.createElement('button');
   box.type='button';box.className='photo';parent.append(box);
   async function load(){
     box.disabled=true;box.textContent='Bild wird geladen …';
     try{
       const blob=await media(entry.file);
       if(id!==epoch||!box.isConnected)return;
       const img=new Image();img.src=make(blob);img.alt=alt;
       await img.decode();if(id!==epoch||!box.isConnected)return;
       mark(box,blob.origin);box.replaceChildren(img);box.disabled=false;
       box.onclick=()=>openZoom(box);
       const caption=document.createElement('p');caption.className='sub';
       caption.textContent=entry.label+' · Zum Vergrößern antippen';
       parent.append(caption);
     }catch{
       box.textContent='Bild erneut laden';box.disabled=false;box.onclick=load;
     }
   }
   load();
 }
 function openZoom(box){
   zoom.lastElementChild.className=box.className.replace('photo','');
   const src=box.querySelector('img,canvas'),copy=src.cloneNode();
   if(src.tagName==='CANVAS')copy.getContext('2d').drawImage(src,0,0);
   zoom.lastElementChild.replaceChildren(copy);
   mark(zoom.lastElementChild,box.dataset.origin);
   zoom.showModal();
 }
 function showFindings(s,view,data,guide,id){
   const panel=$('b3findings');
   const keys=data.findings.map((_,i)=>'finding:'+view+':'+i);
   const {rows,people:contacts}=B3Contacts(data,keys.map(k=>item.phaseImages?.[k]));
   const gate=keys.findIndex(k=>item.phaseImages?.[k]?.reveal);
   const locked=()=>gate>=0&&!revealed.has(keys[gate]);
   let count=0;
   panel.innerHTML=rows.map((row,i)=>{
     if(!row)return '';
     const [title,answer]=row;
     count++;
     return '<details data-row="'+i+'"><summary>'+e(guide?title:'Auskunft '+count)+'</summary><p>'+e(answer)+'</p></details>';
   }).join('');
   const details=[...panel.querySelectorAll('details')];
   function expose(){
     people.meet(s,contacts);
     for(const person of data.people){
       recon.remember(person.idx,person.role);
       if(commands)encountered.set(person.idx,person.role);
     }
     details.forEach(el=>el.hidden=false);
     panel.insertAdjacentHTML('beforeend',people.links(s));
   }
   details.forEach(el=>{
     const i=Number(el.dataset.row);
     el.hidden=locked()&&i>gate;
     el.ontoggle=()=>{
       if(!el.open||epoch!==id||el.hidden)return;
       const title=rows[i][0],entry=item.phaseImages?.[keys[i]];
       attempt.mark('ask:'+view+':'+i,'Auskunft · '+title,'contact',{fact:rows[i][1]});
       if(entry)extraPhoto(el,entry,'Detailansicht · '+(el.querySelector('summary').textContent));
       if(i===gate&&locked()){revealed.add(keys[i]);expose()}
     };
   });
   if(!locked())expose();
 }
 async function loadImage(s,exploring,guide,title){
   const id=epoch,box=root.querySelector('[data-b3="zoom"]'),next=root.querySelector('[data-b3=next]');
   const view=item.nums[s],replacement=item.phaseImages?.['view:'+view],file=item.media[s];
   next.disabled=true;
   try{
    let replaced=false,blob,img;
    async function decode(source){
      const picture=new Image();
      picture.alt='Lage '+item.no+' · Ansicht '+view;
      picture.src=make(source);
      await picture.decode();
      return picture;
    }
    if(replacement){
      try{
        blob=await media(replacement.file);
        if(id!==epoch)return;
        img=await decode(blob);
        replaced=true;
      }
      catch{if(id!==epoch)return;box.className='photo z'+Number(item.zoom?.[s]||0)}
    }
    if(!replaced){
      blob=s===0&&overview?overview:await media(file);
      if(epoch!==id)return;
      img=await decode(blob);
    }
    if(epoch!==id)return;
    if(s===0)overview=blob;
    mark(box,blob.origin);box.replaceChildren(img);box.disabled=false;box.nextElementSibling.hidden=false;
    let caption=item.captions[s],change;
    if(exploring){
      const panel=$('b3findings');
      panel.textContent='Erkundung wird geladen …';
      const data=await explore(view);
      if(epoch!==id)return;
      caption=replaced?'Detailansicht':data.caption;
      if($('b3change'))change=data.change;
      if($('b3change'))$('b3change').innerHTML=hint(data.change)+(guide?'<p>Welche Aufträge ändert ihr jetzt? Was meldet ihr der Leitstelle?</p>':'');
      showFindings(s,view,data,guide,id);
    }
    if(guide&&caption)box.nextElementSibling.append(' · '+caption);
    const tools=document.createElement('div');

    if(item.group==='tactic')recon.scene(tools,item,s,guide);
    if(tools.childElementCount)(root.querySelector('#b3findings')||root.querySelector('.nav')).before(tools);
    attempt.mark('step:'+step,title+' · Bild '+item.n+'.'+view,'phase',
      {arrival:steps[step]===0,view,action:change?'change':undefined,fact:change|| (guide?caption:undefined)});
    next.disabled=false;
   }catch(err){
    if(epoch!==id)return;
    if(box.querySelector('img')&&$('b3findings'))$('b3findings').innerHTML=b('reload','Erkundung erneut laden');
    else{box.textContent='Bild erneut laden';box.dataset.b3='reload';box.disabled=false}
    notice(err.message)
   }
 }
 function self(f){
   const g=f.guide;
   attempt.remember(root);
   const recap=document.createElement('div');
   recon.review(recap,mode==='guide');
   people.freeze();
   show('<div class="tag">SELBSTKONTROLLE · LAGE '+num(item.n)+' · V'+item.rev+' · '+(mode==='guide'?'GEFÜHRT':'PRÜFUNG')+'</div><h2>'+e(item.title||'Auswertung')+'</h2>'+(dispatch?.analysis()||'')+attempt.timeline()+(commands?dispatch.review()+commands.review():'')+hint(g[0])+people.review(f.targets)+'<h3>Entscheidende Beobachtungen</h3>'+list(f.points)+'<h3>Abgleich mit eurem Vorgehen</h3>'+list(g.slice(2,5))+'<p><b>Vertretbare Alternative</b><br>'+e(g[5])+'</p><p class="warn"><b>Kritischer Punkt</b><br>'+e(g[6])+'</p>'+hint(g[7])+attempt.rating(preview))
   root.querySelector('.brRating').before(recap);
 }
 async function act(cmd){
   const [action,v]=cmd.split(':');
   if(action==='retry')return location.reload();
   if(action==='home'&&!leaveExercise())return;
   if(action==='resume'||action==='home')return dashboard();
   if(action==='activate'){
     const cache=storage+':pending:'+course.id;
     key=read(cache)||hex(crypto.getRandomValues(new Uint8Array(32)));write(cache,key);
     const data=await rpc('activate',{invite,key});await dashboard(data);write(cache,'');return
   }
   if(action==='clearExpired'&&invite&&course){
     const specific=storage+':'+course.id;
     for(const name of [specific,storage,storage+':pending:'+course.id])if(read(name)===key)write(name,'');
     if(read(specific)===key)return notice('Der Browser konnte den alten Link nicht entfernen. Bitte Websitespeicher prüfen.');
     key=read(storage);
     return init()
   }
   if(action==='forget'){
     if(!confirm('Habt ihr den persönlichen Link gespeichert? Ohne ihn ist kein Wiedereinstieg möglich.'))return;
     for(const name of [storage,storage+':'+home.id])if(read(name)===key)write(name,'');
     location.replace(location.pathname);return
   }
   if(action==='copy')return notice(await copy($('personal')));
   if(['guide','exam','random'].includes(action)){
     const no=action==='random'?home.cases[Math.floor(Math.random()*home.cases.length)].no:Number(v);
     mode=action==='guide'?'guide':'exam';item=await call('case',{no,staged:true,mode});return start()
   }
   if(action==='transfer'&&steps[step]==='medic'){
     const patient=$('bpPatient');
     if(!patient||!patient.reportValidity())return;
     if(people.startTransfer(Number(patient.value),ambulance())){
       const panel=$('bpTransfer');
       panel.className='hint';panel.setAttribute('role','timer');panel.tabIndex=-1;panel.focus();
     }
     return
   }
   if(action==='person')return people.open(Number(v));
   if(action==='zoom')return openZoom(root.querySelector('[data-b3="zoom"]'));
   if(action==='clip'){
     const el=$('clip');el.textContent='Film wird geladen …';
     try{
       const blob=await media(item.video);if(!el.isConnected)return;
       const video=document.createElement('video');video.controls=true;video.playsInline=true;video.muted=true;
       video.setAttribute('aria-label',blob.origin==='ai'?'Übung · KI-generiertes Video':'Übung · Video');
       video.src=make(blob);el.replaceChildren(video);video.play().catch(()=>{});
     }catch(err){el.innerHTML=b('clip','Film erneut laden');throw err}return
   }
   if(action==='reported'&&commands&&steps[step]==='radio'){
     attempt.mark('radio:sent','Rückmeldung an die Leitstelle gesprochen');
     $('bc-radio').hidden=false;$('bc-radio').textContent='Rückmeldung im Zeitverlauf vermerkt.';return
   }
   if(action==='reload')return render();
   if(action==='reloadcase')return start();
   if(action==='toggle'){attempt.remember(root);mode=mode==='guide'?'exam':'guide';showSummary=false;return render()}
   if(action==='back'&&step>0){
     attempt.remember(root);attempt.resume();
     if(showSummary)showSummary=false;else step--;
     return render()
   }
   if(action==='next'){
     if(!root.querySelector('[data-b3=next]')||root.querySelector('[data-b3=next]').disabled)return;
     if(commands?.unfinished(steps[step])&&!confirm('Ein Befehl ist noch nicht vermerkt. Trotzdem weitergehen?'))return;
     if(steps[step+1]===1&&item.event){
       if(!confirm('Habt ihr euren ersten Entschluss formuliert und begründet?'))return;
       attempt.mark('decision','Erster Entschluss bestätigt')
     }
     if(step===steps.length-1){const f=preview?review:await call('finish',activeCase());steps=[];return self(f)}
     if(!preview)await call('status',activeCase());
     started=true;
     if(steps[step]==='handover')dispatch?.handover();
     // A single, explicit completion screen after the last successfully loaded view.
     if(mode==='guide'&&!recon.shown()&&steps[step]===item.media.length-1)showSummary=true;
     else{showSummary=false;step++}
     render()
   }
   if(action==='report')return attempt.report(root,[...(commands?.lines()||[]),...(dispatch?.lines()||[]),...recon.lines(),...[people.transferLine()].filter(Boolean)]);
   if(action==='rate'&&!preview){
     const rating=root.querySelector('[name="brRating"]:checked')?.value;
     if(!rating){root.querySelector('[name="brRating"]').focus();return notice('Bitte wähle deine Einschätzung oder gehe ohne neue Einschätzung zurück.')}
     await call('rate',{...activeCase(),rating});await dashboard()
   }
 }
 root.onclick=ev=>{const btn=ev.target.closest('[data-b3]');if(btn)run(()=>act(btn.dataset.b3))};
 zoom.querySelector('button').onclick=()=>zoom.close();
 document.addEventListener('keydown',ev=>{
   if(people.isOpen()||zoom.open||ev.target.closest('input,textarea,video,select,.bc,.bdDispatch')||ev.altKey||ev.ctrlKey||ev.metaKey||ev.repeat)return;
   const cmd=ev.key==='ArrowRight'?'next':ev.key==='ArrowLeft'?'back':null;
   if(cmd&&root.querySelector('[data-b3='+cmd+']')){ev.preventDefault();run(()=>act(cmd))}
 });
 let touch;
 root.addEventListener('touchstart',ev=>{touch=!people.isOpen()&&ev.touches.length===1&&!zoom.open&&!ev.target.closest('video,input,textarea,select,summary,button:not(.photo),a,.bc,.bdDispatch')?ev.touches[0]:null},{passive:true});
 root.addEventListener('touchend',ev=>{
   if(!touch||people.isOpen()||zoom.open)return;const dx=ev.changedTouches[0].clientX-touch.clientX,dy=ev.changedTouches[0].clientY-touch.clientY;touch=null;
   const cmd=dx<0?'next':'back';
   if(Math.abs(dx)>65&&Math.abs(dx)>2*Math.abs(dy)&&root.querySelector('[data-b3='+cmd+']')){if(ev.cancelable)ev.preventDefault();run(()=>act(cmd))}
 },{passive:false});
 const check=()=>{if(!document.hidden&&home&&!busy)run(async()=>{if(!item){if(root.querySelector('#bdSearch:focus,.bd details[open]'))return;return dashboard()}status(await call('status',activeCase()))})};
 document.addEventListener('visibilitychange',check);
 setInterval(()=>{if(item&&home)check()},60000);
 run(init)
})();
