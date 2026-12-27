(async()=>{
 const {params,state}=Zotero.ZoteroTTSRun,s=state.highlightCase,{check,wait,pause,diag}=s
 const w=Zotero.getMainWindow(),r=s.reader(),i=Cu.waiveXrays(r._internalReader),m=s.live(),doc=r._iframeWindow.document,pdf=params.mode==='pdf',epub=params.mode==='epub'
 const stop=()=>{if(m.active&&!m.paused)m.togglePaused()}
 const resume=()=>{check(s.safe()&&m.selectedVoiceID===s.voice.id,'voice');doc.notifyUserGestureActivation();if(m.paused)m.togglePaused()}
 const front=async()=>{check(s.safe()&&s.listed&&w.Zotero_Tabs.selectedID===r.tabID,'gate');w.restore();w.focus();await pause(400)}
 const key=(k,primary=true)=>{
  i.focusView(primary)
  const tip=Components.classes['@mozilla.org/text-input-processor;1'].createInstance(Components.interfaces.nsITextInputProcessor)
  check(tip.beginInputTransactionForTests(w),'input')
  const shift=k.length===1,ev=(key,code,keyCode,shiftKey=false)=>new w.KeyboardEvent('',{key,code,keyCode,shiftKey})
  const mod=()=>ev('Shift','ShiftLeft',16),press=()=>ev(k,shift?'Key'+k:k,shift?k.charCodeAt(0):34,shift)
  if(shift)tip.keydown(mod())
  const down=tip.keydown(press());tip.keyup(press())
  if(shift)tip.keyup(mod())
  return down
 }
 const view=(q=false)=>q?i._activeSecondaryView:i._activePrimaryView
 const win=q=>Cu.waiveXrays(view(q)._iframeWindow??view(q).iframeWindow)
 const box=q=>pdf?win(q).document.getElementById('viewerContainer'):win(q).document.scrollingElement
 const offset=q=>{const b=box(q);return [b.scrollLeft,b.scrollTop,b.clientWidth,b.clientHeight]}
 const mode=async()=>{
  const a=(await diag('pluginPlayer')).readers[0].state
  for(const f of doc.querySelectorAll('iframe')){
   const b=f.contentDocument?.querySelector('.mode')
   if(b)return [a.followMode,b.textContent.trim(),b.getAttribute('aria-pressed'),b.title]
  }
  return [a.followMode]
 }
 const play=async idx=>{stop();m.repositionTo(idx);await pause(270);resume();await wait(()=>m._activeSegment?.text===m.segments[idx].text&&m.activeTimestamp,4800,10)}
 const o={}
 try{
  await front()
  if(epub){s.flow??=view().flowMode;i.flowMode='scrolled';await wait(()=>view().flowMode==='scrolled');await pause(400)}
  if(pdf)s.zoom??=win().PDFViewerApplication.pdfViewer.currentScaleValue
  if(!m.active){doc.notifyUserGestureActivation();i.toggleReadAloudPopup(true);await wait(()=>m.active,4000,10)}
  stop();await pause(375);check(s.safe()&&m.selectedVoiceID===s.voice.id,'voice')
  await play(0)
  const a=await s.engine();await pause(510);const b=await s.engine()
  o.clock=[a.audio.state,a.session.playbackTime,b.audio.state,b.session.playbackTime]
  check(b.session.playbackTime>a.session.playbackTime,'clock')
  stop();await pause(350)
  Object.assign(s,{i,m,w,doc,pdf,epub,front,stop,resume,key,view,win,box,offset,mode,play})
  o.mode=await mode();o.offset=offset();o.speed=m.speed;o.zoom=s.zoom;o.flow=view().flowMode
  o.segments=Array.from(m.segments,x=>x.text.slice(0,45)).slice(0,22)
  o.ok=true
 }catch(e){o.error=e.message}finally{stop();w.minimize()}
 return JSON.stringify(o)
})()
