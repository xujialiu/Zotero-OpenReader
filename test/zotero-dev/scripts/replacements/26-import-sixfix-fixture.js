// Import and open the disposable Replacements EPUB for #287/#288.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.sixFix;
  if (!S?.baseline) throw new Error('six-fix baseline is missing');
  const P = 'extensions.zotero.zotero-tts.';
  const root = Zotero.ZoteroTTSRun.params.fixturesDir;
  const host = Zotero.getMainWindow();
  if (host.windowState === 2) host.restore();
  host.focus();
  const item = await Zotero.Attachments.importFromFile({
    file: root + '/replacements/replacements.epub',
    libraryID: Zotero.Libraries.userLibraryID,
    title: 'Six-fix Replacements fixture',
  });
  const itemID = typeof item === 'number' ? item : item.id;
  const key = Zotero.Items.get(itemID)?.key;
  S.items.push(itemID);
  await Zotero.Reader.open(itemID);
  const deadline = Date.now() + 24000;
  let reader = null;
  while (Date.now() < deadline) {
    reader = (Zotero.Reader._readers ?? []).find(entry => entry.itemID === itemID) ?? null;
    if (reader?._internalReader?._readAloudManager && reader?._iframeWindow) break;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  if (!reader?._internalReader?._readAloudManager) throw new Error('Replacements fixture reader did not become ready');
  if (reader._internalReader._readAloudManager.active) throw new Error('fixture unexpectedly started a reading session');
  const index = (Zotero.Reader._readers ?? []).indexOf(reader);
  S.fixture = { itemID, key, readerIndex: index, tabID: reader.tabID ?? null, title: 'Six-fix Replacements fixture' };
  host.Zotero_Tabs?.select?.(reader.tabID);
  const globalPref = P + 'readAloud.replacements';
  const before = JSON.parse(Services.prefs.getStringPref(globalPref, '[]'));
  Services.prefs.setStringPref(globalPref, '[]');
  const docPref = P + 'documentReplacements.user/' + key;
  if (Services.prefs.prefHasUserValue(docPref)) Services.prefs.clearUserPref(docPref);
  return JSON.stringify({
    itemID,
    key,
    readerIndex: index,
    readerReady: true,
    managerActive: false,
    globalRowsBeforeTest: before.length,
    globalRowsClearedForTest: true,
    documentRowsInitiallyEmpty: !Services.prefs.prefHasUserValue(docPref),
    windowState: host.windowState,
  });
})()
