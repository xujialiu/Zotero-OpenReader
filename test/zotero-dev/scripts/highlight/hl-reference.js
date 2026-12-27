(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase,{check,wait,pause}=s,w=Zotero.getMainWindow(),o={}
 const r=s.reader(),i=Cu.waiveXrays(r._internalReader),m=s.live()
 const metric=async()=>{
  const p=i._activePrimaryView._iframeWindow,q=i._activeSecondaryView._iframeWindow
  const player=(await s.diag('pluginPlayer')).readers[0].state
  return [p.scrollY,q.scrollY,player.followMode,m.activeTimestamp?.charStart,(await s.engine()).session.currentIndex]
 }
 try{
  check(s.safe()&&m.active&&m.paused&&m.selectedVoiceID===s.voice.id&&i._secondaryView,'split gate')
  w.restore();w.focus();await pause(400)
  o.flow=[i._primaryView.flowMode,i._secondaryView.flowMode]
  check(o.flow.every(v=>v==='scrolled'),'flow')
  m.repositionTo(18);await pause(600);if(!m.paused)m.togglePaused()
  await pause(500)
  o.before=await metric()
  i.focusView(false)
  const tip=Components.classes['@mozilla.org/text-input-processor;1'].createInstance(Components.interfaces.nsITextInputProcessor)
  check(tip.beginInputTransactionForTests(w),'input')
  const key=()=>new w.KeyboardEvent('',{key:'PageDown',code:'PageDown',keyCode:34})
  for(let n=0;n<3;n++){tip.keydown(key());tip.keyup(key());await pause(350)}
  await pause(600)
  o.anchor=await metric()
  check(o.anchor[2]==='P'&&o.anchor[1]!==o.before[1],'browse')
  r._iframeWindow.document.notifyUserGestureActivation();m.togglePaused()
  o.maxDelta=0;o.samples=0
  await wait(async()=>{
   const a=o.end=await metric()
   o.samples++;o.maxDelta=Math.max(o.maxDelta,Math.abs(a[1]-o.anchor[1]))
   return a[2]==='P'&&Math.abs(a[0]-o.anchor[0])>12&&a[3]>20
  },12500,90)
  await pause(450);o.last=await metric()
  o.maxDelta=Math.max(o.maxDelta,Math.abs(o.last[1]-o.anchor[1]))
  o.ok=o.maxDelta<=1&&o.last[2]==='P'
 }catch(e){o.error=e.message}
 finally{if(m.active&&!m.paused)m.togglePaused();w.minimize()}
 return JSON.stringify(o)
})()
