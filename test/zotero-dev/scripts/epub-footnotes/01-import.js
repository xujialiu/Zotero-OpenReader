(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const fixturesDir = Zotero.ZoteroTTSRun.params.fixturesDir;
  const file = PathUtils.join(fixturesDir, 'epub-footnotes', 'epub-footnotes.epub');
  const imported = await Zotero.Attachments.importFromFile({
    file,
    libraryID: Zotero.Libraries.userLibraryID,
    title: 'ZTTS 267 EPUB footnotes',
  });
  const item = typeof imported === 'number' ? Zotero.Items.get(imported) : imported;
  state.fixtureItemID = item.id;
  state.fixtureKey = item.key;
  const opened = await Zotero.Reader.open(item.id);
  let reader = null;
  const deadline = Date.now() + 24000;
  while (!reader && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    reader = (Zotero.Reader._readers || []).find((r) => r.itemID === item.id);
    if (reader && !(reader._internalReader && reader._internalReader._readAloudManager)) reader = null;
  }
  const readiness = {
    found: !!reader,
    itemID: reader?.itemID ?? null,
    internal: !!reader?._internalReader,
    manager: !!reader?._internalReader?._readAloudManager,
    remoteInterface: !!reader?._getReadAloudRemoteInterface,
    window: !!reader?._window,
    type: reader?._internalReader?._type ?? null,
    waitedMs: reader ? 24000 - (deadline - Date.now()) : null,
  };
  return JSON.stringify({ itemID: item.id, key: item.key, title: item.getField('title'), openedType: typeof opened, readiness }, null, 1);
})()
