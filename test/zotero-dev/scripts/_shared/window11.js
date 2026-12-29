(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,z=Zotero,w=z.getMainWindow(),{check,wait}=s;
 check(z.version.startsWith('11.')&&w.Zotero_Tabs.getTabIDByItemID(s.ids[0])&&s.ids.length===1,'original tab');
 s.owner=w;
 s.newWindow=async(item,voice)=>{
 const a=z.Reader._readers.find(r=>r.itemID===item.id&&r._window===w);
 check(a&&s.bound()&&s.http()&&!s.get('system.enabled')&&!s.get('readAloud.volume'),'window gate');
 w.restore();
 // Zotero 11 Reader.open reuses the tab, even with allowDuplicate.
 const before=z.getMainWindows();s.beforeWindows=before.slice();
 z.Reader._openInNewWindow(item,{}).catch(e=>{s.windowError=String(e.message)});
 const r=await wait(()=>z.Reader._readers.find(r=>r!==a&&r.itemID===item.id&&!before.includes(r._window)&&r._internalReader?._readAloudManager),22500,150);
 s.second=r._window;
 const x=s.wrap(r);x.select=async()=>{r._window.focus();r._window.Zotero_Tabs.select(r.tabID);r._iframeWindow.focus();await s.pause(400)};
 await x.select();await wait(async()=> (await x.player())?.ready);
 const v=(await x.saved()).voice;check(v.id===voice.id&&v.lang===voice.lang,'voice');
 return x
 };
 return JSON.stringify({ok:typeof z.Reader._openInNewWindow==='function'&&typeof z.getMainWindows==='function'})
})()
