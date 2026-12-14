// Run from the repository root or pass one or more suite names (without .cjs).
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const files=fs.readdirSync(__dirname).filter(name=>name.endsWith('.cjs')&&name!=='run.cjs').sort();
const selected=process.argv.slice(2);
for(const name of selected)if(!files.includes(name+'.cjs'))throw Error('Unbekannte Prüfung '+name);
const failed=[];
let count=0;
function run(name,args){
  console.log('\n▶ '+name);
  const r=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',timeout:150000,windowsHide:true});
  if(r.error)console.error(r.error.message);
  if(r.status!==0)failed.push(name);
  count++;
}
if(!selected.length){
  for(const name of fs.readdirSync(root).filter(n=>n.endsWith('.js')))run(name,['--check',name]);
  const missing=[];
  for(const html of fs.readdirSync(root).filter(n=>n.endsWith('.html'))){
    const src=fs.readFileSync(path.join(root,html),'utf8');
    for(const [,value] of src.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)){
      const file=value.split(/[?#]/)[0];
      if(!file||/^(?:[a-z]+:|\/\/)/i.test(file))continue;
      if(!fs.existsSync(path.resolve(root,file)))missing.push(html+' → '+file);
    }
  }
  count++;
  if(missing.length){console.error(missing);failed.push('Lokale Verweise')}
}
for(const name of files){
  if(selected.length&&!selected.includes(name.slice(0,-4)))continue;
  run(name,[path.join(__dirname,name)]);
}
console.log('\n'+(count-failed.length)+'/'+count+' Prüfungen erfolgreich.');
if(failed.length){console.error('Fehler bei '+failed.join(', '));process.exitCode=1}
