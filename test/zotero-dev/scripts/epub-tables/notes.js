(async()=>{
 const s=Zotero.ZoteroTTSRun.state.tables,m=s.manager(),r=s.internal(),jumps=[]
 r.toggleReadAloudPopup(false)
 await s.wait(()=>!m.active)
 for(const name of ['Footnotes','FootnoteMarkers'])Zotero.Prefs.set('zotero-tts.readAloud.skipEpub'+name,true)
 try{
 await s.safe()
 await s.activate(0)
 await s.wait(()=>m.activeSegment)
 s.pause()
 const list=s.list(),state=await s.tables()
 const audio=await r._readAloudRemoteInterface.getAudio(list[3],m._voice,{held:false})
 for(const i of [9,10]){
 m.jumpTo(s.pos(i))
 await Zotero.Promise.delay(500)
 await s.wait(()=>m.activeSegment?.text===s.original[11].text)
 s.pause()
 jumps.push([i,(await s.engine()).session.position,m.activeSegment.text])
 if(i===9){m.jumpTo(s.pos(1));await s.wait(()=>m.activeSegment?.text===list[1].text);s.pause()}
 }
 return JSON.stringify({list:list.map(v=>v.text),state,speech:audio.speechText,jumps})
 }finally{s.pause()}
})()
