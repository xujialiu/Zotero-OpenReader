(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,b=s.items[p.book];
 await s.guard(b);
 const start=Date.now();
 await s.until(()=>b.saved()===b.old,5000);
 const e=await b.engine(),pos=(await s.diag('position')).readers.find(x=>x.itemID===b.id);
 return JSON.stringify({elapsed:Date.now()-start,active:b.m.active,selection:!!b.v.getSelectionPosition(),saved:b.saved()===b.old,stored:pos.stored?.value===b.old,clock:e.session.playbackTime,playing:e.session.playing});
})()
