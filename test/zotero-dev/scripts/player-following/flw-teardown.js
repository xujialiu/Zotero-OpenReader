(async () => {
  const {state}=Zotero.ZoteroTTSRun, s=state.highlightCase, f=state.fixture, w=Zotero.getMainWindow(), o={};
  const {check,wait,pause}=s;
  try {
    await s.suspend();
    s.undo?.();
    await s.close?.();
    check(!s.reader() && !Zotero.Reader._readers.length,'reader remains');
    if(f) {
      const item=Zotero.Items.get(f.itemID);
      check(item && item.key===f.key && item.libraryID===f.lib && !s.base.positions.length,'fixture identity');
      for(const row of (await s.tables()).documents) {
        check(row.key===f.key,'fixture document');
        if(!s.ids.includes(row.documentId)) s.ids.push(row.documentId);
      }
      await item.eraseTx();
      if(s.parent){const id=s.parent.id;await s.parent.eraseTx();o.parentGone=!Zotero.Items.get(id);check(o.parentGone,"parent");}
      await pause(1300);
      await wait(s.quiet);
      o.erased=!(await s.attachments());
      const mid=await s.tables();
      o.afterErase=Object.values(mid).map(v=>v.length);
      check(o.erased && Object.values(s.base).every(t=>!t.length),'fixture not erased');
      await s.dbUse(async db=>{
        for (const name of ['deletions','positions','documents']) {
          await db.queryAsync('DELETE FROM '+name+' WHERE libraryID=? AND key=?',[f.lib,f.key]);
        }
        for(const id of s.ids) await db.queryAsync('DELETE FROM document_positions WHERE documentId=?',[id]);
      });
    }
    if(s.copy) {await IOUtils.remove(s.copy);o.copyGone=!(await IOUtils.exists(s.copy));}
    o.exact=JSON.stringify(await s.tables())===JSON.stringify(s.base);
    check(o.exact,'residual rows');
    o.calls=s.calls.reduce((a,[m])=>{a[m]=(a[m]||0)+1;return a;},{});
    o.rejected=s.bad; o.idle=await s.quiet();
    s.files={};s.puts=[];s.unbind?.();
    o.hooks=s.restored;
    if(w.Zotero_Tabs.selectedID!==s.tab) w.Zotero_Tabs.select(s.tab);
    if(w.windowState!==2)w.minimize();
    o.ok=s.erased=o.idle && o.exact && !s.unbind && !s.release && !s.hooks.length;
  } catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  return JSON.stringify(o);
})()
