// Separate entry point. Production HTML and the course router never load this file.
(()=>{
 'use strict';
 const route=location.hash.match(/^#vorschau=(10|12)$/);
 const root=document.getElementById('b3main');
 window.addEventListener('hashchange',()=>location.reload());
 if(!route||location.search){
   if(location.hash||location.search)document.getElementById('b3state').textContent='Diese Testseite öffnet ausschließlich Ausbildervorschauen.';
   return;
 }
 const no=Number(route[1]),rev=no===10?4:2;
 const common=window.B3;
 root.innerHTML='<p>Die Ausbildervorschau wird geladen …</p>';
 // The shared client's recovery screen normally offers the course QR.
 // In this rehearsal only an instructor session can grant access.
 new MutationObserver(()=>{
   const retry=root.querySelector('[data-b3="retry"]');
   if(!retry)return;
   root.querySelector('h2').textContent='Ausbildervorschau';
   const help=retry.previousElementSibling;
   if(help?.tagName==='P'){
     const login=document.createElement('a');
     login.href='trainer.html?bereich=selbsttraining';
     login.target='_blank';login.rel='noopener';login.textContent='Als Ausbilder anmelden';
     help.replaceChildren(login,' und anschließend hier erneut versuchen.');
   }
 }).observe(root,{childList:true});
 // Limit requests to the reviewed instructor revision and its own material.
 window.B3=Object.freeze({...common,async rpc(action,p,token){
   if(!token||!['read','asset','person'].includes(action)||Number(p.no)!==no||p.draft)
     throw Error('Diese Anfrage ist in der Ausbildervorschau nicht verfügbar.');
   const result=await common.rpc(action,p,token);
   if(action==='read'&&(Number(result.rev)!==rev||Number(result.body?.n)!==no||
       (no===12?result.body.phase?.version!==1:!!result.body.phase))){
     throw Error('Die Lage wurde geändert. Bitte die neue Fassung vor dem nächsten Probelauf prüfen.');
   }
   return result;
 }});

 const createEngine=window.B3WorkEngine,createDispatch=window.B3Dispatch;
 let lastEngine;
 window.B3WorkEngine=(...args)=>{
   const engine=createEngine(...args);
   engine.development=no===10?B3Development.access(engine):B3Development.spill(engine);
   lastEngine=engine;
   return engine;
 };
 window.B3Dispatch=options=>{
   const flow=createDispatch(options);
   let engine=options.engine,notice,question='';
   const note=()=>engine.development.question();
   function showAccess(message){
     if(!message)return;
     engine.record(message,'report',true,{action:'change'});
     paint();
   }
   function paint(){
     if(!notice?.isConnected)return;
     const waiting=engine.development.waiting;
     const button=root.querySelector('[data-b3="transfer"]');
     if(button)button.disabled=!!waiting;
     notice.classList.toggle('wait',!!waiting);
     notice.replaceChildren();
     const description=note();
     notice.hidden=!description;
     if(!description)return;
     const title=document.createElement('h3'),text=document.createElement('p');
     title.textContent=waiting?'RTW wartet auf Einweisung':'Für die Übergabe';
     text.textContent=description;
     notice.append(title,text);
     if(waiting&&button){
       text.textContent='Einweisung im Wortlaut geben und den Zugang beschreiben oder die Rückmeldung einer beauftragten Einheit abwarten.';
       const confirm=document.createElement('button');
       confirm.type='button';confirm.textContent='Zugang persönlich beschrieben';
       confirm.onclick=()=>{
         if(!engine.development.waiting)return;
         options.attempt.mark('choice:pilot','Rettungsdienst persönlich zum Zugang eingewiesen','decision');
         showAccess(engine.development.direct());
       };
       notice.append(confirm);
     }
   }
   function setup(...args){
     flow.setup(...args);
     // In the linear case the dispatch creates its engine during setup.
     engine=lastEngine;
     const advance=engine.advance;
     engine.advance=by=>{
       const result=advance(by);
       showAccess(engine.development.update());
       return result;
     };
   }
   function mount(anchor,arrived){
     notice=null;
     flow.mount(anchor,arrived);
     if(no===10){
       if(root.querySelector('#bpTransfer'))showAccess(engine.development.arrive());
       if(!root.querySelector('#bpTransfer')&&!note())return;
     }else if(!['medic','handover'].includes(engine.stage))return;
     notice=document.createElement('section');notice.className='pilotNote';
     const transfer=root.querySelector('#bpTransfer');
     if(transfer)transfer.before(notice);
     else root.querySelector('.bdDispatch').after(notice);
     paint();
   }
   function handover(){
     flow.handover();question=note();
   }
   function analysis(){
     const topic=question?'<section class="pilotNote"><h3>Lageentwicklung bei Übergabe</h3><p>'+common.esc(question)+'</p></section>':'';
     return topic+flow.analysis();
   }
   return {...flow,setup,mount,handover,analysis,lines:()=>[
     ...(question?['Lageentwicklung bei Übergabe',question,'']:[]),...flow.lines()
   ]};
 };
 // Load the existing view only after checking the route. No participant
 // endpoint is allowed by this page's content security policy.
 const client=document.createElement('script');
 client.src='b3.js?v=22';
 client.onerror=()=>{root.textContent='Die Vorschau konnte nicht geladen werden. Bitte die Seite erneut öffnen.'};
 document.body.append(client);
})();
