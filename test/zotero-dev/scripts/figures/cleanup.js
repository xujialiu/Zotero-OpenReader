(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const items=Object.values(s.items)
const voices=items.map(x=>'zotero-tts.documentVoices.user/'+x.key)
try{
 Services.wm.getMostRecentWindow('zotero:pref')?.close()
 for(const r of [...Zotero.Reader._readers])if(items.some(x=>x.id===r.itemID)){
 r._internalReader.toggleReadAloudPopup(false)
 r._internalReader._primaryView.clearSelection()
 w.Zotero_Tabs.close(r.tabID)
 }
 w.Zotero_Tabs.select(s.before[5])
 w.minimize()
 await wait(800)
 for(const item of items)if(Zotero.Items.get(item.id))await item.eraseTx()
 await wait(900)
}finally{
 for(const k of voices)if(s.flag(k))Zotero.Prefs.clear(k)
 const restore=k=>{const [value,user]=s.snapshot[k]
 if(s.flag(k)!==user||s.get(k)!==value){
 if(user)Zotero.Prefs.set(k,value)
 else Zotero.Prefs.clear(k)
 }}
 const last=['zotero-tts.webdav.enabled','zotero-tts.readAloud.memory']
 for(const k in s.snapshot)if(!last.includes(k))restore(k)
 await wait(400)
 last.forEach(restore)
}
await wait(600)
return JSON.stringify([items.map(x=>!!Zotero.Items.get(x.id)),voices.map(s.flag),s.bounds(),JSON.parse(await d.position()).database.rows,Object.keys(s.snapshot).filter(k=>s.flag(k)!==s.snapshot[k][1]||s.get(k)!==s.snapshot[k][0])])
})()
