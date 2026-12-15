(() => {
 'use strict';
 const esc = s => String(s ?? '').replace(/[<>"'&]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const number = n => String(n).padStart(2,'0');
 const date = s => new Date(s).toLocaleString('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'});
 const button = (cmd,label,main=false) => '<button type="button" data-b3="'+esc(cmd)+'" class="'+(main?'':'action-secondary')+'">'+esc(label)+'</button>';
 const rpc = async (action,p,token)=>{
   const {url,publishableKey}=window.TRAUMASIM_SUPABASE;
   const headers={'Content-Type':'application/json',apikey:publishableKey};
   if(token)headers.Authorization='Bearer '+token;
   const r=await fetch(url+'/rest/v1/rpc/moinsim_b3'+(token?'_trainer':''),{method:'POST',headers,body:JSON.stringify({p_action:action,p}),cache:'no-store',signal:AbortSignal.timeout(60000)});
   const v=await r.json().catch(()=>null);
   if(!r.ok||v===null)throw new Error(r.status===401?'Bitte erneut als Ausbilder anmelden.':v?.code==='P0001'?v.message:v?.code==='23514'?'Zeitraum oder Platzzahl prüfen.':'Abruf fehlgeschlagen. Verbindung und Zugang prüfen.');
   return v;
 };
 const hex = bytes => Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 async function asset(call,file,args={},progress=()=>{}){
   const parts=[];let part;
   for(let seq=0;!seq||seq<part.count;seq++){
     part=await call('asset',{...args,file,seq});
     parts.push(Uint8Array.from(atob(part.data),c=>c.charCodeAt(0)));progress(seq+1,part.count);
   }
   const blob=new Blob(parts,{type:part.type});
   if(blob.size!==part.size||hex(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))!==part.hash)throw new Error('Datei unvollständig. Bitte erneut versuchen.');
   // The server binds this value to the original digest even for a presentation copy.
   Object.defineProperty(blob,'origin',{value:part.origin||'unknown'});
   return blob;
 }
 const as64 = b=>new Promise((resolve,reject)=>{const f=new FileReader();f.onload=()=>resolve(f.result.split(',')[1]);f.onerror=reject;f.readAsDataURL(b)});
 function download(blob,name){
   const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=name;
   document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
 }
 async function copy(input){input.select();try{await navigator.clipboard.writeText(input.value);return 'Link kopiert.'}catch{return 'Der Link ist markiert. Bitte kopieren.'}}
 window.B3=Object.freeze({esc,number,date,button,rpc,hex,asset,as64,download,copy});
})();
