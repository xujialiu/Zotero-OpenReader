(async()=>{
 const {state:s}=Zotero.ZoteroTTSRun,Z=Zotero,w=Z.getMainWindow();
 w.minimize();await s.wait(1400);
 const sync=await s.diag('positionSync'),pos=await s.diag('position');
 const log=await Z.Debug.get();
 const lines=log.split('\n').filter(x=>/\[zotero-tts\]|dead object|zotero-tts\.js:/i.test(x));
 const delta=Z.getErrors().map(String).filter(x=>!s.errors.includes(x));
 const prefs=Object.entries(s.prefs).map(([k,v])=>[k,JSON.stringify(s.read(k))===JSON.stringify(v)]);
 const out={prefs,bounds:s.bounds(),hidden:w.document.hidden,focused:Services.focus.activeWindow===w,readers:Z.Reader._readers.length,settings:!!Services.wm.getMostRecentWindow('zotero:pref'),rows:pos.database.rows,folder:sync.folder,pending:[sync.transport.running,sync.shared.transport.running],tombstones:sync.tombstones,documents:sync.shared.documents,debugLines:lines.length,errors:lines.filter(x=>/dead object|error|fail|exception|denied/i.test(x)),delta};
 Z.Debug.setStore(s.debug);out.debug=Z.Debug.storing;
 return JSON.stringify(out);
})()
