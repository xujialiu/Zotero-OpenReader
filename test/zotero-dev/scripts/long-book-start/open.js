(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,[fmt]=params.args,z=Zotero,w=z.getMainWindow();
 s.check(s.safe()&&await s.quiet(),'guard');
 s.books??={};
 if(!s.books[fmt]){
 const file=fmt.startsWith('epub')?'scroll-performance/scroll-performance.epub':'fixture-a.pdf';
 const item=await z.Attachments.importFromFile({file:z.File.pathToFile(params.fixturesDir+'/'+file),libraryID:z.Libraries.userLibraryID,title:'Long book '+fmt});
 s.books[fmt]=item.id;s.ids.push(item.id);s.files[item.id]=item.key;
 z.Reader.open(item.id);
 }
 state.fixture={itemID:s.books[fmt]};
 const r=await s.wait(()=>s.reader()?._internalReader?._readAloudManager&&s.reader());
 w.Zotero_Tabs.select(r.tabID);
 const ir=Cu.waiveXrays(r._internalReader);
 await ir._loadSDT();w.minimize();await s.pause(300);
 return JSON.stringify({type:ir._type,blocks:ir._sdt.structure.content.length,manager:!!ir._readAloudManager,window:w.windowState,patched:(await s.diag('segmentPreparation')).readers.find(x=>x.itemID===r.itemID).state});
})()
