(async () => {
  const {state,params}=Zotero.ZoteroTTSRun, s=state.highlightCase, w=Zotero.getMainWindow(), o={};
  const {pause,check,wait,diag}=s;
  try {
    check(s.safe() && !Zotero.Reader._readers.length && !(await diag('positionSync')).folder,'open gate');
    const pdf=params.mode==='pdf';
    if (!state.fixture) {
      const file=s.issue!==517 ? (pdf?PathUtils.join(params.fixturesDir,s.issue===518?'fixture-a.pdf':'fixture-c.pdf'):PathUtils.join(params.fixturesDir,'return-key','return-key.epub')):PathUtils.join(params.inputs,'snapshot-internal-scroller.html');
      let it;
      if(s.issue===517){
        check(!s.parent,'snapshot cleanup pending');
        s.erased=false;
        const parent=new Zotero.Item('document');
        parent.setField('title','Harbor crossing');
        await parent.saveTx();
        s.parent={id:parent.id,key:parent.key,lib:parent.libraryID};
        it=await Zotero.Attachments.importSnapshotFromFile({file,url:'file://'+file,title:'Harbor crossing',contentType:'text/html',charset:'utf-8',parentItemID:s.parent.id});
      }else it=await Zotero.Attachments.importFromFile({file,libraryID:Zotero.Libraries.userLibraryID,title:'Lantern Quay '+s.issue});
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
    s.set(s.docVoice,JSON.stringify({voice:s.voice,manual:true,ts:Date.now()}));
    if(s.parent)check(await Zotero.SDT.ensure(f.itemID,{isPriority:true}),'snapshot SDT');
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
    o.ok=o.voice && o.listed;
  } catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  finally { if(w.windowState!==2)w.minimize(); }
  return JSON.stringify(o);
})()
