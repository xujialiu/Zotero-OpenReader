(async()=>{
  const {state}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={events:[],jumps:[]};
  const {live,wait,check,pause,reader}=s, target=state.positions.A8;
  try {
    s.guard();
    const m=live(),ir=reader()._internalReader;
    check(s.issue===486 && m===s.manager && m.paused && s.index()===1 && !s.selection().some(Boolean),'before replay');
    o.replay=await s.enable(false);
    check(o.replay.every(t=>t[2]==='ok' && t[3]===0) && m.paused && s.index()===1 &&
      s.beforeReload===JSON.stringify(s.files),'replay');
    s.observe(o.events);
    s.wrap(m,'jumpTo',(fn,self,args)=>{
      o.jumps.push([Date.now(),typeof args[0]==='number'?args[0]:null]);
      return Reflect.apply(fn,self,args);
    });
    const resume=async()=>{
      s.guard();
      check(m.paused && !s.selection().some(Boolean),'paused with no selection');
      ir.toggleReadAloudPaused();
      const first=await s.first();
      await pause(120);
      s.freeze();
      return first;
    };
    o.first=await resume();
    o.initialJumps=o.jumps.length;
    check(o.events[0]?.index===8 && o.first.index===8 && o.initialJumps===1,'first play');
    await wait(async()=> (await s.stats()).every(t=>t[1]==='pause' && !t[5]));
    await wait(s.quiet);
    o.pause=await s.stats();
    const db=await s.tables(), row=db.positions[0], quote=db.document_positions[0];
    o.ts=row.ts;o.incoming=row.incoming;o.at=quote.stampAt;
    o.local=JSON.parse(row.pos).value;o.exact=quote.anchorExact;
    o.filesSame=s.beforeReload===JSON.stringify(s.files);o.puts=s.puts.length;
    o.revert=s.puts.some(([name,text])=>JSON.parse(text).items.some(i=>name===s.native?
      i.pos.value===state.positions.A1.pos.value : i.anchor.exact===state.positions.A1.sentence));
    check(o.ts===s.stamp && !o.incoming && o.at===s.stamp && o.local===target.pos.value &&
      o.exact===target.sentence && o.filesSame && !o.revert && o.pause.every(t=>t[2]==='ok'),'pause write');
    o.again=await resume();
    await pause(650);await wait(s.quiet);
    o.moreJumps=o.jumps.length-o.initialJumps;
    o.sameVoice=s.get(s.docVoice)===s.voiceBefore && m.selectedVoiceID===s.voice.id;
    o.ok=o.moreJumps===0 && o.again.index===8 && o.sameVoice && o.events.every(e=>e.index===8) &&
      s.index()===8 && m.paused && s.beforeReload===JSON.stringify(s.files);
  }catch(e) {o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  finally {s.freeze();s.undo();await s.suspend();}
  return JSON.stringify(o);
})()
