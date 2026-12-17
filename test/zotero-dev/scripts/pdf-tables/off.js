(async()=>{
 const s=Zotero.ZoteroTTSRun.state.tables,m=s.manager()
 s.safe=async()=>{
 const id=JSON.parse(s.read('zotero-tts.readAloud.memory')[0]).voice.id
 if(!(await s.diag('systemProvider')).voices.some(v=>'system::'+v.id===id)||s.read('zotero-tts.readAloud.volume')[0]!==0)throw Error('voice or volume')
 }
 await s.safe()
 s.pause=()=>{if(m.active&&!m.paused)m.pause()}
 if(!m.active)await s.internal().toggleReadAloudPopup(true)
 await s.wait(()=>m._allVoices.length)
 m.selectTier("system")
 m.selectVoice(JSON.parse(s.snapshot.at(-1)[0]).voice.id)
 if(!m.active)m.activate()
 try{await s.wait(()=>m.active&&m._voice?.id.startsWith("system::")&&m._segments?.length)}finally{s.pause()}
 s.list=()=>Array.from(m._segments)
 s.original=s.list()
 return JSON.stringify([m._voice.id,m.paused,s.original.map(v=>[v.text.length,v.text.slice(0,24),v.position.start]),s.original[0],await s.diag('segmentPreparation')])
})()
