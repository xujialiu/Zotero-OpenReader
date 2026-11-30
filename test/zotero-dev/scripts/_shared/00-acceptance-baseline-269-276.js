// Baseline for the focused 1.17.5-beta acceptance pass (#269–#276).
// Values stay in Zotero's in-memory run state; secret-bearing prefs are never
// returned to the bridge result or written to disk.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const state = run.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const names = [
    'webdav.url', 'webdav.username', 'webdav.password', 'webdav.enabled',
    'webdav.enabledMigrated', 'webdav.syncPositions', 'webdav.syncSettings',
    'webdav.autoUploadSettings', 'readAloud.volume', 'readAloud.memory',
    'readAloud.defaultVoice', 'readAloud.sameForAllDocuments', 'cacheAudio',
    'readAloud.prefetchCustom', 'readAloud.prefetchSentences',
    'readAloud.prefetchRequests', 'readAloud.replacements',
    'documentReplacementsChanged', 'system.enabled', 'local.enabled',
    'local.engine', 'local.baseURL', 'local.voice', 'local.headers',
    'compatible.enabled', 'compatible.baseURL', 'compatible.apiKey',
    'compatible.model', 'compatible.voices', 'compatible.headers',
    'fishspeech.baseURL', 'zotero-standard.enabled', 'zotero-premium.enabled',
    'readAloud.playerLayout', 'readAloud.speedPercent',
  ];
  const externalNames = ['extensions.zotero.reader.readAloudVoices'];
  const readPref = (name) => {
    const type = Services.prefs.getPrefType(name);
    const hasUserValue = Services.prefs.prefHasUserValue(name);
    let value = null;
    if (type === 32) value = Services.prefs.getStringPref(name);
    else if (type === 64) value = Services.prefs.getIntPref(name);
    else if (type === 128) value = Services.prefs.getBoolPref(name);
    return { type, hasUserValue, value };
  };
  const prefSnapshot = {};
  for (const key of names) prefSnapshot[prefix + key] = readPref(prefix + key);
  for (const name of externalNames) prefSnapshot[name] = readPref(name);

  const out = { step: 'acceptance-baseline-269-276', ok: false };
  try {
    const secretsPath = run.params.secretsFile;
    const expectedUrl = (await IOUtils.readUTF8(secretsPath)).trim();
    if (!/^https:\/\//i.test(expectedUrl)) throw new Error('test WebDAV file did not contain an HTTPS destination');
    state.acceptance269276 = {
      prefs: prefSnapshot,
      expectedUrl,
      debugStoring: Zotero.Debug.storing,
      host: null,
      selectedTab: null,
      positionRows: null,
      readers: null,
      initialErrors: null,
      initialDebug: null,
    };

    // Suspend every transport before the WebDAV destination is used.
    for (const key of ['webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings']) {
      Zotero.Prefs.set(prefix + key, false, true);
    }
    Zotero.Prefs.set(prefix + 'webdav.url', expectedUrl, true);
    Zotero.Prefs.set(prefix + 'webdav.enabled', false, true);
    Zotero.Prefs.set(prefix + 'readAloud.volume', 0, true);
    if (!state.acceptance269276.debugStoring) Zotero.Debug.setStore(true);

    const main = Zotero.getMainWindow?.() ?? Services.wm.getMostRecentWindow('navigator:browser');
    if (main) {
      state.acceptance269276.host = {
        x: main.screenX, y: main.screenY, width: main.outerWidth, height: main.outerHeight,
        windowState: main.windowState,
      };
      if (main.windowState !== 2) main.minimize();
    }
    state.acceptance269276.selectedTab = Zotero_Tabs?.selectedID ?? null;

    const readers = (Zotero.Reader?._readers ?? []).map((reader, index) => {
      const manager = reader._internalReader?._readAloudManager;
      const item = Zotero.Items.get(reader.itemID);
      const parent = item?.parentItem ?? item;
      return {
        index,
        itemID: reader.itemID,
        title: parent?.getField?.('title') ?? null,
        active: !!manager?.active,
        paused: !!manager?.paused,
      };
    });
    state.acceptance269276.readers = readers;
    const positions = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
    state.acceptance269276.positionRows = positions.database?.rows ?? null;

    await Zotero.Promise.delay(1200);
    const positionSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    const settingsUpload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    const settingsSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    const debug = await Zotero.Debug.get();
    const errors = Zotero.getErrors?.() ?? [];
    state.acceptance269276.initialDebug = debug;
    state.acceptance269276.initialErrors = errors;

    const safeVoice = (value) => {
      if (typeof value !== 'string') return null;
      const parts = value.split('::');
      return { provider: parts.length > 1 ? parts[0] : 'zotero', idPresent: !!parts.at(-1) };
    };
    const switches = {
      folder: Zotero.Prefs.get(prefix + 'webdav.enabled', true),
      positions: Zotero.Prefs.get(prefix + 'webdav.syncPositions', true),
      settings: Zotero.Prefs.get(prefix + 'webdav.syncSettings', true),
      autoUpload: Zotero.Prefs.get(prefix + 'webdav.autoUploadSettings', true),
    };
    const urlMatches = Zotero.Prefs.get(prefix + 'webdav.url', true) === expectedUrl;
    const transportsQuiet = !positionSync.transport?.running
      && !positionSync.shared?.transport?.running
      && !settingsSync.transport?.running
      && !settingsUpload.autoUpload?.pending;
    out.zoteroVersion = Services.appinfo.version;
    out.pluginVersionBeforeInstall = JSON.parse(Zotero.ZoteroTTS.diagnostics.startup()).version;
    out.testWebDAVDestinationMatches = urlMatches;
    out.switches = switches;
    out.transportsQuiet = transportsQuiet;
    out.positionRows = state.acceptance269276.positionRows;
    out.readerTabs = readers.map(({ index, title, active, paused }) => ({ index, title, active, paused }));
    out.openReaderCount = readers.length;
    out.activeReaderCount = readers.filter((r) => r.active).length;
    out.memoryVoice = safeVoice(Zotero.Prefs.get(prefix + 'readAloud.memory', true));
    out.volume = Zotero.Prefs.get(prefix + 'readAloud.volume', true);
    out.debugStoreEnabled = Zotero.Debug.storing;
    out.hostWindowState = main?.windowState ?? null;
    out.errorCountAtBaseline = errors.length;
    out.pluginErrorLinesAtBaseline = (debug.match(/\[zotero-tts\]/g) ?? []).length;
    out.deadObjectErrorsAtBaseline = (debug.match(/can't access dead object/gi) ?? []).length;
    out.ok = urlMatches && Object.values(switches).every((value) => value === false)
      && transportsQuiet && Zotero.Prefs.get(prefix + 'readAloud.volume', true) === 0;
  } catch (error) {
    out.error = String(error?.message ?? error).replace(/https?:\/\/[^\s"']+/g, '<url>');
  }
  return JSON.stringify(out);
})()
