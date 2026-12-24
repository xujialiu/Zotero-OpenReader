(async()=>{
 const z=Zotero,a=z.ZoteroTTSRun.state.wait408,d=z.ZoteroTTS.diagnostics
 a.engine=async()=>JSON.parse(await d.engine()).readers[0]
 a.pos=async()=>JSON.parse(await d.position()).readers[0].stored
 a.until=async f=>{for(let n=0;n<120;n++){if(await f())return;await a.sleep(50)}throw Error("condition timed out")}
 a.capture=async()=>{
 const {i,m,v}=a,e=await a.engine(),s=e.session,h=JSON.parse(await d.highlight())[0].views[0]
 let mark=null
 if(v._pages){
 let p=v._readAloudHighlightedPosition
 if(p){
 const page=Array.from(v._pages).find(x=>x._pageIndex===p.pageIndex)._originalPage
 mark=[p,Array.from(page.div.querySelectorAll(".annotationOverlay .overlayRect"),el=>{
 const css=el.ownerDocument.defaultView.getComputedStyle(el)
 return [css.backgroundColor,css.opacity,...["left","top","width","height"].map(k=>css[k])]
 })]
 }
 }else{
 let sel=v._spotlights.get("ReadAloudActiveSegment")
 if(sel){let range=v.toDisplayedRange(sel);mark=[range.toString(),...["x","y","width","height"].map(k=>range.getBoundingClientRect()[k]),Array.from(v._iframeWindow.document.querySelector("#annotation-overlay").shadowRoot.querySelectorAll("g[fill] path"),el=>{
 const css=el.ownerDocument.defaultView.getComputedStyle(el),rect=el.getBoundingClientRect()
 return [css.fill,css.opacity,rect.x,rect.y,rect.width,rect.height,el.parentElement.getAttribute("fill"),el.parentElement.getAttribute("data-darkreader-inline-fill")]
 })]}
 }
 return {t:Date.now(),engine:[s?.waitingIndex,s?.playing,s?.inGap,s?.position,s?.playbackTime,s?.error],manager:[m.selectedVoiceID,m.paused,m.activeSegment?.text],saved:i._state.readAloudState.savedPosition,stored:await a.pos(),view:[h.patched,h.primaryShown,h.state?.waiting,h.granularity,h.state?.wordPosition],mark}
 }
 return JSON.stringify("ready")
})()
