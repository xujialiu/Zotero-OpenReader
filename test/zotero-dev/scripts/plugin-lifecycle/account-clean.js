(async()=>{
 const z=Zotero,w=z.getMainWindow(),s=z.ZoteroTTSRun.state.positionsCase,o={};
 const {check,wait,pause}=s;
 try{
   await s.suspend();
   s.release?.();
   if(s.win&&!s.win.closed){s.win.close();await wait(()=>s.win.closed);}
   s.observers?.forEach(x=>x.disconnect());
   s.signed=false;for(const r of s.rs||[])r._internalReader?.setLoggedIn(false);
   o.flags=s.flags?.();
   const items=s.items||[];
   for(const x of items){
     const r=z.Reader._readers.find(r=>r.itemID===x.id);
     if(!r)continue;
     if(r._internalReader?._readAloudManager?.active||s.visible?.(r))r._internalReader.toggleReadAloudPopup(false);
     await pause(250);r.close();
     await wait(()=>!z.Reader._readers.includes(r));
   }
   await pause(750);await wait(s.quiet);
   check(!z.Reader._readers.length,'tabs');
   const view=w.ZoteroPane.itemsView;
   view.selection.clearSelection();
   await pause(1400);
   check(!w.ZoteroPane.getSelectedItems().length,'selection');
   const docs=(await s.tables()).documents;
   for(const x of items){
     const it=z.Items.get(x.id);
     check(it.key===x.key&&it.libraryID===x.lib,'identity');
     await it.eraseTx();
     view.selection.clearSelection();
     await pause(800);
   }
   await pause(1300);await wait(s.quiet);
   check(!await s.attachments(),'attachments');
   await s.dbUse(async db=>{
     for(const x of items){
       for(const n of ['deletions','positions','documents'])
         await db.queryAsync('DELETE FROM '+n+' WHERE libraryID=? AND key=?',[x.lib,x.key]);
       for(const row of docs.filter(d=>d.key===x.key))
         await db.queryAsync('DELETE FROM document_positions WHERE documentId=?',[row.documentId]);
     }
   });
   o.exact=JSON.stringify(await s.tables())===JSON.stringify(s.base);
   o.tombstones=(await s.diag('positionSync')).tombstones;
   s.restoreClient?.();
   o.restored=!s.restoreClient&&s.bound();
   for(const n of Object.keys(s.before).filter(n=>/^(local\.|system\.|zotero-premium\.|documentVoices\.|documentReplacements\.|readAloud.defaultVoice)/.test(n))){
     if(!s.before[n].user)Services.prefs.clearUserPref(s.full(n));
     else s.set(n,s.before[n].value);
   }
   if(w.Zotero_Tabs.selectedID!==s.tab)w.Zotero_Tabs.select(s.tab);
   if(w.windowState!==2)w.minimize();
   o.selection=w.ZoteroPane.getSelectedItems().length;
   o.readers=z.Reader._readers.length;o.attachments=await s.attachments();o.blocked=[s.bad,s.httpBlocked||0];
   s.drop();
   o.ok=s.erased=o.restored&&o.exact&&await s.quiet();
 }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>')}
 return JSON.stringify(o);
})()
