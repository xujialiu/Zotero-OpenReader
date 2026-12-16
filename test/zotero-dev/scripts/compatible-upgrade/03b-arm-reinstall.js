(async()=>{
  const s=Zotero.ZoteroTTSRun.state;
  const el=Zotero.getMainWindow().document.getElementById('ztts-compatible-notice');
  for(let i=0;i<55&&el.style.opacity!=='0';i++) await Zotero.Promise.delay(200);
  if(el.style.opacity!=='0') throw Error('notice still visible');
  s.visible=0;
  return JSON.stringify({dismissed:true,stable:s.saved===s.snapshot()});
})()
