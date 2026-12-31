(async()=>{
 const {state:{positionsCase:s},params:{args:[mode]}}=Zotero.ZoteroTTSRun,{wait,check,pause}=s;
 const r=s.reader(),i=Cu.waiveXrays(r._internalReader),m=i._readAloudManager,v=i._primaryView,w=Zotero.getMainWindow(),o={mode};
 const prep=async()=> (await s.diag('segmentPreparation')).readers.find(x=>x.itemID===r.itemID)?.state;
 const key='documentVoices.user/'+s.files[r.itemID];
 s.before[key]??=s.read(key);
 check(s.ids.includes(r.itemID)&&s.safe()&&!m.active,'guard');
 s.set(key,JSON.stringify({manual:true,ts:Date.now(),voice:s.voice}));
 const posts=s.posts.length,orig=s.answer,now=()=>w.performance.now();
 let begin,first,active=false;
 try{
 w.restore();await s.select(r);await pause(500);
 check((await s.wrap(r).saved()).voice.id===s.voice.id&&s.safe(),'voice');
 const before=await prep();
 s.seconds=3;s.answer=async(url,opt)=>{if(opt.method==='POST')first??=now();return orig(url,opt)};
 r._iframeWindow.document.notifyUserGestureActivation();
 begin=now();
 if(mode==='native')i.toggleReadAloudPopup(true);
 else i.startReadAloudAtPosition(Cu.cloneInto({start:[mode==='stop'?80:mode==='upgrade'?320:2,0,1],end:[mode==='stop'?80:mode==='upgrade'?320:2,0,2]},r._iframeWindow));
 if(mode==='stop'||mode==='close'){
 const d=await wait(async()=>{const a=await prep();return a.pending&&a.yields&&a},2000,1);
 o.pending=d.pending;o.yields=d.yields;o.published=!!m.segments;
 if(mode==='close')w.Zotero_Tabs.close(r.tabID);else i.toggleReadAloudPopup(false);
 await pause(850);
 const after=await prep();o.cancelled=after?.cancelled-before.cancelled;o.posts=s.posts.length-posts;
 o.ok=!o.published&&!o.posts&&(mode==='close'?!s.reader():o.cancelled===1&&!after.pending&&!m.active&&!m.segments);
 }else{
 const e=await wait(async()=>{const a=await s.engine();return a?.session?.playing&&a.session.playbackTime>0&&a.audio.state==='running'&&a},6000,10);
 o.request=Math.round(first-begin);o.play=Math.round(now()-begin);o.input=s.posts[posts]?.[3];o.index=e.session.currentIndex;
 o.voice=m.selectedVoiceID;o.audio=e.audio.state;o.start=e.session.playbackTime;
 await pause(510);const b=await s.engine();o.end=b.session.playbackTime;o.estimate=b.session.remainingTime;
 o.prep=await prep();o.text=m._activeSegment.text;
 check(o.voice===s.voice.id&&o.audio==='running'&&o.end>o.start&&o.input===o.text,'clock or speech');
 if(mode!=='native'){
 const helper=v._readAloud,range=v.toDisplayedRange(helper._positionToSelector(m._activeSegment.sourcePosition));
 const block=v.getReadAloudBlock(range.startContainer.parentElement);
 o.block=helper.getSegmentForBlock(block)===m._activeSegment;
 o.range=range.toString().slice(0,60);o.highlight=helper.state.activeSegment===m._activeSegment;
 check(o.block&&o.highlight&&o.range.trim()===o.text,'highlight');
 m.skipAhead('sentence');await wait(async()=> (await s.engine()).session.currentIndex===o.index+1,4000,50);
 const next=await s.engine();o.skip=next.session.currentIndex;o.next=m._activeSegment.text.slice(0,40);
 for(let j=0;j<5;j++){
 const e=await s.engine();o.ready=e.session.remainingTime;
 if(o.ready.status==='ready')break;
 const idx=e.session.currentIndex;m.skipAhead('sentence');
 await wait(async()=>{const a=await s.engine();return a.session.currentIndex===idx+1&&a.session.playing},3800,50);
 await pause(200)
 }
 check(o.ready.status==='ready'&&o.ready.seconds>0,'estimate');
 if(mode==='upgrade'){
 m.pause();await pause(700);const a=await s.engine();
 o.paused=m.paused;o.position=a.session.position;o.current=a.session.currentIndex;
 s.upgrade={index:o.current,position:o.position,posts:s.posts.length,text:m._activeSegment.text,source:JSON.stringify(m._activeSegment.sourcePosition)};
 check(o.paused&&s.upgrade.source,'pause');active=true;
 }
 }
 o.ok=true;
 }
 }catch(e){o.error=String(e);o.stack=String(e.stack).slice(0,230);o.diagnostic=await prep()}
 finally{if(!active&&s.reader()){i.toggleReadAloudPopup(false);await pause(350)}s.answer=orig;w.minimize()}
 return JSON.stringify(o);
})()
