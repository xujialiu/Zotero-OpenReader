(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const r=s.r,i=r._internalReader,m=i._readAloudManager
const read=async()=>{const a=JSON.parse(await d.engine()).readers.find(x=>x.itemID===r.itemID).session
return [m.active,m.paused,a?.playing,a?.position,a?.remainingTime?.status]}
const pos=s.epubOff[22].position
m.repositionTo(6)
if(m.paused)m.togglePaused()
await wait(160)
const before=await read()
i.startReadAloudAtPosition(Cu.cloneInto(pos,r._iframeWindow))
await wait(250)
const after=await read()
await wait(550)
return JSON.stringify([pos,before,after,await read()])
})()
