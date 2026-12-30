// #664. Each trial starts at a fixture segment. Never reposition within a trial.
(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.highlightCase
 const {front,stop,m,view,w,diag,pdf,key,play,offset,mode,wait,pause,check,box,doc}=s
 const trial=params.trial||'visible',line=trial==='line',away=trial==='away',manual=trial==='manual'
 const idx=pdf?(line?10:9):18,v=view(),o={trial,idx,keys:[],samples:[]}
 const press=k=>o.keys.push([k,key(k)])
 const snap=async name=>{
  const a=(await diag('autoScroll'))[0],p=(await diag('pluginPlayer')).readers[0].state
  const e=await s.engine(),h=pdf?v._readAloudState:v._readAloud.state
  const [intent,letter,pressed,title]=await mode()
  let aria
  for(const f of doc.querySelectorAll('iframe')){
   const b=f.contentDocument?.querySelector('.mode')
   if(b)aria=b.getAttribute('aria-label')
  }
  const [x,y,width,height]=offset(),clear=[a.covered.top,height-a.covered.bottom]
  let rect
  if(pdf)rect=a.sentence.whole
  else{
   const r=v.toDisplayedRange(v._readAloud._positionToSelector(m._activeSegment.sourcePosition)).getBoundingClientRect()
   rect=[r.left+x,r.top+y,r.right+x,r.bottom+y]
  }
  const word=a.part,goal=line?word:rect,target=(goal[1]+goal[3]-clear[0]-clear[1])/2
  const row={name,x,y,width,clear,rect,word,target,run:h.openReaderRun,text:m._activeSegment.text,
   stamp:m.activeTimestamp?.charStart,index:e.session.currentIndex,clock:e.session.playbackTime,audio:e.audio.state,
   playing:e.session.playing,intent,letter,pressed,title,aria,temporaryManual:p.temporaryManual,
   temporary:a.temporary,following:a.following,reason:a.reason,last:a.last,style:a.mode}
  o.samples.push(row)
  check(Number.isFinite(row.run)&&row.run===o.samples[0].run&&row.audio==='running'&&row.playing&&
   !m.paused&&m.selectedVoiceID===s.voice.id&&w.Zotero_Tabs.selectedID===s.reader().tabID,'continuous')
  return row
 }
 const expect=(r,letter,temp)=>{
  check(r.intent===letter&&r.letter===letter&&r.following===(letter==='A')&&r.pressed===String(r.following)&&
   r.title&&r.title===r.aria&&r.temporary===temp&&r.temporaryManual===temp,r.name+' mode')
 }
 const placed=r=>check(Math.abs(r.y-r.target)<=1,r.name+' placement')
 const next=async n=>{
  await wait(()=>m._activeSegment?.text===m.segments[n].text,12000,15)
  await pause(460)
  return snap('advance '+n)
 }
 try{
  s.set('readAloud.sentenceDelayEnabled',false)
  s.set('readAloud.autoScrollMode',line?'line':'sentence')
  check(s.get('highlight.word')&&s.get('readAloud.volume')===0,'prefs')
  await front()
  if((await mode())[0]==='M'){press('M');await pause(400)}
  await play(idx);await pause(450)
  const a=await snap('start')
  expect(a,'A',false)
  if(manual){press('M');await pause(290)}
  press('PageDown');await pause(390)
  o.pageDown=offset()
  if(!away){o.controlled=a.y+85;box().scrollTop=o.controlled}
  await pause(300)
  const b=await snap('browse')
  expect(b,'M',!manual)
  check(b.text===a.text&&b.clock>a.clock&&Math.abs(b.y-(away?o.pageDown[1]:o.controlled))<=1,'browse held')
  check(away?b.rect[3]<b.y+b.clear[0]:b.rect[1]>=b.y+b.clear[0]&&b.rect[3]<=b.y+b.clear[1],'visibility')
  let c
  if(line){
   await wait(()=>m.activeTimestamp?.charStart>b.stamp,1000,10)
   const d=await snap('same line')
   expect(d,'M',true)
   check(d.text===b.text&&d.y===b.y&&Math.abs(d.word[1]-b.word[1])<2,'same line')
   await wait(async()=>Math.abs((await diag('autoScroll'))[0].part[1]-b.word[1])>5,6000,20)
   await pause(420);c=await snap('next line')
   check(c.text===b.text&&c.stamp>d.stamp,'word advance')
  }else{
   c=await next(idx+1)
   check(c.text!==b.text&&c.index===b.index+1,'sentence advance')
   if(manual||away){
    expect(c,'M',away);check(Math.abs(c.y-b.y)<=1&&c.title===b.title,'still')
   }
   if(away){
    press('R');await pause(550)
    const d=await snap('return')
    expect(d,'M',true);placed(d);check(d.text===c.text,'return text')
    c=await next(idx+2)
    check(c.text!==d.text&&c.index===d.index+1,'retry')
   }
  }
  if(!manual){expect(c,'A',false);placed(c);check(c.reason==='advance'&&c.y!==b.y,'recovery')}
  o.ok=true
 }catch(e){o.error=String(e.message)}finally{stop();w.minimize()}
 return JSON.stringify(o)
})()
