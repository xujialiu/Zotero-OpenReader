// Restore the disposable six-fix run after a pass stops or completes.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const S = run?.state?.sixFix;
  if (!S?.baseline) throw new Error('six-fix baseline is missing');
  const baseline = S.baseline;
  const P = 'extensions.zotero.zotero-tts.';
  const cleanupErrors = [];
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const findWindow = id => {
    const windows = Services.wm.getEnumerator(null);
    while (windows.hasMoreElements()) {
      const win = windows.getNext();
      try { if (win.document.documentElement?.id === id) return win; } catch {}
    }
    return null;
  };
  // Dismiss only the plugin's own dialogs; no system picker was opened.
  for (const [id, dialogId] of [
    ['ztts-replacement-row-window', 'ztts-replacement-row-dialog'],
    ['ztts-replacements-window', 'ztts-replacements-dialog'],
  ]) {
    try {
      const win = findWindow(id);
      win?.document.getElementById(dialogId)?.cancelDialog();
    } catch { cleanupErrors.push('close-' + id); }
  }
  await sleep(100);

  // Close fixture readers before erasing their attachments.
  const fixtureIDs = [...new Set(S.items ?? [])];
  for (const itemID of fixtureIDs) {
    try {
      const reader = (Zotero.Reader?._readers ?? []).find(entry => entry.itemID === itemID);
      if (!reader) continue;
      if (reader._internalReader?._state?.readAloudState?.popupOpen) {
        reader._internalReader.toggleReadAloudPopup(false);
      }
      const closed = reader.close?.();
      if (closed?.then) await closed;
    } catch { cleanupErrors.push('close-reader-' + itemID); }
  }
  const closeDeadline = Date.now() + 8000;
  while (Date.now() < closeDeadline && (Zotero.Reader?._readers ?? []).some(reader => fixtureIDs.includes(reader.itemID))) await sleep(100);
  for (const itemID of fixtureIDs) {
    try {
      const item = Zotero.Items.get(itemID);
      if (item?.eraseTx) await item.eraseTx();
    } catch { cleanupErrors.push('erase-item-' + itemID); }
  }
  if (S.fixture?.key) {
    for (const suffix of ['documentReplacements.user/' + S.fixture.key, 'documentVoices.user/' + S.fixture.key]) {
      try {
        const name = P + suffix;
        if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
      } catch { cleanupErrors.push('clear-fixture-' + suffix.split('/')[0]); }
    }
  }

  const readOne = name => {
    const type = Services.prefs.getPrefType(name);
    const value = type === 32 ? Services.prefs.getStringPref(name, '')
      : type === 64 ? Services.prefs.getIntPref(name, 0)
      : type === 128 ? Services.prefs.getBoolPref(name, false) : null;
    return { type, value, userValue: Services.prefs.prefHasUserValue(name) };
  };
  const writeOne = (name, saved) => {
    if (!saved.userValue) {
      if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
    } else if (saved.type === 32) Services.prefs.setStringPref(name, saved.value);
    else if (saved.type === 64) Services.prefs.setIntPref(name, saved.value);
    else if (saved.type === 128) Services.prefs.setBoolPref(name, saved.value);
  };
  const restoreRows = [];
  // Restore every named setting except WebDAV and voice memory. Keep WebDAV
  // isolated until fixture data and all other temporary settings are gone.
  for (const [key, saved] of Object.entries(baseline.prefs)) {
    if (key === 'webdav.enabled' || key === 'readAloud.memory') continue;
    const full = P + key;
    try {
      const before = readOne(full);
      const matches = before.type === saved.type && before.value === saved.value && before.userValue === saved.userValue;
      if (!matches) writeOne(full, saved);
      const after = readOne(full);
      restoreRows.push({ key, valueMatches: after.type === saved.type && after.value === saved.value,
        userValueMatches: after.userValue === saved.userValue });
    } catch { cleanupErrors.push('restore-' + key); }
  }
  for (const [full, saved] of Object.entries(baseline.nativePrefs)) {
    try {
      const before = readOne(full);
      const matches = before.type === saved.type && before.value === saved.value && before.userValue === saved.userValue;
      if (!matches) writeOne(full, saved);
      const after = readOne(full);
      restoreRows.push({ key: full.replace('extensions.zotero.', ''),
        valueMatches: after.type === saved.type && after.value === saved.value,
        userValueMatches: after.userValue === saved.userValue });
    } catch { cleanupErrors.push('restore-native-readAloudVoices'); }
  }

  // Wait for any test-created transports to settle while WebDAV remains off.
  const pending = async () => {
    const position = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    const upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    const settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    return !!position.transport?.running || !!position.shared?.transport?.running
      || !!upload.autoUpload?.pending || !!settings.transport?.running;
  };
  const pendingDeadline = Date.now() + 12000;
  let stillPending = await pending();
  while (stillPending && Date.now() < pendingDeadline) { await sleep(250); stillPending = await pending(); }
  if (stillPending) cleanupErrors.push('pending-transports');

  // Restore the original WebDAV folder switch only after the disposable item
  // and every temporary setting have been restored.
  try {
    const saved = baseline.prefs['webdav.enabled'];
    writeOne(P + 'webdav.enabled', saved);
    const after = readOne(P + 'webdav.enabled');
    restoreRows.push({ key: 'webdav.enabled', valueMatches: after.type === saved.type && after.value === saved.value,
      userValueMatches: after.userValue === saved.userValue });
  } catch { cleanupErrors.push('restore-webdav.enabled'); }

  // Voice memory is the final preference written, after closing the fixture
  // and restoring its Provider, voice and favorite state.
  try {
    const saved = baseline.prefs['readAloud.memory'];
    writeOne(P + 'readAloud.memory', saved);
    const after = readOne(P + 'readAloud.memory');
    restoreRows.push({ key: 'readAloud.memory', valueMatches: after.type === saved.type && after.value === saved.value,
      userValueMatches: after.userValue === saved.userValue });
  } catch { cleanupErrors.push('restore-readAloud.memory'); }

  try { Zotero.Debug.setStore(baseline.debugStoring); } catch { cleanupErrors.push('restore-debug-store'); }
  const host = Zotero.getMainWindow();
  try {
    if (baseline.selectedTabID != null) host.Zotero_Tabs?.select?.(baseline.selectedTabID);
    if (host.windowState === 2) host.restore();
    if (baseline.window.state === 1) host.maximize();
    else {
      if (host.windowState === 1) host.restore();
      host.moveTo(baseline.window.x, baseline.window.y);
      host.resizeTo(baseline.window.width, baseline.window.height);
    }
    host.minimize();
  } catch { cleanupErrors.push('restore-window'); }
  await sleep(250);

  const position = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  const positionSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
  const upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
  const settingsSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  const remainingReaders = (Zotero.Reader?._readers ?? []).filter(reader => fixtureIDs.includes(reader.itemID)).length;
  const fixturesGone = fixtureIDs.every(itemID => !Zotero.Items.get(itemID));
  const positionsMatch = position.database?.rows === baseline.positionRows;
  const webdavMatches = positionSync.folder === baseline.webdavFolder;
  const transportsQuiet = !positionSync.transport?.running && !positionSync.shared?.transport?.running
    && !upload.autoUpload?.pending && !settingsSync.transport?.running;
  S.cleanup = {
    fixtureIDs,
    fixturesGone,
    remainingReaders,
    positions: position.database?.rows ?? null,
    positionsMatch,
    webdavFolder: positionSync.folder,
    webdavMatches,
    transportsQuiet,
    prefs: restoreRows,
    cleanupErrors,
    debugStoring: !!Zotero.Debug.storing,
    windowState: host.windowState,
  };
  return JSON.stringify({
    fixturesGone,
    remainingReaders,
    positions: position.database?.rows ?? null,
    positionsMatch,
    webdavFolder: positionSync.folder,
    webdavMatches,
    transportsQuiet,
    restoredPrefs: restoreRows.length,
    prefsAllMatch: restoreRows.every(entry => entry.valueMatches && entry.userValueMatches),
    cleanupErrors,
    debugStoring: !!Zotero.Debug.storing,
    windowState: host.windowState,
  });
})()
