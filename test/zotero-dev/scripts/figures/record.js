(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const i=s.r._internalReader,m=i._readAloudManager
const rows=s[p.label]=JSON.parse(JSON.stringify(m.segments))
const diag=JSON.parse(await d.segmentPreparation())
return JSON.stringify([rows.map(x=>x.text),rows.length,JSON.stringify(diag).match(/"figures":.{0,40}/g),m.paused,!!s.r._iframeWindow.document.querySelector('.read-aloud-popup'),rows[p.index]?.sourcePosition])
})()
