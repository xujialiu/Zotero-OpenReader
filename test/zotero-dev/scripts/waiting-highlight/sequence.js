(async()=>{
 const {state:{wait408:a},params:{index}}=Zotero.ZoteroTTSRun,{i,m,v,r,sleep}=a
 const seg=i._readAloudSegments.segments[index],out=a.trace={expected:[seg.text,seg.sourcePosition],before:[i._state.readAloudState.savedPosition,await a.pos()]}
 try{
 if(v._pages){
 v._setSelectionRanges(Components.utils.cloneInto([{pageIndex:seg.sourcePosition.pageIndex,position:seg.sourcePosition,text:seg.text,collapsed:false}],r._iframeWindow))
 }else{
 const range=v.toDisplayedRange(seg.sourcePosition),selection=range.startContainer.ownerDocument.getSelection()
 selection.removeAllRanges();selection.addRange(range)
 }
 if(!v.getSelectionPosition())throw Error("Missing selection")
 r._iframeWindow.document.notifyUserGestureActivation()
 i.startReadAloudAtPosition(v.getSelectionPosition())
 v.clearSelection()
 await sleep(850)
 out.wait=await a.capture()
 await a.until(async()=> (await a.engine()).session?.playing)
 await sleep(60)
 out.word=await a.capture()
 await a.until(async()=> (await a.engine()).session?.inGap)
 out.gap=await a.capture()
 await a.until(async()=> (await a.engine()).session?.waitingIndex===index+1)
 await sleep(70)
 out.next=await a.capture()
 m.togglePaused();await sleep(120)
 out.pause=await a.capture()
 }catch(e){out.error=String(e)+e.stack}
 finally{i.toggleReadAloudPopup(false)}
 await sleep(2500)
 out.closed=await a.capture()
 return JSON.stringify(out)
})()
