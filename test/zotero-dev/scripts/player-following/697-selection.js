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
 const space=()=>{
  const tip=Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor)
  check(tip.beginInputTransactionForTests(w),'input')
  const shift=new w.KeyboardEvent('',{key:'Shift',code:'ShiftLeft',keyCode:16})
  const key=new w.KeyboardEvent('',{key:' ',code:'Space',keyCode:32,shiftKey:true})
  tip.keydown(shift)
  try{o.key=tip.keydown(key);tip.keyup(key)}finally{tip.keyup(shift)}
 }
 const sample=async label=>{
  const a=await diag('autoScroll'),e=await s.engine()
  const row={label,mode:await mode(),aria:button('mode')?.getAttribute('aria-label'),offset:offset(),
   text:m._activeSegment?.text,index:e?.session?.currentIndex,clock:e?.session?.playbackTime,
   audio:e?.audio?.state,playing:e?.session?.playing,paused:m.paused,voice:m.selectedVoiceID,
   panes:a.map(({following,reason,last,covered,sentence,mode,temporary})=>({following,reason,last,covered,rect:sentence?.whole,mode,temporary}))}
  o.samples.push(row)
  if(!pdf)row.rect=range().getBoundingClientRect()
  return row
 }
 const range=()=>view().toDisplayedRange(view()._readAloud._positionToSelector(m.segments[20].sourcePosition))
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
  await s.front()
  s.set('readAloud.sentenceDelayEnabled',false)
  check(s.safe()&&s.get('readAloud.autoScrollMode')==='sentence'&&s.get('readAloud.readingLine')===50,'prefs')
  await s.play(0);s.stop();await pause(420)
  await manual()
  i.focusView(true)
  box().scrollTop+=range().getBoundingClientRect().top-105
  await pause(400)
  const sel=win().getSelection()
  sel.removeAllRanges()
  sel.addRange(range())
  await pause(350)
  o.selection=sel.toString()
  const before=await sample('selection')
  check(o.selection===m.segments[20].text&&before.rect.top>40&&before.rect.bottom<before.offset[3],'selection')
  space()
  const b=await onset('selection','A',o.selection)
  const p=b.panes[0]
  check(p.following&&p.reason==='start'&&Math.abs(b.offset[1]-before.offset[1])>20&&
   Math.abs(b.rect.top+b.rect.bottom-b.offset[3]-p.covered.top+p.covered.bottom)<=2,'placement')
  o.ok=true
 }catch(e){o.error=String(e);o.line=e.lineNumber}finally{s.stop();w.minimize()}
 return JSON.stringify(o)
})()
