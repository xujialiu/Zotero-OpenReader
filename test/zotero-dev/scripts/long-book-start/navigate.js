(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,m=s.live(),p=s.upgrade,w=Zotero.getMainWindow();
 s.check(s.safe()&&m.paused&&s.posts.length===p.posts&&m.segments.indexOf(m._activeSegment)===p.index,'handoff');
 try{
 w.restore();await s.select(s.reader());
 m.skipAhead('sentence');
 await s.wait(()=>m.segments.indexOf(m._activeSegment)===p.index+1);
 const a=m._activeSegment,e=await s.engine();
 return JSON.stringify({position:e.session.position,paused:m.paused,source:!!a.sourcePosition,paragraph:!!a.paragraphSourcePosition,text:a.text.slice(0,36),afterSkipPosts:s.posts.length-p.posts,ok:e.session.position===p.index+1&&!!a.sourcePosition&&!!a.paragraphSourcePosition})
 }finally{s.reader()._internalReader.toggleReadAloudPopup(false);w.minimize()}
})()
