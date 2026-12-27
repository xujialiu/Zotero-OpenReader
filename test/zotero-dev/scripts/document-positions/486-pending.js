(async()=>{
  const {state}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={};
  try{
    const {check,diag,live}=s;
    const m=live(), db=await s.tables(),row=db.positions[0],q=db.document_positions[0];
    o.schema=(await diag('position')).database.userVersion;
    o.same= (m===s.manager);o.active=m.active;o.paused=m.paused;o.index=s.index();o.text=m._activeSegment?.text;
    o.choice=s.get(s.docVoice)===s.voiceBefore && m.selectedVoiceID===s.voice.id;
    o.ts=row.ts;o.incoming=row.incoming;o.at=q.stampAt;o.stored=await s.stored();
    o.selector=JSON.parse(row.pos).value;
    o.quote=q.anchorExact;
    o.noReplay=(await diag('positionSync')).folder===false && s.beforeReload===JSON.stringify(s.files);
    check(o.schema===6 && o.same && o.active && o.paused && o.index===1 && o.choice && o.ts===s.stamp &&
      o.at===s.stamp && o.incoming===1 && o.quote===state.positions.A8.sentence &&
      o.selector===state.positions.A8.pos.value && o.stored?.value===o.selector && o.noReplay,'pending row after install');
    o.ok=true;
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  return JSON.stringify(o);
})()
