// Reopen each successfully stored 4,000-unit field in the row editor, using
// a second disposable EPUB so the saved values from item 13 remain isolated.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const state = run.state;
  const params = run.params;
  const P = 'extensions.zotero.zotero-tts.';
  const out = { step: 'replacements-273-reopen-boundary', ok: false };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let item = null;
  try {
    const positionSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    if (positionSync.folder !== false) throw new Error('WebDAV folder is not off');
    const host = Zotero.getMainWindow();
    host.restore();
    item = await Zotero.Attachments.importFromFile({
      file: params.fixturePath,
      libraryID: Zotero.Libraries.userLibraryID,
      title: 'ZTTS 273 reopen boundary ' + Date.now(),
    });
    const itemID = typeof item === 'number' ? item : item.id;
    const itemKey = String((typeof item === 'number' ? Zotero.Items.get(item) : item)?.key ?? '');
    if (!/^[A-Z0-9]{8}$/.test(itemKey)) throw new Error('temporary EPUB key is invalid');
    const opened = await Zotero.Reader.open(itemID);
    let reader = null;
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
    };
    state.issue271273 = {
      itemID, itemKey, readerIndex: (Zotero.Reader._readers ?? []).indexOf(reader),
      globalPref, pulsePref, docPref, replacementsState,
    };
    out.fixtureReady = true;
    out.documentRowsInitiallyAbsent = !Services.prefs.prefHasUserValue(docPref);
    out.boundaryToSave = 4000;
    out.readerIndex = state.issue271273.readerIndex;
    out.popupOpen = !!reader._internalReader._state?.readAloudState?.popupOpen;
    out.active = !!reader._internalReader._readAloudManager.active;
    out.documentKeyLength = itemKey.length;
    out.readerOpenReturnType = typeof opened;
    out.ok = out.documentRowsInitiallyAbsent && out.popupOpen === false && out.active === false;
  } catch (error) {
    out.error = String(error?.message ?? error).replace(/https?:\/\/[^\s"']+/g, '<url>');
  }
  return JSON.stringify(out);
})()
