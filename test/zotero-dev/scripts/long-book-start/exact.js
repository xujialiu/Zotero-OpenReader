(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,w=Zotero.getMainWindow();
 // positionSync() may initialize the machine ID. Finish all diagnostics before restoring it.
 const n='webdav.machineId',a=s.before[n],diff=()=>Object.keys(s.before).filter(k=>JSON.stringify(s.before[k])!==JSON.stringify(s.read(k)));
 const before=diff();
 s.check(!s.get('webdav.enabled')&&!s.get('webdav.syncPositions')&&before.every(k=>k===n),'isolation or unexpected changes');
 if(before.length){
 if(a.user)s.set(n,a.value);else Services.prefs.clearUserPref(s.full(n));
 }
 await s.pause(1100);
 const different=diff(),selected=w.ZoteroPane.getSelectedItems().length;
 return JSON.stringify({before,different,selected,volume:s.read('readAloud.volume'),folder:s.read('webdav.enabled'),system:s.read('system.enabled'),window:w.windowState,ok:!different.length&&!selected&&w.windowState===2});
})()
