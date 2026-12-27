(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase
 await s.close()
 s.listed=false
 return JSON.stringify({ok:!s.reader()&&await s.quiet()})
})()
