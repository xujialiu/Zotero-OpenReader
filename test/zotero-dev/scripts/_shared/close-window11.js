(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,{check,wait}=s;
 for(const r of [...Zotero.Reader._readers]){
 if(s.ids.includes(r.itemID)&&r._window!==s.owner){
 check(r._window===s.second&&!s.beforeWindows.includes(r._window),'window identity');
 r._internalReader.toggleReadAloudPopup(false);
 r.close();await wait(()=>!Zotero.Reader._readers.includes(r));
 }
 }
 await s.pause(750);
 const windows=Zotero.getMainWindows();
 return JSON.stringify({ok:windows.length===s.beforeWindows.length&&windows.every(w=>s.beforeWindows.includes(w)),count:windows.length,closed:s.second?.closed})
})()
