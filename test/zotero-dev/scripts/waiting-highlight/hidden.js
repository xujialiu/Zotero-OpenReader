(async()=>{
 const {params,state}=Zotero.ZoteroTTSRun,s=state.positionsCase,{check,wait,pause,diag}=s,w=Zotero.getMainWindow(),pdf=params.format==='pdf',o={requests:[],deferred:0};
 let i,v,flow,old,push,surface,timer,own,prior;
 try{
 const k='readAloud.autoScrollMode';s.before[k]=s.read(k);s.set(k,'sentence');
 let item;if(pdf)item=await s.importPDF('C',s.voice);else{item=await Zotero.Attachments.importFromFile({file:Zotero.File.pathToFile(PathUtils.join(params.fixturesDir,'return-key','return-key.epub')),libraryID:Zotero.Libraries.userLibraryID,title:'Waiting'});s.seed(item,s.voice)}const x=await s.open(item,s.voice);
 i=Cu.waiveXrays(x.ir);v=i._primaryView;
 if(!pdf){flow=v.flowMode;i.flowMode='scrolled';await wait(()=>v.flowMode==='scrolled');await pause(650)}
 await i._loadSDT();
 const win=v._iframeWindow,doc=win.document,m=i._readAloudManager;
 const focus=async()=>{w.focus();x.r._iframeWindow.focus();win.focus();await pause(280)};
 const visibility=()=>({active:Services.focus.activeWindow===w,host:w.document.hasFocus(),reader:doc.hasFocus(),state:w.windowState,visible:doc.visibilityState,selected:w.Zotero_Tabs.selectedID===x.r.tabID});
 await focus();o.initialFocus=visibility();
 let pos;
 if(pdf)pos=Cu.cloneInto({pageIndex:4,rects:[[73,720,96,726]]},x.r._iframeWindow);
 else{
 const p=await wait(()=>Array.from(doc.querySelectorAll('p')).find(el=>el.textContent.startsWith('Paragraph 30 of 60.')));
 const range=doc.createRange();range.setStart(p.firstChild,0);range.setEnd(p.firstChild,18);pos=v.toSelector(range);
 }
 check(i._sdt.mapper.sourceToSDTPosition(pos),'target');
 surface=pdf?doc.getElementById('viewerContainer'):win;
 const y=()=>pdf?surface.scrollTop:surface.scrollY;
 own=Object.hasOwn(surface,'scrollTo');old=surface.scrollTo;
 surface.scrollTo=Cu.exportFunction(function(...args){o.requests.push([doc.hidden,args[0]?.top??args[1]]);return Reflect.apply(old,surface,args)},x.r._iframeWindow);
 const snap=async()=>{
 const a=(await diag('autoScroll'))[0],h=(await diag('highlight'))[0].views[0],e=(await x.engine()).session;
 return {focus:visibility(),hidden:doc.hidden||!!v._suspended,y:y(),idx:e?.waitingIndex,waiting:h.state?.waiting,follow:a.following,paused:a.paused,pending:a.pending,playing:e?.playing,saved:JSON.stringify(i._state.readAloudState.savedPosition),stored:JSON.stringify((await diag('position')).readers[0].stored)}
 };
 s.reject=()=>new Promise(resolve=>{s.pending=true;s.release=()=>{s.pending=false;resolve(false)};timer=w.setTimeout(s.release,12000)});
 push=i._pushReadAloudToViews;prior=Object.hasOwn(i,'_pushReadAloudToViews');
 i._pushReadAloudToViews=Cu.exportFunction(()=>{o.deferred++},x.r._iframeWindow);
 const restore=()=>{if(prior)i._pushReadAloudToViews=push;else delete i._pushReadAloudToViews;check(i._pushReadAloudToViews===push,'push')};
 try{
 x.r._iframeWindow.document.notifyUserGestureActivation();i.startReadAloudAtPosition(pos);await wait(()=>s.pending,5000,10);
 m.pause();await pause(100);w.Zotero_Tabs.select(s.tab);await wait(()=>doc.hidden||v._suspended,2500);
 }finally{restore()}
 i._pushReadAloudToViews();await pause(280);
 o.before=await snap();const b=o.before;o.target=s.posts[0][3];o.initial=o.requests.length;
 check(o.deferred&&b.hidden&&b.waiting&&b.follow&&b.paused&&b.pending&&Number.isInteger(b.idx),'hidden');
 w.focus();await x.select();await focus();await pause(1650);o.after=await snap();
 await focus();await pause(650);o.final=await snap();
 const a=o.after;
 if(pdf){const page=doc.querySelector('[data-page-number="5"]');o.top=page?.getBoundingClientRect().top+72*page?.getBoundingClientRect().height/792}
 else o.top=v.toDisplayedRange(pos).getBoundingClientRect().top;
 o.height=win.innerHeight;
 o.delivery=s.pending&&m.paused&&o.requests.length-o.initial===1&&!a.pending&&a.idx===b.idx&&a.saved===b.saved&&a.stored===b.stored;o.ok=s.pending&&m.paused&&a.y!==b.y&&o.top>0&&o.top<o.height&&o.requests.length-o.initial===1&&[a,o.final].every(t=>!t.pending&&t.paused&&!t.playing&&t.idx===b.idx&&t.saved===b.saved&&t.stored===b.stored&&t.y===a.y);
 // Native controls run only after all placement measurements and after unhooking.
 if(own)surface.scrollTo=old;else delete surface.scrollTo;
 check(surface.scrollTo===old,'scroll restore');
 i.toggleReadAloudPopup(false);s.release?.();w.clearTimeout(timer);await pause(350);
 const target=Math.round(o.requests.at(-1)[1]);
 o.control={focus:visibility(),target};
 const move=async(top,behavior,ms)=>{surface.scrollTo(Cu.cloneInto({top,behavior},win));await pause(ms);return y()};
 o.control.from=await move(b.y,'instant',300);
 o.control.smooth=await move(target,'smooth',1700);
 await move(b.y,'instant',300);
 o.control.instant=await move(target,'instant',300);
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 finally{
 if(old){if(own)surface.scrollTo=old;else delete surface.scrollTo;o.scrollRestored=surface.scrollTo===old}
 if(i)i.toggleReadAloudPopup(false);s.release?.();w.clearTimeout(timer);await pause(300);
 if(flow){i.flowMode=flow;await pause(400);o.flow=v.flowMode===flow}
 w.minimize()
 }
 return JSON.stringify(o)
})()
