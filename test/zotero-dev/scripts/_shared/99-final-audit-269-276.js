// Final secret-free audit for the focused #269–#276 acceptance run. Reads the
// named baseline only, verifies cleanup and errors, then restores Zotero's
// original debug-store state and leaves the host minimized.
(async () => {
  const runState = Zotero.ZoteroTTSRun.state;
  const state = runState.acceptance269276;
  const P = 'extensions.zotero.zotero-tts.';
  const out = { step: 'acceptance-final-audit-269-276', ok: false };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const baselinePref = (suffix) => state.prefs[P + suffix] ?? runState.pdf276LocalPrefs?.[suffix];
  const readPref = (name) => {
    const type = Services.prefs.getPrefType(name);
    const value = type === 32 ? Services.prefs.getStringPref(name)
      : type === 64 ? Services.prefs.getIntPref(name)
      : type === 128 ? Services.prefs.getBoolPref(name) : null;
    return { type, hasUserValue: Services.prefs.prefHasUserValue(name), value };
  };
  const signature = (entry) => {
    try { return typeof entry === 'string' ? entry : JSON.stringify(entry); }
    catch { return String(entry); }
  };
  try {
    const startup = JSON.parse(Zotero.ZoteroTTS.diagnostics.startup());
    const pos = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    const upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    const sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    const positions = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
    const expectedUrl = state.expectedUrl;
    const touched = [
      'webdav.url', 'webdav.username', 'webdav.password', 'webdav.enabled',
      'webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings',
      'readAloud.volume', 'readAloud.memory', 'readAloud.defaultVoice',
      'readAloud.replacements', 'documentReplacementsChanged', 'cacheAudio',
      'readAloud.prefetchCustom', 'readAloud.prefetchSentences', 'readAloud.prefetchRequests',
      'compatible.enabled', 'compatible.baseURL', 'compatible.apiKey', 'compatible.model',
      'compatible.voices', 'compatible.headers', 'fishspeech.baseURL',
      'system.enabled', 'local.enabled', 'zotero-standard.enabled', 'zotero-premium.enabled',
      'readAloud.playerLayout', 'readAloud.speedPercent',
      'readAloud.skipPdfFootnotes', 'readAloud.skipPdfFootnoteMarkers',
    ];
    const audit = touched.map((suffix) => {
      const saved = baselinePref(suffix);
      const now = readPref(P + suffix);
      const defaultFalseDrop = ['webdav.enabled', 'webdav.autoUploadSettings'].includes(suffix)
        && saved?.hasUserValue === true && saved.value === false
        && now.value === false && now.hasUserValue === false;
      return {
        suffix,
        valueMatches: !!saved && now.value === saved.value,
        userValueMatches: !!saved && now.hasUserValue === saved.hasUserValue,
        defaultFalseDrop,
      };
    });
    const externalSaved = state.prefs['extensions.zotero.reader.readAloudVoices'];
    const externalNow = readPref('extensions.zotero.reader.readAloudVoices');
    const debugNow = await Zotero.Debug.get();
    const initialLines = String(state.initialDebug ?? '').split(/\r?\n/).filter(Boolean);
    const remaining = new Map();
    for (const line of initialLines) remaining.set(line, (remaining.get(line) ?? 0) + 1);
    const freshLines = [];
    for (const line of String(debugNow ?? '').split(/\r?\n/).filter(Boolean)) {
      const count = remaining.get(line) ?? 0;
      if (count > 0) remaining.set(line, count - 1);
      else freshLines.push(line);
    }
    const freshPluginLines = freshLines.filter((line) => /\[zotero-tts\]|zotero-tts\.js/i.test(line));
    const freshPluginErrors = freshPluginLines.filter((line) => /error|failed|exception|timeout|can't access dead object/i.test(line));
    const errors = Zotero.getErrors?.() ?? [];
    const beforeErrors = new Map();
    for (const e of state.initialErrors ?? []) {
      const key = signature(e); beforeErrors.set(key, (beforeErrors.get(key) ?? 0) + 1);
    }
    const freshErrors = [];
    for (const e of errors) {
      const key = signature(e), count = beforeErrors.get(key) ?? 0;
      if (count > 0) beforeErrors.set(key, count - 1);
      else freshErrors.push(key);
    }
    const host = Zotero.getMainWindow();
    if (host.windowState !== 2) host.minimize();
    await sleep(250);
    const readerCount = (Zotero.Reader?._readers ?? []).length;
    const prefsWindowOpen = !!Services.wm.getMostRecentWindow('zotero:pref');
    const pending = !pos.transport?.running && !pos.shared?.transport?.running
      && !sync.transport?.running && !upload.autoUpload?.pending;
    const userFlagExceptions = audit.filter((entry) => !entry.userValueMatches && !entry.defaultFalseDrop).map((entry) => entry.suffix);
    const valueMismatches = audit.filter((entry) => !entry.valueMatches).map((entry) => entry.suffix);
    const defaultFalseDrops = audit.filter((entry) => entry.defaultFalseDrop).map((entry) => entry.suffix);
    out.pluginVersion = startup.version;
    out.startupSteps = startup.steps?.length ?? null;
    out.startupFailedCount = startup.failed?.length ?? null;
    out.testWebDAVDestinationMatches = Services.prefs.getStringPref(P + 'webdav.url', '') === expectedUrl;
    out.webdavSwitches = {
      folder: Services.prefs.getBoolPref(P + 'webdav.enabled', true),
      positions: Services.prefs.getBoolPref(P + 'webdav.syncPositions', true),
      settings: Services.prefs.getBoolPref(P + 'webdav.syncSettings', true),
      autoUpload: Services.prefs.getBoolPref(P + 'webdav.autoUploadSettings', true),
    };
    out.transportsQuiet = pending;
    out.volume = Services.prefs.getIntPref(P + 'readAloud.volume', -1);
    out.positionRows = positions.database?.rows ?? null;
    out.readerCount = readerCount;
    out.settingsWindowOpen = prefsWindowOpen;
    out.hostWindowState = host.windowState;
    out.preferenceValuesMatchBaseline = valueMismatches.length === 0;
    out.preferenceValueMismatches = valueMismatches;
    out.userValueDifferences = userFlagExceptions;
    out.geckoDefaultFalseDrops = defaultFalseDrops;
    out.readAloudVoicesRestored = !!externalSaved
      && externalNow.value === externalSaved.value && externalNow.hasUserValue === externalSaved.hasUserValue;
    out.freshErrorCount = freshErrors.length;
    out.freshPluginDebugLineCount = freshPluginLines.length;
    out.freshPluginErrorCount = freshPluginErrors.length;
    out.freshDeadObjectCount = freshLines.filter((line) => /can't access dead object/i.test(line)).length;
    out.deadObjectCountObservedBeforeCorrectedCleanup = Number(Zotero.ZoteroTTSRun.params.priorDeadObjectCount ?? 0);
    out.newDeadObjectCountAfterCorrectedCleanup = Math.max(0, out.freshDeadObjectCount - out.deadObjectCountObservedBeforeCorrectedCleanup);
    out.freshTestSyntaxErrorCount = freshErrors.filter((line) => /Document\.querySelectorAll.*not a valid selector/i.test(line)).length;
    out.ok = startup.version === '1.17.5-beta' && startup.failed?.length === 0
      && out.testWebDAVDestinationMatches && Object.values(out.webdavSwitches).every((value) => value === false)
      && pending && out.volume === 0 && out.positionRows === state.positionRows
      && readerCount === 0 && !prefsWindowOpen && out.hostWindowState === 2
      && out.preferenceValuesMatchBaseline && userFlagExceptions.length === 0
      && out.readAloudVoicesRestored && out.newDeadObjectCountAfterCorrectedCleanup === 0
      && freshPluginErrors.length === 0;
    out.initialErrorCount = state.initialErrors?.length ?? null;
    out.debugStoreWasOnForRun = Zotero.Debug.storing;
  } catch (error) {
    out.error = String(error?.message ?? error).replace(/https?:\/\/[^\s"']+/g, '<url>');
  } finally {
    try { Zotero.Debug.setStore(state.debugStoring); } catch {}
    out.debugStoreRestored = Zotero.Debug.storing === state.debugStoring;
    try { const host = Zotero.getMainWindow(); if (host.windowState !== 2) host.minimize(); } catch {}
  }
  out.ok = out.ok && out.debugStoreRestored === true;
  return JSON.stringify(out);
})()
