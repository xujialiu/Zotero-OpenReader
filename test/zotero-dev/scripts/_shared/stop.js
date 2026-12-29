(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase;
 s.release?.();
 for(const r of [...Zotero.Reader._readers])if(s.ids.includes(r.itemID)){
 r._internalReader?.toggleReadAloudPopup(false);
 if(!r.tabID){r.close();await s.wait(()=>!Zotero.Reader._readers.includes(r))}
 }
 s.set('local.enabled',false);s.set('compatible.enabled',false);
 await s.pause(400);
 return JSON.stringify({safe:s.gates(),pending:!!s.pending})
})()
