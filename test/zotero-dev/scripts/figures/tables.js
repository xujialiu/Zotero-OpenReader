(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const r=s.r,i=r._internalReader
i.toggleReadAloudPopup(false)
await wait(250)
s.set('readAloud.skipEpubTables',true)
await wait(200)
return JSON.stringify(['PdfFigures','EpubFigures','PdfTables','EpubTables'].map(x=>s.get('zotero-tts.readAloud.skip'+x)))
})()
