(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,b=s.items[p.book],{i,m,v}=b;
 if(p.action==='close')i.toggleReadAloudPopup(false);
 await s.wait(500);
 const pack=await i.getSDTReader();
 b.anchor=b.view();b.old=b.saved();b.pack=i._sdt;b.collection=i._readAloudSegments;
 return JSON.stringify({pack:!!pack,active:m.active,selection:!!v.getSelectionPosition(),saved:!!b.old,starts:b.starts,prepared:b.list()?.length});
})()
