(async()=>{
  const {positionsCase:s,fixture:f}=Zotero.ZoteroTTSRun.state;
  const {check,wait,diag,live,shared,native}=s,w=Zotero.getMainWindow(),o={events:[]};
  try {
    s.guard();
    check(s.issue===670 && s.origin.endsWith('.invalid') && s.bound() && await s.quiet(),'simulation');
    s.stats=async()=>{
      const a=await diag('positionSync');
      return [a.transport,a.shared.transport].map(t=>[t.syncs,t.lastTrigger,t.lastOutcome,t.running]);
    };
    s.drain=async(before,trigger)=>{
      await wait(async()=>(await s.stats()).every(([count,why,result,running],i)=>
        count>before[i][0] && (!trigger || why===trigger) && result==='ok' && !running));
      await wait(s.quiet);
      return s.stats();
    };
    const before=await s.stats();
    s.set('webdav.syncPositions',true);
    s.set('webdav.enabled',true);
    const enabled=await s.drain(before);
    s.observe(o.events);
    o.key=await s.press();
    o.first=await s.first();
    await s.pause(510);
    o.clock=await s.sample();
    s.freeze();
    w.minimize();
    o.pause=await s.drain(enabled,'pause');
    const ir=s.reader()._internalReader, c=Cu.waiveXrays(ir._readAloudSegments), mapper=Cu.waiveXrays(ir._sdt.mapper);
    o.registry=c.segments.length;
    s.target=i=>{
      const a=c.segments[i],src=c._sources.get(a),raw=src.chain.text.slice(src.rawStart,src.rawEnd);
      const start=src.rawStart+raw.length-raw.trimStart().length,end=src.rawStart+raw.trimEnd().length;
      const glyph=mapper.textNodeSpansToSourcePosition(c.getWordTextSpans(a,0,1));
      const page=glyph.pageIndex;
      check(glyph.rects.length && raw.trim().replace(/\s+/g,' ')===a.text && live()._segments[i].text===a.text,'source '+i);
      let matches=0;
      for(let j=0;j<c.segments.length;j++) if(c.segments[j].text===a.text) matches++;
      check(matches===1,'unique sentence');
      return {i,page,anchor:{exact:a.text,prefix:src.chain.text.slice(Math.max(0,start-32),start),suffix:src.chain.text.slice(end,end+32)}};
    };
    const t=o.source=s.target(s.index());
    s.targets=[s.target(6),s.target(13)];
    o.targets=s.targets.map(x=>[x.i,x.page]);
    const n=o.native=JSON.parse(s.files[native]).items[0],a=o.shared=JSON.parse(s.files[shared]).items[0];
    const db=await s.tables(),r=db.positions[0];
    s.matches=(q,a)=>q.documentId===a.id && q.format===a.format && q.locator===a.locator &&
      q.anchorExact===a.anchor.exact && q.anchorPrefix===a.anchor.prefix && q.anchorSuffix===a.anchor.suffix &&
      q.stampAt===a.stamp.at && q.stampDevice===a.stamp.device;
    o.db=s.matches(db.document_positions[0],a) && r.key===f.key && r.ts===n.ts && r.pos===JSON.stringify(n.pos);
    const [x,y,u,v]=n.pos.rects[0];
    o.ok=o.db && n.key===f.key && x===u && y===v && n.pos.pageIndex===t.page && n.ts===a.stamp.at &&
      a.id===s.ids[0] && a.format==='openreader-pdf-v1' && a.locator==='pdf:page:'+t.page &&
      ['exact','prefix','suffix'].every(k=>t.anchor[k]===a.anchor[k]) && o.first.index===t.i &&
      o.events[0].index===t.i && live().paused && o.clock.time>o.first.time && o.clock.state==='running';
  } catch(e){o.error=String(e.message);o.line=e.lineNumber;}
  finally{s.freeze();s.undo();if(w.windowState!==2)w.minimize();}
  return JSON.stringify(o);
})()
