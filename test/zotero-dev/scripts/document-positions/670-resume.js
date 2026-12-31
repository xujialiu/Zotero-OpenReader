(async()=>{
  const s=Zotero.ZoteroTTSRun.state.positionsCase,w=Zotero.getMainWindow(),o={events:[]};
  const {live,check,wait,shared}=s;
  try {
    s.guard();
    const ir=s.reader()._internalReader,m=live(),idle=!!s.pausedVerified;
    check(s.issue===670 && m.active && m.paused && s.index()===(idle?6:0) && !s.selection().some(Boolean),'start');
    if(idle){
      ir.toggleReadAloudPopup(false);
      await wait(()=>!live().active);
      await s.pause(700);
    }
    await wait(s.quiet);
    o.active=live().active;
    const t=s.targets[Number(idle)],file=JSON.parse(s.files[shared]),a=file.items[0];
    a.anchor=t.anchor;
    a.locator=o.locator='pdf:'+(idle?'sdt':'1')+':'+t.page+':99999';
    a.stamp={at:Math.max(Date.now(),a.stamp.at+1),device:'iPhone-test'};
    o.at=a.stamp.at;
    const before=await s.stats(),puts=s.puts.length;
    s.observe(o.events);
    const staged=s.files[shared]=JSON.stringify(file);
    if(idle) o.key=await s.press();
    else ir.toggleReadAloudPaused();
    o.first=await s.first();
    const sampled=Date.now();
    await s.pause(510);
    o.second=await s.sample();
    o.elapsedMs=Date.now()-sampled;
    s.freeze();
    if(w.windowState!==2)w.minimize();
    o.paused=live().paused;
    o.index=s.index();
    await s.pause(1100);
    await wait(s.quiet);
    o.stats=await s.stats();
    const db=await s.tables();
    o.db=s.matches(db.document_positions[0],a);
    o.unchanged=s.files[shared]===staged && !s.puts.slice(puts).some(([n,text])=>n===shared && text!==staged);
    o.advanced=o.second.playing && o.second.voice && o.second.state==='running' &&
      o.second.index===t.i && o.second.active===t.i && o.second.time>o.first.time;
    o.ok=o.advanced && o.paused && o.index===t.i && o.first.index===t.i && o.first.active===t.i &&
      o.events[0]?.index===t.i && o.events[0].text===t.anchor.exact && o.db && o.unchanged &&
      o.stats.every(([count,,result],i)=>count>before[i][0] && result==='ok');
    if(!idle && o.ok)s.pausedVerified=true;
  }catch(e){o.error=String(e.message);}
  finally{s.freeze();s.undo();if(w.windowState!==2)w.minimize();}
  return JSON.stringify(o);
})()
