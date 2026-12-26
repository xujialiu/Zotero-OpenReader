(async () => {
  try {
    const s = Zotero.ZoteroTTSRun.state.models, w = Zotero.getMainWindow();
    const pane = () => Services.wm.getMostRecentWindow("zotero:pref");
    pane()?.close();
    for (let i=0;i<50 && pane();i++) await Zotero.Promise.delay(100);
    if (pane()) throw Error("Settings still open");
    const same = k => JSON.stringify(s.read(k))===JSON.stringify(s.before[k]);
    for (const [k,[v,user]] of Object.entries(s.before)) {
      if (same(k)) continue;
      if (user) Zotero.Prefs.set("zotero-tts."+k,v);
      else Services.prefs.clearUserPref("extensions.zotero.zotero-tts."+k);
    }
    if (w.windowState!==2) w.minimize();
    await Zotero.Promise.delay(500);
    const d = Zotero.ZoteroTTS.diagnostics;
    const log = (await Zotero.Debug.get()).slice(s.offset).split("\n").filter(x=>/\[zotero-tts\]|zotero-tts\.js|dead object/i.test(x));
    Zotero.Debug.setStore(s.debug);
    const sync = JSON.parse(await d.positionSync());
    return JSON.stringify({prefs:Object.keys(s.before).map(k=>[k,same(k)]),
      bounds:[w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.windowState,w.Zotero_Tabs.selectedID],
      settings:!!pane(), readers:Zotero.Reader._readers.length, rows:JSON.parse(await d.position()).database.rows,
      debug:Zotero.Debug.storing, folder:sync.folder,transport:sync.transport,
      errors:Zotero.getErrors().map(String).filter(x=>!s.errors.includes(x)).map(x=>x.slice(0,140)),
      hits:log.length,dead:log.filter(x=>/dead object/i.test(x)).length,
      lines:log.slice(-6).map(x=>x.slice(0,100))});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
