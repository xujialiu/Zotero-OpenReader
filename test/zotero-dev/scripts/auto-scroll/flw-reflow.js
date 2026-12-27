(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase,{front,stop,play,i,m,w,wait,pause,offset,view,mode,check,win,diag,pdf}=s,o={}
 const t=Date.now()
 const sample=async()=>{
  const a=(await diag('autoScroll'))[0],v=view(),p=offset(),q=offset(true)
  let rect
  if(pdf){
   const row=(await diag('sentenceInView'))[0]
   rect=row.part?.map((x,j)=>x-p[j%2])
  }else{
   const sel=v._spotlights.get('ReadAloudActiveSegment'),r=sel&&v.toDisplayedRange(sel)?.getBoundingClientRect()
   if(r)rect=[r.left,r.top,r.right,r.bottom]
  }
  const edges=[a.covered?.top??34,p[3]-(a.covered?.bottom||0)]
  return {ms:Date.now()-t,at:m.activeTimestamp?.charStart,p,q,rect,edges,err:rect?(rect[1]+rect[3]-edges[0]-edges[1])/2:null,reason:a.last?.reason}
 }
 try{
  await front();i.focusView(true);i.setSplitViewSize('25%');await pause(550)
  check((await mode())[0]==='P','P')
  const idx=pdf?9:18
  await play(idx);await pause(520)
  o.before=await sample()
  const a=(await diag('autoScroll'))[0]
  o.auto=[a.kind,a.mode,a.line,a.following,a.covered,a.placedLine];o.speed=m.speed
  o.timing=(await diag('highlight'))[0].views.map(v=>v.activeWordTimestamp)
  check(o.before.rect&&Math.abs(o.before.err)<=1&&o.timing.includes('real'),'center')
  i.setSplitViewSize('75%')
  const trace=o.trace=[]
  let placed
  for(let n=0;n<130;n++){
   const x=await sample()
   if(m._activeSegment?.text!==m.segments[idx].text)break
   if(!x.rect){await pause(12);continue}
   if(x.p[3]<o.before.p[3]&&x.rect[3]>x.edges[1])o.clip??=x
   if(o.clip&&Math.abs(x.err)<=1)placed??=x
   const prev=trace.at(-1)
   if(!prev||prev.at!==x.at||prev.p[1]!==x.p[1]||prev.q[1]!==x.q[1]||x.p[3]!==prev.p[3])trace.push(x)
   if(placed&&x.at!==placed.at&&x.ms-placed.ms>200)break
   await pause(14)
  }
  o.placed=placed;o.end=await sample();o.mode=await mode();o.clock=(await s.engine()).session.playbackTime
  o.ok=!!placed&&o.end.at!==placed.at&&Math.abs(o.end.p[1]-placed.p[1])<=1&&Math.abs(o.end.err)<=1&&o.mode[0]==='P'&&Math.abs(o.end.q[1]-o.clip.q[1])<=1
 }catch(e){o.error=e.message}finally{stop();w.minimize()}
 return JSON.stringify(o)
})()
