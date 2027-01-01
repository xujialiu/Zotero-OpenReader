(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,b=s.items[p.book];
 for(const undo of b.remove.splice(0))undo();
 Zotero.getMainWindow().Zotero_Tabs.close(b.r.tabID);
 await s.wait(850);
 return JSON.stringify({closed:!Zotero.Reader._readers.some(x=>x.itemID===b.id)});
})()
