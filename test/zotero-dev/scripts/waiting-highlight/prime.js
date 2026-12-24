(async()=>{
 const a=Zotero.ZoteroTTSRun.state.wait408,{i,m,r}=a
 r._iframeWindow.document.notifyUserGestureActivation()
 i.toggleReadAloudPopup(true)
 try{
 await a.until(()=>m.active&&m.selectedVoiceID)
 if(m.selectedVoiceID!=="local::af_fake")throw Error("Wrong voice")
 await a.until(async()=>Number.isInteger((await a.engine()).session?.waitingIndex))
 }finally{if(m.active&&!m.paused)m.togglePaused()}
 return JSON.stringify([m.selectedVoiceID,m.paused,(await a.engine()).session.waitingIndex,i._readAloudSegments.segments.length])
})()
