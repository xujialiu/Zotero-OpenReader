(async()=>{
 const s=Zotero.ZoteroTTSRun.state.tables,m=s.manager(),r=s.internal(),out=[]
 s.arrive=async (i,label)=>{
 const e=await s.engine()
 await Zotero.Promise.delay(350)
 const v=(await s.engine()).session
 return [label,e.session.position,v.position,m.activeSegment?.text,m.paused,v.position===i]
 }
 try{
 r.toggleReadAloudPopup(false)
 await Zotero.Promise.delay(500)
 await s.activate(1)
 s.pause()
 out.push(await s.arrive(1,'start'))
 if(!out.at(-1).at(-1))return JSON.stringify(out)
 for(const j of [5,6,8]){
 m.skipBack("sentence")
 await s.wait(()=>m.activeSegment?.text===s.original[0].text)
 s.pause()
 m.jumpTo(s.pos(j))
 out.push(await s.arrive(1,'jump '+j))
 if(!out.at(-1).at(-1))return JSON.stringify(out)
 }
 for(const paused of [true,false])for(const unit of ['sentence','paragraph']){
 for(const [method,i] of [['skipBack',0],['skipAhead',1]]){
 if(paused)s.pause();else m.play()
 m[method](unit)
 out.push(await s.arrive(i,[paused,unit,method]))
 if(!out.at(-1).at(-1))return JSON.stringify(out)
 }}
 s.pause()
 m.jumpTo(s.pos(12))
 await Zotero.Promise.delay(750)
 const e=await s.engine()
 return JSON.stringify({out,end:[e.session.ended,e.session.playing,e.session.currentIndex,e.session.position],active:m.activeSegment?.text})
 }finally{s.pause()}
})()
