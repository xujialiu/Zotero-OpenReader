(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  if (state.or411) throw Error('Snapshot already taken');
  const w = Zotero.getMainWindow(), p = Services.prefs;
  const doc = 'documentVoices.user/' + params.key;
  const names = ['webdav.enabled', 'readAloud.volume', 'system.enabled', 'zotero-standard.enabled',
    'zotero-premium.enabled', 'openrouter.enabled', 'openrouter.apiKey', 'readAloud.defaultVoice',
    doc, 'documentVoiceChanged', 'reader.readAloudVoices', 'readAloud.memory'];
  const full = n => 'extensions.zotero.' + (n.startsWith('reader.') ? '' : 'zotero-tts.') + n;
  const read = n => [Zotero.Prefs.get(full(n), true), p.prefHasUserValue(full(n))];
  const prefs = Object.fromEntries(names.map(n => [n, read(n)]));
  const bounds = () => [w.screenX,w.screenY,w.outerWidth,w.outerHeight];
  const settings = () => Services.wm.getMostRecentWindow('zotero:pref');
  const diagnostics = async name => JSON.parse(await Zotero.ZoteroTTS.diagnostics[name]());
  const s = state.or411 = { prefs, full, read, doc, bounds, initial: bounds(), settings, diagnostics,
    tab:w.Zotero_Tabs.selectedID, debug:Zotero.Debug.storing, errors:Zotero.getErrors().map(String) };
  Zotero.Debug.setStore(true);
  if (w.windowState !== 2) w.minimize();
  const sync = await diagnostics('positionSync');
  s.rows = (await diagnostics('position')).database.rows;
  const readers = Zotero.Reader._readers.map(r => {
    const m = r._internalReader?._readAloudManager, item = Zotero.Items.get(r.itemID);
    return [item.key,item.getField('title'),r.tabID,m?.active,m?.paused,m?.selectedVoiceID];
  });
  return JSON.stringify({version:Zotero.version,readers,settings:!!settings(),tab:s.tab,bounds:s.initial,
    minimized:w.windowState,debug:s.debug,errors:s.errors.map(e=>e.slice(0,85)),rows:s.rows,
    prefs:names.map(n=>[n,n.includes('apiKey') ? !!prefs[n][0] : prefs[n][0],prefs[n][1]]),sync});
})()
