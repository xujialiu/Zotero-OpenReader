(async()=>{
 const s=Zotero.ZoteroTTSRun.state.tables,m=s.manager()
 s.internal().toggleReadAloudPopup(false)
 await s.wait(()=>!m.active)
 Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnotes',true)
 await Zotero.Promise.delay(500)
 try{
 await s.activate(0)
 s.pause()
 await Zotero.Promise.delay(3000)
 const before=(await s.engine()).session.pdfFootnotes
 m.jumpTo(s.pos(10))
 await Zotero.Promise.delay(1400)
 s.pause()
 return JSON.stringify({before,list:s.list().map(v=>v.text),state:await s.tables(),active:m.activeSegment?.text,session:((v)=>[v.position,v.currentIndex,v.pdfFootnotes])((await s.engine()).session),highlight:await s.highlight(11)})
 }finally{s.pause()}
})()
