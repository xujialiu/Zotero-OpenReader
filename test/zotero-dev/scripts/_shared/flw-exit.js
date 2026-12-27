(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase,{i,front,m,w,win,view,wait,pause}=s,o={}
 try{
  await front()
  i.toggleReadAloudPopup(false);await wait(()=>!m.active)
  if(i._secondaryView){i.setSplitViewSize(s.size);i.disableSplitView();await wait(()=>!i._secondaryView)}
  if(s.pdf)win().PDFViewerApplication.pdfViewer.currentScaleValue=s.zoom
  if(s.epub)i.flowMode=s.flow
  await pause(550)
  o.flow=view().flowMode;o.zoom=s.pdf?win().PDFViewerApplication.pdfViewer.currentScaleValue:null
  o.ok=!m.active&&!i._secondaryView&&(!s.epub||o.flow===s.flow)&&(!s.pdf||o.zoom===s.zoom)
 }catch(e){o.error=e.message}finally{w.minimize()}
 return JSON.stringify(o)
})()
