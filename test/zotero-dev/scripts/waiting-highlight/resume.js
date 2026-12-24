(async()=>{
 const a=Zotero.ZoteroTTSRun.state.wait408,{i,m,r,sleep}=a,out={}
 try{
 r._iframeWindow.document.notifyUserGestureActivation()
 if(!m.paused||m.selectedVoiceID!=="local::af_fake")throw Error("Need paused fixture")
 m.togglePaused()
 await a.until(()=>m.active&&m.selectedVoiceID)
 if(m.selectedVoiceID!=="local::af_fake")throw Error("Voice")
 await a.until(async()=> (await a.engine()).session?.playing)
 for(let ms of [80,500]){
 await sleep(ms);const e=await a.engine();out[ms]=[e.audio.state,e.session.playbackTime]
 }
 }finally{i.toggleReadAloudPopup(false)}
 await sleep(600)
 out.saved=i._state.readAloudState.savedPosition
 out.sample=i._readAloudSegments.segments[5]
 return JSON.stringify(out)
})()
