(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const s = state.or411, w = Zotero.getMainWindow();
  try {
    const sync = await s.diagnostics('positionSync');
    const log = (await Zotero.Debug.get()).split('\n').filter(x=>/\[zotero-tts\]|zotero-tts\.js|dead object/i.test(x));
    const old = [...s.errors];
    const errors = Zotero.getErrors().map(String).filter(x=>{
      const i = old.indexOf(x);
      if (i<0) return true;
      old.splice(i,1);
      return false;
    });
    const safe = x => /apiKey|authorization|password|headers|dummy-public/i.test(x) ? '[redacted]' : x.slice(0,180);
    return JSON.stringify({folder:sync.folder,running:[sync.transport.running,sync.shared.transport.running],
      rows:(await s.diagnostics('position')).database.rows,volume:s.read('readAloud.volume'),
      prefs:Object.keys(s.prefs).map(n=>[n,JSON.stringify(s.read(n))===JSON.stringify(s.prefs[n])]),
      settings:!!s.settings(),readers:Zotero.Reader._readers.length,selected:w.Zotero_Tabs.selectedID,
      bounds:s.bounds(),window:w.windowState,errors:errors.map(safe),lines:log.length,
      dead:log.filter(x=>/dead object/i.test(x)).length,examples:[...new Set(log.map(safe))].slice(-5)});
  } finally { Zotero.Debug.setStore(s.debug); }
})()
