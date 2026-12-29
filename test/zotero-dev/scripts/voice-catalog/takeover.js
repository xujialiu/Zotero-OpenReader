(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,{wait,check,pause}=s,o={};
 try{
 const A=await s.open(await s.importPDF('A',s.kok),s.kok),B=await s.open(await s.importPDF('B',s.voice),s.voice);
 s.A=A;s.B=B;
 s.reject=async()=>{await wait(()=>!B.frame.hidden);return true};
 o.key=s.press();
 await wait(()=>B.m.active&&B.m.paused&&!B.q('.status-button').hidden);
 await wait(async()=> (await B.list()).sources.local==='ready');
 B.q('.status-button').click();await wait(()=>B.q('.retry'));
 o.retry=B.q('.retry').dataset.operation;o.first=s.posts[0];check(o.retry==='playback'&&o.first,'playback');
 s.reject=null;s.listMode='hold';await A.select();
 const count=async()=> (await A.engine()).stats?.started||0;
 o.before=await count();A.toggle();
 await wait(async()=>s.pending&&(await A.list()).sources.local==='loading'&&A.q('.play')?.disabled);
 o.label=A.q('.play').title;o.controller=!!A.m._controller;
 await B.select();o.wait=(await A.player()).state.waitingForVoice;
 check(o.wait&&s.pending&&!o.controller&&/Kokoro/i.test(o.label),'wait');
 if(!B.q('.retry'))B.q('.status-button').click();
 B.r._iframeWindow.document.notifyUserGestureActivation();const n=s.posts.length;B.q('.retry').click();
 await wait(async()=>!(await A.player()).state.waitingForVoice&&(await B.engine()).session?.playing,3000);
 o.held=s.pending;o.resumed=s.posts[n];o.t0=(await B.engine()).session.playbackTime;
 check(o.held,'hold');s.release();await wait(async()=> (await A.list()).sources.local==='ready');
 await pause(1150);
 const b=await B.engine();o.ready=(await A.list()).sources.local;o.after=await count();o.labelAfter=A.q('.play').title;
 o.aPosts=s.posts.filter(x=>x[0]==='local').length;o.b=[B.m.active,B.m.paused,b.controller.ours,b.session.playing,b.session.voice,b.session.playbackTime];
 o.ok=!A.m._controller&&!A.m.active&&o.before===o.after&&!o.aPosts&&!/Kokoro/i.test(o.labelAfter)&&B.m.active&&!B.m.paused&&b.controller.ours&&b.session.playing&&b.session.voice===s.voice.id&&b.session.playbackTime>o.t0&&o.first[3]===o.resumed[3];
 }catch(e){o.error=e.message;o.line=e.lineNumber}finally{s.release?.();Zotero.getMainWindow().minimize()}
 return JSON.stringify(o)
})()
