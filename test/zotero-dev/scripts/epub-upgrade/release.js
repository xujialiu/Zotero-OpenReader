(async()=>{
const {state:s}=Zotero.ZoteroTTSRun,w=Zotero.getMainWindow();
w.minimize();await s.wait(1200);
const sync=await s.diag('positionSync'),out={state:w.windowState,hidden:w.document.hidden,geometry:s.bounds().every((x,i)=>x===s.original[i]),sync:Zotero.Prefs.get('sync.autoSync'),folder:sync.folder,idle:!sync.transport.running&&!sync.shared.transport.running,muted:Zotero.Prefs.get('zotero-tts.readAloud.volume')===0,prefs:Object.entries(s.prefs).every(([k,v])=>JSON.stringify(s.read(k))===JSON.stringify(v))};
return JSON.stringify(out)
})()
