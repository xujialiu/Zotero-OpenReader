(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase,{wait,pause}=s,w=Zotero.getMainWindow(),i=Cu.waiveXrays(s.reader()._internalReader)
 const o={}
 try{
  w.restore();await pause(300)
  if(i._secondaryView)i.disableSplitView()
  await wait(()=>!i._secondaryView)
  if(i._primaryView.flowMode!==s.flow)i.flowMode=s.flow
  await wait(()=>i._primaryView.flowMode===s.flow)
  o.flow=i._primaryView.flowMode;o.split=!!i._secondaryView
  i.toggleReadAloudPopup(false);await wait(()=>!s.live().active)
  await pause(450)
  const v=i._primaryView
  o.ranges=['ReadAloudActiveSegment','ZoteroTTSSentenceHead','ZoteroTTSSentenceTail','ReadAloudActiveSentence'].filter(k=>v._spotlights.get(k)&&v.toDisplayedRange(v._spotlights.get(k))).length
  o.ok=!o.ranges&&!o.split
 }catch(e){o.error=e.message}finally{w.minimize()}
 return JSON.stringify(o)
})()
