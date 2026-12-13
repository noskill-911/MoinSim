window.mountB3 = function(call){
 'use strict';
 const {esc:e,number:num,date,button:b,asset,as64,download,copy}=B3;
 const $=id=>document.getElementById(id),panel=$('b3admin'),view=$('b3view'),message=$('b3notice');
 const scopes={all:'Gesamter Bestand',th:'Führungsvorgang',tactic:'Taktische Ausrichtung'};
 const levels=['Lernziel','Einspielzeitpunkt','Kriterium 1','Kriterium 2','Kriterium 3','Vertretbare Alternative','Kritischer Prüfpunkt','Reflexionsfrage'];
 let data,busy=false,tab='library',draft,active,dirty=false,session=0,searchTerm='';
 const top=()=>{if(!panel.hidden)window.scrollTo(0,0)};
 const beforeLeave=ev=>{ev.preventDefault();ev.returnValue=''};
 function edited(value){
  dirty=value;
  if(value)window.addEventListener('beforeunload',beforeLeave);
  else window.removeEventListener('beforeunload',beforeLeave)
 }
 view.addEventListener('input',ev=>{if(ev.target.form)edited(true)});
 view.addEventListener('change',ev=>{if(ev.target.form)edited(true)});
 view.addEventListener('click',ev=>{if(ev.target.closest('#bpAdd,[data-remove-person]'))edited(true)});
 const notices=t=>{message.hidden=!t;message.textContent=t||''};
 const page=html=>{edited(false);notices();view.innerHTML=html;top()};
 async function run(fn){
  if(busy)return;const id=session;busy=true;notices('Bitte warten …');panel.setAttribute('aria-busy','true');
  try{await fn();if(message.textContent==='Bitte warten …')notices()}
  catch(err){if(id===session){notices(err.message||'Aktion fehlgeschlagen.');top()}}
  finally{if(id===session){busy=false;panel.removeAttribute('aria-busy')}}
 }
 const tabs=[['library','Lagen & Vorschau'],['courses','Lehrgänge & QR'],['files','Downloads']];
 function nav(){
  $('b3tabs').innerHTML=tabs.map(([key,label])=>'<button type="button" aria-controls="b3view" aria-pressed="'+(key===tab)+'" data-b3="'+key+'">'+e(label)+'</button>').join('');
  $('b3title').textContent=tab==='library'?'B3 · Führungstraining TH':tab==='courses'?'Lehrgänge und Zugänge':'Unterrichtsmaterial'
 }
 async function load(where=tab){
  const next=await call('list',{});
  data=next;tab=where;nav();
  if(tab==='library')return library();
  if(tab==='files')return files();
  page('<div class="line">'+b('create','Lehrgang anlegen',true)+b('courses','Aktualisieren')+'</div><p>Jeder Lehrgang greift auf den aktuellen Bestand zu. Drei Kalendermonate je Zugang ab Aktivierung. Alle Zeitangaben gelten für Hamburg.</p>'+
   (data.courses.length?data.courses.map(c=>{
    const now=Date.now(),state=!c.enabled?'Deaktiviert':now<Date.parse(c.opens)?'Geplant':c.stops&&now>=Date.parse(c.stops)?'Beendet':now>=Date.parse(c.enroll_until)?'Anmeldung beendet':'Freigeschaltet';
    return '<article class="tile"><span class="tag">'+state+' · '+e(scopes[c.scope])+'</span><h3>'+e(c.label)+'</h3><div>'+c.used+' / '+c.seats+' Plätze belegt</div><p>Anmeldung vom '+date(c.opens)+' bis '+date(c.enroll_until)+' Uhr'+(c.stops?'<br>Lehrgangsende am '+date(c.stops)+' Uhr':'')+'</p><div class="line">'+b('qr:'+c.id,'Lehrgangs-QR',true)+b('edit:'+c.id,'Bearbeiten')+b('members:'+c.id,'Zugänge')+b('switch:'+c.id,c.enabled?'Deaktivieren':'Aktivieren')+'</div></article>'
   }).join('<br>'):'<p class="hint">Legt euren ersten Lehrgang an und zeigt den QR-Code am Ende des Unterrichts.</p>'))
 }
 function stamp(v){
  if(!v)return '';
  const d=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(v)).map(x=>[x.type,x.value]));
  return d.year+'-'+d.month+'-'+d.day+'T'+d.hour+':'+d.minute
 }
 const field=(k,l,v='',type='text',more='')=>'<label>'+e(l)+(type==='area'?'<textarea name="'+k+'" '+more+'>'+e(v)+'</textarea>':'<input type="'+type+'" name="'+k+'" value="'+e(v)+'" '+more+'>')+'</label>';
 const options=(k,l,values,v)=>'<label>'+l+'<select name="'+k+'">'+Object.entries(values).map(([id,t])=>'<option value="'+id+'" '+(v===id?'selected':'')+'>'+e(t)+'</option>').join('')+'</select></label>';
 function form(c){
  active=c;
  page('<h3>'+(c?'Lehrgang bearbeiten':'Neuer Lehrgang')+'</h3><form id="b3course">'+field('label','Lehrgang',c?.label,'text','required maxlength="90" placeholder="z. B. 18. LLG 2.1"')+
   '<div class="grid">'+options('scope','Freigegebene Lagen',scopes,c?.scope)+field('seats','Plätze',c?.seats||24,'number','min="1" max="500" required')+
   field('opens','Freigabe ab',stamp(c?.opens||Date.now()),'datetime-local','required')+field('enroll_until','Neue Aktivierungen bis',stamp(c?.enroll_until||Date.now()+604800000),'datetime-local','required')+'</div>'+
   field('stops','Festes Lehrgangsende (optional)',stamp(c?.stops),'datetime-local')+
   '<p>Hamburger Ortszeit. Der Anmeldeschluss betrifft nur neue Plätze. Ein festes Ende verkürzt auch laufende Zugänge. Ohne Enddatum bleiben sie drei Monate ab Aktivierung gültig.</p><div class="line">'+b('courses','Abbrechen')+'<button type="submit">'+(c?'Änderungen speichern':'Anlegen und QR anzeigen')+'</button></div></form>');
  $('b3course').onsubmit=ev=>{
   ev.preventDefault();const p=Object.fromEntries(new FormData(ev.target));
   if(!p.label.trim()||p.opens>=p.enroll_until||(p.stops&&p.stops<p.enroll_until))return notices('Bitte Namen, Freigabe und Fristen prüfen.');
   run(async()=>{if(c)p.id=c.id;const result=await call(c?'edit':'create',p);await load('courses');if(!c)qr(data.courses.find(x=>x.id===result.id))})
  }
 }
 function qr(c){
  active=c;
  const u=new URL('b3.html',location.href);u.hash='kurs='+c.invite;
  page('<section class="qr"><div class="tag">MOINSIM · B3 – FÜHRUNGSTRAINING TH</div><h2>'+e(c.label)+'</h2><p>'+(c.enabled?'':'Deaktiviert · ')+'Anmeldung vom '+date(c.opens)+' bis '+date(c.enroll_until)+' Uhr</p><div id="courseQR"></div><p>Mit der Kamera scannen, Zugang aktivieren und persönlichen Link speichern.</p><small>Drei Monate ab Aktivierung'+(c.stops?', längstens bis '+date(c.stops)+' Uhr':'')+'</small><input id="courseURL" aria-label="Lehrgangslink" readonly value="'+e(u.href)+'"></section><div class="line">'+b('copy','Link kopieren')+b('svg','QR für Präsentation ↓',true)+b('print','Drucken')+b('rotate:'+c.id,'QR erneuern')+b('courses','Zur Übersicht')+'</div>');
  const code=window.qrcode(0,'M');code.addData(u.href);code.make();
  $('courseQR').innerHTML=code.createSvgTag({cellSize:8,margin:32,scalable:true});
 }
 function library(){
  const filter=searchTerm;
  const card=d=>'<article class="tile msCase" data-search="'+e('lage '+num(d.no)+' '+d.title+' '+scopes[d.group])+'"><div class="tag">LAGE '+num(d.no)+' · '+(d.published?'FREIGEGEBEN':'INTERN')+'</div><h4>'+e(d.title)+'</h4>'+
   '<div class="line"><a class="action" href="b3.html#vorschau='+d.no+'" target="_blank" rel="noopener" aria-label="Vorschau Lage '+num(d.no)+' in neuem Tab">Vorschau ↗</a>'+b('card:'+d.no,'Ausbilderkarte')+'</div>'+
   (data.editor?'<details><summary>Verwalten · V'+d.rev+'</summary><small>'+date(d.modified)+'</small><div class="line">'+b('editor:'+d.no,'Bearbeiten')+b('publish:'+d.no,d.published?'Ausblenden':'Freigeben')+'</div></details>':'')+'</article>';
  const group=k=>{
   const list=data.cases.filter(c=>c.group===k);
   return list.length?'<section class="msGroup"><h3>'+scopes[k]+' <small>('+list.length+')</small></h3><div class="grid msCases">'+list.map(card).join('')+'</div></section>':''
  };
  page('<p>Die Vorschau öffnet die Lage im neuen Tab und belegt keinen Teilnehmerplatz.</p>'+
    '<div class="line msSearch"><input type="search" aria-label="Lagen nach Nummer, Titel oder Bereich filtern" id="b3search" placeholder="Nummer oder Titel der Lage" value="'+e(filter)+'">'+(data.editor?b('new','Neue Lage',true):'')+b('library','Aktualisieren')+'</div>'+
    '<p class="hint" id="b3empty" role="status" hidden>Keine passende Lage. Ändere oder lösche den Suchbegriff.</p>'+
    (data.cases.length?group('th')+group('tactic'):'<p class="hint">Noch keine Lagen vorhanden.</p>'))
  const search=$('b3search');
  search.oninput=()=>{
    searchTerm=search.value;
    const terms=search.value.toLowerCase().trim().split(/\s+/);
    let count=0;
    for(const group of view.querySelectorAll('.msGroup')){
      const cards=group.querySelectorAll('.msCase');
      let shown=0;
      for(const row of cards){
        row.hidden=!terms.every(word=>row.dataset.search.toLowerCase().includes(word));
        if(!row.hidden)shown++
      }
      group.hidden=!shown;count+=shown;
      group.querySelector('h3 small').textContent='('+shown+(shown===cards.length?'':' von '+cards.length)+')'
    }
    $('b3empty').hidden=count>0||!data.cases.length
  };
  search.oninput()
 }
 const checklist=['Personen, Rollen und Sitzpositionen stimmen. Keine zusätzlichen Beteiligten.','Fahrzeuge, Körperhaltung, Anstoß, Spuren und Schäden passen in allen Ansichten zusammen.','Nur vorgegebene Gefahren und Befunde. Die Depesche verrät keine Personenschäden.','Erkennbarkeit auf Smartphone, Beamer und im Druck sowie Nutzungsrechte geprüft.'];
 function checks(){return '<h3>Freigabeprüfung</h3><p>Bei Verkehrsunfällen gilt der <a target="_blank" rel="noopener noreferrer" href="'+e(data.standard)+'">Bildstandard F0524 in Notion</a>.</p>'+checklist.map(t=>'<label><input type="checkbox" class="quality"> '+e(t)+'</label>').join('')}
 const profiles={affected:'SK B · Betroffen',unaffected:'Nicht betroffen · Exponiert',minor:'SK III · Leicht',urgent:'SK II · Dringlich',critical:'SK I · Kritisch mit Verlauf','critical-steady':'SK I · Kritisch, stabiler Verlauf'};
 function personForm(v,i){
  const k='bp'+i+'-';
  return '<fieldset class="tile" data-person-index="'+i+'"><legend>Übungsperson</legend><div class="grid">'+
    field(k+'role','Rolle',v.role,'text','required maxlength="90"')+field(k+'view','Bei Bildnummer',v.view??2,'number','required min="1" max="99"')+
    field(k+'name','Fiktiver Name',v.name,'text','required maxlength="90"')+field(k+'age','Alter',v.age,'number','required min="1" max="110"')+'</div>'+
    options(k+'profile','Übungsprofil',profiles,v.profile||'urgent')+
    field(k+'story','Aussage',v.story,'area','required maxlength="600"')+
    field(k+'bleeding','X · Blutung (optional)',v.bleeding,'area','maxlength="600"')+
    field(k+'injury','E · Befund bei Verletzten',v.injury,'area','maxlength="600"')+
    '<button type="button" class="action-secondary" data-remove-person>Person entfernen</button></fieldset>'
 }
 function personSection(d){
   return '<section id="bpEdit"><h3>Patientensimulation</h3><p>Für Führungslagen 01–19. Nur Übungsnamen verwenden. Bei der Erkundung erscheint die Person nur auf dem angegebenen Bild. Ab der Arbeitsphase sind alle erkundeten Personen erreichbar. SK B steht für Betroffene mit Betreuungsbedarf. „Nicht betroffen“ ist für exponierte Personen ohne eigenen Hilfebedarf vorgesehen. Die Auswahl der Teilnehmenden bestimmt die angebotene Aktion. Das Profil legt die Befunde und die Vorgabe für die Auswertung fest.</p>'+
    '<div class="grid" id="bpRows">'+(d.patients||[]).map(personForm).join('')+'</div>'+
    '<button type="button" class="action-secondary" id="bpAdd">Person hinzufügen</button></section>'
 }
 function wirePeople(d){
   const form=$('b3editor'),rows=$('bpRows');
   let next=d.patients?.length||0;
   const update=()=>{
     const allowed=form.elements.group.value==='th'&&Number(form.elements.n.value)<20;
     $('bpEdit').hidden=!allowed&&!rows.children.length;
     $('bpAdd').disabled=!allowed||rows.children.length>=20
   };
   $('bpAdd').onclick=()=>{
     rows.insertAdjacentHTML('beforeend',personForm({view:d.nums[1]||2},next++));
     rows.lastElementChild.querySelector('input').focus();update()
   };
   rows.onclick=ev=>{
     const remove=ev.target.closest('[data-remove-person]');
     if(remove&&confirm('Diese Person aus dem Entwurf entfernen?')){remove.closest('fieldset').remove();update()}
   };
   form.elements.group.onchange=update;form.elements.n.oninput=update;update()
 }
 function formCase(x){
  draft=x;
  const d=x?.body||{group:'th',media:[],nums:[],captions:[],findings:[]},f=x?.feedback||{guide:[],points:[]};
  const text=(k,l,required=false,type='text')=>field(k,l,d[k],type,required?'required':'');
  page('<form id="b3editor"><h3>'+(x?'Lage '+num(x.no)+' · Stand '+x.rev:'Neue Lage')+'</h3>'+
   '<p class="hint">Änderungen werden zentral gespeichert. Eine interne Lage ist für alle Teilnehmenden ausgeblendet. „Online freigeben“ ersetzt nach der Prüfung die aktuelle Fassung.</p>'+
   '<div class="grid">'+field('n','Nummer',x?.no??'','number','required min="1" max="999" '+(x?'readonly':''))+options('group','Bereich',{th:scopes.th,tactic:scopes.tactic},d.group)+'</div>'+text('title','Titel für Ausbilder',true)+
   '<h3>Depesche · 05-HLF-1</h3><div class="grid">'+options('keyword','Einsatzstichwort',{THK:'THK',THY:'THY'},d.keyword||'THK')+text('units','Mitalarmierte Kräfte')+[['id','Einsatznummer'],['start','Einsatzbeginn'],['alarm','Alarmzeit'],['obj','Adressobjekt'],['street','Straße'],['city','PLZ und Ort'],['area','Stadtteil'],['route','Anfahrt'],['building','Gebäude'],['floor','Etage']].map(([k,l],i)=>text(k,l,i<6)).join('')+'</div>'+
   text('info','Zusatzinformationen ohne Personenschäden',true,'area')+text('approach','Leitfrage auf der Anfahrt')+
   '<details'+(d.radio||d.medic||d.handover||d.endAtHandover?' open':'')+'><summary>Führungsvorgang · optionale Einspielungen</summary>'+
   text('radio','Funkspruch auf der Anfahrt (beide Modi)',false,'area')+
   text('medic','Eigener Schritt zur Einweisung des Rettungsdienstes',false,'area')+
   text('handover','Aufgabe bei Übergabe an den Führungsdienst',false,'area')+
   '<label><input type="checkbox" name="endAtHandover" '+(d.endAtHandover?'checked':'')+'> Nach der Übergabe direkt zur Nachbesprechung</label></details>'+
   '<h3>Ansichten</h3><p>Zwei bis vier Bilder in der gewünschten Reihenfolge. Fragen und Personen erst dem Bild zuordnen, auf dem sie erkennbar sind. Beim ersten Bild beginnt die Erkundung nach dem Vorbefehl. Ohne Upload bleibt das jeweilige Bild erhalten. JPEG, PNG, WebP oder MP4 bis je 12 MB.</p>'+
   [0,1,2,3].map(i=>'<div class="tile"><div class="grid">'+field('num'+i,'Bildnummer',d.nums[i]||i+1,'number','min="1" max="99"')+field('cap'+i,'Bildunterschrift',d.captions[i])+'</div><label>'+(d.media[i]?'Bild '+(i+1)+' ersetzen':'Bild '+(i+1)+' hinzufügen')+'<input type="file" name="img'+i+'" accept="image/jpeg,image/png,image/webp"></label>'+(i>=2&&d.media[i]?'<label><input type="checkbox" name="remove'+i+'"> Ansicht entfernen</label>':'')+
    field('findings'+i,'Erkundung zu diesem Bild · je Zeile Fragebereich | Antwort',
     (d.findings||[]).filter(row=>(row[2]??d.nums.at(-1))===d.nums[i]).map(([q,v])=>q+' | '+v).join('\n'),'area')+'</div>').join('')+
   '<label>Video in Ansicht 2<input type="file" name="video" accept="video/mp4"></label>'+(d.video?'<label><input type="checkbox" name="removevideo"> Vorhandenes Video entfernen</label>':'')+
   '<label><input type="checkbox" name="event" '+(d.event?'checked':'')+'> Ersten Entschluss vor Bild 2 abwarten</label>'+
   text('change','Lageänderung bei Bild 2')+text('story','Ausgangslage für die Übungsleitung und Taktiklagen',true,'area')+
   text('facts','Zusatzbefund der Taktiklage',false,'area')+text('task','Aufgabe der Taktiklage',false,'area')+
   personSection(d)+'<h3>Selbstkontrolle und Ausbilderkarte</h3>'+field('points','Befunde und Lösung · ein Punkt je Zeile',f.points.join('\n'),'area','required')+
   levels.map((l,i)=>field('g'+i,l,f.guide[i],'area','required')).join('')+checks()+
   '<div class="nav">'+b('library','Abbrechen')+'<button type="submit" class="action-secondary" value="draft">Intern speichern</button><button type="submit" value="publish">Online freigeben</button></div></form>');
  wirePeople(d);
  $('b3editor').onsubmit=ev=>{ev.preventDefault();const form=ev.target,live=ev.submitter?.value==='publish';
   if(live&&![...form.querySelectorAll('.quality')].every(c=>c.checked)){notices('Bitte die Freigabeprüfung abschließen.');top();return}
   if(!live&&x?.published&&!confirm('Mit internem Speichern wird die Lage für alle Lehrgänge ausgeblendet. Fortfahren?'))return;
   run(()=>saveCase(new FormData(form),live))}
 }
 async function saveCase(form,live){
  const get=k=>String(form.get(k)||'').trim();
  const lines=k=>get(k).split('\n').map(l=>l.trim()).filter(Boolean);
  const old=draft?.body,d={media:[],nums:[],zoom:[],captions:[],findings:[],event:!!form.get('event')};
  for(const name of ['title','group','id','start','alarm','obj','street','city','area','route','building','floor','info','approach','keyword','units','radio','medic','handover','story','change','facts','task'])d[name]=get(name);
  d.endAtHandover=form.has('endAtHandover');
  if(d.group==='tactic'&&(!d.task||!d.facts))throw new Error('Bitte Taktikaufgabe und Zusatzbefund ergänzen.');
  if(d.group==='th'&&d.event&&!d.change)throw new Error('Die Lageänderung fehlt.');
  const rows=[...$('bpRows').querySelectorAll('[data-person-index]')];
  if(rows.length&&(d.group!=='th'||Number(get('n'))>=20))throw new Error('Patienten sind nur für Führungslagen 01–19 vorgesehen.');
  if(rows.length||old?.patients)d.patients=rows.map(row=>{
    const prefix='bp'+row.dataset.personIndex+'-';
    const v=Object.fromEntries(['role','name','profile','story','injury','bleeding'].map(k=>[k,get(prefix+k)]));
    v.age=Number(get(prefix+'age'));v.view=Number(get(prefix+'view'));
    if(!v.role||!v.name||!v.story||(!v.injury&&!['affected','unaffected'].includes(v.profile)))throw new Error('Rolle, Name, Aussage und Befund bei Verletzten ausfüllen.');
    return v
  });
  async function upload(f){
   if(f.size>12582912)throw new Error('Die Datei überschreitet 12 MB.');
   notices('Übertrage '+f.name+' …');
   return (await call('upload',{data:await as64(f),type:f.type})).id
  }
  for(let i=0;i<4;i++){
   const f=form.get('img'+i),oldID=old?.media[i],answers=lines('findings'+i);
   if(form.has('remove'+i)||(!f?.size&&!oldID)){
     if(answers.length)throw new Error('Ansicht '+(i+1)+' fehlt. Bitte die zugehörigen Fragen verschieben oder entfernen.');
     continue
   }
   const n=Number(get('num'+i));
   if(!get('cap'+i)||!n||d.nums.includes(n))throw new Error('Bildnummer und Bildunterschrift prüfen.');
   for(const row of answers){
     const j=row.indexOf('|');
     if(j<=0||!row.slice(j+1).trim())throw new Error('Erkundung bei Bild '+n+' bitte als Fragebereich | Antwort eingeben.');
     d.findings.push([row.slice(0,j).trim(),row.slice(j+1).trim(),n])
   }
   const ref=f?.size?await upload(f):i>0&&oldID===old.media[0]?d.media[0]:oldID;
   d.media.push(ref);d.nums.push(n);d.zoom.push(f?.size?0:old?.zoom[i]||0);d.captions.push(get('cap'+i))
  }
  if(d.media.length<2)throw new Error('Mindestens zwei Ansichten ergänzen.');
  if(d.patients?.some(p=>!d.nums.includes(p.view)))throw new Error('Jede Person braucht eine vorhandene Bildnummer.');
  const clip=form.get('video');
  if(clip?.size)d.video=await upload(clip);else if(!form.has('removevideo')&&old?.video)d.video=old.video;
  await call('save',{no:Number(get('n')),rev:draft?.rev||0,body:d,published:live,feedback:{points:lines('points'),guide:levels.map((_,i)=>get('g'+i))}});
  await load('library');notices(live?'Die neue Fassung ist online.':'Die Lage ist intern gespeichert.')
 }
 function files(){
  page('<h3>Downloadarchiv · F0524 · V10</h3><p>Offline-Stand vom 13.12.2026. Spätere Änderungen stehen im Online-Training bereit. Heruntergeladene Kopien bleiben auch nach Kursende verwendbar.</p><p class="hint">Für befristetes Training nur den Lehrgangs-QR verteilen. Ausbilderkarten, Übungsleitung und Quellen bleiben intern.</p>'+
   data.files.map((file,i)=>'<div class="nav"><strong>'+e(file)+'</strong>'+b('file:'+i,'Herunterladen ↓')+'</div>').join('')+'<div id="saveFile"></div>')
 }
 async function fileDownload(name){
  const bar=$('saveFile');bar.textContent='Datei wird geladen …';bar.scrollIntoView({block:'nearest'});
  let blob=await asset(call,name,{},(i,n)=>{bar.textContent='Lade '+i+' / '+n});
  if(name.endsWith('.html')){
   const template=await blob.text(),keys=Array.from(new Set([...template.matchAll(/@@M:([\w.-]+)@@/g)].map(m=>m[1]))),media=new Map();
   let index=0;
   async function loadNext(){while(index<keys.length){
    const k=keys[index++];media.set(k,await as64(await asset(call,k)));bar.textContent='Offline-Medien · '+media.size+' / '+keys.length
   }}
   await Promise.all([loadNext(),loadNext(),loadNext()]);
   blob=new Blob([template.replace(/@@M:([\w.-]+)@@/g,(_,k)=>media.get(k))],{type:'text/html'})
  }
  if(!bar.isConnected)return;
  bar.textContent='Datei bereit. ';const a=document.createElement('a');a.textContent='Erneut speichern';a.href=URL.createObjectURL(blob);a.download=name;bar.append(a);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),300000)
 }
 async function act(cmd){
  const [action,v,id]=cmd.split(':'),c=data?.courses.find(x=>x.id===v);
  if(['courses','files','library'].includes(action))return load(action);
  if(action==='file')return fileDownload(data.files[Number(v)]);
  if(action==='create'||action==='edit')return form(c);
  if(action==='qr')return qr(c);
  if(action==='copy')return notices(await copy($('courseURL')));
  if(action==='print'){document.body.classList.add('b3print');window.print();return}
  if(action==='svg'){
   const svg=$('courseQR').firstElementChild.cloneNode(true);svg.setAttribute('width','1200');svg.setAttribute('height','1200');
   download(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}),'MoinSim_B3_'+active.label.replace(/[^\w-]/g,'_')+'.svg');return
  }
  if(action==='members'){
    const members=await call('members',{id:v});
    page('<h3>'+e(c.label)+' · Zugänge</h3><p>Die Kennung steht im persönlichen Zugang. Leistungen bleiben privat.</p>'+members.map(m=>'<div class="nav"><b>'+e(m.id.slice(0,8))+'</b><span>'+date(m.activated)+' bis '+date(m.expires)+'</span>'+(m.revoked?'Widerrufen':b('revoke:'+v+':'+m.id,'Widerrufen'))+'</div>').join('')+b('courses','Zurück'));return
  }
  if(['switch','rotate','revoke'].includes(action)){
    if(action==='switch'&&c.enabled&&!confirm('Diesen Lehrgang einschließlich bestehender Zugänge vorübergehend sperren?'))return;
    if(action==='rotate'&&!confirm('Bisherigen QR-Code ersetzen? Persönliche Zugänge bleiben gültig.'))return;
    if(action==='revoke'&&!confirm('Diesen persönlichen Zugang dauerhaft widerrufen?'))return;
    await call(action,{id:v,enabled:!c.enabled,member:id});await load('courses');
    if(action==='rotate')qr(data.courses.find(x=>x.id===v));return
  }
  if(action==='new')return formCase(null);
  if(action==='editor'||action==='card'){
   const x=await call('read',{no:Number(v)});
   if(action==='editor')return formCase(x);
   page('<h3>'+e(x.body.title)+'</h3><p>'+e(x.body.story)+'</p>'+(x.body.patients?.length?'<h3>Übungspersonen</h3>'+x.body.patients.map(p=>'<p><b>'+e(p.role)+'</b> · '+e(p.name)+' ('+e(p.age)+') · '+e(profiles[p.profile])+' · bei Bild '+x.no+'.'+e(p.view)+'<br>„'+e(p.story)+'“<br>'+e([p.bleeding,p.injury].filter(Boolean).join(' '))+'</p>').join('')+'<h3>Beobachtungen</h3>':'')+x.feedback.points.map(s=>'<p>'+e(s)+'</p>').join('')+levels.map((l,i)=>'<p><b>'+l+'</b><br>'+e(x.feedback.guide[i])+'</p>').join('')+b('library','Zurück'));return
  }
  if(action==='publish'){
   const x=data.cases.find(x=>x.no===Number(v));
   if(!x.published)return formCase(await call('read',{no:x.no}));
   if(confirm('Lage für alle Lehrgänge ausblenden?')){await call('publish',{no:x.no,rev:x.rev,published:false});await load('library')}
  }
 }
 panel.onclick=ev=>{
  const btn=ev.target.closest('[data-b3]');
  if(!btn||busy)return;
  if(dirty&&!confirm('Ungespeicherte Eingaben verwerfen und die Ansicht wechseln?'))return;
  run(()=>act(btn.dataset.b3))
 };
 window.addEventListener('afterprint',()=>document.body.classList.remove('b3print'));
 return {
  open(){if(!data){nav();run(()=>load())}},
  canLeave(){return !dirty||confirm('Abmelden und ungespeicherte Eingaben im Selbsttraining verwerfen?')},
  clear(){
   session++;searchTerm='';busy=false;edited(false);panel.removeAttribute('aria-busy');
   view.replaceChildren();active=data=draft=null;tab='library';notices();document.body.classList.remove('b3print')
  }
 }
};
