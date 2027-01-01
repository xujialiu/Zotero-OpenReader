(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,b=s.items[p.book];
 const row=(await s.diag('position')).readers.find(x=>x.itemID===b.id);
 const part=x=>x?.split('!')[0];
 return JSON.stringify({saved:!!b.saved(),same:b.saved()===b.old,sameChapter:part(b.view())===part(b.old),native:row.zoteroSaved,persisted:row.zoteroPersisted,stored:row.stored?.value===b.old,active:b.m.active,selected:Zotero.getMainWindow().Zotero_Tabs.selectedID===b.r.tabID});
})()
