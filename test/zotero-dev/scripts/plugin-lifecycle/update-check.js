(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase;
 try{
 const a=await s.diag('positionSync');
 return JSON.stringify({trace:s.trace,bound:s.bound(),isolated:s.gates(),quiet:await s.quiet(),folder:a.folder,bit:s.read('webdav.enabled'),volume:s.read('readAloud.volume'),bad:s.bad,http:s.httpBlocked||0,diff:Object.keys(s.before).filter(n=>JSON.stringify(s.read(n))!==JSON.stringify(s.before[n]))});
 }catch(e){return JSON.stringify({error:e.message})}
})()
