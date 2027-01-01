(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,Z=Zotero,b=s.items['5'];
 s.check(!Z.Reader._readers.some(r=>r.itemID===b.id)&&!(await s.diag('positionSync')).folder,'Close fixture 5 first');
 const db=new Z.DBConnection('zotero-tts');
 try{
   const local=()=>db.rowQueryAsync('SELECT pos,ts,documentId FROM positions JOIN documents USING(libraryID,key) WHERE libraryID=1 AND key=?',[b.key]);
   const row=await local();
   const paired=()=>db.rowQueryAsync('SELECT * FROM document_positions WHERE documentId=?',[row.documentId]);
   const old=await paired();
   s.check(JSON.parse(row.pos).value===b.old,'Local Position changed');
   if(p.action==='withhold'){
     s.check(!s.backup&&old.stampAt===row.ts&&old.anchorExact==='Harbor Channel Beacon Landing','Unexpected companion');
     s.backup=['documentId','format','publicationId','locator','anchorExact','anchorPrefix','anchorSuffix','stampAt','stampDevice'].map(k=>old[k]);
     await db.queryAsync('DELETE FROM document_positions WHERE documentId=?',[row.documentId]);
   }else{
     s.check(s.backup?.[0]===row.documentId&&!old,'Restore target changed');
     await db.queryAsync('INSERT INTO document_positions VALUES (?,?,?,?,?,?,?,?,?)',s.backup);
   }
   const now=await local();
   return JSON.stringify({paired:!!(await paired()),same:now.ts===row.ts&&now.pos===row.pos});
 }finally{await db.closeDatabase()}
})()
