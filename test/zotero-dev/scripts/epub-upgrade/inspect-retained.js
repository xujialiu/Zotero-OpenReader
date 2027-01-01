(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,out={};
 for(const name of p.book.split(',')){
   const b=s.items[name],i=Components.utils.waiveXrays(b.i),m=i._readAloudManager;
   const method=fn=>[typeof fn,String(fn).length,String(fn).includes('[native code]')];
   out[name]={type:i._type,promise:!!i._sdtReaderPromise,documentSession:!!i._sdtDocumentSession,manager:m===Components.utils.waiveXrays(b.m),segments:m.segments?.length,play:method(m.play),load:method(i._loadSDT),paused:m.paused,active:m.active,ownPlay:Object.hasOwn(m,'play'),same:b.pack===b.i._sdt};
 }
 return JSON.stringify(out);
})()
