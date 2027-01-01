(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,b=s.items[p.book],Z=Zotero;
 const log=await Z.Debug.get();
 const lines=log.split('\n');
 const relevant=lines.filter(x=>/\[zotero-tts\].*(epub|upgrade|error|fail|adopt)|dead object|zotero-tts\.js:/i.test(x));
 const errors=Z.getErrors().map(String).filter(x=>!s.errors.includes(x)&&/dead object|zotero-tts/i.test(x));
 const e=await b.engine();
 const out={same:Z.Reader._readers.find(x=>x.itemID===b.id)?._internalReader===b.i,samePack:b.pack===b.i._sdt,sameList:b.collection===b.i._readAloudSegments,active:b.m.active,paused:b.m.paused,selected:Z.getMainWindow().Zotero_Tabs.selectedID===b.r.tabID,count:b.list().length,controller:e.controller,stats:e.stats,err:e.session.error,entries:relevant.length,errors:errors.length};
 out.lines=relevant;out.console=errors;
 return JSON.stringify(out);
})()
