// Event-driven training clock. No wall-clock deadline, position tracking or speech recognition.
(function(scope){
'use strict';
const status=['Beauftragt','In Durchführung','Durchführung gemeldet','Wirksamkeit kontrolliert','Abgelöst','Wirkung offen','Rückfrage'];
const clock=s=>[Math.floor(s/60),s%60].map(n=>String(n).padStart(2,'0')).join(':');
function simulation(config,now=()=>performance.now()){
 const origin=now(),log=[],jobs=[];
 let sec=0,stage='work',arrival=Infinity,end=null,radio=0;
 const elapsed=()=>end??Math.floor((now()-origin)/1000);
 function record(label,kind='phase'){
   if(end===null)log.push({real:elapsed(),sec,label,kind,busy:config.units.filter((_,i)=>pendingFor(i).length)});
 }
 const active=()=>stage==='work'||stage==='change';
 const line=j=>config.units[j.unit]+' · '+j.label;
 const open=j=>j.state===0||j.state===1;
 const pendingFor=unit=>jobs.filter(j=>j.unit===unit&&(open(j)||j.state===6));
 const describe=j=>status[j.state];
 const latest=code=>jobs.filter(j=>j.code===code&&j.state!==4).at(-1);
 function add(unit,code,label,state=0){
   const spec=config.actions[code];
   const j={id:jobs.length,unit,code,label:spec?.[0]||label,state,start:sec+5,due:sec+5+(spec?.[1]||0)};
   jobs.push(j);
   return j;
 }
 for(const [unit,code,state] of config.initial){
   const initial=add(unit,code,'',state);
   if(state===1)initial.due=Infinity;
 }
 record('Arbeitsphase übernommen');
 function order(unit,codes,note='',replace=false){
   if(!active()||!config.units[unit])return '';
   const unique=[...new Set(codes)].filter(k=>Object.hasOwn(config.actions,k));
   if(!unique.length&&!note.trim())return 'Bitte den gesprochenen Auftrag zuordnen oder ergänzen.';
   const pending=pendingFor(unit);
   if(pending.some(j=>j.due===Infinity)&&config.keepInitial){
     const msg=config.units[unit]+' · Dauerauftrag läuft. Wer übernimmt die laufende Aufgabe?';
     record(msg,'report');return msg;
   }
   if(pending.length&&!replace){
     const result=config.units[unit]+' · Rückfrage zum laufenden Auftrag „'+pending[0].label+'“. Soll er abgelöst werden?';
     record(result,'report');return result;
   }
   // A direct reassignment never creates a free interval between the two orders.
   for(const j of pending){record(line(j)+' · abgelöst','order');j.state=4}
   let cursor=sec;
   for(const code of unique){
     const j=add(unit,code,'');
     j.start=cursor+5;
     j.due=j.start+config.actions[code][1];
     cursor=j.due;
     record(line(j)+' · beauftragt','order');
   }
   if(note.trim()){
     const j=add(unit,'custom',note.trim().slice(0,200),6);
     record(line(j)+' · freie Ergänzung, Ausführung klären','order');
   }
   return '';
 }
 function check(id,ok){
   const j=jobs[id];
   if(!active()||!j||![2,5,6].includes(j.state))return;
   if(j.state===6 && j.code!=='custom'){
     if(jobs.some(x=>x.unit===j.unit&&open(x))||!(config.actions[j.code][2]||[]).every(k=>latest(k)?.state===3))return;
     j.start=sec+5;j.due=j.start+config.actions[j.code][1];j.state=0;
   }else j.state=ok?3:5;
   record(line(j)+' · '+describe(j),'decision');
 }
 function change(){
   if(stage!=='work')return;
   stage='change';arrival=sec+config.delay;
   record('Erste Befehlsgebung abgeschlossen');
   record('Zustandsänderung gemeldet · '+config.change,'report');
 }
 function advance(by=Infinity){
   if(!active())return [];
   const messages=[];
   function notify(message){
     messages.push(message);
     record(message,'report');
   }
   const target=sec+(by===Infinity&&arrival===Infinity&&!jobs.some(j=>open(j)&&isFinite(j.due))?30:by);
   while(active()){
     const next=Math.min(arrival,...jobs.map(j=>j.state===0?j.start:j.state===1?j.due:Infinity));
     if(!isFinite(next)||next>target){if(isFinite(target))sec=target;break}
     sec=next;
     for(const j of jobs){
       if(j.state===0&&j.start===sec){
         const blocked=(config.actions[j.code][2]||[]).some(k=>latest(k)?.state!==3);
         j.state=blocked?6:1;
         if(blocked){
           notify(line(j)+' · Voraussetzungen noch offen. Bitte Auftrag klären.');
           for(const rest of jobs.filter(x=>x.unit===j.unit&&x.state===0)){
             rest.state=6;record(line(rest)+' · zurückgestellt','order');
           }
         }else record(line(j)+' · in Durchführung','order');
       }
       if(j.state===1&&j.due===sec){
         j.state=2;
         notify(line(j)+' · Durchführung gemeldet');
       }
     }
     if(sec>=arrival){stage='medic';notify('Weitere Kräfte eingetroffen')}
     if(messages.length)break;
   }
   return messages;
 }
 function report(kind,detail){
   if(!active())return;
   radio++;record('RLST · '+kind+(detail?' · '+detail:''),'report');
 }
 function next(){
   if(stage==='medic'){stage='handover';record('Rettungsdienst persönlich eingewiesen','report')}
   else if(stage==='handover'){stage='questions';record('Lage mündlich übergeben','report')}
   else if(stage==='questions'){
     record('C-Dienst übernimmt die Einsatzleitung');end=elapsed();stage='reflection';
   }else if(stage==='reflection')stage='review';
 }
 function questions(){
   return [config.queries.change,
    jobs.some(j=>[2,5].includes(j.state))?config.queries.effect:config.queries.verified,
    jobs.some(j=>open(j)||j.state===6)?config.queries.busy:config.queries.next];
 }
 return {get sec(){return sec},get stage(){return stage},get radio(){return radio},jobs,log,elapsed,record,order,check,
   pendingFor,change,advance,next,questions,active,report,line,describe,latest,clock};
}
scope.B3WorkEngine=simulation;
if(typeof module!=='undefined')module.exports=simulation;
})(globalThis);
