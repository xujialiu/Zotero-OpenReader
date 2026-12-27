(async () => {
  const {state,params}=Zotero.ZoteroTTSRun, s=state.positionsCase, w=Zotero.getMainWindow(), o={};
  const {pause,check,wait,diag}=s;
  try {
    check(s.safe() && !Zotero.Reader._readers.length && !(await diag('positionSync')).folder,'open gate');
    const pdf=s.issue===431;
    if (!state.fixture) {
      const linked=s.issue===487;
      const file=PathUtils.join(params.inputs,pdf?'resume-gap.pdf':'position-A.epub');
      if (linked) {
        s.copy=PathUtils.join(params.tmpDir,'shelf-'+Date.now()+'.invalid.epub');
        await IOUtils.copy(file,s.copy,{noOverwrite:true});
        s.original=await IOUtils.read(s.copy);
      }
      const opts={file:linked?s.copy:file,libraryID:Zotero.Libraries.userLibraryID,title:'Lantern Quay '+s.issue};
      const it=linked?await Zotero.Attachments.linkFromFile(opts):await Zotero.Attachments.importFromFile(opts);
      const item=typeof it==='number'?Zotero.Items.get(it):it;
      state.fixture={itemID:item.id,lib:item.libraryID,key:item.key};
      s.docVoice='documentVoices.user/'+item.key;
      s.before[s.docVoice]=s.read(s.docVoice);
      check(!s.before[s.docVoice].user,'unexpected voice record');
      s.close=async ()=>{
        const r=s.reader();
        if(r) {
          if(r._internalReader?._readAloudManager?.active) r._internalReader.toggleReadAloudPopup(false);
          await pause(200);
          w.Zotero_Tabs.close(r.tabID);
          await wait(()=>!s.reader());
          await pause(650);
        }
        await wait(s.quiet);
      };
    }
    const f=state.fixture, item=Zotero.Items.get(f.itemID);
    check(item.key===f.key && (!s.copy || await item.getFilePathAsync()===s.copy),'attachment identity');
    const start=Date.now();
    w.restore(); await pause(300);
    Zotero.Reader.open(f.itemID).catch(()=>{s.openError=true;});
    const r=await wait(()=>s.reader(),4800,200);
    f.tabID=r.tabID;
    await wait(()=>r._internalReader?._readAloudManager,6500,180);
    o.readyMs=Date.now()-start;
    check(w.Zotero_Tabs.selectedID===r.tabID && !s.live().active,'idle tab');
    const sdt=await r._internalReader._loadSDT();
    await wait(s.quiet);
    const iface=s.live()._options.remoteInterface;
    check(iface?.__zoteroTTSInstance && !r._internalReader._state.loggedIn && s.safe(),'signed out plugin interface');
    const catalog=JSON.parse(JSON.stringify((await iface.getVoices()).voices));
    const ids=Object.values(catalog).flatMap(rows=>rows.flatMap(row=>Object.keys(row.voices)));
    check(ids.length===1 && ids[0]===s.voice.id && !s.httpBlocked,'fixture voice');
    s.listed=o.listed=true;
    o.key=f.key; o.item=f.itemID; o.linked=!!s.copy;
    o.active=s.live().active; o.analysis=!!sdt.mapper;
    o.blocks=Cu.waiveXrays(sdt.mapper)._blockEntries?.length;
    o.voice=JSON.parse(s.get(s.docVoice)||'{}').voice?.id===s.voice.id;
    const db=await s.tables(), row=db.documents[0];
    if(row) {
      check(row.key===f.key,'wrong document');
      if(!s.ids.includes(row.documentId)) s.ids.push(row.documentId);
      o.id=row.documentId.slice(0,19);o.previous=row.previousDocumentId?.slice(0,19);o.retired=row.retiredThrough;
    }
    o.stored=await s.stored();o.selected=w.Zotero_Tabs.selectedID===f.tabID;
    o.ok=o.voice && o.analysis && (pdf||!!row);
  } catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  finally { if(w.windowState!==2)w.minimize(); }
  return JSON.stringify(o);
})()
