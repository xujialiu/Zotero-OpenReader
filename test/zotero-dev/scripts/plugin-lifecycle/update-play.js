(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,o={};
 try{
 const m=s.live();
 s.check(s.safe()&&m.paused&&m.selectedVoiceID===s.voice.id&&!s.posts.length&&!s.starts.length,'preplay');
 s.reader()._iframeWindow.document.notifyUserGestureActivation();
 m.play();
 const snap=async()=>{const e=await s.engine();return [e.audio?.state,e.session?.playbackTime,e.session?.currentIndex,e.session?.playing,e.stats?.fallbacks]};
 await s.pause(650);o.first=await snap();await s.pause(520);o.last=await snap();
 m.pause();o.posts=s.posts;o.starts=s.starts;o.paused=m.paused;
 o.ok=s.starts[0]?.[1]===(s.role==='A'?17:19)&&s.posts[0]?.[0]===s.starts[0]?.[1]&&o.first[4]===0&&o.first[0]==='running'&&o.first[1]<o.last[1]&&o.first[2]===2&&s.posts.length===1&&s.starts.length===1&&o.paused;
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 return JSON.stringify(o)
})()
