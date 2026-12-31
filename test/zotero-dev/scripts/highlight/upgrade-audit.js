(async () => {
  const s = Zotero.ZoteroTTSRun.state.highlightCase,
    w = Zotero.getMainWindow();
  await s.wait(s.quiet);
  // Preference observers can stamp the undeclared sync state after the last voice write.
  const different = () =>
    Object.keys(s.before).filter((k) => JSON.stringify(s.read(k)) !== JSON.stringify(s.before[k]));
  const key = 'webdav.syncState';
  if (different().includes(key)) {
    const { user, value } = s.before[key];
    if (user) Zotero.Prefs.set(s.full(key), value, true);
    else Services.prefs.clearUserPref(s.full(key));
  }
  await s.pause(1300);
  const sync = await s.diag('positionSync');
  return JSON.stringify({
    different: different(),
    quiet: await s.quiet(),
    folder: sync.folder,
    volume: s.get('readAloud.volume'),
    tombstones: sync.tombstones,
    tables: Object.values(await s.tables()).map((x) => x.length),
    attachments: await s.attachments(),
    readers: Zotero.Reader._readers.length,
    settings: s.settings(),
    selected: s.tab === w.Zotero_Tabs.selectedID,
    bounds: String(s.geometry()) === String(s.bounds),
    window: w.windowState,
    debug: s.debug === Zotero.Debug.storing,
  });
})();
