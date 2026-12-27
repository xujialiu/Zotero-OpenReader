(async()=>{
 const z=Zotero,{params,state}=z.ZoteroTTSRun,s=state.positionsCase,w=z.getMainWindow(),o={};
 const {check,wait,pause,diag}=s,on=params.mode==='on',fresh=params.mode==='fresh';
 const readers=z.Reader._readers;
 try{
   check(!s.bad&&!s.httpBlocked&&!!z.ZoteroTTS===on&&!s.settings(),'gate');
   if(fresh){
     if(!s.ids[1]){
       const item=await z.Attachments.importFromFile({file:z.File.pathToFile(PathUtils.join(params.fixturesDir,'prefetch-B.pdf')),
         libraryID:z.Libraries.userLibraryID,title:'Lumen B'});
       s.ids.push(item.id);s.files[item.id]=item.key;
       const n='documentVoices.user/'+item.key;
       s.before[n]=s.read(n);check(!s.before[n].user,'collision');
       s.set(n,JSON.stringify({manual:true,ts:Date.now(),voice:s.voice}));
     }
     const id=s.ids[1],old=readers.find(r=>r.itemID===id);
     if(old){w.Zotero_Tabs.close(old.tabID);await wait(()=>!readers.includes(old));await pause(350)}
     await z.Reader.open(id);
     await wait(()=>readers.find(r=>r.itemID===id&&r._internalReader?._readAloudManager),22000,200);
     await pause(450);
   }
   o.listener=z.Reader._registeredListeners.filter(x=>x.type==='renderToolbar'&&x.pluginID==='zotero-tts@xujialiu.top').length;
   o.push=0;readers.push.call([],{set _getReadAloudRemoteInterface(v){o.push++}});
   o.nodes=Array.from(readers,r=>[r.itemID,Object.hasOwn(r,'_getReadAloudRemoteInterface'),
     ...['style','toggle','frame'].map(k=>r._iframeWindow.document.querySelectorAll('#ztts-player-'+k).length)]);
   o.match=o.nodes.length===s.ids.length&&o.nodes.every(([id,h,...n])=>s.ids.includes(id)&&h===on&&n.every(x=>x===Number(on)))&&
     o.listener===Number(on)&&o.push===Number(on);
   if(on&&o.match){
     o.interfaces=(await diag('patches')).interfaces;
     check(o.interfaces.length===2&&o.interfaces.every(x=>x.hijacked&&x.slotsPresent&&x.slotsCurrent),'interfaces');
     check(s.safe()&&(await diag('documentVoices')).readers.every(x=>x.saved?.voice.id===s.voice.id),'voice');
     const r=readers.find(r=>r.itemID===s.ids[1]),d=r._iframeWindow.document;
     const button=d.querySelector('#ztts-player-toggle'),frame=d.querySelector('#ztts-player-frame');
     await wait(async()=> (await diag('pluginPlayer')).readers.every(x=>!x.failed&&x.ready));
     try{
       button.click();
       await wait(()=>button.getAttribute('aria-expanded')==='true'&&!frame.hidden);
       o.width=frame.getBoundingClientRect().width;
       o.open=(await diag('pluginPlayer')).readers.filter(x=>x.open).length;
       const m=Cu.waiveXrays(r._internalReader._readAloudManager);
       await wait(()=>m.selectedVoiceID);
       o.synthetic=m.selectedVoiceID===s.voice.id;
     }finally{r._internalReader.toggleReadAloudPopup(false)}
     await wait(()=>frame.hidden&&!r._internalReader._readAloudManager.active);
     o.closed=true;o.posts=s.posts.length;
   }
   o.ok=o.match&&(!on||o.width>0&&o.open===1&&o.synthetic&&o.closed&&s.safe());
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 return JSON.stringify(o)
})()
