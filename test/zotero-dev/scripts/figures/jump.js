(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const r=s.r,i=r._internalReader,m=i._readAloudManager,v=i._primaryView
v.clearSelection()
m.repositionTo(0)
if(m.paused)m.togglePaused()
await wait(120)
const read=async()=>JSON.parse(await d.engine()).readers.find(x=>x.itemID===r.itemID).session
const before=(await read()).position
const pos=s[p.source][p.target].sourcePosition
i.startReadAloudAtPosition(Cu.cloneInto(pos,r._iframeWindow))
await wait(200)
if(!m.paused)m.togglePaused()
const after=(await read()).position
return JSON.stringify({before,pos,after,text:m.segments[after]?.text,drawn:v._readAloudHighlightedPosition,voice:m.selectedVoiceID})
})()
