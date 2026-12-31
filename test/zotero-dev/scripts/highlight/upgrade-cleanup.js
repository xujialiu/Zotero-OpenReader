(async () => {
  const { highlightCase: s } = Zotero.ZoteroTTSRun.state;
  const w = Zotero.getMainWindow(),
    r = s.reader(),
    delay = (ms) => Zotero.Promise.delay(ms);
  const o = {};
  if (r) {
    const i = Cu.waiveXrays(r._internalReader),
      v = i._primaryView;
    i.toggleReadAloudPopup(false);
    await delay(300);
    if (s.flow && v.flowMode !== s.flow) await v.setFlowMode(s.flow);
    await delay(300);
    o.flow = v.flowMode;
    o.active = i._readAloudManager.active;
    o.remaining = Array.from(v._spotlights.keys()).filter(
      (k) => /ReadAloud|ZoteroTTS/.test(k) && v._spotlights.get(k),
    );
    w.Zotero_Tabs.close(r.tabID);
    await s.wait(() => !s.reader());
    await delay(800);
  }
  if (s.item) {
    const { libraryID, key } = s.item;
    const doc = (await s.tables()).documents.find((x) => x.libraryID === libraryID && x.key === key);
    await s.item.eraseTx();
    await delay(1200);
    await s.dbUse(async (db) => {
      if (doc) await db.queryAsync('DELETE FROM document_positions WHERE documentId=?', [doc.documentId]);
      for (const t of ['positions', 'deletions', 'documents'])
        await db.queryAsync('DELETE FROM ' + t + ' WHERE libraryID=? AND key=?', [libraryID, key]);
    });
  }
  w.Zotero_Tabs.select(s.tab);
  w.minimize();
  await s.suspend();
  s.unbind?.();
  s.set('local.enabled', false);
  const names = Object.keys(s.before);
  const differs = (k) => JSON.stringify(s.read(k)) !== JSON.stringify(s.before[k]);
  // Snapshot order leaves voice memory last.
  for (const k of names) {
    if (!differs(k)) continue;
    const { user, value } = s.before[k];
    if (user) Zotero.Prefs.set(s.full(k), value, true);
    else Services.prefs.clearUserPref(s.full(k));
  }
  await delay(700);
  s.restoreHTTP();
  const debug = (await s.debugText()).split(s.marker).at(-1).split('\n');
  const errors = s.errors().filter((x) => !s.oldErrors.includes(x));
  const plugin = (x) => /zotero-tts\.js|\[zotero-tts\]/i.test(x);
  const sync = await s.diag('positionSync');
  Object.assign(o, {
    prefs: names.length,
    different: names.filter(differs),
    volume: s.read('readAloud.volume'),
    folder: sync.folder,
    folderUser: s.read('webdav.enabled').user,
    quiet: await s.quiet(),
    tombstones: sync.tombstones,
    rows: (await s.diag('position')).database.rows,
    tables: Object.values(await s.tables()).map((a) => a.length),
    readers: Zotero.Reader._readers.length,
    attachments: await s.attachments(),
    settings: s.settings(),
    selected: w.Zotero_Tabs.selectedID === s.tab,
    bounds: String(s.geometry()) === String(s.bounds),
    window: w.windowState,
    fetch: s.restored.length,
    http: true,
    blocked: s.httpBlocked || 0,
    bad: s.bad,
    requests: s.calls.length,
    errors: errors.length,
    pluginErrors: errors.filter(plugin).length,
    dead: [...errors, ...debug].filter((x) => /dead object/i.test(x)).length,
    alerts: debug.filter((x) => plugin(x) && /\berror\b|\bfailed\b/i.test(x)).length,
  });
  Zotero.Debug.setStore(s.debug);
  o.debug = Zotero.Debug.storing === s.debug;
  return JSON.stringify(o);
})();
