(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase,{front,stop,play,i,m,w,wait,pause,key,offset,view,mode,check,win,diag}=s,o={}
 try{
  await front()
  s.size??=i._state.splitSize
  if(!i._secondaryView){
   if(s.issue===516)i.toggleHorizontalSplit(true)
   else i.toggleVerticalSplit(true)
  }
  await wait(()=>view(true)?._iframeWindow?.document?.body);await pause(750)
  if(s.issue===516)i.setSplitViewSize('25%')
  else {i.setSplitViewSize('68%');await pause(350);win().PDFViewerApplication.pdfViewer.currentScaleValue='3.5'}
  await pause(700)
  o.before=[offset(),offset(true)]
  if((await mode())[0]==='M'){key('M');await pause(800)};if((await mode())[0]==='A'){key('PageDown',false);await pause(700)}
  o.anchor=offset(true);o.mode=await mode()
  check(o.mode[0]==='P','browse')
  o.ok=true
 }catch(e){o.error=e.message}finally{stop();w.minimize()}
 return JSON.stringify(o)
})()
