'use strict';

// Both views use the same chronological snapshot as the report and its exports.
window.MoinDebrief = function ({sequence, topics, time, run, pending, title, locked}) {
  const lanes = [['run','Übung'],['recon','Erkundung'],['command','Führung'],['measures','Maßnahmen'],['triage','Sichtung']];
  const make = (tag, cls, text) => {
    const item = document.createElement(tag);
    if (cls) item.className = cls;
    if (text != null) item.textContent = text;
    return item;
  };
  const button = (label, cls, fn) => {
    const b = make('button',cls,label);
    b.type = 'button';
    b.addEventListener('click',fn);
    return b;
  };
  const svg = (tag, attrs) => {
    const shape = document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [k,v] of Object.entries(attrs)) shape.setAttribute(k,v);
    return shape;
  };
  function chart(root, events) {
    root.replaceChildren();
    const timed = events.filter(e => Number.isFinite(e.sortTime));
    const start = timed[0]?.sortTime, end = timed.at(-1)?.sortTime;
    const x = e => end === start ? 50 : 2 + 96 * (e.sortTime-start)/(end-start);
    const markers = new Map();
    let index = 0;
    const plot = make('div','ms-plot');
    const card = make('div','ms-event');
    card.setAttribute('aria-live','polite');
    card.setAttribute('aria-atomic','true');
    const back = button('← Zurück','action-secondary',()=>select(index-1));
    const forward = button('Weiter →','',()=>select(index+1));
    const counter = make('strong');
    const controls = make('div','ms-step');
    controls.append(back,counter,forward);
    const known = timed.length;
    if (known) {
      for (const [topic,label] of lanes) {
        const points = timed.filter(e => e.topic === topic);
        if (!points.length) continue;
        const row = make('div','ms-lane');
        row.dataset.topic = topic;
        const track = svg('svg',{width:'100%',height:'100%','aria-hidden':'true'});
        track.append(svg('line',{x1:'2%',x2:'98%',y1:'50%',y2:'50%',stroke:'currentColor','stroke-width':2,opacity:.22}));
        for (const e of points) {
          const dot = svg('circle',{cx:x(e)+'%',cy:'50%',r:5,fill:'currentColor'});
          const tip = svg('title',{});
          tip.textContent = time(e.at) + ' · ' + e.label + ' · ' + e.value;
          dot.append(tip);
          track.append(dot);
          markers.set(e,dot);
        }
        // Coincident events remain reachable individually with the step controls.
        track.addEventListener('click',ev=>{
          const rect = track.getBoundingClientRect();
          const at = 100*(ev.clientX-rect.left)/rect.width;
          const nearest = points.reduce((a,b)=>Math.abs(x(a)-at)<=Math.abs(x(b)-at)?a:b);
          select(events.indexOf(nearest));
        });
        row.append(make('span','',label),track);
        plot.append(row);
      }
      const axis = make('div','ms-axis');
      axis.append(make('span','',time(timed[0].at)));
      if (end !== start) axis.append(make('span','',time(timed.at(-1).at)));
      else axis.classList.add('single');
      plot.append(axis);
    }
    if (known < events.length) plot.append(make('small','', (events.length-known) + ' ohne Zeitangabe · am Ende einzeln abrufbar'));
    function select(i) {
      if (i<0 || i>=events.length) return;
      const previous = markers.get(events[index]);
      if (previous) previous.setAttribute('r',5);
      index = i;
      const event = events[i], dot = markers.get(event);
      if (dot) {
        dot.setAttribute('r',9);
        dot.parentNode.append(dot);
      }
      const when = Number.isFinite(event.sortTime) ? time(event.at) : 'Zeit unbekannt';
      const topic = lanes.find(l => l[0] === event.topic)[1];
      card.dataset.topic = event.topic;
      card.replaceChildren(make('strong','ms-when',when+' · '+topic),
        make('strong','ms-subject',event.label),make('span','ms-detail',event.value));
      if (event.observation) card.append(make('small','',event.observation.source));
      counter.textContent = (i+1)+' / '+events.length;
      back.disabled = i === 0;
      forward.disabled = i === events.length-1;
    }
    root.append(plot,card,controls);
    select(0);
    return delta => select(index+delta);
  }

  const view = make('div','ms-graph');
  let active = 'all';
  const filter = (key,events) => {
    active = key;
    chart(view,events);
  };
  const publicEvents = sequence.filter(e => !e.privateNote);
  const launch = button('Beameransicht','ms-launch',present);
  launch.setAttribute('aria-haspopup','dialog');
  launch.disabled = locked || !publicEvents.length;
  const notice = launch.disabled ? make('p','muted small',locked ?
    'Nur für Ausbilder. Die Beameransicht benötigt die Freigabe der Auflösung für diesen Durchlauf.' :
    'Keine projizierbaren Ereignisse. Einträge aus der Führungsreflexion bleiben im Ausbilderbericht.') : null;

  function present() {
    if (launch.disabled || !launch.isConnected) return;
    const dialog = make('dialog','ms-screen');
    dialog.setAttribute('aria-label','Nachbesprechung am Beamer');
    const stage = make('div','ms-stage');
    const head = make('header');
    const heading = make('div');
    heading.append(make('small','','MoinSim · Durchlauf '+run+(pending?' · Vorläufiger Stand':'')),make('h2','',title));
    function endPresentation() {
      if (stage.classList.contains('ms-finished')) return;
      const resume = button('Zum Ausbilderbericht','ms-return',()=>dialog.close());
      stage.classList.add('ms-finished');
      stage.replaceChildren(make('h2','','Nachbesprechung beendet'),
        make('p','ms-prompt','Bitte die Projektion oder Bildschirmfreigabe beenden, bevor du den vertraulichen Ausbilderbericht öffnest.'),resume);
      stage.scrollTop = 0;
      stage.tabIndex = -1;
      stage.focus({preventScroll:true});
    }
    const exit = button('Beenden','action-secondary',endPresentation);
    dialog.addEventListener('cancel',ev=>{
      ev.preventDefault();
      endPresentation();
    });
    head.append(heading,exit);
    const nav = make('div','ms-topics');
    const question = make('p','ms-prompt');
    const graph = make('div','ms-graph');
    const tip = make('small','ms-tip','Pfeiltasten zum Blättern · Einträge aus der Führungsreflexion bleiben im Bericht.');
    stage.append(head,nav,question,graph,tip);
    dialog.append(stage);
    view.append(dialog);
    let step;
    for (const [key,label,prompt] of topics) {
      const events = publicEvents.filter(e=>key==='all'||e.topic===key||
        (key==='difference' && e.decision && e.decision.selection!==e.decision.target));
      if (!events.length) continue;
      const tab = button(label,'',()=>{
        for (const b of nav.children) b.setAttribute('aria-pressed',String(b===tab));
        question.textContent = prompt;
        step = chart(graph,events);
      });
      tab.dataset.topic = key;
      nav.append(tab);
    }
    (nav.querySelector('[data-topic="'+active+'"]') || nav.firstElementChild).click();
    dialog.addEventListener('keydown',ev=>{
      if (ev.altKey || ev.metaKey || ev.ctrlKey || !graph.isConnected) return;
      if (ev.key==='ArrowRight' || ev.key==='ArrowLeft') {
        ev.preventDefault();
        step(ev.key==='ArrowRight'?1:-1);
      }
    });
    dialog.addEventListener('close',()=>{
      if (document.fullscreenElement === stage) document.exitFullscreen().catch(()=>{});
      dialog.remove();
      launch.focus({preventScroll:true});
    },{once:true});
    dialog.showModal();
    // The full-window dialog also works when the browser denies native fullscreen.
    if (document.fullscreenEnabled && stage.requestFullscreen) stage.requestFullscreen().catch(()=>{});
  }
  return {view,filter,launch,notice};
};
