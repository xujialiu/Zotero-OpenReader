(async()=>{
 const {state:{positionsCase:s},params:{args:[action]}}=Zotero.ZoteroTTSRun;
 const names=['readAloud.restoreSkippedLines','readAloud.joinSplitSentences'];
 const snapshot=()=>names.map(n=>s.read(n));
 const w=Zotero.getMainWindow();
 s.check(s.safe()&&await s.quiet(),'isolation');
 if(action==='off'){
   s.check(!Zotero.Reader._readers.length&&!s.repairSnapshot,'close all test readers first');
   s.repairSnapshot=snapshot();
   names.forEach((n,i)=>{s.before[n]=s.repairSnapshot[i];s.set(n,false)});
   s.check(snapshot().every(x=>x.value===false),'switches');
 }else{
   const r=s.reader();
   s.check(action==='close'&&r&&s.ids.includes(r.itemID)&&!s.live().active,'fixture');
   w.Zotero_Tabs.close(r.tabID);
   await s.wait(()=>!Zotero.Reader._readers.includes(r));
   if(s.repairSnapshot){
     names.forEach((n,i)=>{
       const old=s.repairSnapshot[i];
       if(old.user)s.set(n,old.value);else Services.prefs.clearUserPref(s.full(n));
     });
     s.check(JSON.stringify(snapshot())===JSON.stringify(s.repairSnapshot),'restore');
     delete s.repairSnapshot;
   }
   w.minimize();await s.pause(500);
 }
 return JSON.stringify({action,settings:snapshot(),readers:Zotero.Reader._readers.length,ok:s.safe()&&!Zotero.Reader._readers.length});
})()
