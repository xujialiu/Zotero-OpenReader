(async()=>{
 const z=Zotero,a=z.ZoteroTTSRun.state.wait408
 const lines=String(await z.Debug.get()).split("\n"),errors=z.getErrors().map(String).filter(x=>!a.errors.includes(x))
 const counts=rows=>Object.fromEntries(["zotero-tts","dead object","TypeError","500","uncaught exception: undefined","UNRECOGNIZED_PATH","selectionRanges","timestamp"].map(k=>[k,rows.filter(x=>x.toLowerCase().includes(k.toLowerCase())).length]))
 const recent=Array.from(Services.console.getMessageArray()).filter(e=>e.timeStamp>=a.start&&/dead object|TypeError|zotero-tts\.js/.test(e.message||""))
 z.Debug.setStore(a.debug)
 return JSON.stringify({errors:counts(errors),log:counts(lines),recent:recent.map(e=>[e.timeStamp,e.columnNumber]),debug:z.Debug.storing,changed:a.keys.filter(k=>!a.diff()[k]),sync:await a.sync(),rows:await a.rows(),tabs:z.Reader._readers.length,bounds:a.bounds()})
})()
