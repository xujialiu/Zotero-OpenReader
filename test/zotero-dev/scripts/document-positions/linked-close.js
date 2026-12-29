(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,w=Zotero.getMainWindow(),o={};
 try{
 s.release?.();s.restoreHold?.();
 if(s.observer){Zotero.Plugins.removeObserver(s.observer);s.observer=null}
 for(const r of Zotero.Reader._readers)if(s.ids.includes(r.itemID))r._internalReader.toggleReadAloudPopup(false);
 await s.pause(300);
 while(s.hooks.length){try{s.hooks.pop()()}catch(e){o.tapError=e.message}}
 const fixtures=[];
 for(const id of s.ids){
   const r=Zotero.Reader._readers.find(r=>r.itemID===id);
   if(r){w.Zotero_Tabs.close(r.tabID);await s.wait(()=>!Zotero.Reader._readers.includes(r));}
 }
 s.check(!Zotero.Reader._readers.length,"open reader");
 if(s.copy){await IOUtils.write(s.copy,s.original);const bytes=await IOUtils.read(s.copy);o.restored=bytes.length===s.original.length&&bytes.every((b,i)=>b===s.original[i]);s.check(o.restored,"original");}
 w.Zotero_Tabs.select(s.tab);await s.pause(450);
 w.ZoteroPane.itemsView.selection.clearSelection();await s.pause(1400);
 s.check(!w.ZoteroPane.getSelectedItems().length,"selection");
 for(const id of s.ids){
   const item=Zotero.Items.get(id);if(!item)continue;
   s.check(s.files[id]===item.key&&item.libraryID===Zotero.Libraries.userLibraryID&&item.isAttachment(),'identity');
   await s.wait(s.quiet);w.ZoteroPane.itemsView.selection.clearSelection();
   fixtures.push({key:item.key,lib:item.libraryID,docs:(await s.rows()).documents.filter(d=>d.key===item.key&&d.libraryID===item.libraryID)});
   await item.eraseTx();
   w.ZoteroPane.itemsView.selection.clearSelection();await s.pause(800);
   Services.prefs.clearUserPref(s.full('documentVoices.user/'+item.key));
 }
 w.Zotero_Tabs.select(s.tab);w.minimize();await s.pause(900);
 await s.wait(s.quiet);
 s.check(!await s.attachments()&&!Zotero.Reader._readers.length,'remaining readers');
 o.before=await s.counts();
 const rows=await s.rows();
 for(const x of fixtures){
   for(const d of rows.documents)if(d.libraryID===x.lib&&d.key===x.key)x.docs.push(d);
   await s.db(async db=>{
     for(const n of ['deletions','positions','documents'])
       await db.queryAsync('DELETE FROM '+n+' WHERE libraryID=? AND key=?',[x.lib,x.key]);
     for(const id of new Set(x.docs.flatMap(d=>[d.documentId,d.previousDocumentId]).concat(s.aid)))if(id)
       await db.queryAsync('DELETE FROM document_positions WHERE documentId=?',[id]);
   });
 }
 if(s.copy){await IOUtils.remove(s.copy);o.gone=!await IOUtils.exists(s.copy)}
 o.after=await s.counts();
 if(params.finish){s.set('compatible.enabled',false);s.set('local.enabled',false);}
 o.counts=await s.tables();o.quiet=await s.quiet();o.window=w.windowState;
 o.readers=Zotero.Reader._readers.length;o.posts=s.posts;o.starts=s.starts;o.trace=s.trace;
 o.ok=!o.tapError&&!o.readers&&o.quiet&&!o.after.some(Boolean)&&o.window===2;
 }catch(e){o.error=e.message}
 return JSON.stringify(o)
})()
