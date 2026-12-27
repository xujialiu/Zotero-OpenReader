(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase
 s.set('local.enabled',false);s.set('compatible.enabled',false)
 await s.wait(s.quiet)
 return JSON.stringify({ok:s.erased&&!s.get('webdav.enabled')&&s.gates(),shared:(await s.diag('positionSync')).shared.documents.items})
})()
