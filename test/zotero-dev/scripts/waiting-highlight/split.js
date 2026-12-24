(async()=>{
 const {state:{wait408:a},params:{start}}=Zotero.ZoteroTTSRun,{i,m,v,sleep}=a,d=Zotero.ZoteroTTS.diagnostics
 let out={}
 try{
 i.toggleVerticalSplit()
 await sleep(1200)
 const b=i._secondaryView
 const offsets=()=>!v._pages?[i._state.primaryViewStats.pageIndex,i._state.secondaryViewStats.pageIndex]:[v,b].map(x=>{let el=x._iframeWindow.document.querySelector("#viewerContainer")||x._iframeWindow.document.scrollingElement;return [el.scrollLeft,el.scrollTop]})
 const record=async()=>[JSON.parse(await d.pluginPlayer()).readers[0].state.followMode,offsets(),JSON.parse(await d.autoScroll())[0]?.visible]
 i.startReadAloudAtPosition(i._readAloudSegments.segments[start].position)
 await sleep(950);out.auto=await record()
 b.navigateToFirstPage();await sleep(700)
 out.partial=await record()
 m.skipBack("paragraph");await sleep(1100)
 out.after=await record();out.p=await a.capture()
 v.navigateToLastPage();await sleep(700)
 out.manual=await record()
 m.skipBack("paragraph");await sleep(1050)
 out.end=await record();out.m=await a.capture()
 }catch(e){out.error=String(e)+e.stack}
 finally{i.toggleReadAloudPopup(false);i.disableSplitView()}
 return JSON.stringify(out)
})()
