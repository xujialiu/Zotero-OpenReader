(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase,{m,w,front,stop,play,key,mode,check,wait,pause,win,view,doc,diag}=s,o={}
 let a,old
 try{
  await front()
  const u=win(),d=u.document,b=d.scrollingElement,v=view()
  a=d.getElementById('article');old=a.style.marginRight;a.style.marginRight='10px'
  const panel=Array.from(doc.querySelectorAll('iframe')).find(f=>f.contentDocument?.querySelector('.mode'))
  const edge=panel.getBoundingClientRect().right
  o.size=[b.scrollHeight,b.clientHeight,a.scrollHeight,a.clientHeight,edge,a.getBoundingClientRect().left]
  check(a.scrollHeight>a.clientHeight&&b.scrollHeight>b.clientHeight&&o.size[5]>edge,'scrollers')
  const read=async n=>{
   const seg=m.segments[n],h=v._readAloud
   const sel=h._positionToSelector(seg.sourcePosition)||h._positionToSelector(seg.position)
   const range=v.toDisplayedRange(sel),r=range.getBoundingClientRect(),p=a.getBoundingClientRect()
   check(String(range)===seg.text&&String(range)===d.getElementById('p'+n).textContent,'range')
   const row=(await diag('autoScroll'))[0]
   return {n,y:b.scrollTop,inner:a.scrollTop,article:[p.top,p.bottom],r:[r.top,r.bottom],delta:(r.top+r.bottom-p.top-p.bottom)/2,mode:(await mode()).slice(0,3),paused:m.paused,auto:[row.following,row.last?.reason,row.mode,row.line],idx:(await s.engine()).session.currentIndex}
  }
  if((await mode())[0]==='M'){key('M');await pause(700)}
  check((await mode())[0]==='A','initial')
  b.scrollTop+=a.getBoundingClientRect().top-100;a.scrollTop=0;await pause(350)
  o.start=await read(12)
  check(o.start.r[0]>o.start.article[1]&&o.start.article[0]===100,'clip')
  doc.notifyUserGestureActivation();s.i.startReadAloudAtPosition(m.segments[12].sourcePosition);await pause(250);s.resume();await wait(()=>m._activeSegment?.text===m.segments[12].text);await pause(550);o.auto=await read(12);stop()
  check(o.auto.y===o.start.y&&Math.abs(o.auto.delta)<=1&&o.auto.idx===12,'automatic')
  o.manual=key('M');await pause(450)
  for(const n of [12,0,24]){
   if(n!==12){m.repositionTo(n);await pause(400);stop();await pause(200)}
   a.scrollTop=n===24?a.scrollHeight:0
   if(n!==12)b.scrollTop+=a.getBoundingClientRect().top-(n===0?-80:b.clientHeight-200)
   await pause(350)
   const row=o['p'+n]={before:await read(n)}
   check(row.before.mode[0]==='M'&&m.paused&&row.before.idx===n,'manual target')
   row.key=key('R');await pause(780);row.after=await read(n)
   const x=row.after
   check(x.paused&&x.mode[0]==='M'&&x.r[0]>=Math.max(0,x.article[0])-1&&x.r[1]<=Math.min(b.clientHeight,x.article[1])+1&&(n!==12||x.y===o.start.y),'return '+n)
  }
  o.ok=true
 }catch(e){o.error=e.message;o.line=e.lineNumber}finally{stop();if(a)a.style.marginRight=old;w.minimize()}
 return JSON.stringify(o)
})()
