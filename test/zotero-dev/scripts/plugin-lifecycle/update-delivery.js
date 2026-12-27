(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,o={};
 try{
 const i=Cu.waiveXrays(s.reader()._internalReader),m=s.live();
 s.check(s.safe(),'safety');
 if(s.release){o.waiting=!m.segments;s.release()}
 await s.pause(500);
 const e=await s.engine();
 Object.assign(o,{trace:s.trace,same:m===s.manager,active:m.active,paused:m.paused,voice:m.selectedVoiceID===s.voice.id,
 selection:[!!i.getSelectionPosition(),!!i._primaryView.getSelectionPosition()],idx:m._backwardStopIndex,
 positions:[JSON.stringify(await s.stored()),JSON.stringify(i._state.readAloudState.savedPosition)],
 controller:e.controller,posts:s.posts,starts:s.starts});
 o.ok=e.controller?.ours&&e.controller?.live&&s.done&&!s.trace.includes('expired')&&(s.role==='A'?s.trace.find(x=>x[0]==='delivered')?.[3]===false:o.waiting)&&o.same&&o.active&&o.paused&&o.voice&&!o.selection.some(Boolean)&&o.idx===2&&JSON.stringify(o.positions)===JSON.stringify(s.prior)&&!o.posts.length&&!o.starts.length;
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 return JSON.stringify(o)
})()
