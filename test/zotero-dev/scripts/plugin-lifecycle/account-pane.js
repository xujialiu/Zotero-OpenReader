(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,o={};
 const {wait,check,pause,rs,doc,m,open,visible}=s;
 try{
   check(s.safe()&&!s.settings(),'gate');
   s.reminders=[0,0];s.closed=[0,0];
   s.observers=rs.map((r,i)=>{
     const d=doc(r),button=d.getElementById('ztts-player-toggle');
     const watch=new d.defaultView.MutationObserver(records=>{
       for(const a of records){
         if(a.target===button&&a.oldValue==='true'&&button.getAttribute('aria-expanded')==='false')s.closed[i]++;
         for(const n of a.addedNodes)if(n.id==='ztts-zotero-reminder')s.reminders[i]++;
       }
     });
     watch.observe(d.body,{subtree:true,childList:true});
     watch.observe(button,{attributes:true,attributeFilter:['aria-expanded'],attributeOldValue:true});
     return watch;
   });
   open(rs[0]);o.clock=await s.clock(rs[0]);m(rs[0]).togglePaused();
   check(m(rs[0]).paused&&visible(rs[0])&&m(rs[0]).selectedVoiceID===s.id,'pause');
   Zotero.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top');
   const win=s.win=await wait(()=>Services.wm.getMostRecentWindow('zotero:pref'));
   await wait(()=>win.document.readyState==='complete'&&win.Zotero_Preferences?.navigation);
   await win.Zotero_Preferences.navigateToPane('zotero-tts-pane');
   const button=await wait(()=>win.document.getElementById('ztts-enable-zotero-premium'));
   button.scrollIntoView({block:'center'});await pause(500);
   s.tier=()=>[s.get('zotero-premium.enabled'),button.getAttribute('label'),button.getBoundingClientRect().width>0];
   o.tier=s.tier();o.flags=s.flags();o.ok=s.safe()&&o.tier[0]&&o.tier[2]&&o.clock[1][1]>o.clock[0][1];
 }catch(e){o.error=e.name;o.line=e.lineNumber;o.bad=s.bad}
 return JSON.stringify(o);
})()
