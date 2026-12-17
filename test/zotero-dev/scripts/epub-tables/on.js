(async()=>{
 const s=Zotero.ZoteroTTSRun.state.tables,m=s.manager(),r=s.internal()
 await s.safe()
 s.settings()?.close(); r.toggleReadAloudPopup(false); await Zotero.Promise.delay(500)
 s.engine=async()=> (await s.diag('engine')).readers[0]
 s.tables=async()=> (await s.diag('segmentPreparation')).readers[0].state
 s.pos=i=>s.original[i].position
 s.activate=async i=>{
 r.startReadAloudAtPosition(s.pos(i))
 await Zotero.Promise.delay(600)
 if(!m.active){m.selectTier('system');m.selectVoice(JSON.parse(s.snapshot.at(-1)[0]).voice.id);await s.wait(()=>m._voice?.id.startsWith("system::"));m.activate()}
 await s.wait(()=>m._segments?.length&&m.active)
 if(!m._voice?.id.startsWith('system::'))throw Error('unexpected voice')
 }
 try{
 Zotero.Prefs.set('zotero-tts.cacheAudio',false)
 await s.activate(0); s.pause()
 const list=s.list().map(v=>v.text),state=await s.tables()
 if(list.length!==8||state.epubTables?.skipped!==7)return JSON.stringify({list,state})
 const sample=async()=>{const e=await s.engine();return [e.audio.state,e.session.playbackTime,e.session.currentIndex]}
 s.reader()._iframeWindow.document.notifyUserGestureActivation()
 m.play(); await s.wait(()=>m.activeSegment?.text===list[1]); await Zotero.Promise.delay(50)
 const prefetch=(await s.engine()).session.prefetch
 const a=await sample()
 await Zotero.Promise.delay(520)
 const b=await sample()
 if(b[1]>a[1])await s.wait(()=>m.activeSegment?.text===list[2],80)
 s.pause()
 const requests=s.list().map(v=>[v.text,m._controller.getTimestampsForSegment(v)?.length])
 const store=(await s.engine()).session.store
 return JSON.stringify({list,state,a,b,location:[m.activeSegment.text,m.activeSegment.sourcePosition],original:s.original[7].sourcePosition,prefetch,store,requests,engine:await s.engine()})
 }finally{s.pause()}
})()
