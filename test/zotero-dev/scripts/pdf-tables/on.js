(async()=>{
 const Z=Zotero,s=Z.ZoteroTTSRun.state.tables,m=s.manager(),r=s.internal()
 s.safe()
 r.toggleReadAloudPopup(false)
 await s.wait(()=>!m.active)
 await Z.Promise.delay(500)
 Z.Prefs.set('zotero-tts.readAloud.skipPdfTables',true)
 s.pos=i=>s.original[i].position
 s.activate=async i=>{
 s.safe()
 s.reader()._iframeWindow.document.notifyUserGestureActivation()
 r.startReadAloudAtPosition(s.pos(i))
 await s.wait(()=>m.active&&m._segments?.length&&m.activeSegment)
 if(m._voice?.id!==s.id)throw Error('unexpected voice')
 }
 s.match=(v,i)=>['text','position','sourcePosition','paragraphSourcePosition'].every(k=>JSON.stringify(v[k])===JSON.stringify(s.original[i][k]))
 s.highlight=async i=>{
 const v=r._primaryView,h=(await s.diag('highlight'))[0].views[0]
 const source=s.original[i].sourcePosition
 return {source,same:JSON.stringify(source)===JSON.stringify(v._readAloudSentenceHighlightedPosition),sentence:v._readAloudSentenceHighlightedPosition,word:v._readAloudHighlightedPosition,shown:h.primaryShown,page:h.state.segmentPage}
 }
 try{
 await s.activate(0)
 const list=s.list(),state=await s.tables()
 if(list.length!==4||state.pdfTables?.skipped!==7)return JSON.stringify({list:list.map(v=>v.text),state})
 const sample=async()=>{const e=await s.engine();return [e.audio.state,e.session.playbackTime,e.session.currentIndex,e.session.voice]}
 m.play()
 await Z.Promise.delay(350)
 const a=await sample(),first=await s.highlight(0)
 await Z.Promise.delay(520)
 const b=await sample()
 if(b[1]>a[1])await s.wait(()=>m.activeSegment?.text===list[1].text,80)
 await Z.Promise.delay(250)
 s.pause()
 return JSON.stringify({list:list.map((v,i)=>[v.text,s.match(v,[0,9,10,11][i])]),state,a,b,first,next:await s.highlight(9),index:(await s.engine()).session.currentIndex})
 }finally{s.pause()}
})()
