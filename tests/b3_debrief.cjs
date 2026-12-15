// The snapshot uses event order, even when simulated times match.
const assert=require('node:assert/strict');
const analyse=require('../b3-debrief.js');
const engine=require('../b3-work.js');
const units=['Melder','Angriffstrupp','Wassertrupp'];
const base={initial:'Alarm',at:160,units,people:[],messages:[],jobs:[],events:[]};
const group=(model,prefix)=>model.sections.find(g=>g.title.startsWith(prefix)).rows;
const events=[
 {sec:2,key:'step:2',label:'Eintreffen',busy:[],meta:{arrival:true}},
 {sec:3,key:'contact:1',label:'Kontakt',busy:[],meta:{fact:'Aussage A'}},
 {sec:3,key:'choice:1:0',label:'Einschätzung',busy:[]},
 {sec:3,key:'medical:1',label:'Erstversorgung',busy:['Angriffstrupp']},
 {sec:62,label:'Auftrag',meta:{action:'issue'},busy:['Angriffstrupp','Melder']},
 {sec:63,key:'takeover:1',label:'Trupp übernimmt',busy:['Angriffstrupp','Melder']},
 {sec:93,key:'radio:sent',label:'Leitstelle',busy:['Angriffstrupp']},
 {sec:93,key:'triage:1',label:'Spätere Sichtung',busy:['Angriffstrupp']},
 {sec:93,key:'rtw:start',label:'Übergabe an RTW',busy:['Angriffstrupp']}
];
const first=analyse({...base,events});
assert.deepEqual(first.facts.slice(0,first.decisions[0].limit),['+00:00 · Alarm','+00:03 · Kontakt · Aussage A']);
assert(!first.facts.slice(0,first.decisions.at(-2).limit).some(x=>x.includes('Sichtung')));
assert(first.facts.slice(0,first.decisions.at(-1).limit).some(x=>x.includes('Sichtung')));
assert.deepEqual(group(first,'Freie Kräfte'),[
 'Wassertrupp · +00:02 bis +02:40 · 02:38 frei',
 'Melder · +01:33 bis +02:40 · 01:07 frei',
 'Melder · +00:02 bis +01:02 · 01:00 frei'
]);
assert.match(group(first,'Offene Aufgaben')[0],/RTW.*ausstehend/);
assert.equal(group(analyse({...base,events:[...events,{sec:160,key:'rtw:done',label:'übernommen'}]}),'Offene Aufgaben').length,0);
const m=engine({units,initial:[[1,'care',1],[2,'road',2]],actions:{care:['Versorgung',60],road:['Absichern',20]},change:'Lageänderung',delay:90});
m.check(1,true);
m.order(0,['road']);
m.advance();m.advance(8);m.check(2,true);
m.change();
m.record('Meldung bestätigt','decision',false,{action:'ack'});
m.advance(10);m.report('Nachforderung','');
m.advance();
const second=analyse({...base,simulated:true,at:m.sec,events:m.log,jobs:m.jobs.map(j=>({...j,label:m.line(j),status:m.describe(j)})),
 messages:[{sec:25,label:'Meldung A',read:false},{sec:33,label:'Meldung B',read:true,readAt:33}]});
assert.equal(group(second,'Eigene Aufträge').length,1);
assert.deepEqual(second.metrics.map(x=>x[1]),[1,1,0]);
assert.match(group(second,'Reaktion')[0],/nach 00:10.*Nachforderung/);
assert.match(group(second,'Wirkungskontrolle')[1],/00:08 nach der Meldung/);
assert.match(group(second,'Offene Aufgaben')[0],/Angriffstrupp/);
assert.match(group(second,'Offene Aufgaben')[0],/^Übernommener Auftrag/);
assert.doesNotMatch(group(second,'Wirkungskontrolle')[1],/Übernommener Auftrag/);
assert.equal(group(second,'Freie Kräfte').length,2);
assert.equal(analyse(base).decisions.length,0);
console.log('OK · evidence order, open transfer, free intervals, inherited jobs and change response');
