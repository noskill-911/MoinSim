'use strict';
const assert = require('node:assert/strict');
global.window = {};
require('../command-review.js');
const {analyze} = window.MoinCommandReview;
const at = seconds => new Date(Date.UTC(2026,11,14,9,0,seconds)).toISOString();
const sheet = {section_count:2,leadership:{hazard_fire_1:true,hazard_other_1:'Vertraulich',hazard_rolling_3:true},
  sections:{1:{measures:{}},2:{measures:{fire:true}},3:{measures:{rolling:true}}}};
const evaluate = (events,arrival=Date.parse(at(0)))=>analyze({events,sheet,arrival,
  measures:{fire:'Brandschutz',rolling:'Sichern',technical:'Rettung',medical:'Medizin',hydraulic:'Hydraulik'},
  observationTime:e=>({at:e.observed_at || e.at,source:'Test'}),clock:n=>String(n),stamp:at=>at});
const assign = {path:['recon_targets','HLF 1'],previous:[],value:['PKW 01'],at:at(12)};
const order = {path:['orders','abc'],previous:null,value:{recipient:'Melder',task:'Umfeld'},at:at(20)};
const fire = {path:['sections','1','measures','fire'],previous:false,value:true,at:at(5)};
const count = {path:['sections','2','technical_count'],previous:0,value:1,observed_at:at(30),at:at(100)};
const report = evaluate([
  {...order,path:['orders','deleted'],value:null,at:at(1)},
  {...assign,value:[],previous:['PKW 01'],at:at(2)},
  {...count,previous:2,observed_at:at(3)},
  {...fire,value:false,previous:true,at:at(4)},fire,
  {path:['patient','example'],value:'Kontakt',at:at(8)},
  {...fire,undone:true,value:false,previous:true,at:at(10)},
  order,assign,count
]);
assert.deepEqual(report.milestones.map(m=>m.when),['00:00','12','30']);
assert.equal(report.interval,'18');
assert.match(report.milestones[1].detail,/HLF 1/);
assert.equal(report.comparisons.length,3);
assert.equal(report.comparisons[0].marked,false);
assert.equal(report.comparisons[2].recognized,false);
assert.doesNotMatch(JSON.stringify(report.prompts),/Vertraulich/);
assert.match(report.prompts.measures,/EA 1/);
assert.match(evaluate([order,fire]).prompts.all,/vor dem Auftrag/);
assert.match(evaluate([order,{...fire,at:order.at}]).prompts.all,/zeitgleich/);
assert.match(evaluate([order,fire],Date.parse(at(10))).prompts.all,/Anfahrt/);
assert.equal(evaluate([order,fire],NaN).milestones[1].when,order.at);
assert.equal(evaluate([order,fire],NaN).interval,'15');
assert.equal(evaluate([{...fire,at:null}]).milestones[2].when,'Zeit unbekannt');
assert.equal(evaluate([]).interval,'');
assert.equal(evaluate([{...order,previous:order.value}]).milestones[1].entry,undefined);
console.log('OK · milestones, undo, missing times, section isolation and private notes');
