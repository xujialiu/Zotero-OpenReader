(async()=>{
 const {state}=Zotero.ZoteroTTSRun,s=state.positionsCase,w=Zotero.getMainWindow(),o={};
 const {check,wait,diag,pause}=s;
 try{
 const a=s.reader(),b=Zotero.Reader._readers.find(r=>r!==a),m=s.live();
 check(s.safe()&&s.ids.includes(b.itemID)&&s.ids.length===2,'pair');
 w.Zotero_Tabs.select(a.tabID);w.focus();
 await wait(()=>w.Zotero_Tabs.selectedID===a.tabID);
 await pause(550);
 const record=e=>{
   if(s.keyTrace&&e.code===s.keyTrace.code)s.keyTrace.events.push([e.isTrusted,e.shiftKey,e.target.localName]);
 };
 w.addEventListener('keydown',record,true);
 s.hooks.push(()=>w.removeEventListener('keydown',record,true));
 s.manager=m;s.resource=(await diag('pluginPlayer')).resource;
 s.inspect=async()=>{
   const p=await diag('pluginPlayer'),e=await s.engine();
   const frame=r=>{
     const d=r._iframeWindow.document,f=d.querySelector('#ztts-player-frame'),t=d.querySelector('#ztts-player-toggle'),rect=f.getBoundingClientRect();
     return [f.hidden,t.getAttribute('aria-expanded'),f.getAttribute('data-layout'),Math.round(rect.width),Math.round(rect.height),!!f.contentDocument?.querySelector('.player')];
   };
   const live=p.readers.find(x=>x.state.opened);
   return {changed:p.resource!==s.resource,same:s.live()===s.manager,voice:m.selectedVoiceID===s.voice.id,
     a:frame(a),b:frame(b),layout:[p.layout,s.get('readAloud.playerLayout')],open:live?.open,expanded:live?.expanded,expected:live?.state.expandOnOpen,
     ready:p.readers.length===2&&p.readers.every(x=>x.ready&&!x.failed&&!x.actionError&&x.frames===1),
     otherClosed:!b._internalReader._readAloudManager.active&&p.readers.filter(x=>!x.open&&!x.state.opened).length===1,
     active:m.active,paused:m.paused,ours:e.controller?.ours&&e.controller?.live,index:e.session?.currentIndex,playing:e.session?.playing,
     fallback:e.stats?.fallbacks,clock:[e.audio?.state,e.session?.playbackTime],starts:s.starts.length};
 };
 a._iframeWindow.document.notifyUserGestureActivation();
 a._internalReader.startReadAloudAtPosition();
 await wait(()=>m.active&&m.selectedVoiceID);
 if(m.selectedVoiceID!==s.voice.id){m.pause();throw Error('voice')}
 await wait(()=>s.starts.length);
 await pause(350);o.before=await s.inspect();await pause(530);o.after=await s.inspect();
 const x=o.after;s.index=x.index;
 o.ok=x.ready&&x.voice&&x.playing&&x.ours&&x.otherClosed&&x.open&&x.starts===1&&x.clock[0]==='running'&&x.clock[1]>o.before.clock[1];
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 return JSON.stringify(o)
})()
