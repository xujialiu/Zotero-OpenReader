(async () => {
  try {
    const s = Zotero.ZoteroTTSRun.state.models = {};
    const w = Zotero.getMainWindow(), d = Zotero.ZoteroTTS.diagnostics;
    s.bounds = [w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.windowState,w.Zotero_Tabs.selectedID];
    const keys = "webdav.enabled readAloud.volume mimo.enabled mimo.model openrouter.enabled openrouter.model fish.enabled fish.model readAloud.memory".split(" ");
    s.read = k => [Zotero.Prefs.get("zotero-tts."+k),Services.prefs.prefHasUserValue("extensions.zotero.zotero-tts."+k)];
    s.before = Object.fromEntries(keys.map(k=>[k,s.read(k)]));
    s.errors = Zotero.getErrors().map(String);
    s.debug = Zotero.Debug.storing;
    if (!s.debug) Zotero.Debug.setStore(true);
    s.offset = (await Zotero.Debug.get()).length;
    if (w.windowState !== 2) w.minimize();
    const providers = "system zotero-standard zotero-premium mimo compatible azure cloudflare openrouter speechify fish fishspeech local".split(" ");
    const sync = JSON.parse(await d.positionSync());
    return JSON.stringify({bounds:s.bounds, readers:Zotero.Reader._readers.length,
      settings:!!Services.wm.getMostRecentWindow("zotero:pref"), rows:JSON.parse(await d.position()).database.rows,
      volume:s.before["readAloud.volume"], webdav:s.before["webdav.enabled"], folder:sync.folder,
      pending:JSON.stringify(sync).match(/"[^"]*pending[^"]*":\w+/gi),
      enabled:providers.filter(k=>s.read(k+".enabled")[0]),
      configured:["mimo","openrouter","fish"].filter(k=>s.read(k+".apiKey")[0]),
      errors:s.errors.map(x=>x.slice(0,65)), debug:s.debug});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
