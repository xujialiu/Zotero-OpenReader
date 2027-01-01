(async()=>{
 const {state:s}=Zotero.ZoteroTTSRun,Z=Zotero,w=Z.getMainWindow();
 const books=Object.values(s.items);
 const closed=[];
 for(const b of books){
   const r=Z.Reader._readers.find(x=>x.itemID===b.id);
   if(!r)continue;
   for(const undo of b.remove.splice(0))undo();
   const i=r._internalReader;
   i.toggleReadAloudPopup(false);
   closed.push(!i._readAloudManager.active);
   w.Zotero_Tabs.close(r.tabID);
 }
 w.Zotero_Tabs.select(s.original[5]);
 w.minimize();
 await s.wait(1000);
 s.check(!Z.Reader._readers.length,'Reader left open');
 for(const b of books){
   const item=Z.Items.get(b.id);
   if(item&&item.key===b.key)await item.eraseTx();
 }
 await s.wait(1600);
 for(const [key,[value,user]] of Object.entries(s.prefs)){
   if(JSON.stringify(s.read(key))!==JSON.stringify([value,user])){
     if(user)Z.Prefs.set(key,value);else Z.Prefs.clear(key);
   }
 }
 const pos=await s.diag('position');
 return JSON.stringify({closed,gone:books.every(b=>!Z.Items.get(b.id)),rows:pos.database.rows,queued:pos.store.queued,writing:pos.store.writing,bounds:s.bounds()});
})()
