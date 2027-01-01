(async()=>{
 const {state:s}=Zotero.ZoteroTTSRun,Z=Zotero,books=Object.values(s.items);
 s.check(!Z.Reader._readers.length&&!books.some(b=>Z.Items.get(b.id))&&!(await s.diag('positionSync')).folder,'Cleanup first');
 const db=new Z.DBConnection('zotero-tts');
 const tables=['positions','documents','deletions','document_positions'];
 const counts=()=>Promise.all(tables.map(t=>db.valueQueryAsync('SELECT count(*) FROM '+t)));
 try{
   const before=await counts();
   await db.executeTransaction(async()=>{
     for(const b of books){
       await db.queryAsync('DELETE FROM document_positions WHERE documentId IN (SELECT documentId FROM documents WHERE libraryID=1 AND key=?)',[b.key]);
       for(const t of ['documents','deletions'])await db.queryAsync('DELETE FROM '+t+' WHERE libraryID=1 AND key=?',[b.key]);
     }
   });
   return JSON.stringify({tables,before,after:await counts()});
 }finally{await db.closeDatabase()}
})()
