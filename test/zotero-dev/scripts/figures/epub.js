(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const r=s.r,i=r._internalReader,m=i._readAloudManager,v=i._primaryView,doc=v._iframeWindow.document
const node=doc.querySelector('figcaption').firstChild
const sel=doc.getSelection()
sel.setBaseAndExtent(node,11,node,17)
await wait(250)
const selected=[sel.toString(),v.getSelectionPosition(),i.getSelectionPosition()]
r._iframeWindow.document.notifyUserGestureActivation()
i.startReadAloudAtPosition(i.getSelectionPosition()||v.getSelectionPosition())
await wait(230)
if(!m.paused)m.togglePaused()
v.clearSelection()
const now=async()=>JSON.parse(await d.engine()).readers.find(x=>x.itemID===r.itemID).session.position
const start=await now()
const panel=Array.from(doc.querySelectorAll('text')).find(x=>x.textContent==='Panel X').firstChild
const range=doc.createRange()
range.setStart(panel,2);range.setEnd(panel,5)
const pos=v.toSelector(range)
if(!pos)throw Error('no panel selector')
m.togglePaused()
i.startReadAloudAtPosition(pos)
await wait(240)
if(!m.paused)m.togglePaused()
await wait(100)
const end=await now()
return JSON.stringify({selected,start,text:m.segments[start].text,pos,end,result:m.segments[end].text,voice:m.selectedVoiceID,selector:m.segments[end].sourcePosition})
})()
