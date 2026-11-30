// Restore the test's global replacements and pulse, erase its temporary EPUB,
// and confirm the isolated instance is back to its baseline.
(async () => {
  const test = Zotero.ZoteroTTSRun.state.issue271273;
  const base = Zotero.ZoteroTTSRun.state.acceptance269276;
  const P = 'extensions.zotero.zotero-tts.';
  const out = { step: 'replacements-271-273-cleanup' };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const write = (name, snapshot) => {
    if (!snapshot.hasUserValue) {
      if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
    } else if (snapshot.type === 32) Services.prefs.setStringPref(name, snapshot.value);
    else if (snapshot.type === 64) Services.prefs.setIntPref(name, snapshot.value);
    else if (snapshot.type === 128) Services.prefs.setBoolPref(name, snapshot.value);
  };
  const byId = (id) => {
    const e = Services.wm.getEnumerator(null);
    while (e.hasMoreElements()) {
      const w = e.getNext();
      try { if (w.document?.documentElement?.id === id) return w; } catch {}
    }
    return null;
  };
  try {
    const row = byId('ztts-replacement-row-window');
    if (row) row.document.getElementById('ztts-replacement-row-dialog')?.cancelDialog();
    const main = byId('ztts-replacements-window');
    if (main) main.document.getElementById('ztts-replacements-dialog')?.cancelDialog();
    const reader = (Zotero.Reader._readers ?? []).find((candidate) => candidate.itemID === test.itemID);
    try { if (reader?._internalReader?._state?.readAloudState?.popupOpen) reader._internalReader.toggleReadAloudPopup(false); } catch {}
    try { const closed = reader?.close?.(); if (closed?.then) await closed; } catch {}
    const closeUntil = Date.now() + 5000;
    while (reader && (Zotero.Reader._readers ?? []).some((candidate) => candidate.itemID === test.itemID) && Date.now() < closeUntil) await sleep(100);

    write(test.globalPref, test.replacementsState.global);
    write(test.pulsePref, test.replacementsState.pulse);
    if (test.replacementsState.document.hasUserValue) write(test.docPref, test.replacementsState.document);
    else if (Services.prefs.prefHasUserValue(test.docPref)) Services.prefs.clearUserPref(test.docPref);
    const item = Zotero.Items.get(test.itemID);
    if (item) await item.eraseTx();
    const prefWin = Services.wm.getMostRecentWindow('zotero:pref');
    if (prefWin) prefWin.close();
    await sleep(200);
    const position = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
    const positionSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    const upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    const settingsSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    const originalGlobal = test.replacementsState.global;
    const globalNow = Services.prefs.getStringPref(test.globalPref, '');
    const pulseNow = Services.prefs.getStringPref(test.pulsePref, '');
    out.globalRestored = Services.prefs.prefHasUserValue(test.globalPref) === originalGlobal.hasUserValue
      && (!originalGlobal.hasUserValue || globalNow === originalGlobal.value);
    out.pulseRestored = Services.prefs.prefHasUserValue(test.pulsePref) === test.replacementsState.pulse.hasUserValue
      && (!test.replacementsState.pulse.hasUserValue || pulseNow === test.replacementsState.pulse.value);
    out.documentPrefRemoved = !Services.prefs.prefHasUserValue(test.docPref);
    out.fixtureErased = !Zotero.Items.get(test.itemID);
    out.positionRows = position.database?.rows ?? null;
    out.positionRowsMatchBaseline = position.database?.rows === base.positionRows;
    out.webdavFolderOff = positionSync.folder === false;
    out.transportsQuiet = !positionSync.transport?.running && !positionSync.shared?.transport?.running
      && !settingsSync.transport?.running && !upload.autoUpload?.pending;
    const host = Zotero.getMainWindow();
    if (host.windowState !== 2) host.minimize();
    await sleep(250);
    out.hostWindowState = Zotero.getMainWindow().windowState;
    out.ok = out.globalRestored && out.pulseRestored && out.documentPrefRemoved
      && out.fixtureErased && out.positionRowsMatchBaseline && out.webdavFolderOff
      && out.transportsQuiet && out.hostWindowState === 2;
  } catch (error) {
    out.error = String(error?.message ?? error).replace(/https?:\/\/[^\s"']+/g, '<url>');
  }
  return JSON.stringify(out);
})()
