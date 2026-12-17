(async()=>{
 const Z=Zotero,s=Z.ZoteroTTSRun.state.tables
 s.box=()=>s.settings().document.getElementById('ztts-skip-epub-tables')
 Z.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top')
 await s.wait(()=>s.settings()?.Zotero_Preferences?.navigateToPane)
 await s.settings().Zotero_Preferences.navigateToPane('zotero-tts-pane')
 await s.wait(()=>s.box()?.nextElementSibling.getAttribute('help'))
 const b=s.box(),ui=[b.label,b.checked,b.nextElementSibling.getAttribute('help')]
 s.item=await Z.Attachments.importFromFile({file:Zotero.ZoteroTTSRun.params.epub,libraryID:Z.Libraries.userLibraryID,title:'Tables 308'})
 Z.getMainWindow().restore()
 Z.Reader.open(s.item.id)
 s.reader=()=>Z.Reader._readers.find(r=>r.itemID===s.item.id)
 s.internal=()=>s.reader()?._internalReader
 s.manager=()=>s.internal()?._readAloudManager
 await s.wait(()=>s.manager()); return JSON.stringify(ui)
})()
