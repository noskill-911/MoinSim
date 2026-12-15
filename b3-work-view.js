// UI shared by the B3 client and the isolated instructor rehearsal.
window.B3WorkView=function(root,d,api){
 'use strict';
 const {esc:e,download}=B3,c=d.phase,m=B3WorkEngine(c),clock=m.clock;
 const btn=(id,label,primary=false)=>'<button type="button" class="'+(primary?'':'action-secondary')+'" data-work="'+e(id)+'">'+e(label)+'</button>';
 const get=id=>root.querySelector('#wp-'+id), notes=['Was ist Ihnen gelungen?','Was fiel Ihnen schwer?','Was würden Sie anders machen?'];
 const aspects=['Welche Information fehlte Ihnen zunächst?','Welche Gefahr wirkte auf wen und wodurch? Was hatte Vorrang?',
 'Welche Schutzwirkung haben Sie überprüft? Wie war die Versorgung sichergestellt?',
 'Welche eigenen Aufgaben und Truppaufträge waren gleichzeitig möglich?',
 'Was hat sich seit der letzten Meldung geändert? Welche Nachforderung war begründet?',
 'Was musste der Rettungsdienst wissen? Welche offenen Aufgaben haben Sie dem C-Dienst übergeben?'];
 const ratings=['Sicher beherrscht','Überwiegend sicher beherrscht','Teilweise beherrscht','Nicht sicher beherrscht'];
 const fields=(labels,prefix)=>labels.map((t,i)=>'<label>'+e(t)+'<textarea rows="2" id="wp-'+prefix+i+'" maxlength="1500"></textarea></label>').join('');
 const details=(title,body)=>'<details><summary>'+e(title)+'</summary>'+body+'</details>';
 const list=arr=>'<ul>'+arr.map(t=>'<li>'+e(t)+'</li>').join('')+'</ul>';
 const intro='<p><b>'+e(d.keyword)+' · '+e(d.street)+'</b><br>'+e(d.info)+'</p><p>'+e(d.start)+' · '+e(c.weather)+'</p><p><strong>Florian Hamburg '+e(c.engine)+'</strong> · Stärke '+e(c.strength)+'</p><p>'+e(d.story)+'</p><p>'+e(c.initialText)+'</p><strong>Bereits alarmiert</strong><p>'+e(d.units)+'</p><strong>Letzte Rückmeldung an die RLST</strong><p>'+e(d.radio)+'</p>';
 const recon=B3Recon();
 const forces=B3Overview.board(()=>B3Overview.work(m,c.units));
 const dispatch=B3Dispatch({engine:m});
 let patient=null,crew=null,job=null,report='';
 // In the takeover scenario the first crew is already treating the driver.
 function followCrew(){
   if(!api.person)return;
   const current=m.active()?m.latest('care'):null;
   if(job===current)return;
   job=current;crew?.stop();report='';
   if(!job)return;
   const name=c.units[job.unit];
   report=name+' · Rückmeldung ausstehend';
   const observer=crew=B3Crew(api.person,label=>{
     report=name+' meldet · '+label;
     if(get('crew'))get('crew').textContent=report;
     m.record(report,'report',true);
   });
   api.person({op:'care',path:'medical'}).then(observer.observe).catch(()=>{
     if(stopped||crew!==observer)return;
     report='Rückmeldung nicht verfügbar. Patientenansicht erneut öffnen.';
     if(get('crew'))get('crew').textContent=report;
     job=null;
   });
 }
 const cache=new Map(), answers=new Map(),asked=new Set();
 const explored=()=>answers.has('detail')&&[...answers.keys()].every(k=>k==='detail'||asked.has(k));
 const canSummarize=()=>guide&&explored()&&!recon.shown();
 let guide=api.guide, stopped=false, busy=false, revision=0, panel='', unit=0, flash='',feedback=null,reflection=[],questionList=[],idx=0;
 const help=(title,body)=>guide?details(title,body):'';

 const clockLabel=()=>'<span>Übungszeit <b id="wp-real">'+clock(m.elapsed())+'</b></span><span>Einsatzzeit <b>+'+clock(m.sec)+'</b></span>';
 function monitor(){
   const i=Number(m.stage!=='work'),[h,s,b,r,o,g]=c.monitor[i];
   return '<h3>Patient · '+e(m.latest('care')?'Erstversorgung eingeleitet':'Versorgung klären')+'</h3><p id="wp-crew" role="status">'+e(report)+'</p><p>'+e(patient.name)+' · '+e(patient.age)+' Jahre · Bei Erstkontakt „'+e(patient.story)+'“</p><div class="wpMetrics">'+
   [['Puls',h+' /min'],['RR',s+'/'+b+' mmHg'],['AF',r+' /min'],['SpO₂',o+' %'],['GCS',g+'/15']].map(([k,v])=>'<span>'+k+'<strong>'+e(v)+'</strong></span>').join('')+
   '</div><dl>'+c.findings[i].map((t,j)=>'<dt>'+('XABCDE'[j])+'</dt><dd>'+e(t)+'</dd>').join('')+'</dl><small>Simulierte Werte · '+(i?'nach Rückmeldung':'bei Übernahme')+'</small>';
 }
 const options=arr=>arr.map((t,i)=>'<option value="'+i+'">'+e(t)+'</option>').join('');
 const commands=B3Commands({engine:m,config:c,record:(_,label)=>m.record(label,'order'),afterOrder:i=>{
   panel='';
   const messages=m.advance(5);
   flash=['Auftrag dokumentiert · '+c.units[i],...messages].join(' · ');
   render();
 }});
 function control(){
   const jobs=m.jobs.filter(j=>j.unit===unit);
   return '<h3>'+e(c.units[unit])+'</h3>'+jobs.map(j=>{
    const ready=j.state>=6;
    return '<div class="tile"><b>'+e(j.label)+'</b> · '+m.describe(j)+
    (ready?btn('resume:'+j.id,j.code==='custom'?'Ausführung mündlich geklärt':'Voraussetzungen erneut prüfen'):
    [2,5].includes(j.state)?'<p>Beschreiben Sie Ihren Kontrollbefund mündlich.</p><div class="line">'+btn('ok:'+j.id,'Wirkung bestätigt')+btn('open:'+j.id,'Wirkung offen')+'</div>':'')+'</div>';
   }).join('')+(!jobs.length?'<p>Kein Auftrag dokumentiert.</p>':'');
 }
 function body(){
   if(panel==='look')return '<h3>Am Einsatzort</h3><div class="wpStack">'+
    [...answers.entries()].filter(([k])=>k!=='detail').map(([key,row])=>btn('ask:'+key,row[0])).join('')+btn('detail','Fahrerplatz ansehen')+'</div>';
   if(panel==='detail')return '<h3>Fahrerplatz</h3><p>'+e(answers.get('detail')?.[1]||'')+'</p>'+btn('look','Zur Übersicht');
   if(panel==='monitor')return monitor();
   if(panel==='order'||panel==='brief')return '<div class="bc" id="wp-command" tabindex="-1"></div>';
   if(panel==='check')return '<h3>Gezielt nachfragen</h3><label>Einheit<select id="wp-unit">'+options(c.units)+'</select></label>'+btn('inspect','Stand erfragen',true);
   if(panel==='inspect')return control();
   if(panel==='radio')return '<h3>Funkgerät · RLST</h3><p>Formulieren Sie Ihren Funkspruch mündlich.</p><label>Anlass<select id="wp-kind"><option>Rückmeldung</option><option>Nachforderung</option><option>Rückfrage</option></select></label>'+
    '<label>Inhalt oder Kräftebedarf (freiwillig)<input id="wp-note" maxlength="200"></label>'+btn('send','Funkspruch dokumentieren',true);
   return '';
 }
 function activeView(){
   return (m.stage==='change'?'<div class="warn"><strong>'+e(m.latest('care')?.unit===2?'Angriffstrupp meldet':'Lageänderung am Patienten')+'</strong><p>'+e(c.change)+'</p>Überprüfen Sie Ihren Entschluss.</div>':'')+
    '<p>'+e(m.stage==='work'?d.approach:'Formulieren Sie Ihre Entscheidung und veranlassen Sie nötige Änderungen.')+'</p>'+help('Leitfragen zur Beurteilung','Welche Gefahr steht im Vordergrund? Welche Wirkung haben Sie festgestellt? Welche Kräfte stehen Ihnen zur Verfügung? Begründen Sie Ihren Entschluss.')+
    '<div class="wpTools">'+btn('look','Erkunden')+btn('monitor','Patient')+btn('brief',commands.briefed('work')?'Einweisung prüfen':'Mannschaft einweisen')+btn('order',commands.unfinished(m.stage)?'Befehl fortsetzen':'Befehl')+btn('check','Kontrolle')+btn('radio','Funkgerät')+'</div>'+
    (panel?'<section class="wpPanel" id="wp-panel" tabindex="-1">'+body()+'<div class="line">'+btn('close','Schließen')+'</div></section>':'')+
    '<div class="nav">'+btn('tick','+ 15 Sekunden')+btn('skip','Vorspulen bis Meldung')+
    (m.stage==='work'?btn('change','Befehlsgebung abgeschlossen',true):'')+'</div><small>Die Einsatzzeit läuft bei Aktionen und beim Vorspulen. Wichtige Meldungen halten den Vorlauf an.</small>';
 }
 const history=()=>B3Overview.history(m.log.map(x=>({...x,first:clock(x.real),second:'+'+clock(x.sec)})),c.units);
 const summary=()=>B3Overview.lines(history());
 function review(){
   const gap=m.jobs.filter(j=>![3,4].includes(j.state));
   const observed=m.jobs.some(j=>j.state===3);
   const changeIndex=m.log.findIndex(x=>x.kind==='report'&&x.label.includes('Zustandsänderung gemeldet'));
   const reacted=m.log.slice(changeIndex+1).some(x=>x.label.endsWith('· beauftragt'));
   return '<h3>Zeitverlauf</h3>'+B3Overview.timeline(history(),'Übungszeit · simulierte Einsatzzeit · Ereignis')+
    commands.review()+dispatch.review()+
    (gap.length?'<p class="hint">Welche offenen Aufträge oder unbestätigten Wirkungen haben Sie übergeben?</p>':'')+
    (!observed?'<p>Keine Wirkung als bestätigt dokumentiert. Was war erkennbar, was blieb offen?</p>':'')+
    (!m.latest('care')?'<p class="warn">Der Versorgungsauftrag wurde abgelöst. Wer stellte die weitere Betreuung sicher?</p>':'')+
    (!reacted?'<p>Nach der Zustandsänderung ist kein weiterer Befehl vermerkt. Wie begründen Sie Ihren Entschluss?</p>':'')+
    (!m.radio?'<p>Kein Funkspruch dokumentiert. War die letzte Rückmeldung noch aktuell?</p>':'')+
    '<h3>Fachlicher Abgleich</h3>'+list(feedback.points)+list(feedback.guide.slice(2,5))+'<p><b>Alternative</b> · '+e(feedback.guide[5])+'</p><p class="warn">'+e(feedback.guide[6])+'</p>'+
    '<p>Beurteilen Sie Ihre mündlichen Aussagen selbst. Der Verlauf erfasst nur dokumentierte Aktionen. Auch andere begründete Wege sind möglich.</p>'+
    details('Gespräch und fachliche Hinweise',aspects.map((a,i)=>'<label>'+e(a)+'<select id="wp-aspect'+i+'">'+options(['Offen','Selbstständig schlüssig','Teilweise schlüssig · Ergänzung nötig','Erneut üben'])+'</select></label>').join('')+fields(['Fachliche Hinweise'],'feedback'))+
    details('Eigene Reflexion',list(reflection.map((v,i)=>notes[i]+' '+(v||'–'))))+
    '<fieldset class="brRating"><legend>Wie sicher haben Sie die Lage beherrscht?</legend>'+ratings.map((r,i)=>'<label><input type="radio" name="wpRating" value="'+i+'"> '+r+'</label>').join('')+'</fieldset>'+
    '<p class="sub">Die vierstufige Einschätzung bleibt im eigenen Bericht. '+(api.preview?'Vorschau ohne Lernstand.':'Nur der Abschluss wird gespeichert.')+'</p>'+
    '<div class="line">'+btn('save','Bericht herunterladen')+btn('restart','Neu beginnen',true)+'</div>';
 }
 function screen(){
   switch(m.stage){
    case 'medic':return '<p>Jetzt eingetroffen · '+e(d.units)+'</p><p>'+e(d.medic)+'</p>'+btn('next','Rettungsdienst eingewiesen',true);
    case 'handover':return '<p>'+e(d.handover)+'</p>'+help('Übergabe gliedern','Vorgefundene und aktuelle Lage · Maßnahmen und Wirkung · offene Aufgaben · Vorschlag')+btn('next','Übergabe gesprochen',true);
    case 'questions':return '<h3>Rückfrage '+(idx+1)+' von '+questionList.length+'</h3><p>'+e(questionList[idx])+'</p>'+btn('next',idx===questionList.length-1?'Antwort gegeben · Übergabe beenden':'Antwort gegeben',true);
    case 'reflection':return '<p class="hint">C-Dienst · „Danke für die Übergabe. Ich übernehme die Einsatzleitung.“</p><p>Ihre Notizen sind freiwillig und bleiben in diesem Tab.</p>'+fields(notes,'note')+btn('finish','Zeitverlauf und Selbstkontrolle öffnen',true);
    case 'review':return review();
    default:return activeView();
   }
 }
 function render(){
   followCrew();
   const seq=++revision, stage=m.stage;
   const photo=['review','reflection'].includes(stage)?-1:stage==='medic'?2:['questions','handover'].includes(stage)?3:panel==='detail'?1:0;
   const title={work:'Arbeitsphase',change:'Lageänderung',medic:'Rettungsdienst einweisen',handover:'Übergabe an den C-Dienst',questions:'Rückfragen des C-Dienstes',reflection:'Selbstreflexion',review:'Nachbesprechung'}[stage];
   root.innerHTML='<div class="wp"><div class="wpClock"><span>LAGE '+e(d.no)+' · '+(guide?'GEFÜHRT':'SELBSTSTÄNDIG')+'</span>'+clockLabel()+'</div><h2 tabindex="-1">'+title+'</h2>'+
    (stage==='work'&&m.log.length===1&&!panel?api.disclosure:'')+
    (photo<0?'':'<button type="button" data-work="zoom" class="photo" disabled>Bild wird geladen …</button>')+
    (stage==='work'&&m.log.length===1&&!panel?intro:m.active()?details('Lage bei Übernahme',intro):'')+
    (flash?'<p id="wp-msg" role="status" tabindex="-1">'+e(flash)+'</p>':'')+screen()+
    (api.preview&&m.active()?btn('mode',guide?'Ohne Hilfen üben':'Geführt üben'):'')+
    (api.preview?'':B3.button('home','Zur Lagenauswahl'))+'</div>';
   if(photo>=0){
     forces.mount(root.querySelector('h2'));
     dispatch.mount(root.querySelector('.brForces'));
   }else{dispatch.freeze();dispatch.detach()}
   if(photo>=0){
    const box=root.querySelector('.photo');
    const show=({url,origin})=>{
      if(stopped||seq!==revision)return;
      const img=new Image();img.alt=[d.street,'Fahrerplatz','Rettungsdienst','C-Dienst'][photo];
      img.onload=()=>{if(seq===revision&&!stopped){api.mark(box,origin);box.replaceChildren(img);box.disabled=false}};
      img.onerror=fail;img.src=url;
    };
    function fail(){
      if(stopped||seq!==revision)return;
      cache.delete(photo);box.textContent='Bild erneut laden';box.dataset.work='retry';box.disabled=false;
    }
    if(!cache.has(photo))cache.set(photo,api.photo(photo));
    cache.get(photo).then(show,fail);
   }
   if(get('command'))commands.mount(get('command'),{guide,stage:m.stage,
     open:panel==='order'?(commands.unfinished(m.stage)?'catalog':'unit'):'home',
     targets:Number(d.n)===12?['Roter Pkw','Gelber Pkw','Fahrerplatz','Geräteablage']:[]});
   if(panel==='summary')get('panel').prepend(recon.overview());
   if(['look','detail'].includes(panel)&&canSummarize()){
     get('panel').lastElementChild.insertAdjacentHTML('beforebegin',btn('summary','Erkundung abschließen',true));
   }
   if(panel==='monitor'&&guide)get('panel').append(recon.conversation('patient'));
   if(stage==='review'){
     const box=document.createElement('section');recon.review(box,guide,explored());
     root.querySelector('.brRating').before(box);
   }
   const focus=get('msg')||get('panel')||root.querySelector('h2');
   focus.focus({preventScroll:true});
   if(panel==='detail'||!m.active()||(m.log.length===1&&!panel))root.scrollIntoView({block:'start'});
   else focus.scrollIntoView({block:'nearest'});
 }
 function save(){
   const rating=root.querySelector('[name="wpRating"]:checked');
   const lines=['MoinSim · '+d.street+' · '+d.start,'Übungszeit · simulierte Einsatzzeit · Ereignis',...summary(),'',
    'Einweisung und Befehle',...commands.lines(),'',...recon.lines(),...dispatch.lines(),'',...notes.map((q,i)=>q+' '+reflection[i]),
    ...aspects.map((a,i)=>a+' '+get('aspect'+i).selectedOptions[0].textContent),get('feedback0').value,
    rating?ratings[Number(rating.value)]:'Keine Einschätzung'];
   download(new Blob([lines.join('\r\n')],{type:'text/plain;charset=utf-8'}),'MoinSim-Lage-'+d.no+'-Reflexion.txt');
 }
 async function click(ev){
   const el=ev.target.closest('[data-work]');
   if(!el||stopped||busy)return;
   const [key,arg]=el.dataset.work.split(':');
   busy=true;
   try{
    if(key==='save')return save();
    if(key==='restart')return api.restart();
    if(key==='zoom')return api.zoom(el.querySelector('img'));
    if(key==='retry')return render();
    let time=0;flash='';
    if(key==='mode'){guide=!guide;panel=''}
    else if(key==='finish'&&m.stage==='reflection'){
      reflection=notes.map((_,i)=>get('note'+i).value);
      feedback=await api.finish();if(stopped)return;m.next();
    }else if(key==='next'){
      if(m.stage==='questions'){
        m.record('Rückfrage beantwortet · '+questionList[idx],'report');
        if(++idx===questionList.length)m.next();
      }else{
        m.next();if(m.stage==='questions')questionList=m.questions();
      }
    }else if(m.active()){
      if(key==='look'){
        const data=await api.explore(0);if(stopped)return;
        data.findings.forEach((v,i)=>answers.set(i,v));panel='look';
      }else if(key==='ask'){
        const [q,a]=answers.get(Number(arg));asked.add(Number(arg));
        flash=Number(arg)===0&&m.stage==='change'?c.change:'Bei Übernahme · '+a;
        m.record('Erfragt · '+q,'contact');time=5;
      }else if(key==='detail'){
        const data=await api.explore(1);if(stopped)return;
        answers.set('detail',data.findings[0]);panel='detail';m.record('Fahrerplatz kontrolliert','contact');time=5;
      }else if(key==='summary'){
        if(!canSummarize())return;
        panel='summary';m.record('Erkundung abgeschlossen');
      }else if(key==='send'){
        m.report(get('kind').value,get('note').value.trim());flash='Funkspruch dokumentiert.';panel='';time=5;
      }else if(key==='change'){
        if(commands.unfinished('work')&&!confirm('Ein Befehl ist noch nicht vermerkt. Trotzdem zur Lageänderung wechseln?'))return;
        if(!commands.count&&!commands.unfinished('work')&&!confirm('Sie haben keinen eigenen Auftrag dokumentiert. Bewusst ohne Eintrag fortfahren?'))return;
        m.change();panel='';
      }
      else if(key==='skip'||key==='tick'){panel='';time=key==='skip'?Infinity:15}
      else if(['ok','open','resume'].includes(key)){
       const error=m.check(Number(arg),key==='ok');time=5;
       flash=error||(key==='resume'?'Auftragsstand aktualisiert.':'Kontrolle dokumentiert.');
      }else if(key==='close')panel='';
      else{
        if(key==='inspect'){
          unit=Number(get('unit').value);
          m.record(c.units[unit]+' · Stand erfragt','contact');time=5;
        }
        if(key==='monitor'){
          patient??=await api.contact();if(stopped)return;
          recon.remember('patient',patient.role||'Fahrer');
          m.record('Monitor und XABCDE eingesehen','contact');time=5;
        }
        panel=key;
      }
      if(time){
        const messages=m.advance(time);
        if(!m.active()){panel='';flash=''}
        if(messages.length)flash=[flash,...messages].filter(Boolean).join(' · ');
        else if(key==='skip')flash='Keine weitere Meldung. Die Einsatzzeit ist fortgeschritten.';
      }
    }
    if(!stopped)render();
   }catch(err){if(!stopped)api.error(err)}
   finally{busy=false}
 }
 const timer=setInterval(()=>{if(get('real'))get('real').textContent=clock(m.elapsed())},1000);
 root.addEventListener('click',click);
 render();
 return ()=>{stopped=true;dispatch.detach();forces.detach();crew?.stop();clearInterval(timer);root.removeEventListener('click',click)};
};
