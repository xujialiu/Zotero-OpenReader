(async () => {
  const {state}=Zotero.ZoteroTTSRun, s=state.positionsCase, o={}, w=Zotero.getMainWindow();
  const {check,diag,full,read,before,pause}=s;
  try {
    check(s.erased && !(await diag('positionSync')).folder && await s.quiet(),'reload required');
    const restore=n=>{
      const a=before[n], b=read(n);
      if(JSON.stringify(a)===JSON.stringify(b)) return;
      if(!a.user) Services.prefs.clearUserPref(full(n));
      else Zotero.Prefs.set(full(n),a.value,true);
    };
    const last=['reader.readAloudVoices','readAloud.speedPercent','readAloud.volume','webdav.syncState','readAloud.memory'];
    for (const n of Object.keys(before)) if(!last.includes(n)) restore(n);
    // Gecko drops explicit false if it equals the default. Load only this off bit.
    const n='webdav.enabled';
    if (before[n].user && !before[n].value && !read(n).user) {
      check(!s.get('webdav.url') && !s.get('webdav.syncPositions') && !s.get(n) && await s.quiet(),'explicit off gate');
      const file=PathUtils.join(Zotero.ZoteroTTSRun.params.tmpDir,'positions-disabled-'+Date.now()+'.js');
      await IOUtils.writeUTF8(file,'user_pref("extensions.zotero.zotero-tts.webdav.enabled", false);\n',{mode:'create'});
      try {Services.prefs.readUserPrefsFromFile(Zotero.File.pathToFile(file));}
      finally {await IOUtils.remove(file);}
      o.bitRestored=!await IOUtils.exists(file) && read(n).user;
    }
    for (const n of last) restore(n);
    await pause(750);
    o.prefs=Object.keys(before).length;
    const pos=await diag('position'), a=await diag('positionSync');
    const db=await s.tables();
    o.exact=JSON.stringify(db)===JSON.stringify(s.base);o.counts=Object.values(db).map(x=>x.length);
    o.hooks=[pos.tabHooks,pos.captureHooks];o.tombstones=a.tombstones;o.shared=a.shared.documents.items;
    o.folder=a.folder;o.configured=a.configured;o.sync=a.enabled;o.idle=await s.quiet();o.volume=read('readAloud.volume');
    o.attachments=await s.attachments();o.readers=Zotero.Reader._readers.length;
    o.tab=s.tab===w.Zotero_Tabs.selectedID;o.window=w.windowState;o.geometry=JSON.stringify(s.bounds)===JSON.stringify(s.geometry());
    o.settings=s.settings();o.isolation=s.gates();o.blocked=s.bad;o.httpBlocked=s.httpBlocked||0;
    const delta=s.errors().filter(e=>!s.oldErrors.includes(e));
    const data=await s.debugText(); check(data.includes(s.marker),'debug marker');
    const log=data.split(s.marker).at(-1).split('\n');
    const plugin=log.filter(l=>l.includes('[zotero-tts]'));
    const fault=/can't access dead object|zotero-tts\.js|^\[JavaScript Error:.*\[zotero-tts\]/i;
    o.newErrors=delta.length;o.pluginErrors=delta.filter(e=>fault.test(e)).length;
    o.pluginLines=plugin.length;o.dead=log.filter(l=>/can't access dead object/i.test(l)).length;
    o.alerts=plugin.filter(l=>/error|failed|exception/i.test(l)).length;
    o.http=log.filter(l=>/HTTP (GET|POST|PUT|PROPFIND|MKCOL) https?:/i.test(l)).length;
    // The diagnostics in quiet() can create a machine ID after the initial restore.
    if(s.issue===670 && o.idle && !o.folder && !o.sync && !before['webdav.machineId'].user) {
      restore('webdav.machineId');
      await pause(1000);
    }
    o.different=Object.keys(before).filter(n=>JSON.stringify(read(n))!==JSON.stringify(before[n]));
    if(s.restoreHTTP) {s.restoreHTTP();s.restoreHTTP=null;}
    if(Zotero.Debug.storing!==s.debug) Zotero.Debug.setStore(s.debug);
    o.debug=Zotero.Debug.storing===s.debug;
    o.ok=!o.different.length && o.exact && !o.hooks.some(Boolean) && !o.tombstones && !o.shared && !o.folder &&
      !o.configured && !o.sync && o.idle && !o.attachments && !o.readers && o.tab && o.window===2 && o.geometry &&
      !o.settings && o.isolation && o.debug && !o.pluginErrors && !o.dead && !o.blocked && !o.httpBlocked && !o.http;
  } catch(e) {o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  return JSON.stringify(o);
})()
