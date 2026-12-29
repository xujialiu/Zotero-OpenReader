(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,{wait,pause,check}=s,o={targets:[]};let i,v,flow,win,old,hook;
 try{
 for(const [k,val] of [['highlight.word',true],['highlight.sentence',true],['readAloud.autoScrollMode','line']]){s.before[k]=s.read(k);s.set(k,val)}
 s.set('compatible.enabled',false);s.set('readAloud.defaultVoice',JSON.stringify(s.kok));s.set('readAloud.memory',JSON.stringify({voice:s.kok}));
 const bytes=new Uint8Array(await s.wav(5).arrayBuffer());let raw='';
 for(let j=0;j<bytes.length;j+=8192)raw+=String.fromCharCode(...bytes.subarray(j,j+8192));
 const audio=btoa(raw);
 s.timed=b=>({ok:true,status:200,json:async()=>({audio,timestamps:b.input.trim().split(/\s+/).map((word,j)=>({word,start_time:j,end_time:j+1}))})});
 const item=await Zotero.Attachments.importFromFile({file:Zotero.File.pathToFile(PathUtils.join(params.tmpDir,params.repeat||'z10hunt','repeat.epub')),libraryID:Zotero.Libraries.userLibraryID,title:'Repeat'});
 s.seed(item,s.kok);const x=await s.open(item,s.kok);
 i=Cu.waiveXrays(x.ir);v=i._primaryView;flow=v.flowMode;i.flowMode='scrolled';await wait(()=>v.flowMode==='scrolled');await pause(650);
 win=v.iframeWindow;const doc=win.document;
 const p=await wait(()=>Array.from(doc.querySelectorAll('p')).find(el=>el.textContent.includes('DBAs')));
 const nodes=Array.from(p.childNodes).filter(n=>n.nodeType===3&&n.data.includes('DBAs'));
 const box=(n,a,b)=>{const r=doc.createRange();r.setStart(n,a);r.setEnd(n,b);const rect=r.getBoundingClientRect();return [rect.x,rect.top+win.scrollY,rect.bottom+win.scrollY]};
 o.boxes=[box(p.firstChild.firstChild,0,5),...nodes.map(n=>box(n,1,5))];
 check(nodes.length===2&&nodes.every(n=>n.data.slice(1,5)==='DBAs')&&o.boxes[0][1]===o.boxes[1][1]&&o.boxes[2][1]>o.boxes[1][1],'lines');
 const range=doc.createRange();range.selectNodeContents(p.firstChild);const pos=v.toSelector(range);check(pos,'selector');
 old=win.scrollTo;hook=Cu.exportFunction(function(...args){o.targets.push([i._readAloudManager.activeTimestamp?.charStart,args[0]?.top??args[1]]);return Reflect.apply(old,win,args)},x.r._iframeWindow);
 win.scrollTo=hook;
 x.r._iframeWindow.document.notifyUserGestureActivation();i.startReadAloudAtPosition(pos);
 const m=i._readAloudManager;
 const sample=async()=>{
 const sel=v._spotlights.get('ReadAloudActiveSegment'),r=sel&&v.toDisplayedRange(sel),a=(await s.diag('autoScroll'))[0];
 return {at:[m.activeTimestamp?.charStart,m.activeTimestamp?.charEnd],requests:o.targets.length,word:String(r),node:[nodes.indexOf(r?.startContainer),r?.startOffset,nodes.indexOf(r?.endContainer),r?.endOffset],sel,follow:a}
 };
 await wait(()=>m.activeTimestamp&&v._spotlights.get('ReadAloudActiveSegment'));o.text=m.activeSegment.text;o.start=await sample();
 await wait(()=>m.activeTimestamp?.charStart===6,3000,20);await pause(200);o.word=await sample();o.hl=(await s.diag('highlight'))[0].views;
 await wait(()=>m.activeSegment?.text!==o.text||m.activeTimestamp?.charStart>14,7200,30);await wait(()=>m.activeTimestamp&&m.activeSegment?.text!==o.text,3000,30);await pause(180);o.next=await sample();
 o.ok=String(o.word.node)==='0,1,0,5';
 }catch(e){o.error=e.message;o.line=e.lineNumber;o.posts=s.posts.slice(0,2)}
 finally{if(old){win.scrollTo=old;o.restored=win.scrollTo===old}if(i){i.toggleReadAloudPopup(false);i.flowMode=flow;await pause(400);o.flow=v.flowMode===flow}Zotero.getMainWindow().minimize()}
 return JSON.stringify(o)
})()
