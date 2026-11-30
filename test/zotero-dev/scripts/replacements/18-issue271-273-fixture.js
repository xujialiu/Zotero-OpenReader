// Prepare the disposable document for the complementary-regex and field-limit
// dialogs. The fixture is opened but Read Aloud is never activated.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const state = run.state;
  const params = run.params;
  const P = 'extensions.zotero.zotero-tts.';
  const out = { step: 'replacements-271-273-fixture', ok: false };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let item = null;
  let reader = null;
  try {
    const webdav = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    const upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    const sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    out.webdavIsolated = webdav.folder === false
      && Zotero.Prefs.get(P + 'webdav.syncPositions', true) === false
      && Zotero.Prefs.get(P + 'webdav.syncSettings', true) === false
      && Zotero.Prefs.get(P + 'webdav.autoUploadSettings', true) === false
      && !upload.autoUpload?.pending && !sync.transport?.running;
    out.muted = Zotero.Prefs.get(P + 'readAloud.volume', true) === 0;
    out.openReaderCountBefore = (Zotero.Reader._readers ?? []).length;
    if (!out.webdavIsolated || !out.muted) throw new Error('WebDAV isolation or mute precondition changed');

    const host = Zotero.getMainWindow();
    host.restore();
    item = await Zotero.Attachments.importFromFile({
      file: params.fixturePath,
      libraryID: Zotero.Libraries.userLibraryID,
      title: 'ZTTS 271 273 replacement fields ' + Date.now(),
    });
    const itemID = typeof item === 'number' ? item : item.id;
    const itemKey = String((typeof item === 'number' ? Zotero.Items.get(item) : item)?.key ?? '');
    if (!/^[A-Z0-9]{8}$/.test(itemKey)) throw new Error('temporary EPUB key is invalid');
    const opened = await Zotero.Reader.open(itemID);
    const deadline = Date.now() + 24000;
    while (Date.now() < deadline) {
      const readers = Zotero.Reader._readers ?? [];
      for (let i = 0; i < readers.length; i++) if (readers[i].itemID === itemID) reader = readers[i];
      if (reader?._internalReader?._readAloudManager && reader._iframeWindow) break;
      await sleep(250);
    }
    if (!reader?._internalReader?._readAloudManager) throw new Error('fixture reader did not initialize');

    const globalPref = P + 'readAloud.replacements';
    const pulsePref = P + 'documentReplacementsChanged';
    const docPref = P + 'documentReplacements.user/' + itemKey;
    const readTyped = (name) => {
      const type = Services.prefs.getPrefType(name);
      const value = type === 32 ? Services.prefs.getStringPref(name)
        : type === 64 ? Services.prefs.getIntPref(name)
        : type === 128 ? Services.prefs.getBoolPref(name) : null;
      return { type, hasUserValue: Services.prefs.prefHasUserValue(name), value };
    };
    const replacementsState = {
      global: readTyped(globalPref),
      pulse: readTyped(pulsePref),
      document: readTyped(docPref),
      globalMemory: JSON.parse(Zotero.Prefs.get(globalPref, true) || '[]'),
    };
    state.issue271273 = { itemID, itemKey, readerIndex: (Zotero.Reader._readers ?? []).indexOf(reader), globalPref, pulsePref, docPref, replacementsState };

    // The test's global list and new document list are isolated; the exact
    // original global and pulse values stay in memory for cleanup.
    Services.prefs.setStringPref(globalPref, '[]');
    if (Services.prefs.prefHasUserValue(docPref)) throw new Error('new document key already had replacement rows');
    out.fixtureReady = true;
    out.itemKeyLength = itemKey.length;
    out.readerIndex = state.issue271273.readerIndex;
    out.readerManagerPresent = !!reader._internalReader._readAloudManager;
    out.popupOpen = !!reader._internalReader._state?.readAloudState?.popupOpen;
    out.active = !!reader._internalReader._readAloudManager.active;
    out.globalRowsReset = JSON.parse(Zotero.Prefs.get(globalPref, true) || '[]').length === 0;
    out.documentRowsInitiallyAbsent = !Services.prefs.prefHasUserValue(docPref);
    out.readerOpenReturnType = typeof opened;
    out.ok = out.fixtureReady && !out.popupOpen && !out.active && out.globalRowsReset && out.documentRowsInitiallyAbsent;
  } catch (error) {
    out.error = String(error?.message ?? error).replace(/https?:\/\/[^\s"']+/g, '<url>');
  }
  return JSON.stringify(out);
})()
