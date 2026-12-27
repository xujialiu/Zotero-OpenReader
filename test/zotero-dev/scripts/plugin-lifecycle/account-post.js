(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,o={};
 try{
   s.bind();
   o.guard=s.bound();o.webdav=s.read('webdav.enabled');o.volume=s.read('readAloud.volume');
   o.idle=await s.quiet();o.off=!(await s.diag('positionSync')).folder;
   o.ok=o.guard&&s.gates()&&o.idle&&o.off&&o.volume.value===0&&!o.webdav.value;
 }catch(e){o.error=e.name}finally{s.drop?.()}
 return JSON.stringify(o);
})()
