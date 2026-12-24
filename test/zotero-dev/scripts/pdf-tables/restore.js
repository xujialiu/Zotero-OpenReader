(async()=>{
 const Z=Zotero,s=Z.ZoteroTTSRun.state.tables,w=Z.getMainWindow()
 s.settings()?.close()
 s.internal()?.toggleReadAloudPopup(false)
 w.Zotero_Tabs.select(s.initial[5])
 w.minimize()
 if(s.reader())w.Zotero_Tabs.close(s.reader().tabID)
 await s.wait(()=>!s.reader()&&!s.settings())
 await Z.Promise.delay(700)
 const docKey="zotero-tts.documentVoices.user/"+s.item.key
 if(Z.Items.get(s.item.id))await s.item.eraseTx()
 await Z.Promise.delay(1300)
 if(s.read(docKey)[1])Z.Prefs.clear(docKey)
 for(const [i,k] of s.keys.entries()){
 const [value,user]=s.snapshot[i]
 if(JSON.stringify(s.read(k))!==JSON.stringify(s.snapshot[i])){
 if(user)Z.Prefs.set(k,value);else Z.Prefs.clear(k)
 }}
 await Z.Promise.delay(600)
 const sync=await s.diag('positionSync')
 const log=(await Z.Debug.get()).split('\n').filter(l=>/zotero-tts\]|zotero-tts\.js|dead object/i.test(l))
 const errors=Z.getErrors().map(String).filter(l=>!s.errors.includes(l))
 Z.Debug.setStore(s.debug)
 return JSON.stringify({docCleared:!s.read(docKey)[1],same:s.keys.map((k,i)=>JSON.stringify(s.read(k))===JSON.stringify(s.snapshot[i])),host:s.host(),folder:sync.folder,running:sync.transport.running,rows:(await s.diag('position')).database.rows,item:!!Z.Items.get(s.item.id),readers:Z.Reader._readers.length,settings:!!s.settings(),debug:Z.Debug.storing===s.debug,errors,log})
})()
