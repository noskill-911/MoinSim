window.mountB3 = function(call){
 'use strict';
 const {esc:e,number:num,date,button:b,asset,as64,download,copy}=B3;
 const $=id=>document.getElementById(id),panel=$('b3admin'),view=$('b3view'),message=$('b3notice');
 const scopes={all:'Gesamter Bestand',th:'Führungsvorgang',tactic:'Taktische Ausrichtung',custom:'Eigene Auswahl'};
 const levels=['Lernziel','Einspielzeitpunkt','Kriterium 1','Kriterium 2','Kriterium 3','Vertretbare Alternative','Kritischer Prüfpunkt','Reflexionsfrage'];
 let data,busy=false,tab='library',draft,active,dirty=false,session=0,searchTerm='',versionFilter='all';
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
  const id=session,next=await call('list',{});
  if(id!==session)return;
  data=next;tab=where;nav();
  if(tab==='library')return library();
  if(tab==='files')return files();
  page('<div class="line">'+b('create','Lehrgang anlegen',true)+b('courses','Aktualisieren')+'</div><p>Neue Durchläufe verwenden die aktuelle Freigabe. Begonnene Durchläufe behalten ihren Stand. Drei Kalendermonate je Zugang ab Aktivierung. Alle Zeitangaben gelten für Hamburg.</p>'+
   (data.courses.length?data.courses.map(c=>{
    const now=Date.now(),state=!c.enabled?'Deaktiviert':now<Date.parse(c.opens)?'Geplant':c.stops&&now>=Date.parse(c.stops)?'Beendet':now>=Date.parse(c.enroll_until)?'Anmeldung beendet':'Freigeschaltet';
    return '<article class="tile"><span class="tag">'+state+' · '+e(scopes[c.scope])+'</span><h3>'+e(c.label)+'</h3>'+packageSummary(c)+'<div>'+c.used+' / '+c.seats+' Plätze belegt</div><p>Anmeldung vom '+date(c.opens)+' bis '+date(c.enroll_until)+' Uhr'+(c.stops?'<br>Lehrgangsende am '+date(c.stops)+' Uhr':'')+'</p><div class="line">'+b('qr:'+c.id,'QR anzeigen',true)+b('copyCourse:'+c.id,'Link kopieren')+b('members:'+c.id,'Zugänge')+b('edit:'+c.id,'Bearbeiten')+'</div><p class="courseStatus" role="status" hidden></p><details class="courseRisk"><summary>Freigabe ändern</summary>'+b('switch:'+c.id,c.enabled?'Lehrgang deaktivieren':'Lehrgang aktivieren')+'</details></article>'
   }).join('<br>'):'<p class="hint">Legt euren ersten Lehrgang an und zeigt den QR-Code am Ende des Unterrichts.</p>'))
 }
 function stamp(v){
  if(!v)return '';
  const d=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(v)).map(x=>[x.type,x.value]));
  return d.year+'-'+d.month+'-'+d.day+'T'+d.hour+':'+d.minute
 }
 const field=(k,l,v='',type='text',more='')=>'<label>'+e(l)+(type==='area'?'<textarea name="'+k+'" '+more+'>'+e(v)+'</textarea>':'<input type="'+type+'" name="'+k+'" value="'+e(v)+'" '+more+'>')+'</label>';
 const options=(k,l,values,v)=>'<label>'+l+'<select name="'+k+'">'+Object.entries(values).map(([id,t])=>'<option value="'+id+'" '+(v===id?'selected':'')+'>'+e(t)+'</option>').join('')+'</select></label>';
 function courseSelection(c){
  const activeCases=data.cases.filter(x=>x.published).sort((a,b)=>a.no-b.no);
  const selected=new Set(c?.scope==='custom'?c.case_nos||[]:[]);
  const liveNumbers=new Set(activeCases.map(x=>x.no));
  const retained=[...selected].filter(n=>!liveNumbers.has(n)).sort((a,b)=>a-b);
  return {activeCases,selected,retained}
 }
 function packageSummary(c,qrView=false){
  if(c.scope!=='custom')return qrView?'<strong>'+e(scopes[c.scope])+'</strong>':'';
  const {activeCases,selected,retained}=courseSelection(c);
  const active=activeCases.filter(x=>selected.has(x.no));
  const label=active.length?(active.length===1?'Lage ':'Lagen ')+active.map(x=>num(x.no)).join(', '):'Derzeit keine Lage verfügbar';
  if(qrView)return '<strong>'+label+'</strong>';
  return '<div class="bvPackageSummary">'+(active.length?
    '<details><summary>'+label+'</summary><ul>'+active.map(x=>'<li>'+num(x.no)+' · '+e(x.title)+'</li>').join('')+'</ul></details>':
    '<p class="warn">'+label+'. Bitte die Auswahl bearbeiten.</p>')+
    (retained.length?'<small>Derzeit ausgeblendet · '+retained.map(num).join(', ')+'</small>':'')+'</div>'
 }
 function coursePicker(c){
  const {activeCases,selected,retained}=courseSelection(c);
  const check=(no,title)=>'<label><input type="checkbox" name="case_nos" value="'+no+'" '+(selected.has(no)?'checked':'')+'><span><b>'+num(no)+'</b> · '+e(title)+'</span></label>';
  const group=key=>{
    const cases=activeCases.filter(x=>x.group===key);
    if(!cases.length)return '';
    return '<section class="bvPickGroup" aria-labelledby="bvGroup-'+key+'">'+
      '<div class="bvGroupHead"><h4 id="bvGroup-'+key+'">'+scopes[key]+'</h4><div>'+
      [['all','Alle'],['none','Keine']].map(([value,label])=>'<button type="button" class="action-secondary" data-pick="'+value+'" aria-label="'+scopes[key]+' · '+(value==='all'?'Alle auswählen':'Auswahl aufheben')+'" >'+label+'</button>').join('')+
      '</div></div>'+cases.map(x=>check(x.no,x.title)).join('')+'</section>'
  };
  return '<fieldset id="bvPackage" hidden disabled><legend>Eigene Auswahl</legend>'+
   '<p>Wähle die Lagen für diesen Lehrgang. Weitere Lagen kannst du später ergänzen.</p>'+
   '<div id="bvReuse" hidden><label>Lehrgang als Vorlage<select id="bvSource"></select></label>'+
   '<button type="button" class="action-secondary" id="bvApply">Lagenauswahl übernehmen</button>'+
   '<p class="hint" id="bvReuseHint" role="status">Nur die aktuell freigegebenen Lagen werden übernommen. Fristen, Zugänge und Lernstände bleiben getrennt.</p></div>'+
   '<p id="bvCount" aria-live="polite"></p>'+
   '<div class="bvPickGrid">'+group('th')+group('tactic')+'</div>'+
   (retained.length?'<section class="bvRetained"><h4>Derzeit ausgeblendet</h4><p>Markierte Lagen bleiben im Lehrgang und sind nach erneuter Freigabe wieder verfügbar. Entferne den Haken, um sie aus der Auswahl zu nehmen.</p>'+
    retained.map(no=>check(no,data.cases.find(x=>x.no===no&&x.rev)?.title||'Zurzeit nicht verfügbar')).join('')+'</section>':'')+
   '</fieldset>'
 }
 function wireCoursePicker(form){
  const pack=$('bvPackage'),scope=form.elements.scope,count=$('bvCount');
  const choices=[...pack.querySelectorAll('.bvPickGroup input')];
  function update(){
   const custom=scope.value==='custom';
   pack.hidden=pack.disabled=!custom;
   const n=choices.filter(x=>x.checked).length;
   count.textContent=!choices.length?'Es stehen derzeit keine freigegebenen Lagen zur Verfügung.':n+' von '+choices.length+' freigegebenen Lagen ausgewählt.'+(n?'':' Wähle mindestens eine Lage.');
   count.className=n?'hint':'warn';
   form.querySelector('button[type="submit"]').disabled=custom&&!n;
   return !custom||n>0
  }
  const templates=data.courses.filter(c=>c.id!==active?.id&&c.scope==='custom'&&c.case_nos?.length);
  if(templates.length){
   $('bvReuse').hidden=false;
   const source=$('bvSource');
   for (const c of templates) source.add(new Option(c.label+' · '+c.case_nos.map(num).join(', '),c.id));
   $('bvApply').onclick=()=>{
    const template=templates.find(c=>String(c.id)===source.value);
    if(!template)return;
    const wanted=new Set(template.case_nos.map(Number));
    const matches=choices.filter(x=>wanted.has(Number(x.value)));
    if(!matches.length){$('bvReuseHint').textContent='Keine Lage dieser Vorlage ist freigegeben. Deine Auswahl bleibt erhalten.';return}
    for(const x of choices)x.checked=wanted.has(Number(x.value));
    $('bvReuseHint').textContent=matches.length+' von '+wanted.size+' Lagen übernommen. Ausgeblendete Lagen im aktuellen Lehrgang bleiben unverändert.';
    edited(true);update()
   }
  }
  scope.onchange=pack.onchange=update;
  pack.onclick=ev=>{
   const button=ev.target.closest('[data-pick]');
   if(!button)return;
   for(const input of button.closest('.bvPickGroup').querySelectorAll('input'))input.checked=button.dataset.pick==='all';
   edited(true);update()
  };
  update();
  return update
 }
 function form(c){
  active=c;
  page('<h3>'+(c?'Lehrgang bearbeiten':'Neuer Lehrgang')+'</h3><form id="b3course">'+field('label','Lehrgang',c?.label,'text','required maxlength="90" placeholder="z. B. 18. LLG 2.1"')+
   '<div class="grid">'+options('scope','Freigegebene Lagen',scopes,c?.scope)+field('seats','Plätze',c?.seats||24,'number','min="1" max="500" required')+
   field('opens','Freigabe ab',stamp(c?.opens||Date.now()),'datetime-local','required')+field('enroll_until','Neue Aktivierungen bis',stamp(c?.enroll_until||Date.now()+604800000),'datetime-local','required')+'</div>'+
   field('stops','Festes Lehrgangsende (optional)',stamp(c?.stops),'datetime-local')+coursePicker(c)+
   (c?'<p class="hint">Die Auswahl gilt sofort für bestehende Zugänge. Entfernte Lagen lassen sich auch in laufenden Versuchen nicht mehr aufrufen. Der Lehrgangs-QR bleibt gültig.</p>':'')+
   '<p>Hamburger Ortszeit. Der Anmeldeschluss betrifft nur neue Plätze. Ein festes Ende verkürzt auch laufende Zugänge. Ohne Enddatum bleiben sie drei Monate ab Aktivierung gültig.</p><div class="line">'+b('courses','Abbrechen')+'<button type="submit">'+(c?'Änderungen speichern':'Anlegen und QR anzeigen')+'</button></div></form>');
  const validate=wireCoursePicker($('b3course'));
  const requestId=c?null:crypto.randomUUID();
  $('b3course').onsubmit=ev=>{
   ev.preventDefault();
   if(!validate())return;
   const fields=new FormData(ev.target),p=Object.fromEntries(fields);
   if(p.scope==='custom')p.case_nos=fields.getAll('case_nos').map(Number).sort((a,b)=>a-b);
   if(!p.label.trim()||p.opens>=p.enroll_until||(p.stops&&p.stops<p.enroll_until))return notices('Bitte Namen, Freigabe und Fristen prüfen.');
   run(async()=>{
     const id=session;
     if(c)p.id=c.id;else p.request_id=requestId;
     const result=await call(c?'edit':'create',p);
     if(id!==session)return;
     // A confirmed save must not be repeated when refreshing the list fails.
     const savedId=c?.id||result.id;
     page('<h3>'+e(p.label)+' · gespeichert</h3><p>Der Lehrgang ist gespeichert. Du kannst den Stand erneut laden.</p>'+
       b(c?'courses':'savedQR:'+savedId,c?'Lehrgänge laden':'QR-Code laden',true));
     if(c)await load('courses');else await savedQR(savedId)
   })
  }
 }
 async function savedQR(id){
   const currentSession=session;
   await load('courses');
   if(currentSession!==session)return;
   const course=data.courses.find(x=>x.id===id);
   if(course)qr(course);else notices('Der gespeicherte Lehrgang fehlt in der Liste. Bitte aktualisieren.')
 }
 function courseLink(c){
  const u=new URL('b3.html?v=22',location.href);u.hash='kurs='+c.invite;return u;
 }
 function qr(c){
  active=c;
  const u=courseLink(c);
  page('<section class="qr"><div class="tag">MOINSIM · B3 – FÜHRUNGSTRAINING TH</div><h2>'+e(c.label)+'</h2>'+packageSummary(c,true)+'<p>'+(c.enabled?'':'Deaktiviert · ')+'Anmeldung vom '+date(c.opens)+' bis '+date(c.enroll_until)+' Uhr</p><div id="courseQR"></div><p>Mit der Kamera scannen, Zugang aktivieren und persönlichen Link speichern.</p><small>Drei Monate ab Aktivierung'+(c.stops?', längstens bis '+date(c.stops)+' Uhr':'')+'</small><input id="courseURL" aria-label="Lehrgangslink" readonly value="'+e(u.href)+'"></section><div class="line">'+b('copy','Link kopieren')+b('svg','QR für Präsentation ↓',true)+b('print','Drucken')+b(tab,tab==='library'?'Zurück zu den Lagen':'Zur Übersicht')+'</div><p id="qrStatus" role="status" hidden></p><details class="courseRisk"><summary>QR-Code ersetzen</summary><p>Damit werden alle bisher verteilten Lehrgangs-QR-Codes dieses Lehrgangs ungültig. Persönliche Zugänge bleiben erhalten.</p>'+b('rotate:'+c.id,'Bisherigen QR-Code ersetzen')+'</details>');
  const code=window.qrcode(0,'M');code.addData(u.href);code.make();
  $('courseQR').innerHTML=code.createSvgTag({cellSize:8,margin:32,scalable:true});
  const section=view.querySelector('.qr');
  section.tabIndex=-1;section.focus({preventScroll:true});
  section.scrollIntoView({block:'start'});
 }
 const stage=d=>d.review?'Zur Prüfung':'In Bearbeitung';
 const status=(text,kind='')=>'<span class="bvBadge '+kind+'">'+e(text)+'</span>';
 const released=x=>status((x.published?'Online':'Archiviert')+' · V'+x.rev,x.published?'bvLive':'');
 const draftStatus=d=>status(stage(d)+' · V'+d.rev,d.review?'bvReview':'bvDraft');
 const previewLink=(no,isDraft=false,label='Vorschau')=>'<a class="action" href="b3.html?v=22#vorschau='+no+(isDraft?'&amp;draft=1':'')+'" target="_blank" rel="noopener" aria-label="'+e(label)+' für Lage '+num(no)+' in neuem Tab">'+e(label)+' ↗</a>';
 const editLabel=x=>x.draft?(x.draft.review?'Prüfen und bearbeiten':'Entwurf bearbeiten'):x.published?'Neue Fassung':'Bearbeiten';
 const versionArgs=x=>({no:x.no,rev:x.live_rev??x.rev,token:x.draft?.token??null});
 function caseCard(x){
  const current=x.rev>0,d=data.editor&&x.draft;
  const tags=[x.published?'online':current?'archived':'',d?(d.review?'review':'draft'):''].filter(Boolean).join(' ');
  const info=['Lage '+num(x.no),x.title,scopes[x.group],d?.title,scopes[d?.group]].join(' ');
  return '<article class="tile msCase" data-no="'+e(x.no)+'" data-search="'+e(info)+'" data-versions="'+tags+'">'+
   '<div class="bvBadges"><span class="tag">LAGE '+num(x.no)+'</span>'+(current?released(x):'')+'</div><h4>'+e(x.title)+'</h4>'+
   (d?'<div class="bvSub">'+draftStatus(d)+(d.title!==x.title?'<small>'+e(d.title)+'</small>':'')+'</div>':'')+
   '<div class="line">'+previewLink(x.no,!current,!current?'Entwurf':d?'Vorschau V'+x.rev:'Vorschau')+b('card:'+x.no,'Ausbilderkarte')+'</div>'+
   (current&&x.published&&((x.no===10&&x.rev===4)||(x.no===12&&x.rev===2))?
      '<a class="pilotEntry" href="b3-pilot.html#vorschau='+x.no+'" target="_blank" rel="noopener">Lageentwicklung testen ↗</a>':'')+
    (data.editor?'<details><summary>Verwalten</summary><div class="line">'+b('editor:'+x.no,editLabel(x),true)+b('versions:'+x.no,'Versionen')+
    (d&&current?previewLink(x.no,true,'Entwurf'):'')+'</div></details>':'')+'</article>'
 }
 async function checkCases(host){
  if(!host||!data?.editor)return;
  host.textContent='Lagen und Entwürfe werden geprüft …';
  try{
   const rows=await call('quality',{});
   if(!host.isConnected)return;
   const live=rows.filter(x=>!x.draft),flagged=rows.filter(x=>x.issues.length);
   const summary=live.length+' freigegeben · '+(rows.length-live.length)+' Entwürfe · '+
     (flagged.length?flagged.length+' mit Prüfbedarf':'keine technischen Auffälligkeiten');
   const line=x=>'Lage '+num(x.no)+' · '+(x.draft?'Entwurf ':'')+'V'+x.rev;
   if(flagged.length)view.querySelector('.msInfo')?.after(host);
   host.innerHTML='<details'+(flagged.length?' open':'')+'><summary>Qualitätsprüfung · '+e(summary)+'</summary>'+
    '<p>Geprüft werden Bildzuordnung, Dateien, Personen, Auskünfte und Freigabezeitpunkte. Taktische Plausibilität und Nutzungsrechte bitte gesondert beurteilen.</p>'+
    flagged.map(x=>'<section class="tile"><strong>'+e(line(x))+'</strong><ul>'+x.issues.map(t=>'<li>'+e(t)+'</li>').join('')+'</ul></section>').join('')+
    '<details><summary>Alle geprüften Fassungen</summary><ul>'+rows.map(x=>'<li>'+e(line(x))+' · '+x.views+' Hauptansichten · Kontakte '+x.people+' · Hinweise '+x.issues.length+'</li>').join('')+'</ul></details>'+
    b('quality','Erneut prüfen')+'</details>';
  }catch{
   if(host.isConnected)host.innerHTML='<p>Qualitätsprüfung derzeit nicht verfügbar.</p>'+b('quality','Erneut prüfen');
  }
 }
 function library(){
  const group=k=>{
   const list=data.cases.filter(c=>c.group===k);
   return list.length?'<section class="msGroup"><h3>'+scopes[k]+' <small>('+list.length+')</small></h3><div class="grid msCases">'+list.map(caseCard).join('')+'</div></section>':''
  };
  const filter=data.editor?'<select id="bvFilter" aria-label="Lagen nach Status filtern">'+
    Object.entries({all:'Alle Stände',online:'Online',draft:'In Bearbeitung',review:'Zur Prüfung',archived:'Archiviert'}).map(([v,label])=>'<option value="'+v+'" '+(v===versionFilter?'selected':'')+'>'+label+'</option>').join('')+'</select>':'';
  const now=Date.now();
  const running=data.courses.filter(c=>c.enabled&&Date.parse(c.opens)<=now&&Date.parse(c.enroll_until)>now&&(!c.stops||Date.parse(c.stops)>now));
  const quick=running.length?
    '<div class="msQuick" role="group" aria-label="Lehrgangs-QR anzeigen"><strong>QR</strong>'+
    running.map(c=>b('qr:'+c.id,c.label)).join('')+'</div>':'';
  const shortcut=running.length>3?'<details><summary>QR-Codes der offenen Lehrgänge</summary>'+quick+'</details>':quick;
  page('<div class="msSearch"><input type="search" aria-label="Lagen nach Nummer, Titel oder Bereich filtern" id="b3search" placeholder="Nummer oder Titel" value="'+e(searchTerm)+'">'+filter+
    '<div class="msShortcuts">'+(data.editor?b('new','Neue Lage'):'')+b('library','Aktualisieren')+'</div></div>'+shortcut+
    '<p class="sub msInfo">Die Vorschau belegt keinen Platz im Lehrgang.</p>'+
    '<div class="hint" id="b3empty" role="status" hidden>Keine passende Lage. '+b('resetFilter','Filter löschen')+'</div>'+
    (data.cases.length?group('th')+group('tactic'):'<p class="hint">Noch keine Lagen vorhanden.</p>')+
    (data.editor?'<div id="b3quality" aria-live="polite"></div>':''))
  if(data.editor)checkCases($('b3quality'));
  const search=$('b3search');
  search.oninput=()=>{
    searchTerm=search.value;
    versionFilter=$('bvFilter')?.value||'all';
    const terms=search.value.toLowerCase().trim().split(/\s+/);
    let count=0;
    for(const group of view.querySelectorAll('.msGroup')){
      const cards=group.querySelectorAll('.msCase');
      let shown=0;
      for(const row of cards){
        const exact=terms.length===1&&/^\d+$/.test(terms[0]);
        const found=exact?Number(row.dataset.no)===Number(terms[0]):terms.every(word=>row.dataset.search.toLowerCase().includes(word));
        row.hidden=!(versionFilter==='all'||row.dataset.versions.split(' ').includes(versionFilter))||!found;
        if(!row.hidden)shown++
      }
      group.hidden=!shown;count+=shown;
      group.querySelector('h3 small').textContent='('+shown+(shown===cards.length?'':' von '+cards.length)+')'
    }
    $('b3empty').hidden=count>0||!data.cases.length
  };
  if($('bvFilter'))$('bvFilter').onchange=search.oninput;
  search.oninput()
 }
 const danger=(cmd,label)=>'<button type="button" class="action-danger" data-b3="'+e(cmd)+'">'+e(label)+'</button>';
 async function versions(x){
  const d=x.draft,history=x.rev?await call('history',{no:x.no}):[];
  page('<div class="bvHeading"><h3>Lage '+num(x.no)+' · Versionen</h3>'+b('library','Zur Lagenübersicht')+'</div>'+
    '<div class="grid">'+
    (x.rev?'<article class="tile">'+released(x)+'<h4>'+e(x.title)+'</h4><small>'+date(x.modified)+' Uhr</small>'+
      '<p>'+(x.published?'Neue Durchläufe starten mit dieser Fassung.':'Für Lehrgänge gesperrt. Du kannst die Lage im Editor erneut prüfen und freigeben.')+'</p>'+
      '<div class="line">'+previewLink(x.no)+(!d?b('editor:'+x.no,editLabel(x),true):'')+'</div></article>':'')+
    (d?'<article class="tile">'+draftStatus(d)+'<h4>'+e(d.title)+'</h4><small>'+date(d.modified)+' Uhr</small>'+
      '<p>Nur für die Redaktion. '+(d.review?'Die fachliche Prüfung steht aus.':'Du kannst weiterarbeiten oder die Fassung zur Prüfung vormerken.')+'</p>'+
      '<div class="line">'+previewLink(x.no,true,'Entwurf')+b('editor:'+x.no,editLabel(x),true)+'</div></article>':'')+'</div>'+
    '<h3>Frühere Versionen</h3>'+(history.length?'<p>Eine frühere Version lässt sich als Entwurf wiederherstellen. Die Freigabe erfolgt anschließend im Editor.</p>'+
      '<ul class="bvHistory">'+history.map(v=>'<li><div><strong>V'+v.rev+' · '+e(v.title)+'</strong><small>'+date(v.modified)+' Uhr</small></div>'+b('restore:'+x.no+':'+v.rev,'V'+v.rev+' als Entwurf übernehmen')+'</li>').join('')+'</ul>':'<p>Es gibt noch keine früheren Versionen.</p>')+
    (d||x.published?'<details><summary>Weitere Aktionen</summary>'+
      (d?'<p>Beim Verwerfen geht der gespeicherte Entwurf verloren.</p>'+danger('discard:'+x.no,'Entwurf verwerfen'):'')+
      (x.published?'<p>Archivieren sperrt die Lage für alle Lehrgänge, auch für laufende Durchläufe.</p>'+danger('archive:'+x.no,'Lage archivieren'):'')+'</details>':''))
 }
 async function mutateVersion(action,x,source){
  const args=versionArgs(x),title='Lage '+num(x.no);
  let result;
  if(action==='restore'){
    if(!confirm(title+' · V'+source+' als Entwurf übernehmen?'+(x.draft?' Der bisherige Entwurf wird ersetzt.':'')+(x.published?' V'+x.rev+' bleibt online.':'')))return;
    await call('restore',{...args,source});
    result='V'+source+' ist als Entwurf gespeichert. Bitte vor der Freigabe die Erkundung je Bild und die Personen prüfen.'
  }else if(action==='archive'){
    if(!confirm(title+' für alle Lehrgänge archivieren? Auch laufende Durchläufe werden gesperrt.'))return;
    await call('publish',{...args,published:false});
    result=title+' ist archiviert.'
  }else{
    if(!confirm(title+' · Entwurf V'+x.draft.rev+' endgültig verwerfen?'+(x.published?' V'+x.rev+' bleibt online.':'')))return;
    await call('discard',args);
    result='Entwurf verworfen.'
  }
  await load('library');notices(result)
 }
 const checklist=['Personen, Rollen, Positionen und verfügbare Kräfte stimmen in jeder Phase.','Fahrzeuge, Schäden und Spuren passen zusammen. Kennzeichen sind unleserlich. Firmen und Orte wurden auf Verwechslungen geprüft.','Befunde und Kontakte erscheinen erst zum vorgesehenen Zeitpunkt. Die Depesche nimmt keine Erkundungsergebnisse vorweg.','Herkunft, Nutzungsrechte und KI-Hinweise geprüft. Details bleiben auf Smartphone, Tablet, Desktop, Beamer und im Druck erkennbar.'];
 function checks(){return '<h3>Freigabeprüfung</h3><p>Für neue Bilder und Videos gilt der <a target="_blank" rel="noopener noreferrer" href="'+e(data.standard)+'">Bildstandard F0524 in Notion</a>. Die technische Prüfung des gespeicherten Entwurfs steht unter „Lagen &amp; Vorschau“.</p>'+checklist.map(t=>'<label><input type="checkbox" class="quality"> '+e(t)+'</label>').join('')}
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
 function imageSettings(x){
   const entries=Object.entries(x?.phaseImages||{}).filter(([slot])=>!slot.startsWith('work:'));
   if(!entries.length)return '';
   const names={trip:'Anfahrt',work:'Arbeitsphase',medic:'Rettungsdienst',handover:'Übergabe'};
   return '<details id="b3ImageSettings"><summary>Phasenbilder · '+entries.length+'</summary>'+
     '<p>Passende Bilder bleiben erhalten. Wenn du ein Bild oder die zugehörige Frage ersetzt, prüfe die Zuordnung vor dem Speichern. Änderungen gelten nur für die neue Fassung.</p>'+
     entries.map(([slot,img])=>{
       const [type,view,index]=slot.split(':');
       const where=names[type]||'Ansicht '+Number(view)+(type==='finding'?' · Auskunft '+(Number(index)+1):'');
       return options('image-'+e(slot),e(img.label)+' · '+where+(img.reveal?' · Schaltet weitere Auskünfte und Personen frei':''),{
         auto:'Automatisch übernehmen, wenn passend',keep:'Position geprüft · Bild beibehalten',
         remove:img.reveal?'Bild und Freigaberegel entfernen':'Bild in dieser Fassung entfernen'
       },'auto')
     }).join('')+'</details>'
 }
 function formCase(x){
  draft=x;
  const d=x?.body||{group:'th',media:[],nums:[],captions:[],findings:[]},f=x?.feedback||{guide:[],points:[]};
  const text=(k,l,required=false,type='text')=>field(k,l,d[k],type,required?'required':'');
  const liveRev=x?.live_rev??x?.rev??0;
  const phaseFields=d.phase?'<details open><summary>Arbeitsphase · Simulation</summary>'+
   '<p>Die vier Ansichten zeigen Ausgangslage, Detail, Rettungsdienst und Übergabe. Die Betreuung des ersten Patienten läuft bereits. Die Simulation nutzt zwei hinterlegte Zustände.</p>'+
   field('initialText','Bereits erteilte Aufträge',d.phase.initialText,'area','required')+
   field('phaseMessage','Meldung nach der Befehlsrunde',d.phase.change,'area','required')+
   field('arrivalDelay','Simulierte Sekunden bis zum Eintreffen',d.phase.delay,'number','min="1" max="3600" required')+
   '</details>':'';
  page('<form id="b3editor"><div class="bvHeading"><h3>'+(x?'Lage '+num(x.no)+' · Entwurf V'+(liveRev+1):'Neue Lage · Entwurf V1')+'</h3>'+
   (x?.draft?draftStatus(x.draft):'')+'</div>'+
   '<p class="hint">'+(x?.published?'V'+liveRev+' bleibt online, während du am Entwurf arbeitest. ':'Erst nach der Freigabe ist die Lage für Lehrgänge verfügbar. ')+
   '„Zur Prüfung“ markiert den Entwurf für die Redaktion. „Online freigeben“ gilt für neue Durchläufe.</p>'+
   '<div class="grid">'+field('n','Nummer',x?.no??'','number','required min="1" max="999" '+(x?'readonly':''))+options('group','Bereich',{th:scopes.th,tactic:scopes.tactic},d.group)+'</div>'+text('title','Titel für Ausbilder',true)+
   '<h3>Depesche · '+e(d.phase?.engine||'05-HLF-1')+'</h3><div class="grid">'+options('keyword','Einsatzstichwort',{THK:'THK',THY:'THY'},d.keyword||'THK')+text('units','Mitalarmierte Kräfte')+[['id','Einsatznummer'],['start','Einsatzbeginn'],['alarm','Alarmzeit'],['obj','Adressobjekt'],['street','Straße'],['city','PLZ und Ort'],['area','Stadtteil'],['route','Anfahrt'],['building','Gebäude'],['floor','Etage']].map(([k,l],i)=>text(k,l,i<6)).join('')+'</div>'+
   phaseFields+text('info',d.phase?'Einsatzmeldung':'Zusatzinformationen ohne Personenschäden',true,'area')+text('approach',d.phase?'Auftrag bei Übernahme':'Leitfrage auf der Anfahrt')+
   '<details'+(d.radio||d.medic||d.handover||d.endAtHandover?' open':'')+'><summary>Führungsvorgang · optionale Einspielungen</summary>'+
   text('radio',d.phase?'Bisherige Rückmeldung':'Funkspruch auf der Anfahrt (beide Modi)',false,'area')+
   text('medic','Eigener Schritt zur Einweisung des Rettungsdienstes',false,'area')+
   text('handover','Aufgabe bei Übergabe an den Führungsdienst',false,'area')+
   '<label><input type="checkbox" name="endAtHandover" '+(d.endAtHandover?'checked':'')+'> Nach der Übergabe direkt zur Nachbesprechung</label></details>'+
   imageSettings(x)+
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
   '<div class="nav bvSave">'+b('library','Abbrechen')+
    '<button type="submit" class="action-secondary" value="draft">Entwurf speichern</button>'+
    '<button type="submit" class="action-secondary" value="review">Zur Prüfung</button>'+
    '<button type="submit" value="publish">Online freigeben</button></div></form>');
  wirePeople(d);
  $('b3editor').onsubmit=ev=>{
   ev.preventDefault();
   const form=ev.target,mode=ev.submitter?.value||'draft';
   if(mode==='publish'){
    const missing=form.querySelector('.quality:not(:checked)');
    if(missing){notices('Bitte die Freigabeprüfung abschließen.');missing.focus();return}
    if(!confirm('Lage '+num(form.elements.n.value)+' · V'+(liveRev+1)+' jetzt für neue Durchläufe freigeben?'+(x?.published?' Begonnene Durchläufe behalten ihre bisherige Version.':'')))return
   }
   run(async()=>{
    form.inert=true;
    try{await saveCase(new FormData(form),mode)}
    finally{form.inert=false}
   })
  }
 }
 async function saveCase(form,mode){
  const get=k=>String(form.get(k)||'').trim();
  const lines=k=>get(k).split('\n').map(l=>l.trim()).filter(Boolean);
  const old=draft?.body,d={media:[],nums:[],zoom:[],captions:[],findings:[],event:!!form.get('event')};
  for(const name of ['title','group','id','start','alarm','obj','street','city','area','route','building','floor','info','approach','keyword','units','radio','medic','handover','story','change','facts','task'])d[name]=get(name);
  d.endAtHandover=form.has('endAtHandover');
  if(old?.phase){
    if(d.group!=='th'||!d.endAtHandover)throw new Error('Arbeitsphase als TH mit Abschluss bei Übergabe erhalten.');
    const delay=Number(get('arrivalDelay'));
    if(!Number.isInteger(delay)||delay<1||delay>3600||!get('initialText')||!get('phaseMessage'))throw new Error('Zeit und Meldungen der Arbeitsphase prüfen.');
    d.phase={...old.phase,delay,initialText:get('initialText'),change:get('phaseMessage')};
  }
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
   d.media.push(ref);d.nums.push(n);d.zoom.push(f?.size?0:old?.zoom?.[i]||0);d.captions.push(get('cap'+i))
  }
  if(d.phase&&(d.media.length!==4||d.nums.some((v,i)=>v!==old.nums[i])))throw new Error('In der Arbeitsphase die vier Bildpositionen erhalten.');
  if(d.phase&&(d.patients?.length!==1||d.patients[0].view!==d.nums[0]||!d.medic||!d.handover||!d.findings.some(row=>row[2]===d.nums[1])))throw new Error('Für die Arbeitsphase werden eine Person im ersten Bild, ein Detailbefund, Einweisung und Übergabe benötigt.');
  if(d.media.length<2)throw new Error('Mindestens zwei Ansichten ergänzen.');
  if(d.patients?.some(p=>!d.nums.includes(p.view)))throw new Error('Jede Person braucht eine vorhandene Bildnummer.');
  const clip=form.get('video');
  if(clip?.size)d.video=await upload(clip);else if(!form.has('removevideo')&&old?.video)d.video=old.video;
  const no=Number(get('n')),live=mode==='publish',review=mode==='review';
  const base=draft?versionArgs(draft):{no,rev:0,token:null};
  const imageDecisions=Object.fromEntries(Object.keys(draft?.phaseImages||{}).map(slot=>[slot,get('image-'+(slot.startsWith('work:')?'work':slot))]));
  if(Object.entries(imageDecisions).some(([slot,v])=>v==='remove'&&draft.phaseImages[slot].reveal)
     && !confirm('Ohne dieses Bild sind Personen und Auskünfte der Ansicht sofort sichtbar. Freigaberegel wirklich entfernen?'))return;
  try{
    await call('save',{...base,body:d,published:live,review,imageDecisions,feedback:{points:lines('points'),guide:levels.map((_,i)=>get('g'+i))}});
  }catch(err){
    if(err.message.startsWith('Phasenbild')&&$('b3ImageSettings'))$('b3ImageSettings').open=true;
    throw err
  }
  const title='Lage '+num(no)+' · V'+(base.rev+1);
  const result=title+(live?' ist online.':review?' steht zur Prüfung bereit.':' ist als Entwurf gespeichert.')+
    (!live&&draft?.published?' V'+base.rev+' bleibt online.':'');
  page('<p class="hint">'+e(result)+'</p>'+b('library','Zur Lagenübersicht'));
  await load('library');notices(result)
 }
 function files(){
  page('<h3>Downloadarchiv · F0524 · V10</h3><p>Offline-Stand vom 13.12.2026. Spätere Änderungen stehen im Online-Training bereit. Heruntergeladene Kopien bleiben auch nach Kursende verwendbar.</p><p class="hint">Für befristetes Training nur den Lehrgangs-QR verteilen. Ausbilderkarten, Übungsleitung und Quellen bleiben intern.</p>'+
   '<p>Medienstand 15.12.2026 · Die KI-generierten Übungsszenen zeigen fiktive Personen. Die Downloadfassungen enthalten die überarbeiteten Kennzeichen. Frühere Kopien bitte neu herunterladen.</p>'+
   (data.editor?b('origins','Bildnachweise anzeigen')+'<div id="mediaReport"></div>':'')+
   data.files.map((file,i)=>'<div class="nav"><strong>'+e(file)+'</strong>'+b('file:'+i,'Herunterladen ↓')+'</div>').join('')+'<div id="saveFile"></div>')
 }
 async function origins(){
  const host=$('mediaReport');
  if(!host||!data.editor)return;
  const rows=await call('media_report',{});
  if(!host.isConnected)return;
  const types={ai:'KI-generiert',edited:'KI-bearbeitet',photo:'Fotografie'};
  const persons={fictional:'Fiktive Personen',released:'Personenfreigabe dokumentiert',none:'Keine Personen'};
  const rights={open:'Prüfung offen',cleared:'Freigabe dokumentiert',hold:'Gesperrt'};
  host.innerHTML='<h4>Bildnachweise · '+rows.length+' Medien</h4><p>Die Herkunft und die Nutzungsrechte werden getrennt erfasst. Eine KI-Angabe allein ist keine Freigabe.</p>'+
   b('origins-export','Nachweise speichern')+rows.map(r=>{
    const id=r.id.length>22?r.id.slice(0,12)+'…':r.id;
    return '<details><summary>'+e(r.cases?'Lage '+r.cases.map(num).join(', '):'Ohne aktuelle Zuordnung')+' · '+e(id)+' · '+e(types[r.origin]||'Herkunft offen')+' · '+e(rights[r.rights]||'Ungeprüft')+'</summary>'+
      '<p>'+e(persons[r.people]||'Personenbezug offen')+' · '+e(r.checked_on||'Kein Prüfdatum')+'</p><p>'+e(r.evidence||'Kein Nachweis hinterlegt.')+'</p>'+
      '<p>'+e(r.rights_note||'')+'</p><p>Original · SHA-256 <code>'+e(r.digest)+'</code></p>'+
      (r.output?'<p>'+e(r.purpose)+' · SHA-256 <code>'+e(r.output)+'</code></p>':'')+'</details>'
   }).join('');
  host.querySelector('[data-b3="origins-export"]').onclick=ev=>{
   ev.stopPropagation();
   download(new Blob([JSON.stringify(rows,null,2)],{type:'application/json'}),'MoinSim_Bildnachweise.json')
  }
 }
 async function fileDownload(name){
  const bar=$('saveFile');bar.textContent='Datei wird geladen …';bar.scrollIntoView({block:'nearest'});
  let blob=await asset(call,name,{},(i,n)=>{bar.textContent='Lade '+i+' / '+n});
  if(name.endsWith('.html')){
   const template=await blob.text(),keys=Array.from(new Set([...template.matchAll(/@@M:([\w.-]+)@@/g)].map(m=>m[1]))),media=new Map();
   let index=0;
   async function loadNext(){while(index<keys.length){
    const k=keys[index++],file=await asset(call,k);
    media.set(k,{mime:file.type,content:await as64(file)});bar.textContent='Offline-Medien · '+media.size+' / '+keys.length
   }}
   await Promise.all([loadNext(),loadNext(),loadNext()]);
   const html=template.replace(/data:[\w/.-]+;base64,@@M:([\w.-]+)@@/g,(_,k)=>{
    const {mime,content}=media.get(k);
    return 'data:'+mime+';base64,'+content
   });
   if(html.includes('@@M:'))throw Error('Offline-Ausgabe unvollständig.');
   blob=new Blob([html],{type:'text/html'})
  }
  if(!bar.isConnected)return;
  bar.textContent='Datei bereit. ';const a=document.createElement('a');a.textContent='Erneut speichern';a.href=URL.createObjectURL(blob);a.download=name;bar.append(a);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),300000)
 }
 async function act(cmd){
  const [action,v,id]=cmd.split(':'),c=data?.courses.find(x=>x.id===v);
  if(['courses','files','library'].includes(action))return load(action);
  if(action==='resetFilter'){
    if($('bvFilter'))$('bvFilter').value='all';
    $('b3search').value='';$('b3search').oninput();$('b3search').focus();return;
  }
  if(action==='file')return fileDownload(data.files[Number(v)]);
  if(action==='origins')return origins();
  if(action==='quality')return checkCases($('b3quality'));
  if(action==='create'||action==='edit')return form(c);
  if(action==='savedQR')return savedQR(v);
  if(action==='qr'){
    const id=session,latest=await call('list',{});
    if(id!==session)return;
    const updated=latest.courses.find(x=>x.id===v);
    if(!updated)return notices('Dieser Lehrgang ist nicht mehr verfügbar. Bitte aktualisieren.');
    data=latest;return qr(updated);
  }
  if(action==='copyCourse'){
    const id=session,link=courseLink(c).href;
    try{
      await navigator.clipboard.writeText(link);
      if(id!==session)return;
      const note=Array.from(view.querySelectorAll('[data-b3]')).find(el=>el.dataset.b3===cmd)?.closest('article')?.querySelector('.courseStatus');
      if(note){note.hidden=false;note.textContent='Lehrgangslink kopiert.'}
    }catch{
      if(id!==session)return;
      qr(c);$('courseURL').focus();$('courseURL').select();
      $('qrStatus').hidden=false;$('qrStatus').textContent='Der Link ist markiert. Bitte kopieren.';
    }
    return;
  }
  if(action==='copy'){
    const note=$('qrStatus');
    note.textContent=await copy($('courseURL'));note.hidden=false;return;
  }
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
    if(action==='rotate'&&!confirm('QR-Code für „'+c.label+'“ ersetzen? Bereits verteilte Lehrgangs-QR-Codes werden ungültig.'))return;
    if(action==='revoke'&&!confirm('Diesen persönlichen Zugang dauerhaft widerrufen?'))return;
    await call(action,{id:v,enabled:!c.enabled,member:id});await load('courses');
    if(action==='rotate')qr(data.courses.find(x=>x.id===v));return
  }
  if(action==='new')return formCase(null);
  const item=data.cases.find(x=>x.no===Number(v));
  if(action==='versions'&&data.editor)return versions(item);
  if(['archive','restore','discard'].includes(action)&&data.editor)return mutateVersion(action,item,Number(id));
  if(action==='editor'||action==='card'){
   const useDraft=Boolean(item.draft&&(action==='editor'||!item.rev));
   const x=await call('read',{no:item.no,...(useDraft?{draft:true}:{})});
   if(action==='editor'){
    if((x.draft?.token??null)!==(item.draft?.token??null))throw new Error('Der Entwurf wurde inzwischen geändert. Bitte die Lagenübersicht aktualisieren.');
    return formCase(x)
   }
   page('<div class="bvBadges">'+(useDraft?draftStatus(x.draft):released(x))+'</div><h3>'+e(x.body.title)+'</h3><p>'+e(x.body.story)+'</p>'+(x.body.patients?.length?'<h3>Übungspersonen</h3>'+x.body.patients.map(p=>'<p><b>'+e(p.role)+'</b> · '+e(p.name)+' ('+e(p.age)+') · '+e(profiles[p.profile])+' · bei Bild '+x.no+'.'+e(p.view)+'<br>„'+e(p.story)+'“<br>'+e([p.bleeding,p.injury].filter(Boolean).join(' '))+'</p>').join('')+'<h3>Beobachtungen</h3>':'')+x.feedback.points.map(s=>'<p>'+e(s)+'</p>').join('')+levels.map((l,i)=>'<p><b>'+l+'</b><br>'+e(x.feedback.guide[i])+'</p>').join('')+b('library','Zurück'));return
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
   session++;searchTerm='';versionFilter='all';busy=false;edited(false);panel.removeAttribute('aria-busy');
   view.replaceChildren();active=data=draft=null;tab='library';notices();document.body.classList.remove('b3print')
  }
 }
};
