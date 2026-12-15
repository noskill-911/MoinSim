// Notes and step timings stay in this tab. Completion and optional self-rating are separate.
window.B3Review = function(no,snapshot) {
  'use strict';
  const {esc:e,number:num,button:b,download}=B3;
  const start=Date.now(),origin=performance.now(),events=new Map();
  const clock=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const day=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',dateStyle:'medium'});
  const questions=[
    ['good','Was hat gut geklappt?','Welche Entscheidung hat geholfen? Woran hast du das erkannt?'],
    ['improve','Was hat noch nicht gut genug geklappt?','Was würdest du beim nächsten Mal konkret anders machen?']
  ];
  const notes={good:'',improve:''};
  const choices=[
    ['safe','Sicher beherrscht','Ich kann mein Vorgehen selbstständig begründen.'],
    ['again','Noch unsicher','Ich möchte einzelne Schritte wiederholen.'],
    ['practice','Trainingsbedarf','Ich brauche weitere Übung oder Unterstützung.']
  ];
  let end,cutoff;
  const now=()=>Math.floor((performance.now()-origin)/1000);
  function mark(key,label,kind=B3Overview.category(key),meta={}){
    // Keep callbacks during discussion in case the participant returns to the exercise.
    if(!events.has(key))events.set(key,{key,sec:now(),label,kind,busy:snapshot?.(),meta})
  }
  function time(sec){
    return (sec>=3600?num(Math.floor(sec/3600))+':':'')+num(Math.floor(sec/60)%60)+':'+num(sec%60)
  }
  const stamp=sec=>clock.format(start+1000*sec);
  const trace=()=>Array.from(events.values()).slice(0,cutoff);
  const rows=()=>B3Overview.history([...trace(),{sec:end,label:'Zur Nachbesprechung',kind:'phase'}]
    .map(row=>({...row,first:stamp(row.sec),second:'+'+time(row.sec)})));
  function timeline(){
    return '<div class="brOverview">'+[['Beginn',stamp(0)],['Ende',stamp(end)],['Dauer',time(end)]].map(([label,value])=>
      '<div><small>'+label+'</small><strong>'+value+'</strong></div>').join('')+'</div>'+
      B3Overview.timeline(rows(),day.format(start)+' · Ortszeit Hamburg · seit der Depesche. Erfasst sind erste Aufrufe und bestätigte Aktionen. Pausen zählen mit. Die Dauer wird nicht bewertet.')
  }
  function remember(root){
    for(const [key] of questions){
      const field=root.querySelector('#br-'+key);
      if(field)notes[key]=field.value
    }
  }
  function reflect(final=false){
    return '<h3>Deine Reflexion</h3><div class="grid brNotes">'+questions.map(([key,label,help])=>
      '<label>'+label+'<textarea id="br-'+key+'" rows="4" autocomplete="off" placeholder="'+e(help)+'">'+e(notes[key])+'</textarea></label>'
    ).join('')+'</div>'+(final?'':'<p class="sub">Freiwillig · Deine Notizen bleiben in diesem Durchlauf. Nach dem Abgleich kannst du sie ergänzen und mit den Zeiten herunterladen.</p>')
  }
  function discussion(){
    end??=now();cutoff??=events.size;
    return timeline()+reflect()
  }
  function rating(preview){
    return reflect(true)+'<fieldset class="brRating"><legend>Wie sicher beherrschst du diese Lage?</legend>'+
      '<div class="grid">'+choices.map(([key,label,detail])=>'<label class="tile"><input type="radio" name="brRating" value="'+key+'"><span>'+label+'<small>'+detail+'</small></span></label>').join('')+'</div></fieldset>'+
      '<p class="sub">'+(preview?'Ausbildervorschau · Deine Auswahl wird nicht gespeichert.':'Dein Abschluss ist gespeichert. Ohne neue Einschätzung bleibt dieser Versuch unbewertet. Notizen und Schrittzeiten kannst du vor dem Verlassen herunterladen.')+'</p>'+
      b('report','Zeitverlauf und Reflexion herunterladen')+
      '<div class="nav">'+(preview?b('reloadcase','Vorschau wiederholen'):b('home','Ohne neue Einschätzung zurück')+b('rate','Einschätzung speichern',true))+'</div>'
  }
  function report(root,extra=[]){
    remember(root);
    const choice=choices.find(([key])=>key===root.querySelector('[name="brRating"]:checked')?.value);
    const lines=['MoinSim · B3 · Lage '+num(no),day.format(start)+' · Ortszeit Hamburg · Dauer '+time(end),'',
      ...B3Overview.lines(rows()),'',
      ...extra,...questions.flatMap(([key,label])=>[label,notes[key].trim()||'–','']),
      'Wie sicher beherrschst du diese Lage?',choice?.[1]||'Keine Einschätzung'];
    download(new Blob([lines.join('\r\n')],{type:'text/plain;charset=utf-8'}),'MoinSim-B3-Lage-'+num(no)+'-Reflexion.txt')
  }
  return {mark,now,trace,remember,timeline,discussion,rating,report,resume(){end=cutoff=undefined}}
};
