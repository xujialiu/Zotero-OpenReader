(async()=>{
  const s=Zotero.ZoteroTTSRun.state.positionsCase,w=Zotero.getMainWindow(),o={};
  const {wait,pause,check,fixtures}=s;
  try{
    if(s.token!=null){Zotero.Prefs.unregisterObserver(s.token);s.token=null;}
    if(s.win && !s.win.closed){
      s.win.document.getElementById('ztts-notice')?.close();
      s.win.close();await wait(()=>s.win.closed);
    }
    await s.suspend();
    o.closed=[];
    for(const f of fixtures){
      const r=Zotero.Reader._readers.find(x=>x.itemID===f.item);
      if(!r)continue;
      const m=r._internalReader?._readAloudManager;
      o.closed.push([!!m?.active,!!m?.paused]);
      if(m?.active)r._internalReader.toggleReadAloudPopup(false);
      await wait(()=>!m?.active && !r._internalReader?._state?.readAloudState?.popupOpen);
      w.Zotero_Tabs.close(r.tabID);await wait(()=>!Zotero.Reader._readers.includes(r));
    }
    w.Zotero_Tabs.select(s.tab);
    const clear=async()=>{
      w.ZoteroPane.itemsView.selection.clearSelection();
      await pause(1450);check(!w.ZoteroPane.getSelectedItems().length,'preview');
    };
    await clear();await wait(s.quiet);
    const docs=(await s.tables()).documents;
    for(const f of fixtures){
      const item=Zotero.Items.get(f.item);
      check(item.key===f.key && item.libraryID===f.lib,'identity');
      await item.eraseTx();await clear();
    }
    await pause(1300);await wait(s.quiet);
    check(!await s.attachments(),'erase');
    await s.dbUse(async db=>{
      for(const f of fixtures){
        for(const n of ['deletions','positions','documents'])
          await db.queryAsync('DELETE FROM '+n+' WHERE libraryID=? AND key=?',[f.lib,f.key]);
        for(const row of docs.filter(d=>d.key===f.key))
          await db.queryAsync('DELETE FROM document_positions WHERE documentId=?',[row.documentId]);
      }
    });
    o.exact=JSON.stringify(await s.tables())===JSON.stringify(s.base);
    o.tombstones=(await s.diag('positionSync')).tombstones;
    for(const n of Object.keys(s.before).filter(n=>/^(fish\.|openrouter\.|system\.|documentVoices\.|readAloud.defaultVoice)/.test(n))){
      if(!s.before[n].user)Services.prefs.clearUserPref(s.full(n));
      else s.set(n,s.before[n].value);
    }
    if(w.windowState!==2)w.minimize();
    await pause(600);await wait(()=>!s.pending);
    o.noDummy=!s.get('fish.apiKey')&&!s.get('openrouter.apiKey');
    o.rejected=s.bad;o.http=s.httpBlocked||0;o.pending=s.pending;
    s.unbind();
    o.ok=s.erased=o.exact && o.noDummy && await s.quiet();
  }catch(e){o.failure=e.name;o.line=e.lineNumber;}
  return JSON.stringify(o);
})()
