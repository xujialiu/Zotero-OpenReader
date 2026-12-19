// Shared pre-install baseline for the six-fix live verification.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  if (!run) throw new Error('shared runner is not loaded');
  const S = run.state;
  if (S.sixFix?.baseline) throw new Error('six-fix baseline already exists');
  const P = 'extensions.zotero.zotero-tts.';
  const names = [
    'webdav.enabled', 'webdav.syncPositions', 'webdav.autoUploadSettings', 'webdav.syncSettings',
    'readAloud.volume', 'readAloud.memory', 'readAloud.defaultVoice', 'readAloud.playerLayout',
    'readAloud.openExpanded', 'readAloud.remainingTime', 'readAloud.autoScrollMode',
    'readAloud.readingLine', 'readAloud.defaultAutoScroll', 'readAloud.skipPdfFootnoteMarkers',
    'readAloud.skipPdfFootnotes', 'readAloud.favoriteVoices', 'readAloud.favoritesOnly',
    'readAloud.replacements', 'documentReplacementsChanged', 'documentVoiceChanged', 'highlight.word',
    'readAloud.globalReplacementsEnabled', 'readAloud.documentReplacementsEnabled',
    'readAloud.speedPercent', 'readAloud.stripAngleBrackets',
    'system.enabled', 'local.enabled', 'local.engine', 'local.baseURL', 'local.voice', 'local.headers',
    'zotero-standard.enabled', 'zotero-premium.enabled',
  ];
  const nativeNames = ['reader.readAloudVoices', 'reader.readAloud.highlightGranularity', 'lastSelectedPrefPane'];
  const readOne = name => {
    const type = Services.prefs.getPrefType(name);
    const value = type === 32 ? Services.prefs.getStringPref(name, '')
      : type === 64 ? Services.prefs.getIntPref(name, 0)
      : type === 128 ? Services.prefs.getBoolPref(name, false) : null;
    return { type, value, userValue: Services.prefs.prefHasUserValue(name) };
  };
  const prefs = {};
  for (const name of names) prefs[name] = readOne(P + name);
  const nativePrefs = {};
  for (const name of nativeNames) nativePrefs['extensions.zotero.' + name] = readOne('extensions.zotero.' + name);
  const host = Zotero.getMainWindow();
  const readers = (Zotero.Reader?._readers ?? []).map(reader => ({
    itemID: reader.itemID,
    active: !!reader._internalReader?._readAloudManager?.active,
    paused: !!reader._internalReader?._readAloudManager?.paused,
    tabID: reader.tabID ?? null,
  }));
  const positions = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  const sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
  const baseline = {
    prefs,
    nativePrefs,
    debugStoring: !!Zotero.Debug.storing,
    readers,
    selectedTabID: host.Zotero_Tabs?.selectedID ?? null,
    window: {
      state: host.windowState,
      x: host.screenX, y: host.screenY,
      width: host.outerWidth, height: host.outerHeight,
    },
    positionRows: positions.database?.rows ?? null,
    webdavFolder: sync.folder ?? null,
  };
  S.sixFix = { baseline, items: [], tabs: [], restoreErrors: [] };
  if (readers.some(reader => reader.active)) throw new Error('a reading session was already active in the disposable instance');
  if (!Zotero.Debug.storing) Zotero.Debug.setStore(true);
  if (Services.prefs.getIntPref(P + 'readAloud.volume', 0) !== 0) {
    Zotero.Prefs.set('zotero-tts.readAloud.volume', 0);
  }
  if (host.windowState !== 2) host.minimize();
  const summary = {
    capturedPrefs: names.length,
    capturedNativePrefs: nativeNames.length,
    readers: readers.length,
    activeSessions: readers.filter(reader => reader.active).length,
    positionRows: baseline.positionRows,
    webdavFolderBeforeIsolation: baseline.webdavFolder,
    volumeBefore: prefs['readAloud.volume'].value,
    volumeMuted: Services.prefs.getIntPref(P + 'readAloud.volume', 0) === 0,
    systemEnabled: Services.prefs.getBoolPref(P + 'system.enabled', false),
    standardEnabled: Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true),
    premiumEnabled: Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true),
    localEnabledBefore: Services.prefs.getBoolPref(P + 'local.enabled', false),
    localBaseURLBefore: prefs['local.baseURL'].value ? 'configured' : 'empty',
    localHeadersBefore: prefs['local.headers'].value ? { set: true, length: prefs['local.headers'].value.length } : { set: false, length: 0 },
    memoryBefore: prefs['readAloud.memory'].value ? { set: true, length: prefs['readAloud.memory'].value.length } : { set: false, length: 0 },
    debugStoringBefore: baseline.debugStoring,
    debugStoringNow: !!Zotero.Debug.storing,
    windowStateBefore: baseline.window.state,
    windowStateNow: host.windowState,
  };
  if (!summary.systemEnabled || summary.standardEnabled || summary.premiumEnabled || !summary.volumeMuted) {
    throw new Error('prepared provider or mute settings did not match the READY record');
  }
  return JSON.stringify(summary);
})()
