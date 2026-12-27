(async()=>{
  const {state}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={events:[]},w=Zotero.getMainWindow();
  const {check,pause,wait,live}=s;
  try{
    check(s.issue===487 && s.late===2 && !live().active && s.safe(),'restart gate');
    o.before=await s.quotes();o.stored=await s.stored();o.selection=s.selection();
    check(o.before.every((q,i)=>q.match && q.at===(i?150:200)) && o.stored===null && !o.selection.some(Boolean),'quotes after restart');
    o.replay=await s.enable(false);
    check(o.replay.every(t=>t[2]==='ok' && t[3]===0) && await s.stored()===null,'replay');
    s.observe(o.events);
    o.consumed=await s.press();
    o.first=await s.first();
    await pause(510);o.clock=await s.sample();
    s.freeze();w.minimize();
    check(o.first.index===4 && o.events[0]?.index===4 && s.index()===4 && live().paused,'B4 first');
    await wait(async()=> (await s.stats()).every(t=>t[1]==='pause' && !t[5]));
    await wait(s.quiet);
    o.pause=await s.stats();o.after=await s.quotes();
    o.held=await s.stored();o.unexpected=s.bad;
    o.ok=o.pause.every(t=>t[2]==='ok') && o.after.every(q=>q.match) && o.after[0].at===200 &&
      o.after[1].at>=150 && o.events[0].text===state.positions.B4.sentence && s.index()===4 && live().paused;
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  finally {s.freeze();s.undo();if(w.windowState!==2)w.minimize();await s.suspend();}
  return JSON.stringify(o);
})()
