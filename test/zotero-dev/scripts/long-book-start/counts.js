(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,w=Zotero.getMainWindow();
 const a=await s.diag('positionSync'),p=await s.diag('position');
 const counts=await s.counts();
 const out={tables:counts,rows:p.database.rows,memoryDeletions:a.tombstones,memoryDocuments:a.shared.documents.items,selected:w.ZoteroPane.getSelectedItems().length,voices:Services.prefs.getChildList(s.full('documentVoices.user/')).length};
 out.ok=s.bound()&&s.http()&&s.gates()&&!a.folder&&await s.quiet()&&!s.get('readAloud.volume')&&!s.get('compatible.enabled')&&!out.voices&&!out.selected&&!out.rows&&!counts.some(Boolean)&&!Zotero.Reader._readers.length;
 return JSON.stringify(out);
})()
