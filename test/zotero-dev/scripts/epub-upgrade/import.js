(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,Z=Zotero;
 s.check(!Z.Reader._readers.length&&!Object.keys(s.items).length,'Empty session required');
 for(const book of p.book.split(',')){
   const item=await Z.Attachments.importFromFile({file:p.dir+'/'+book+'.epub',libraryID:1,title:book});
   s.items[book]={id:item.id,key:item.key,starts:[],moves:[]};
 }
 Z.Prefs.set('reader.readAloudVoices',JSON.stringify({en:{voice:s.voice,speed:1}}));
 Z.Prefs.set('zotero-tts.readAloud.memory',JSON.stringify({voice:{id:s.voice,lang:'en'}}));
 return JSON.stringify({count:Object.keys(s.items).length,steps:(await s.diag('startup')).steps.every(x=>x.ok)});
})()
