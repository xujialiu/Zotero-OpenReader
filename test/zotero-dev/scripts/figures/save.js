(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const i=s.r._internalReader,m=i._readAloudManager
m.repositionTo(p.at)
if(m.paused)m.togglePaused()
await wait(220)
if(!m.paused)m.togglePaused()
await wait(850)
const row=JSON.parse(await d.position()).readers.find(x=>x.itemID===s.r.itemID)
return JSON.stringify([m.active,m.paused,m.selectedVoiceID,row,JSON.parse(await d.pluginPlayer())?.readers?.[0]?.open])
})()
