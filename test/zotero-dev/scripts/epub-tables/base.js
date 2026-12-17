(async()=>{
 const Z=Zotero,w=Z.getMainWindow(),d=Z.ZoteroTTS.diagnostics
 const s=Z.ZoteroTTSRun.state.tables={debug:Z.Debug.storing,errors:Z.getErrors().map(String)}
 s.host=()=>[w.windowState,w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.Zotero_Tabs.selectedID]
 s.initial=s.host()
 s.settings=()=>Services.wm.getMostRecentWindow('zotero:pref')
 s.read=k=>[Z.Prefs.get(k),Services.prefs.prefHasUserValue('extensions.zotero.'+k)]
 s.keys=['reader.readAloudVoices',...'webdav.enabled webdav.syncPositions webdav.syncSettings webdav.autoUploadSettings system.enabled zotero-standard.enabled zotero-premium.enabled cacheAudio readAloud.skipEpubTables readAloud.skipEpubFootnotes readAloud.skipEpubFootnoteMarkers readAloud.volume readAloud.defaultVoice documentVoices.records readAloud.memory'.split(' ').map(k=>'zotero-tts.'+k)]
 s.snapshot=s.keys.map(s.read)
 s.diag=async k=>JSON.parse(await d[k]())
 s.wait=async(f,n=60)=>{for(let i=0;i<n;i++){if(await f())return;await Z.Promise.delay(100)}throw Error('timeout '+f)}
 s.rows=(await s.diag('position')).database.rows
 Z.Debug.setStore(true)
 return JSON.stringify({version:Z.version,host:s.initial,settings:!!s.settings(),readers:Z.Reader._readers.length,rows:s.rows,prefs:s.snapshot.slice(1,-2).concat([s.snapshot.at(-1)]),sync:await s.diag('positionSync'),errors:s.errors})
})()
