(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.highlightCase,{check,wait,pause}=s,w=Zotero.getMainWindow(),o={}
 const r=s.reader(),i=Cu.waiveXrays(r._internalReader),m=s.live(),idx=s.issue===494?1:0
 try{
  check(s.safe()&&s.listed&&(!m.active||m.paused)&&w.Zotero_Tabs.selectedID===r.tabID,'play gate')
  w.restore();await pause(450)
  const gesture=()=>r._iframeWindow.document.notifyUserGestureActivation()
  gesture();if(!m.active)i.toggleReadAloudPopup(true)
  await wait(()=>m.active,4500,10)
  if(!m.paused)m.togglePaused()
  await pause(350)
  check(m.selectedVoiceID===s.voice.id&&s.safe(),'voice')
  const v=i._activePrimaryView||i._primaryView,seg=i._readAloudSegments.segments[idx]
  o.text=seg.text;o.selector=JSON.parse(JSON.stringify(seg.sourcePosition));o.speed=m.speed
  o.display=String(v.toDisplayedRange(seg.sourcePosition))
  m.repositionTo(idx);await pause(350)
  gesture();if(m.paused)m.togglePaused()
  await wait(()=>m._activeSegment?.text===seg.text&&m.activeTimestamp&&v._spotlights.get('ReadAloudActiveSegment'),4200,12)
  await pause(85)
  const a=await s.engine(),h=(await s.diag('highlight'))[0]
  o.views=h.views;o.style=h.style;o.at=[m.activeTimestamp.charStart,m.activeTimestamp.charEnd]
  const ranges=[]
  for(const k of ['ZoteroTTSSentenceHead','ReadAloudActiveSegment','ZoteroTTSSentenceTail','ReadAloudActiveSentence']){
   const sel=v._spotlights.get(k)
   if(!sel)continue
   const range=v.toDisplayedRange(sel)
   if(!range)continue
   ranges.push(range);o[k]=[String(range),v._getSpotlightColor(k)]
  }
  o.overlap=ranges.slice(1).some((b,n)=>ranges[n].compareBoundaryPoints(1,b)>0)
  const shot=await w.browsingContext.currentWindowGlobal.drawSnapshot(new w.DOMRect(0,0,w.innerWidth,w.innerHeight),1,'rgb(255,255,255)')
  const canvas=new w.OffscreenCanvas(shot.width,shot.height)
  canvas.getContext('2d').drawImage(shot,0,0);shot.close()
  const blob=await canvas.convertToBlob()
  await IOUtils.write(PathUtils.join(params.tmpDir,'highlight-beta9-live',s.issue+'-'+params.mode+'.png'),new Uint8Array(await blob.arrayBuffer()))
  await pause(500)
  const b=await s.engine()
  o.clock=[a.audio.state,a.session.playbackTime,b.audio.state,b.session.playbackTime]
  o.ok=true
 }catch(e){o.error=String(e.message).slice(0,150)}
 finally{if(m.active&&!m.paused)m.togglePaused();w.minimize()}
 return JSON.stringify(o)
})()
