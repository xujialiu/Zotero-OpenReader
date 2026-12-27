(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.highlightCase,{check,wait,pause}=s,w=Zotero.getMainWindow(),o={}
 const r=s.reader(),i=Cu.waiveXrays(r._internalReader),m=s.live(),pdf=params.mode==='pdf',doc=r._iframeWindow.document
 const stop=()=>{if(m.active&&!m.paused)m.togglePaused()}
 const resume=()=>{doc.notifyUserGestureActivation();if(m.paused)m.togglePaused()}
 const pieces=v=>{
  const ranges=[],colors=[],text=[]
  for(const k of ['ZoteroTTSSentenceHead','ReadAloudActiveSegment','ZoteroTTSSentenceTail','ReadAloudActiveSentence']){
   const sel=v._spotlights.get(k),range=sel&&v.toDisplayedRange(sel)
   text.push(range?String(range):'')
   if(range){ranges.push(range);colors.push(v._getSpotlightColor(k))}
  }
  const seg=m._activeSegment,h=v._readAloud,sel=h._positionToSelector(seg.sourcePosition)||h._positionToSelector(seg.position)
  const source=String(v.toDisplayedRange(sel))
  return {text,colors,source,exact:text.join('')===source,overlap:ranges.slice(1).some((b,n)=>ranges[n].compareBoundaryPoints(1,b)>0),height:ranges[0]?.getBoundingClientRect().height}
 }
 const pair=async key=>{
  const out=o[key]=[]
  for(let n=0;n<2;n++){
   await wait(()=>{
    const v=pdf?i._primarySDTView:i._activeSecondaryView
    const ts=m.activeTimestamp
    if(!ts||ts.charStart===out[0]?.at[0]||!v?._spotlights?.get('ReadAloudActiveSegment'))return false
    const p=pieces(v)
    if(!p.text[1]||!p.height||p.text[1]===out[0]?.pane.text[1])return false
    out.push({at:[ts.charStart,ts.charEnd],word:m._activeSegment.text.slice(ts.charStart,ts.charEnd),pane:p,other:pdf?null:pieces(i._activePrimaryView),paused:m.paused})
    return true
   },5000,8)
   const hl=(await s.diag('highlight'))[0]
   out[n].diag=hl.views.filter(v=>v.kind==='dom').map(v=>[v.patched,v.activeWordTimestamp,v.state?.waiting,v.primaryShown])
   if(m.paused)resume()
  }
 }
 try{
  check(s.safe()&&s.listed&&w.Zotero_Tabs.selectedID===r.tabID,'play gate')
  w.restore();await pause(400)
  if(!pdf){
   s.flow??=i._primaryView.flowMode
   i.flowMode='scrolled';await wait(()=>i._primaryView.flowMode==='scrolled');await pause(350)
  }
  if(!m.active){doc.notifyUserGestureActivation();i.toggleReadAloudPopup(true);await wait(()=>m.active,4000,10)}
  stop();await pause(350)
  check(m.selectedVoiceID===s.voice.id&&s.safe(),'voice')
  let idx=0
  while(idx<m.segments.length&&m.segments[idx].text.length<75)idx++
  check(idx<m.segments.length,'long segment')
  o.idx=idx;o.speed=m.speed;o.sentence=m.segments[idx].text
  m.repositionTo(idx);await pause(350);resume()
  await wait(()=>m._activeSegment?.text===o.sentence&&m.activeTimestamp,4500,15)
  const a=await s.engine();await pause(520);const b=await s.engine()
  o.clock=[a.audio.state,a.session.playbackTime,b.audio.state,b.session.playbackTime]
  check(b.session.playbackTime>a.session.playbackTime,'clock')
  if(pdf){
   const v=i._primaryView,pos=v._readAloudHighlightedPosition
   const page=Array.from(v._pages).find(x=>x._pageIndex===pos?.pageIndex)
   if(page?._lastSignature){
    const h=(await s.diag('highlight'))[0].views[0]
    const rects=Array.from(page._originalPage.div.querySelectorAll('.annotationOverlay .overlayRect'),el=>el.getBoundingClientRect())
    o.overlay={page:pos.pageIndex,word:m.activeTimestamp.charStart,waiting:h.state?.waiting,real:h.activeWordTimestamp,patched:h.patched,signature:JSON.parse(page._lastSignature).length,rects:rects.length,overlap:rects.reduce((n,a,j)=>n+rects.slice(j+1).filter(b=>Math.min(a.right,b.right)>Math.max(a.left,b.left)&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)).length,0)}
   }
   doc.getElementById('appearance').click()
   const sw=await wait(()=>doc.getElementById('reading-mode-enabled'))
   check(!sw.checked,'already reading');sw.click()
  }else i.toggleVerticalSplit(true)
  await pair('first');stop()
  if(!pdf){
   i.disableSplitView();await wait(()=>!i._secondaryView);await pause(350)
   check(m.paused,'pause');i.toggleVerticalSplit(true)
   await pair('reopened');stop()
  }
  o.active=m.active;o.ok=true
 }catch(e){o.error=String(e.message).slice(0,160)}
 finally{
  stop()
  if(pdf){
   if(doc.querySelector('.appearance-popup'))doc.getElementById('appearance').click()
   if(i._primarySDTView)await i._setReadingMode(true,false)
   o.closed=!i._primarySDTView
  }else if(o.error&&i._secondaryView)i.disableSplitView()
  w.minimize()
 }
 return JSON.stringify(o)
})()
