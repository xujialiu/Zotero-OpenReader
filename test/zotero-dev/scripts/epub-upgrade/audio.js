(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,b=s.items[p.book],{m,r,v,i}=b;
 await s.guard(b);
 try{
   r._iframeWindow.document.notifyUserGestureActivation();
   s.button(b).click();
   for(let j=0;j<160;j++){if((await b.engine()).session.playing)break;await s.wait(25)}
   const a=await b.engine();await s.wait(510);const c=await b.engine();
   const sample=x=>[x.audio.state,x.session.currentIndex,x.session.playbackTime,x.session.playing];
   return JSON.stringify({started:a.session.playing,error:b.observeError,a:sample(a),c:sample(c),voice:m.selectedVoiceID===s.voice,count:b.list()?.length,moves:b.moves.length,marks:Array.from(v._iframeWindow.CSS.highlights.keys()),controller:c.controller,stats:c.stats});
 }finally{if(!m.paused)m.pause();i.toggleReadAloudPopup(false)}
})()
