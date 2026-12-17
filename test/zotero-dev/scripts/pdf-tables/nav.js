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
 await s.activate(3)
 s.pause()
 out.push(await s.arrive(2,'start'))
 if(!out.at(-1).at(-1))return JSON.stringify(out)
 m.jumpTo(s.pos(6))
 out.push(await s.arrive(3,'jump'))
 if(!out.at(-1).at(-1))return JSON.stringify(out)
 for(const paused of [true,false])for(const unit of ['sentence','paragraph']){
 for(const [method,i] of [['skipBack',2],['skipAhead',3]]){
 if(paused)s.pause();else m.play()
 m[method](unit)
 out.push(await s.arrive(i,[paused,unit,method]))
 if(!out.at(-1).at(-1))return JSON.stringify(out)
 }}
 s.pause()
 m.jumpTo(s.pos(11))
 await Zotero.Promise.delay(750)
 const e=await s.engine()
 return JSON.stringify({out,end:e.session,active:m.activeSegment?.text})
 }finally{s.pause()}
})()
