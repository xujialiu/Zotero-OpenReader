(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,{check,wait,diag}=s,o={};
 try{
 const r=s.reader(),i=Cu.waiveXrays(r._internalReader),m=s.live(),win=Cu.waiveXrays(r._iframeWindow);
 const v=i._primaryView,u=v._iframeWindow,d=u.document,word=s.role==='A'?'pencil':'narrow';
 const el=await wait(()=>{for(const e of d.querySelectorAll('.textLayer span'))if(e.textContent.includes(word))return e});
 const range=d.createRange(),at=el.textContent.indexOf(word);
 range.setStart(el.firstChild,at);range.setEnd(el.firstChild,at+word.length);
 const b=range.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
 for(const type of ['mousedown','mouseup','pointerup']){
 const opts=Cu.cloneInto({bubbles:true,cancelable:true,clientX:x,clientY:y,detail:2,button:0,buttons:type==='mousedown'?1:0,pointerId:1,isPrimary:true,pointerType:'mouse'},u);
 d.elementFromPoint(x,y).dispatchEvent(type==='pointerup'?new u.PointerEvent(type,opts):new u.MouseEvent(type,opts));
 }
 await s.pause(300);o.selection=[!!v.getSelectionPosition(),!!i.getSelectionPosition(),word];
 check(o.selection[0]&&o.selection[1]&&s.safe(),'selection');
 const orig=i._loadSDT,req=i._requestReadAloudSegments,own=['_loadSDT','_requestReadAloudSegments'].map(k=>Object.hasOwn(i,k));
 s.restoreHold=()=>{for(const [k,f,a] of [['_loadSDT',orig,own[0]],['_requestReadAloudSegments',req,own[1]]]){if(a)i[k]=f;else delete i[k];check(i[k]===f,'restore');}s.restoreHold=null};
 s.prior=[JSON.stringify(await s.stored()),JSON.stringify(i._state.readAloudState.savedPosition)];
 s.manager=m;s.done=false;s.held=false;
 const gap=s.role==='A';
 let inside=false;
 i._loadSDT=Cu.exportFunction(function(...args){
   const p=Reflect.apply(orig,i,args);
   if(!inside)return p;
   s.restoreHold();
   return new win.Promise(Cu.exportFunction((resolve,reject)=>{
     Promise.resolve(p).then(value=>{
       s.held=true;s.trace.push('held');
       const timer=Zotero.getMainWindow().setTimeout(()=>{s.trace.push('expired');s.release?.()},90000);
       s.release=()=>{Zotero.getMainWindow().clearTimeout(timer);s.release=null;s.trace.push('release');resolve(value)};
     },reject);
   },win));
 },win);
 i._requestReadAloudSegments=Cu.exportFunction(function(...args){
   inside=true;
   try{
     const p=Reflect.apply(req,i,args);
     Promise.resolve(p).then(()=>{
       s.trace.push(['delivered',m.segments?.length,m._backwardStopIndex,!!Zotero.ZoteroTTS]);s.done=true;
     },()=>s.trace.push('rejected'));
     return p;
   }finally{inside=false}
 },win);
 s.observer={async shutdown(p,n){
 if(p.id!=='zotero-tts@xujialiu.top')return;
 s.trace.push(['shutdown',n,!!Zotero.ZoteroTTS]);
 if(gap&&n===7&&!Zotero.ZoteroTTS&&s.release){
 s.release();try{await wait(()=>s.done,2000)}catch{s.trace.push('late')}
 }
 }};
 Zotero.Plugins.addObserver(s.observer);
 i.startReadAloudAtPosition();
 await wait(()=>s.held);
 if(m.selectedVoiceID!==s.voice.id){m.pause();throw Error('voice')}
 const prep=(await diag('segmentPreparation')).readers[0].state;
 Object.assign(o,{active:m.active,paused:m.paused,target:!!m._targetPosition,controller:!!m._controller,pending:prep.pending,trace:s.trace,posts:s.posts,starts:s.starts,prior:s.prior,restored:!s.restoreHold});
 o.ok=o.active&&!o.paused&&o.target&&!o.controller&&o.pending&&!s.posts.length&&!s.starts.length&&o.restored;
 }catch(e){o.error=e.message;o.line=e.lineNumber;o.trace=s.trace}
 return JSON.stringify(o)
})()
