// Ausbilderpilot. All state belongs to one rehearsal, never to a course.
(function(scope){
'use strict';
// A documented completion can change the scene before the leader checks it.
// A new order never erases a previously completed physical measure.
function completed(m,code){
  return m.jobs.some(j=>j.code===code&&[2,3,5].includes(j.state));
}
function access(m){
  let arrived=false,shown=false,state='';
  function update(){
    if(!arrived)return;
    const route=completed(m,'workarea'),guide=completed(m,'guide');
    const next=shown?'shown':route&&guide?'both':route?'clear':guide?'guided':'waiting';
    if(state===next)return;
    state=next;
    return {
      waiting:'RTW · Der Zugang ist zwischen den Hindernissen unklar. Wir warten am Fahrzeug auf eine Einweisung.',
      clear:'RTW · Der freigehaltene Rettungsweg ist erkennbar. Wir gehen mit der Ausrüstung vor.',
      guided:'RTW · Eine Einsatzkraft führt uns am Hindernis vorbei. Für den Rücktransport ist der Weg noch zu klären.',
      both:'RTW · Wir werden über den freigehaltenen Rettungsweg zum Patienten geführt.',
      shown:'RTW · Wir haben die persönliche Einweisung erhalten und folgen dem beschriebenen Zugang.'
    }[state];
  }
  return {
    arrive(){arrived=true;return update()},
    direct(){if(state!=='waiting')return;shown=true;return update()},
    update,
    get waiting(){return state==='waiting'},
    question(){
      if(!arrived)return '';
      if(state==='waiting')return 'Der Rettungsdienst wartet am Fahrzeug. Wer klärt den Zugang?';
      return completed(m,'workarea')?'Wie bleibt der Rettungsweg für den Rücktransport frei?':
        'Der Zugang wurde gezeigt. Was ist für den Rücktransport zwischen den Hindernissen noch zu klären?';
    }
  };
}

// A source and a downstream drain can be protected independently. The simulation
// distinguishes the current state from contamination already reported.
function spill(m){
  let begin,point=0,entered=false,last='';
  const checkpoints=[30,60];
  const advance=m.advance,change=m.change,questions=m.questions;
  function assess(){
    const source=completed(m,'fuel'),drain=completed(m,'drain');
    if(point===2&&!source&&!drain)entered=true;
    const key=entered?(source||drain?'limited':'entered'):
      source?'contained':drain?'protected':'spreading';
    if(key===last)return;
    last=key;
    const message={
      spreading:'Fahrbahn · Eine Flüssigkeitsspur breitet sich in Richtung Straßeneinlauf aus.',
      contained:'Fahrbahn · Die Ausbreitung ist gestoppt. Bisher ist kein Eintrag in den Straßeneinlauf erkennbar.',
      protected:'Fahrbahn · Der Straßeneinlauf ist geschützt. Auf der Fahrbahn sammelt sich weiter Flüssigkeit.',
      entered:'Fahrbahn · Flüssigkeit ist in den Straßeneinlauf gelangt. Der Eintrag dauert an.',
      limited:'Fahrbahn · Der weitere Eintrag ist gestoppt. Bereits eingelaufene Flüssigkeit bleibt bei der Übergabe zu berücksichtigen.'
    }[key];
    m.record(message,'report',true,{action:'change'});
    return message;
  }
  m.change=()=>{
    if(m.stage==='work')begin=m.sec;
    return change();
  };
  m.advance=(by=Infinity)=>{
    if(begin===undefined||!m.active())return advance(by);
    const target=m.sec+by,received=[];
    // Stop at the next report even when skipping. Complete simultaneous jobs first.
    while(m.active()&&m.sec<target){
      const boundary=point<checkpoints.length?begin+checkpoints[point]:Infinity;
      const before=m.sec;
      received.push(...advance(Math.min(target,boundary)-before));
      if(m.sec===boundary)point++;
      if(point){
        const message=assess();
        if(message)received.push(message);
      }
      if(received.length||before===m.sec)break;
    }
    return received;
  };
  const prompts={
    spreading:'Wie hat sich die Flüssigkeitsspur entwickelt und wer beobachtet sie?',
    protected:'Wie entwickelt sich die Flüssigkeitsansammlung auf der Fahrbahn trotz geschütztem Einlauf?',
    contained:'Woran wurde der Stillstand der Ausbreitung erkannt? Was muss weiter kontrolliert werden?',
    entered:'Was ist über den Eintrag in den Straßeneinlauf bekannt und welche Aufgaben sind offen?',
    limited:'Was muss trotz gestopptem Eintrag an den Führungsdienst übergeben werden?'
  };
  m.questions=()=>last?[...questions(),prompts[last]]:questions();
  return {get state(){return last},question:()=>prompts[last]||''};
}
scope.B3Development={access,spill};
if(typeof module!=='undefined')module.exports=scope.B3Development;
})(globalThis);
