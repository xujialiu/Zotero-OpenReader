// #285 baseline. Stores exact named values only in the disposable Zotero process.
(async () => {
  const P = 'extensions.zotero.zotero-tts.';
  const names = [
    P + 'webdav.enabled', P + 'webdav.syncPositions', P + 'webdav.autoUploadSettings', P + 'webdav.syncSettings',
    P + 'readAloud.defaultAutoScroll', P + 'readAloud.volume', P + 'readAloud.memory', P + 'system.enabled',
    P + 'zotero-standard.enabled', P + 'zotero-premium.enabled',
    'extensions.zotero.reader.readAloudVoices', 'extensions.zotero.sync.autoSync',
  ];
  const prefs = Services.prefs;
  const snap = {};
  const read = name => {
    const type = prefs.getPrefType(name);
    const user = prefs.prefHasUserValue(name);
    let value = null;
    if (type === 128) value = prefs.getBoolPref(name);
    else if (type === 64) value = prefs.getIntPref(name);
    else if (type === 32) value = prefs.getStringPref(name);
    return { type, user, value };
  };
  for (const name of names) snap[name] = read(name);

  const dv = prefs.getBranch(P + 'documentVoices.');
  const documentVoices = {};
  for (const key of dv.getChildList('')) documentVoices[key] = dv.getStringPref(key);
  const host = Zotero.getMainWindow();
  const readers = [];
  const openReaders = Zotero.Reader._readers ?? [];
  for (let i = 0; i < openReaders.length; i++) {
    const r = openReaders[i];
    const item = Zotero.Items.get(r.itemID);
    const manager = r._internalReader?._readAloudManager;
    readers.push({ itemID: r.itemID, title: (item?.parentItem ?? item)?.getField('title') ?? null,
      tabID: r.tabID, active: !!manager?.active, paused: !!manager?.paused });
  }
  const windowBefore = { state: host?.windowState ?? null,
    bounds: host ? { x: host.screenX, y: host.screenY, width: host.outerWidth, height: host.outerHeight } : null,
    selectedID: host?.Zotero_Tabs?.selectedID ?? null };
  const errors = Array.from(Zotero.getErrors?.() ?? []).map(e => {
    try { return typeof e === 'string' ? e : JSON.stringify(e); } catch { return String(e); }
  });
  const debugWasStoring = Zotero.Debug.storing;
  const debugBefore = await Zotero.Debug.get();
  const diag = Zotero.ZoteroTTS.diagnostics;
  const position = JSON.parse(await diag.position());
  const positionSyncBefore = JSON.parse(await diag.positionSync());
  const system = JSON.parse(await diag.systemProvider());
  let memory = {};
  try { memory = JSON.parse(snap[P + 'readAloud.memory'].value || '{}'); } catch {}
  const memoryID = memory?.voice?.id ?? null;
  let memoryVoice = null;
  for (const voice of system.voices ?? []) {
    if (memoryID === 'system::' + voice.id) { memoryVoice = { name: voice.name ?? null, lang: voice.lang ?? null }; break; }
  }

  const run = Zotero.ZoteroTTSRun || (Zotero.ZoteroTTSRun = { params: {}, state: {} });
  run.state = run.state || {};
  run.state.issue285 = { prefs: snap, documentVoices, readers, windowBefore, errors, debugBefore,
    debugWasStoring, positionRows: position.database?.rows ?? null, positionSyncBefore,
    memoryID, systemVoiceList: system.voices ?? [] };

  // Keep the test profile isolated and silent. The READY state is expected to already satisfy these.
  const changed = [];
  for (const name of names) {
    if ([P + 'webdav.enabled', P + 'webdav.syncPositions', P + 'webdav.autoUploadSettings', P + 'webdav.syncSettings',
      P + 'zotero-standard.enabled', P + 'zotero-premium.enabled', 'extensions.zotero.sync.autoSync'].includes(name) &&
      snap[name].type === 128 && snap[name].value) {
      prefs.setBoolPref(name, false); changed.push(name);
    }
  }
  if (snap[P + 'readAloud.volume'].type === 64 && snap[P + 'readAloud.volume'].value !== 0) {
    prefs.setIntPref(P + 'readAloud.volume', 0); changed.push(P + 'readAloud.volume');
  }
  if (snap[P + 'system.enabled'].type === 128 && !snap[P + 'system.enabled'].value) {
    prefs.setBoolPref(P + 'system.enabled', true); changed.push(P + 'system.enabled');
  }
  const positionSyncAfter = JSON.parse(await diag.positionSync());
  Zotero.Debug.setStore(true);
  host?.minimize();

  const relevantErrors = errors.filter(s => /\[zotero-tts\]|zotero-tts\.js|dead object|uncaught exception: undefined/i.test(s));
  return JSON.stringify({
    baseline: { zoteroVersion: Zotero.version, readers, selectedID: windowBefore.selectedID,
      settingsWindowOpen: (() => { let found = false; const e = Services.wm.getEnumerator(null); while (e.hasMoreElements()) {
        const w = e.getNext(); if (/preferences|settings/i.test(w.document?.documentElement?.getAttribute('windowtype') ?? '')) found = true;
      } return found; })(),
      positionRows: position.database?.rows ?? null, errorRingEntries: errors.length,
      relevantErrors: relevantErrors.map(s => ({ plugin: /\[zotero-tts\]|zotero-tts\.js/i.test(s), deadObject: /dead object/i.test(s), setupUndefined: /uncaught exception: undefined/i.test(s) })) },
    isolation: { changed, folderBefore: positionSyncBefore.folder ?? null, folderAfter: positionSyncAfter.folder ?? null,
      pendingBefore: positionSyncBefore.pending ?? positionSyncBefore.pendingRequests ?? null,
      pendingAfter: positionSyncAfter.pending ?? positionSyncAfter.pendingRequests ?? null,
      autoSync: prefs.getBoolPref('extensions.zotero.sync.autoSync'),
      webdav: { enabled: prefs.getBoolPref(P + 'webdav.enabled'), syncPositions: prefs.getBoolPref(P + 'webdav.syncPositions'),
        autoUploadSettings: prefs.getBoolPref(P + 'webdav.autoUploadSettings'), syncSettings: prefs.getBoolPref(P + 'webdav.syncSettings') } },
    audio: { volume: prefs.getIntPref(P + 'readAloud.volume'), systemEnabled: prefs.getBoolPref(P + 'system.enabled'),
      selectedVoice: memoryVoice, selectedVoiceProviderQualified: typeof memoryID === 'string' && memoryID.includes('::'),
      memoryIsListedSystemVoice: !!memoryVoice, standardEnabled: prefs.getBoolPref(P + 'zotero-standard.enabled'),
      premiumEnabled: prefs.getBoolPref(P + 'zotero-premium.enabled') },
    windowBefore, minimizedAfter: host?.windowState === 2,
  });
})()
