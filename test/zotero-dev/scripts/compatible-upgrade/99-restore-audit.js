(async()=>{
  const s=Zotero.ZoteroTTSRun.state,p=Services.prefs,d=Zotero.ZoteroTTS.diagnostics;
  const wait=()=>Zotero.Promise.delay(200);
  Services.wm.getMostRecentWindow('zotero:pref')?.close();
  for(let i=0;i<30 && Services.wm.getMostRecentWindow('zotero:pref');i++) await wait();
  const names=Object.keys(s.raw);
  const same=n=>{
    const a=s.raw[n],b=s.readEntry(n);
    return a.user===b.user && (!a.user || a.value===b.value && a.type===b.type);
  };
  const untouched=s.untouched?.();
  for(const n of [...names.filter(n=>!['readAloud.memory','webdav.syncState'].includes(n)),'webdav.syncState','readAloud.memory']){
    if(same(n)) continue;
    const {user,value,type}=s.raw[n],key=s.fullKey(n);
    if(!user) p.clearUserPref(key);
    else if(type===p.PREF_BOOL) p.setBoolPref(key,value);
    else if(type===p.PREF_INT) p.setIntPref(key,value);
    else p.setStringPref(key,value);
  }
  const w=Zotero.getMainWindow();
  if(w.windowState!==2) w.minimize();
  await Zotero.Promise.delay(1300);
  const folder=JSON.parse(await d.positionSync()).folder,rows=JSON.parse(await d.position()).database.rows;
  const idle=await s.idle();
  Services.obs.removeObserver(s.http,'http-on-modify-request');
  s.toast.disconnect();
  const ring=s.ring.slice(), fresh=s.errors().filter(x=>{
    const i=ring.indexOf(x);
    if(i<0) return true;
    ring.splice(i,1);return false;
  });
  const log=String(await Zotero.Debug.get()).replace(s.log,'').split('\n');
  const plugin=/\[zotero-tts\]|zotero-tts\.js/i,dead=/dead object/i;
  if(!s.debug) Zotero.Debug.setStore(false);
  const result={checked:names.length,mismatch:names.filter(n=>!same(n)),untouched,folder,rows,idle,
    volume:s.readEntry('readAloud.volume').value,requests:s.requests,readers:Zotero.Reader._readers.length,
    closed:!Services.wm.getMostRecentWindow('zotero:pref'),geometryTab:JSON.stringify(s.before)===JSON.stringify(s.bounds()),
    minimized:w.windowState===2,debugRestored:!!Zotero.Debug.storing===s.debug,
    newErrors:fresh.length,pluginErrors:fresh.filter(x=>plugin.test(x)).length,
    undefinedErrors:fresh.filter(x=>/exception: undefined/i.test(x)).length,
    dead:[...log,...fresh].filter(x=>dead.test(x)).length,
    tagged:log.filter(x=>plugin.test(x)).length,taggedErrors:log.filter(x=>plugin.test(x)&&/error|fail/i.test(x)).length};
  if(!result.mismatch.length) Zotero.ZoteroTTSRun.api.reset();
  return JSON.stringify(result);
})()
