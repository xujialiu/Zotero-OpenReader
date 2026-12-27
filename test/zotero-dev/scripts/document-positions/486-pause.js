(async () => {
  const {state}=Zotero.ZoteroTTSRun, s=state.positionsCase,o={},w=Zotero.getMainWindow();
  const {check,wait,pause,live}=s;
  try {
    check(s.issue===486 && state.positions.A8 && state.positions.A1 && !live().active,'pause setup');
    o.consumed=await s.press();
    const a=await s.first();
    await pause(510); const b=await s.sample();
    o.audio=[a,b];
    if (a.time===b.time) {await pause(650);o.audio.push(await s.sample());}
    o.clock=o.audio.at(-1).time>a.time;
    live().repositionTo(1);
    o.target=await wait(async()=>{const t=await s.sample();return t.active===1 && t.index===1 && t.playing && t;});
    s.freeze(); w.minimize();
    await pause(1150); await wait(s.quiet);
    s.manager=live(); s.voiceBefore=s.get(s.docVoice);
    const db=await s.tables(),m=live();
    const row=db.positions[0];o.paused=m.paused;o.voice=m.selectedVoiceID===s.voice.id;
    o.text=m._activeSegment?.text;o.stored=await s.stored();o.ts=row?.ts;o.incoming=row?.incoming;
    o.quote=db.document_positions[0]?.anchorExact;
    o.ok=o.paused && o.voice && o.text===state.positions.A1.sentence && o.text===o.quote &&
      JSON.parse(row.pos).value===state.positions.A1.pos.value && row.incoming===0;
    if(o.ok) s.pauseAt=row.ts;
  } catch(e) {o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');o.blocked=s.bad;o.speech=s.calls.filter(a=>a[0]==='speech').length;}
  finally {s.freeze();if(w.windowState!==2)w.minimize();}
  return JSON.stringify(o);
})()
