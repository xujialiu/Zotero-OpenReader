(async()=>{
 const s=Zotero.ZoteroTTSRun.state.tables,m=s.manager()
 s.safe=()=>{
 if(JSON.parse(s.read('zotero-tts.readAloud.memory')[0]).voice.id!==s.id||
 s.read('zotero-tts.readAloud.volume')[0]!==0||s.read('zotero-tts.local.baseURL')[0]!==Zotero.ZoteroTTSRun.params.url)throw Error('voice or volume')
 }
 s.safe()
 s.pause=()=>{if(m.active&&!m.paused)m.pause()}
 s.list=()=>Array.from(m._segments)
 s.engine=async()=> (await s.diag('engine')).readers[0]
 s.tables=async()=> (await s.diag('segmentPreparation')).readers[0].state
 s.reader()._iframeWindow.document.notifyUserGestureActivation()
 try{
 if(!m.active&&!s.internal()._state.readAloudState.popupOpen)await s.internal().toggleReadAloudPopup(true)
 await s.wait(()=>Array.from(m._allVoices,v=>v.id).includes(s.id))
 m.selectTier("kokoro");m.selectVoice(s.id)
 await Zotero.Promise.delay(400)
 if(!m.active)m.play()
 await s.wait(()=>m.active&&m._voice?.id===s.id&&m._segments?.length)
 }finally{s.pause()}
 s.original=s.list()
 return JSON.stringify([m._voice.id,m.paused,s.original.map(v=>[v.text.length,v.text.slice(0,24),v.position.start]),s.original[0],await s.tables()])
})()
