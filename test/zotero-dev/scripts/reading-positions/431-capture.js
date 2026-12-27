(async()=>{
  const {state}=Zotero.ZoteroTTSRun,s=state.positionsCase,w=Zotero.getMainWindow(),o={};
  const {check,wait,pause,live,reader}=s;
  try{
    check(s.issue===431 && s.safe() && !live().active && s.get('readAloud.speedPercent')===50,'PDF precondition');
    o.consumed=await s.press();o.probe=await s.first();
    await pause(505);o.clock=await s.sample();
    const m=live(),segments=m._segments,r=reader(),mapper=Cu.waiveXrays(r._internalReader._sdt.mapper);
    const copy=x=>JSON.parse(JSON.stringify(x));
    const point=source=>{
      const rect=source?.rects?.[0];if(!rect)return null;
      const x=Math.round((rect[0]+rect[2])*5)/10,y=Math.round((rect[1]+rect[3])*5)/10;
      return {pageIndex:source.pageIndex,rects:[[x,y,x,y]]};
    };
    const map=v=>copy(mapper.sourceToSDTPosition(Cu.cloneInto(v,r._iframeWindow)));
    let n=-1;
    for(let i=1;i<segments.length;i++) if(segments[i].text==='We go.' && segments[i].sourcePosition.pageIndex===1){n=i;break;}
    o.n=n;check(n>0,'gap sentence not segmented');
    const seg=segments[n],range=copy(seg.position);
    o.text=String(seg.text);o.range=range;o.rect=copy(seg.sourcePosition.rects[0]);
    const inside=a=>a && ['start','end'].every(k=>a[k].slice(0,-1).join(',')===range[k].slice(0,-1).join(',') &&
      a[k].at(-1)>=range.start.at(-1) && a[k].at(-1)<=range.end.at(-1)) && a.start.at(-1)<a.end.at(-1);
    const legacy=point(seg.sourcePosition), [x,y]=legacy.rects[0];
    o.legacy=legacy;o.miss=map(legacy);o.near=map({pageIndex:1,rects:[[x-4,y,x+4,y]]});
    o.matches=[];
    for(let i=0;i<segments.length;i++) if(JSON.stringify(point(segments[i].sourcePosition))===JSON.stringify(legacy))o.matches.push(i);
    check(o.miss===null && o.matches.length===1 && inside(o.near),'no verified miss');
    m.repositionTo(n);
    o.target=await wait(async()=>{const t=await s.sample();return t.playing && t.index===n && t.active===n && t;},5400,10);
    s.freeze();w.minimize();
    await pause(1100);await wait(s.quiet);
    o.stored=await s.stored();o.hit=map(o.stored);
    o.paused=m.paused;o.current=s.index();
    check(o.target.speed===0.5 && o.paused && o.current===n && inside(o.hit) && o.stored.pageIndex===1 &&
      o.stored.rects.length===1 && JSON.stringify(point(o.stored))===JSON.stringify(o.stored) &&
      JSON.stringify(legacy)!==JSON.stringify(o.stored),'captured glyph');
    s.gap={n,text:o.text,legacy,captured:o.stored};
    o.ok=true;
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');o.bad=s.bad;}
  finally{s.freeze();if(w.windowState!==2)w.minimize();}
  return JSON.stringify(o);
})()
