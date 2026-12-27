(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase;
 await s.wait(s.quiet);
 const rows=await s.rows(),docs=rows.documents;
 const mine=x=>s.ids.some(id=>{const i=Zotero.Items.get(id);return i.libraryID===Zotero.Libraries.userLibraryID&&i.key===s.files[id]&&x.libraryID===i.libraryID&&x.key===i.key});
 return JSON.stringify({counts:await s.counts(),matches:docs.map(x=>[mine(x),!!x.documentId]),ok:!s.base.some(Boolean)&&[...docs,...rows.positions,...rows.deletions].every(mine)&&rows.document_positions.every(x=>x.documentId&&docs.some(d=>d.documentId===x.documentId))})
})()
