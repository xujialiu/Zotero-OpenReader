(async()=>{
 const Z=Zotero,s=Z.ZoteroTTSRun.state.tables
 const url=Z.ZoteroTTSRun.params.url
 if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)||Z.Prefs.get('zotero-tts.local.headers')||Z.Prefs.get('zotero-tts.local.engine')!=='kokoro')throw Error('unsafe fixture')
 const voices=(await (await fetch(url+'/v1/audio/voices')).json()).voices
 if(!voices.some(v=>v.id==='af_fake'))throw Error('missing fake')
 s.id='local::af_fake'
 for(const [k,v] of Object.entries({'system.enabled':false,'local.baseURL':url,'local.enabled':true,cacheAudio:false,'readAloud.memory':JSON.stringify({voice:{id:s.id,lang:'en'},speed:1})}))Z.Prefs.set('zotero-tts.'+k,v)
 s.box=()=>s.settings().document.getElementById('ztts-skip-pdf-tables')
 Z.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top')
 await s.wait(()=>s.settings()?.Zotero_Preferences?.navigateToPane)
 await s.settings().Zotero_Preferences.navigateToPane('zotero-tts-pane')
 await s.wait(()=>s.box()?.nextElementSibling.getAttribute('help'))
 const b=s.box(),ui=[b.label,b.checked,b.nextElementSibling.getAttribute('help')]
 s.item=await Z.Attachments.importFromFile({file:Zotero.ZoteroTTSRun.params.pdf,libraryID:Z.Libraries.userLibraryID,title:'Tables 409'})
 Z.getMainWindow().restore()
 Z.Reader.open(s.item.id)
 s.reader=()=>Z.Reader._readers.find(r=>r.itemID===s.item.id)
 s.internal=()=>s.reader()?._internalReader
 s.manager=()=>s.internal()?._readAloudManager
 s.settings().close()
 await s.wait(()=>s.manager()&&!s.settings())
 return JSON.stringify([ui,!!s.manager(),s.host()])
})()
