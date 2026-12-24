(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const i=s.r._internalReader,m=i._readAloudManager,v=i._primaryView
const page=v._iframeWindow.document.querySelector('.page[data-page-number="1"]')
const box=page.querySelector('canvas').getBoundingClientRect()
const paint=Array.from(page.querySelectorAll('.overlayRect'),x=>{
 const a=x.getBoundingClientRect(),scale=box.width/612
 return [x.style.backgroundColor,...[a.left-box.left,box.bottom-a.bottom,a.right-box.left,box.bottom-a.top].map(y=>+(y/scale).toFixed(2))]
})
const at=async()=>JSON.parse(await d.engine()).readers.find(x=>x.itemID===s.r.itemID).session.position
const steps=[await at()]
for(const unit of ['sentence','paragraph']){
 for(const cmd of ['skipBack','skipAhead']){
 m[cmd](unit);await wait(100);steps.push(await at())
 }
}
m.repositionTo(1)
if(m.paused)m.togglePaused()
await wait(180)
steps.push(await at())
await wait(500)
steps.push(await at())
if(!m.paused)m.togglePaused()
i.toggleReadAloudPopup(false)
return JSON.stringify({paint,expected:s.pdfOff[6].sourcePosition,steps})
})()
