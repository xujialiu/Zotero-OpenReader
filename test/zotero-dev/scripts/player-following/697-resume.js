// #697, after flw-tools. Use the real embedded controls and reader selection.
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
 const sample=async label=>{
  const a=await diag('autoScroll'),e=await s.engine()
  const row={label,hidden:w.document.hidden,focus:w.document.hasFocus(),mode:await mode(),aria:button('mode')?.getAttribute('aria-label'),offset:offset(),
   text:m._activeSegment?.text,index:e?.session?.currentIndex,clock:e?.session?.playbackTime,
   audio:e?.audio?.state,playing:e?.session?.playing,paused:m.paused,voice:m.selectedVoiceID,
   panes:a.map(({following,reason,last,covered,sentence,mode,temporary})=>({following,reason,last,covered,rect:sentence?.whole,mode,temporary}))}
  o.samples.push(row)
  return row
 }
 const onset=async(label,expected,text)=>{
  await wait(async()=>!m.paused&&m._activeSegment?.text===text&&m.activeTimestamp&&(await s.engine()).session.playing,4500,15)
  const a=await sample(label+' onset')
  await pause(520)
  const b=await sample(label+' settled')
  check(b.audio==='running'&&a.playing&&b.playing&&b.clock>a.clock&&b.voice===s.voice.id&&a.text===text&&b.text===text,'speech')
  check(b.mode[0]===expected&&b.mode[1]===expected&&b.mode[3]===b.aria,'mode')
  return b
 }
 try{
  Cc['@mozilla.org/widget/macdocksupport;1'].getService(Ci.nsIMacDockSupport).activateApplication(true)
  await s.front()
  await wait(()=>!w.document.hidden&&w.document.hasFocus(),2000)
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
  await seed()
  for(const visible of [true,false]){
   const label=visible?'visible':'away'
   const goal=target(await sample('paused M'))
   box().scrollTop=goal+(visible?80:900)
   await pause(450)
   const a=await sample(label)
   const {rect,covered}=a.panes[0],y=a.offset[1]
   check(a.paused&&a.mode[1]==='M'&&!a.panes[0].following&&
    (visible?rect[1]>y+covered.top&&rect[3]<y+a.offset[3]-covered.bottom:rect[3]<y),'setup')
   button('play').click()
   const b=await onset(label,visible?'A':'M',a.text)
   check(b.panes[0].following===visible&&Math.abs(b.offset[1]-(visible?target(b):y))<=1&&
    (!visible||b.panes[0].reason==='start'&&Math.abs(y-b.offset[1])>20),'follow')
   button('play').click()
   await pause(350)
   if(visible)await manual()
  }
  o.ok=true
 }catch(e){o.error=String(e);o.line=e.lineNumber}finally{s.stop();w.minimize()}
 return JSON.stringify(o)
})()
