(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase,{front,stop,m,view,w,diag,pdf,key,play,offset,mode,wait,pause,check}=s
 const idx=pdf?9:18,v=view(),t=Date.now(),now=()=>Date.now()-t,o={idx}
 const engine=async()=>(await s.engine()).session
 const snap=async()=>{
  const a=(await diag('autoScroll'))[0],e=await engine(),h=(await diag('highlight'))[0].views[0]
  const y=offset()[1]
  let mark
  if(pdf)mark=v._readAloudHighlightedPosition
  else{
   const sel=v._spotlights.get('ReadAloudActiveSegment')
   if(sel)mark=String(v.toDisplayedRange(sel))
  }
  return {ms:now(),y,gap:e.inGap,index:e.currentIndex,playing:e.playing,clock:e.playbackTime,active:m._activeSegment?.text?.slice(0,15)??null,shown:h.primaryShown,mark,mode:(await mode()).slice(0,3),auto:[a.mode,a.following,a.last?.reason]}
 }
 const range=async n=>{
  if(pdf)return (await diag('sentenceInView'))[0].sentence?.whole
  const seg=m.segments[n],sel=v._readAloud._positionToSelector(seg.sourcePosition)
  const r=v.toDisplayedRange(sel).getBoundingClientRect(),y=offset()[1]
  return [r.left,r.top+y,r.right,r.bottom+y]
 }
 const target=g=>(g[1]+g[3]-34-offset()[3])/2
 try{
  await front()
  if((await mode())[0]==='M'){key('M');await pause(600)}
  await play(idx);await pause(580)
  o.first=await range(idx);o.expected=target(o.first);o.read=await snap()
  key('PageDown');await pause(620);o.away=await snap()
  check(o.away.mode[0]==='M'&&!o.away.gap,'manual reading')
  await wait(async()=>{
   const x=await snap()
   if(x.gap)return true
   if(x.mark)o.lastWord=x
   return false
  },10000,18)
  o.gap=await snap();o.delay=(await engine()).gaps.last;o.gapAt=o.delay.at-t
  const before=await s.stored();o.stored=before
  check(o.gap.active===null&&o.gap.shown&&o.delay.ms===4000&&!o.delay.paragraph,'interval')
  o.keyAt=now();o.key=key('R')
  let last=o.gap.y
  o.moves=[]
  await wait(async()=>{
   const y=offset()[1],e=await engine()
   if(y!==last){o.moves.push([now(),y,e.inGap]);last=y}
   if(!o.settled&&now()>o.keyAt+900){o.settled=await snap();o.same=JSON.stringify(before)===JSON.stringify(await s.stored())}
   return !e.inGap
  },5400,14)
  o.endGap=now()
  await wait(()=>m._activeSegment?.text===m.segments[idx+1].text,2300,10)
  o.next=await snap();await pause(580);o.after=await snap();o.second=await range(idx+1);o.other=target(o.second)
  o.retained=JSON.stringify(o.lastWord?.mark)===JSON.stringify(o.gap.mark)&&JSON.stringify(o.gap.mark)===JSON.stringify(o.settled.mark)
  o.ok=o.retained&&o.same&&o.settled.gap&&o.settled.active===null&&Math.abs(o.settled.y-o.expected)<=1&&o.moves.length>0&&
   o.after.mode[0]==='M'&&o.after.index===idx+1&&o.after.playing&&Math.abs(o.after.y-o.settled.y)<=1&&Math.abs(o.other-o.expected)>1
 }catch(e){o.error=e.message}finally{stop();w.minimize()}
 return JSON.stringify(o)
})()
