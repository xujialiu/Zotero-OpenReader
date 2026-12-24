(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
s.r._internalReader.toggleReadAloudPopup(false)
s.r=Zotero.Reader._readers.find(x=>x.itemID===s.items[p.format].id)
w.Zotero_Tabs.select(s.r.tabID)
await wait(400)
return JSON.stringify([s.r.itemID,w.Zotero_Tabs.selectedID,s.r.tabID])
})()
