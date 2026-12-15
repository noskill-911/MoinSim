// One formation per run. Rear rank first, with each pair on the same axis.
// Positions are calibrated to the protected 1672 x 941 background and two sheets.
window.B3Formation=function(){
  'use strict';
  const pairs=['Angriffstrupp','Wassertrupp','Schlauchtrupp'];
  const ranks=[
    {slot:'work:back',units:['Melder',...pairs],places:[[374,207,779],[756,211,762],[1122,223,745],[1466,232,725]]},
    {slot:'work:front',units:['Maschinist',...pairs],places:[[166,191,956],[554,200,931],[936,221,912],[1303,232,894]]}
  ];
  const busy=new Map();
  let redraw=null,listener;
  function notify(){listener?.()}
  function changed(){redraw?.();notify()}
  function available(){
    return ranks.flatMap(rank=>rank.units.filter(unit=>!busy.has(unit)));
  }
  function assign(unit,reason='command'){
    if(!busy.has(unit))busy.set(unit,new Set());
    busy.get(unit).add(reason);changed();
  }
  function release(unit,reason){
    const reasons=busy.get(unit);
    if(!reasons?.delete(reason))return;
    if(!reasons.size)busy.delete(unit);
    changed();
  }
  function mount(host,manifest,load,zoom,mark){
    const button=document.createElement('button'),caption=document.createElement('p');
    button.type='button';button.className='photo';
    caption.className='sub';caption.setAttribute('aria-live','polite');
    host.replaceChildren(button,caption);
    const canvas=document.createElement('canvas');
    canvas.width=1672;canvas.height=941;
    canvas.style.cssText='display:block;width:100%;height:auto';
    const ctx=canvas.getContext('2d');
    let layers;
    function draw(){
      if(!host.isConnected)return;
      const units=available();
      const names=[...new Set(units)].join(', ');
      const line=units.length?'Angetreten · '+units.length+' von 8 · '+names:'Alle Kräfte sind eingeteilt.';
      caption.textContent=line;
      if(!layers)return;
      ctx.drawImage(layers[0],0,0,canvas.width,canvas.height);
      ranks.forEach(({units,places},i)=>{
        const sheet=layers[i+1],w=sheet.naturalWidth/4;
        for(let j=3;j>=0;j--){
          if(busy.has(units[j]))continue;
          const [x,y,h]=places[j];
          ctx.drawImage(sheet,j*w,0,w,sheet.naturalHeight,x-h/4,y,h/2,h);
        }
      });
      button.setAttribute('aria-label',line+' · Bild vergrößern');
    }
    redraw=draw;
    async function show(){
      button.disabled=true;button.textContent='Mannschaftsbild wird geladen …';
      draw();
      try{
        layers=await Promise.all(['work',...ranks.map(r=>r.slot)].map(slot=>load(manifest[slot].file)));
        if(!host.isConnected)return;
        const origins=layers.map(layer=>layer.dataset.origin);
        mark?.(button,origins.every(x=>x==='ai')?'ai':origins.some(x=>x==='ai'||x==='edited')?'edited':'unknown');
        draw();button.replaceChildren(canvas);button.onclick=()=>zoom(button);
      }catch{
        button.textContent='Mannschaftsbild erneut laden';button.onclick=show;
      }
      button.disabled=false;
    }
    show();
  }
  function detach(){redraw=null}
  return {assign,release,available,mount,detach,occupied:unit=>busy.has(unit),
    reasons:unit=>Array.from(busy.get(unit)||[]),notify,onChange(fn){listener=fn}};
};
