(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,Z=Zotero,w=Z.getMainWindow(),b=s.items[p.book];
 w.restore();w.focus();
 const r=await Z.Reader.open(b.id);
 s.check(await s.until(()=>r._internalReader?._readAloudManager&&r._internalReader._primaryView?.flow&&r._internalReader._primaryView._iframeWindow?.innerWidth),'Reader not ready');
 const i=r._internalReader,m=i._readAloudManager,v=i._primaryView;
 s.check(w.Zotero_Tabs.selectedID===r.tabID&&!m.active,'Expected selected idle reader');
 b.r=r;b.i=i;b.v=v;b.m=m;
 b.view=()=>String(v.flow.startCFI);
 b.list=()=>i._readAloudSegments?.segments;
 b.saved=()=>i._state.readAloudState.savedPosition?.value;
 b.engine=async()=>(await s.diag('engine')).readers.find(x=>x.itemID===b.id);
 b.remove=[];
 return JSON.stringify({ready:true,selection:!!v.getSelectionPosition(),saved:!!b.saved(),same:b.saved()===b.old,starts:b.starts.length,geometry:[v._iframeWindow.innerWidth,v._iframeWindow.innerHeight]});
})()
