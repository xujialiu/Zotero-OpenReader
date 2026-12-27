(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.highlightCase,{front,m,i,w,diag,stop,resume,play,key,offset,box,check,pause,wait,mode}=s,o={}
 const snap=async()=>{
  const a=(await diag('sentenceInView'))[0]
  return {at:m.activeTimestamp?.charStart,p:offset(),q:offset(true),word:a.part,whole:a.sentence?.whole,reason:a.last?.reason,ms:Date.now()-t}
 }
 const t=Date.now()
 try{
  await front();i.focusView(true)
  check(['sentence','outside'].includes(params.style),'style')
  s.set('readAloud.autoScrollMode',params.style)
  await pause(350)
  check((await mode())[0]==='P','P')
  await play(0);stop();await pause(650)
  const a=await snap(),g=a.whole,b=box()
  o.seed=a
  check(g&&g[2]-g[0]>b.clientWidth&&g[3]-g[1]<90,'wide')
  b.scrollLeft=Math.floor(g[0]);b.scrollTop=Math.round((g[1]+g[3]-34-b.clientHeight)/2)
  await pause(450);resume();await pause(75)
  o.start=await snap();o.mode=await mode()
  const auto=(await diag('autoScroll'))[0]
  o.auto=[auto.mode,auto.line,auto.following,auto.covered];o.timing=(await diag('highlight'))[0].views.map(v=>v.activeWordTimestamp)
  check(o.start.word&&o.timing.includes('real')&&auto.mode===params.style,'timing')
  const [x,y,width]=o.start.p
  const trace=o.trace=[]
  await wait(async()=>{
   const v=await snap()
   if(!v.word)return false
   if(trace.at(-1)?.at!==v.at||trace.at(-1)?.p[0]!==v.p[0])trace.push(v)
   const extra=v.word[2]-x-width
   if(extra>1){
    o.clip??=v
    if(Math.abs(v.p[0]-x-extra)<=1){o.right=v;return true}
   }
   return false
  },4000,9)
  stop();await pause(500);o.settled=await snap();o.partial=await mode()
  check(o.settled.at===o.right.at,'advanced')
  key('PageDown');await pause(600)
  b.scrollTop=y;b.scrollLeft=Math.ceil(o.settled.word[0]+70);await pause(400)
  o.left=await snap();o.manual=await mode();check(o.manual[0]==='M','browse')
  o.key=key('R');await pause(850);o.end=await snap();o.final=await mode()
  o.ok=o.final[0]==='M'&&m.paused&&Math.abs(o.end.p[0]-o.end.word[0])<=1&&Math.abs(o.end.p[1]-y)<=1&&
   Math.abs(o.settled.p[0]+width-o.clip.word[2])<=1&&trace.concat(o.end).every(v=>Math.abs(v.p[1]-y)<=1&&v.q.join()===o.start.q.join())
 }catch(e){o.error=e.message}finally{stop();w.minimize()}
 return JSON.stringify(o)
})()
