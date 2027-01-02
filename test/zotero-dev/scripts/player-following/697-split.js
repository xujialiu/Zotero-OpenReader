// #697, macOS, fixture-c at page width in the 1000 x 600 READY window.
(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase
 const {i,m,w,doc,view,win,box,offset,diag,mode,check,pause,wait,pdf}=s
 const o={samples:[]}
 const button=cls=>Array.from(doc.querySelectorAll('iframe'),f=>f.contentDocument?.querySelector('.'+cls)).find(Boolean)
 const manual=async()=>{
  if((await mode())[0]==='A')button('mode').click()
  await pause(360)
  check((await mode())[1]==='M'&&m.paused,'manual')
 }
 const page=q=>win(q).PDFViewerApplication.pdfViewer.currentPageNumber
 const sample=async label=>{
  const a=await diag('autoScroll'),e=await s.engine()
  const row={label,hidden:w.document.hidden,focus:w.document.hasFocus(),position:e?.session?.position,mode:await mode(),aria:button('mode')?.getAttribute('aria-label'),offset:offset(),
   text:m._activeSegment?.text,index:e?.session?.currentIndex,clock:e?.session?.playbackTime,
   audio:e?.audio?.state,playing:e?.session?.playing,paused:m.paused,voice:m.selectedVoiceID,
   panes:a.map(({following,reason,last,covered,sentence,mode,temporary})=>({following,reason,last,covered,rect:sentence?.whole,mode,temporary}))}
  if(i._secondaryView)Object.assign(row,{reference:offset(true),pages:[page(false),page(true)]})
  o.samples.push(row)
  return row
 }
 const onset=async(label,expected,text)=>{
  await wait(async()=>!m.paused&&m._activeSegment&&(text===undefined||m._activeSegment.text===text)&&m.activeTimestamp&&(await s.engine()).session.playing,4500,15)
  const a=await sample(label+' onset')
  text??=a.text
  await pause(520)
  const b=await sample(label+' settled')
  check(b.audio==='running'&&a.playing&&b.playing&&b.clock>a.clock&&b.voice===s.voice.id&&a.text===text&&b.text===text,'speech')
  check(b.mode[0]===expected&&b.mode[1]===expected&&b.mode[3]===b.aria,'mode')
  return b
 }
 try{
  const activate=async()=>{
   Cc['@mozilla.org/widget/macdocksupport;1'].getService(Ci.nsIMacDockSupport).activateApplication(true)
   await s.front()
   await wait(()=>{if(!w.document.hidden)return true;Cc["@mozilla.org/widget/macdocksupport;1"].getService(Ci.nsIMacDockSupport).activateApplication(true)},3000,350)
  }
  await activate()
  s.set('readAloud.sentenceDelayEnabled',false)
  check(s.safe()&&s.get('readAloud.autoScrollMode')==='sentence'&&s.get('readAloud.readingLine')===50,'prefs')
  const target=r=>{
   const {rect,covered}=r.panes[0]
   return (rect[1]+rect[3]-r.offset[3]-covered.top+covered.bottom)/2
  }
  const seed=async()=>{
   await s.play(10)
   await pause(450)
   button('play').click()
   await pause(350)
   await manual()
  }
  const space=()=>{
   const tip=Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor)
   check(tip.beginInputTransactionForTests(w),'input')
   const shift=new w.KeyboardEvent('',{key:'Shift',code:'ShiftLeft',keyCode:16})
   const key=new w.KeyboardEvent('',{key:' ',code:'Space',keyCode:32,shiftKey:true})
   tip.keydown(shift)
   try{o.key=tip.keydown(key);tip.keyup(key)}finally{tip.keyup(shift)}
  }
  o.traces=[]
  for(const trial of ['first','re-split']){
   await activate()
   if((await mode())[0]==='M'){button('mode').click();await pause(500)}
   await seed()
   s.size??=i._state.splitSize
   if(!i._secondaryView)i.toggleVerticalSplit(true)
   await wait(()=>{try{return box(true)?.clientHeight&&win(true).PDFViewerApplication.pdfViewer.pagesCount===8&&box(true).scrollHeight>4000&&page(true)===4}catch{return false}})
   await activate()
   await wait(async()=>{
    const r=(await diag('autoScroll'))[0]
    return box().scrollHeight<5500&&box().scrollHeight===box(true).scrollHeight&&r.sentence?.whole[3]<2500
   })
   await pause(600)
   i.focusView(true)
   await pause(350)
   const goal=target(await sample(trial))
   box(true).scrollTop=box(true).scrollHeight-box(true).clientHeight-60
   box().scrollTop=goal+70
   await activate()
   await wait(()=>page(true)===8)
   await pause(250)
   const a=await sample(trial+' positioned')
   const {rect,covered}=a.panes[0],y=a.offset[1]
   check(!a.hidden&&Math.abs(y-goal-70)<=1&&!a.panes[0].following&&a.paused&&a.mode[1]==='M'&&a.pages[1]===8&&rect[1]>y+covered.top&&
    rect[3]<y+a.offset[3]-covered.bottom&&rect[3]<a.reference[1],'setup')
   const verify=b=>check(b.mode[2]==='mixed'&&b.panes[0].following&&
    Math.abs(b.offset[1]-target(b))<=1&&Math.abs(b.reference[1]-a.reference[1])<=1,'partial')
   const trace=[]
   const start=Date.now()
   const timer=w.setInterval(()=>trace.push([Date.now()-start,offset()[1],offset(true)[1],page(true)]),20)
   try{
    button('play').click()
    const b=await onset(trial,'P',a.text)
    verify(b)
    check(b.panes[0].reason==='start'&&Math.abs(b.offset[1]-y)>20,'start')
    if(trial==='first'){
     o.stop=s.key('S')
     await wait(()=>!m.active)
     await pause(600)
     o.stopped={active:m.active,primary:offset(),reference:offset(true),page:page(true)}
     o.saved=await s.stored()
     await activate()
     i.focusView(true)
     space()
     const c=await onset('replay','P')
     o.resumed=await s.stored()
     check(c.pages[1]===8&&c.mode[2]==='mixed'&&c.panes[0].following&&Math.abs(c.reference[1]-a.reference[1])<=1,'replay')
    }
   }finally{
    w.clearInterval(timer)
    o.traces.push(trace)
   }
   check(trace.length>20&&trace.every(x=>x[3]===8&&Math.abs(x[2]-a.reference[1])<=1),'reference')
   if(trial==='first'){
    s.stop()
    await pause(350)
    i.setSplitViewSize(s.size)
    i.disableSplitView()
    await wait(()=>!i._secondaryView)
    await pause(600)
    o.single=await sample('closed split')
   }
  }
  o.ok=true
 }catch(e){o.error=String(e);o.line=e.lineNumber}finally{s.stop();w.minimize()}
 return JSON.stringify(o)
})()
