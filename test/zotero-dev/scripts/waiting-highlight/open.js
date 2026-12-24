(async()=>{
 const z=Zotero,{state:{wait408:a},params:{fixturesDir,format}}=z.ZoteroTTSRun,w=z.getMainWindow()
 if(z.Reader._readers.length||a.check()[0].join()!="local.enabled"||a.check()[1]||JSON.parse(a.read("readAloud.defaultVoice")[0]).id!=="local::af_fake") throw Error("Isolation")
 const file=fixturesDir+"/"+(format==="pdf"?"fixture-a.pdf":"return-key/return-key."+format)
 const html=format==="html"?await IOUtils.readUTF8(file):null
 if(html&&/src=|href=|url\(|<script/i.test(html))throw Error("Check external references")
 const item=html?await z.Attachments.importFromSnapshotContent({
 snapshotContent:html,url:a.read("local.baseURL")[0]+"/return-key.html",title:"408 snapshot"
 }):await z.Attachments.importFromFile({file,title:"408 "+format,libraryID:z.Libraries.userLibraryID})
 a.items.push(item.id)
 let key="documentVoices.user/"+item.key
 a.prefs[key]=a.read(key);a.keys.unshift(key)
 w.restore()
 z.Reader.open(item.id)
 for(let i=0;i<60;i++){
 await a.sleep(100)
 let r=z.Reader._readers.find(r=>r.itemID===item.id)
 if(r?._internalReader?._readAloudManager){
 a.r=r;a.i=r._internalReader;a.m=a.i._readAloudManager;a.v=a.i._primaryView
 return JSON.stringify([item.id,item.attachmentContentType,a.bounds(),a.m.active])
 }
 }
 throw Error("Reader timeout")
})()
