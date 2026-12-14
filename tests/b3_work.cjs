// Run with node tests/b3_work.cjs. Synthetic cases only.
const assert=require('node:assert/strict');
const engine=require('../b3-work.js');
const config={units:['A','B','C'],initial:[[0,'stay',1],[1,'first',2]],delay:90,
 actions:{stay:['Dauerauftrag',60],first:['Erster Auftrag',15],second:['Folgeauftrag',25,['first']],long:['Lange Aufgabe',200]},
 queries:{change:'Änderung',effect:'Kontrolle',verified:'Kontrolliert',busy:'Gebunden',next:'Vorschlag'}};
let now=0;
const a=engine(config,()=>now);
assert.equal(a.latest('first').state,2);
assert.match(a.order(0,['first']),/Rückfrage/);
assert.equal(a.latest('stay').state,1);
a.order(1,['second']);a.advance();
assert.equal(a.sec,5);
assert.equal(a.latest('second').state,6);
a.check(1,false);a.check(2,true);assert.equal(a.jobs[2].state,6);
a.check(1,true);a.check(2,true);a.advance();assert.equal(a.sec,35);
assert.equal(a.jobs[2].state,2);
a.check(2,true);a.order(0,['long'],'',true);
assert.equal(a.jobs[0].state,4);
a.order(2,['first','second']);
a.change();a.advance();assert.equal(a.sec,55);
assert.equal(a.latest('first').state,2);
a.check(a.latest('first').id,true);
a.advance();assert.equal(a.sec,85);
a.report('Funk','');a.change();a.advance();assert.equal(a.sec,125);
assert.equal(a.stage,'medic');assert.equal(a.latest('long').state,1);
assert.deepEqual(a.questions(),['Änderung','Kontrolle','Gebunden']);
now=21000;
a.next();assert.equal(a.stage,'handover');
a.next();assert.equal(a.stage,'questions');
a.next();assert.equal(a.stage,'reflection');
now=65000;a.advance();a.next();assert.equal(a.elapsed(),21);assert.equal(a.stage,'review');
assert.equal(a.log.filter(x=>x.label.includes('Zustandsänderung')).length,1);
const b=engine(config);
b.advance();assert.equal(b.stage,'work');assert.equal(b.sec,30);
b.order(2,[],'Freitext');assert.equal(b.jobs.at(-1).state,6);
b.change();b.advance();assert.equal(b.stage,'medic');assert.equal(b.sec,120);
assert.equal(b.radio,0);
console.log('B3 work engine OK');
