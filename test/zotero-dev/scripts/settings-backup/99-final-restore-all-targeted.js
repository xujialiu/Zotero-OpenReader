// Final restore for this focused disposable run: close/erase generated files,
// suspend all WebDAV paths, clear the loopback fixture, restore preference
// values and user-value bits, then leave Zotero minimized for main disposal.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const win = Zotero.getMainWindow();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const B = S.isolate?.baseline;
  if (!B || !S.settingsCasesBaseline || !S.voicePrefsBaseline) throw new Error('one or more baseline snapshots are missing');
  const restore = (name, rec) => {
    const key = prefix + name;
    if (!rec?.user) { if (p.prefHasUserValue(key)) p.clearUserPref(key); return; }
    if (rec.type === p.PREF_BOOL) p.setBoolPref(key, !!rec.value);
    else if (rec.type === p.PREF_INT) p.setIntPref(key, Number(rec.value));
    else if (rec.type === p.PREF_STRING) p.setStringPref(key, String(rec.value ?? ''));
    else if (p.prefHasUserValue(key)) p.clearUserPref(key);
  };
  const restoreBranch = (branch, snapshot) => {
    const current = p.getChildList(prefix + branch);
    const keep = new Set(Object.keys(snapshot ?? {}).map((suffix) => prefix + suffix));
    for (const key of current) if (!keep.has(key) && p.prefHasUserValue(key)) p.clearUserPref(key);
    for (const [suffix, rec] of Object.entries(snapshot ?? {})) restore(suffix, rec);
  };
  const testKeys = new Set([
    S.fixture?.key,
    S.pdf?.key,
    S.pdfFallback?.key,
    'NJGU4TBS', // erased first #295 harness fixture
    'XXY49VM3', // erased second #295 harness fixture
  ].filter(Boolean));
  const testItemIds = new Set([S.fixture?.itemID, S.pdf?.itemID, S.pdfFallback?.itemID, 3, 4].filter((id) => Number.isInteger(id)));

  // Close the generated reader tabs by Zotero's real path, ending any active
  // local-System session before prefs or files change.
  for (let i = 0; i < (Zotero.Reader._readers ?? []).length; i++) {
    const reader = Zotero.Reader._readers[i];
    if (!testItemIds.has(reader?.itemID)) continue;
    try { if (reader._internalReader?._readAloudManager?.active) reader._internalReader.toggleReadAloudPopup(false); } catch {}
    try { if (reader.tabID) win.Zotero_Tabs.close(reader.tabID); } catch {}
  }
  await sleep(1200);

  // Suspend first. No test data or temporary preference can reach another
  // destination during cleanup.
  for (const name of ['webdav.enabled', 'webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings']) p.setBoolPref(prefix + name, false);
  const transportDeadline = Date.now() + 20000;
  let positionSync, settingsSync, upload;
  while (Date.now() < transportDeadline) {
    positionSync = JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
    settingsSync = JSON.parse(Zotero.ZoteroTTS.diagnostics.settingsSync());
    upload = JSON.parse(Zotero.ZoteroTTS.diagnostics.settingsUpload());
    if (!positionSync.transport?.running && !positionSync.shared?.transport?.running && !settingsSync.transport?.running && !settingsSync.transport?.pendingChange && !upload.autoUpload?.pending) break;
    await sleep(250);
  }

  // Clear every run-owned remote file from the memory-only loopback fixture.
  const admin = new URL(S.loopbackFixture.url).origin;
  const release = await fetch(admin + '/__admin/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ all: true }), cache: 'no-store', redirect: 'error' });
  const released = await release.json();
  const clear = await fetch(admin + '/__admin/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store', redirect: 'error' });
  const clearResult = await clear.json();
  const statsResponse = await fetch(admin + '/__stats', { cache: 'no-store', redirect: 'error' });
  const serverStats = await statsResponse.json();
  if (serverStats.fileCount !== 0 || serverStats.pendingGets?.length) throw new Error('loopback WebDAV files or held requests remain after clear');

  // Erase only this run's generated items after all network transports are off.
  const erasedItems = [];
  for (const id of testItemIds) {
    const item = Zotero.Items.get(id);
    if (!item) continue;
    const key = item.key;
    await item.eraseTx();
    erasedItems.push({ id, key });
  }
  await sleep(500);

  // Restore dynamic branches to their pre-settings-test snapshot, then remove
  // records belonging to the generated attachments (the profile was fresh).
  restoreBranch('documentVoices.', S.settingsCasesBaseline.documentVoices);
  restoreBranch('documentReplacements.', S.settingsCasesBaseline.documentReplacements);
  for (const key of testKeys) {
    for (const branch of ['documentVoices.', 'documentReplacements.']) {
      const full = prefix + branch + 'user/' + key;
      if (p.prefHasUserValue(full)) p.clearUserPref(full);
    }
  }
  for (const pulse of ['documentVoiceChanged', 'documentReplacementsChanged']) {
    const full = prefix + pulse;
    if (p.prefHasUserValue(full)) p.clearUserPref(full);
  }

  // Restore non-WebDAV settings first, including volume and global speed.
  for (const [name, rec] of Object.entries(B)) {
    if (name === 'sync.autoSync' || name.startsWith('webdav.') || name === 'readAloud.memory') continue;
    restore(name, rec);
  }
  restore('readAloud.defaultVoice', S.voicePrefsBaseline.defaultVoice);

  // Put the original test destination and credentials back while all switches
  // are still off. The dedicated endpoint was observed 401; do not probe it.
  for (const [name, rec] of Object.entries(B)) if (name.startsWith('webdav.') && !['webdav.enabled', 'webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings'].includes(name)) restore(name, rec);
  for (const name of ['webdav.enabled', 'webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings']) restore(name, B[name]);

  // Restore voice memory as the final preference write, after closing readers.
  restore('readAloud.memory', S.voicePrefsBaseline.memory);

  const prefChecks = {};
  for (const [name, rec] of Object.entries(B)) {
    if (name === 'sync.autoSync') continue;
    const full = prefix + name;
    const user = p.prefHasUserValue(full);
    let value = null;
    try {
      const type = p.getPrefType(full);
      if (type === p.PREF_STRING) value = p.getStringPref(full);
      else if (type === p.PREF_INT) value = p.getIntPref(full);
      else if (type === p.PREF_BOOL) value = p.getBoolPref(full);
    } catch {}
    const same = rec.user ? user === true && JSON.stringify(value) === JSON.stringify(rec.value) : user === false;
    prefChecks[name] = { ok: same, user, expectedUser: rec.user, chars: /(?:password|username|url|machineId|syncState|apiKey|headers)$/.test(name) ? (typeof value === 'string' ? value.length : null) : undefined };
  }
  const defaultVoiceUser = p.prefHasUserValue(prefix + 'readAloud.defaultVoice');
  const defaultVoiceValue = defaultVoiceUser ? p.getStringPref(prefix + 'readAloud.defaultVoice') : null;
  const defaultVoiceCheck = defaultVoiceUser === !!S.voicePrefsBaseline.defaultVoice.user
    && (defaultVoiceUser ? defaultVoiceValue === S.voicePrefsBaseline.defaultVoice.value : true);
  const memoryUser = p.prefHasUserValue(prefix + 'readAloud.memory');
  const memoryValue = memoryUser ? p.getStringPref(prefix + 'readAloud.memory') : null;
  const memoryCheck = memoryUser === !!S.voicePrefsBaseline.memory.user
    && (memoryUser ? memoryValue === S.voicePrefsBaseline.memory.value : true);
  const voiceBranches = { voices: p.getChildList(prefix + 'documentVoices.').length, replacements: p.getChildList(prefix + 'documentReplacements.').length };
  const position = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  const posSync = JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
  const settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  const uploadFinal = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());

  // Restore selected tab and saved host bounds, then minimize as the role rule
  // requires. Do not open the dedicated WebDAV endpoint for a final probe.
  const hostBefore = S.hostBefore;
  if (hostBefore && win) {
    if (win.windowState === 2) win.restore();
    await sleep(300);
    if (Number.isFinite(hostBefore.screenX) && Number.isFinite(hostBefore.screenY)) win.moveTo(hostBefore.screenX, hostBefore.screenY);
    if (Number.isFinite(hostBefore.outerWidth) && Number.isFinite(hostBefore.outerHeight)) win.resizeTo(hostBefore.outerWidth, hostBefore.outerHeight);
    const targetTab = hostBefore.selectedTab;
    if (targetTab && win.Zotero_Tabs._tabs.some((tab) => tab.id === targetTab)) win.Zotero_Tabs.select(targetTab);
  }
  if (S.debugStoringBefore === false && Zotero.Debug.storing) Zotero.Debug.setStore(false);
  if (win.minimize) win.minimize(); else win.windowState = win.STATE_MINIMIZED;
  await sleep(700);
  const hostBoundsMatch = hostBefore ? Math.abs(win.screenX - hostBefore.screenX) <= 2 && Math.abs(win.screenY - hostBefore.screenY) <= 2
    && Math.abs(win.outerWidth - hostBefore.outerWidth) <= 2 && Math.abs(win.outerHeight - hostBefore.outerHeight) <= 2 : null;

  return JSON.stringify({
    step: 'final-restore-all-targeted',
    generatedItemsErased: erasedItems,
    loopbackReleased: released.released,
    loopbackClear: clearResult,
    loopbackFilesEmpty: serverStats.fileCount === 0 && serverStats.pendingGets.length === 0,
    localPositionRows: position.database?.rows ?? null,
    nativePositionEntries: posSync.localEntries,
    sharedDocumentItemsHeldLocally: posSync.shared?.documents?.items ?? null,
    documentVoiceBranchCount: voiceBranches.voices,
    documentReplacementsBranchCount: voiceBranches.replacements,
    webdavSettings: prefChecks,
    defaultVoiceRestored: defaultVoiceCheck,
    memoryRestored: memoryCheck,
    allWebdavSwitchesOff: posSync.folder === false && posSync.enabled === false && settings.enabled === false && uploadFinal.enabled === false,
    settingsTransportIdle: settings.transport?.running === false,
    positionTransportsIdle: posSync.transport?.running === false && posSync.shared?.transport?.running === false,
    uploadIdle: uploadFinal.autoUpload?.pending === false,
    hostMinimized: win.windowState === 2,
    hostBoundsMatch,
    hostBounds: { x: win.screenX, y: win.screenY, width: win.outerWidth, height: win.outerHeight },
    originalHostBounds: hostBefore ? { x: hostBefore.screenX, y: hostBefore.screenY, width: hostBefore.outerWidth, height: hostBefore.outerHeight } : null,
    debugStoring: !!Zotero.Debug.storing,
  });
})();
