(async () => {
  const w = Zotero.getMainWindow(), d = Zotero.ZoteroTTS.diagnostics;
  const keys = ['sync.autoSync', 'reader.readAloudVoices', ...[
    'webdav.enabled','webdav.syncPositions','webdav.autoUploadSettings','webdav.syncSettings',
    'system.enabled','zotero-standard.enabled','zotero-premium.enabled',
    'readAloud.volume','readAloud.speedPercent','readAloud.defaultVoice','readAloud.memory'
  ].map(k => 'zotero-tts.' + k)];
  const read = k => [Zotero.Prefs.get(k), Services.prefs.prefHasUserValue('extensions.zotero.' + k)];
  const geometry = () => [w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.windowState];
  const settings = () => !!Services.wm.getMostRecentWindow('zotero:pref');
  const s = Zotero.ZoteroTTSRun.state.inline = {
    prefs: Object.fromEntries(keys.map(k => [k,read(k)])), read, geometry, settings,
    bounds: geometry(), tab: w.Zotero_Tabs.selectedID, debug: Zotero.Debug.storing,
    errors: Zotero.getErrors().map(String), rows: JSON.parse(await d.position()).database.rows
  };
  if (!s.debug) Zotero.Debug.setStore(true);
  w.minimize();
  const sync = JSON.parse(await d.positionSync());
  return JSON.stringify({bounds:s.bounds,tab:s.tab,debug:s.debug,errors:s.errors.map(e=>e.slice(0,120)),
    rows:s.rows,settings:settings(),readers:Zotero.Reader._readers.length,
    flags:keys.map(k=>k.endsWith('memory')||k.endsWith('Voices') ? !!read(k)[0] : read(k)[0]),
    folder:sync.folder,transport:sync.transport,shared:sync.shared.transport});
})()
