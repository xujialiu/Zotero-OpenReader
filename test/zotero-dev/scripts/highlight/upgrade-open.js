(async () => {
  const { state, params } = Zotero.ZoteroTTSRun,
    s = state.highlightCase,
    w = Zotero.getMainWindow();
  s.check(s.issue === 669 && s.safe() && !s.item && !Zotero.Reader._readers.length, 'unsafe');
  s.set('readAloud.speedPercent', 100);
  s.set('readAloud.defaultAutoScroll', true);
  s.set('readAloud.autoScrollMode', 'line');
  s.item = await Zotero.Attachments.importFromFile({
    file: params.input,
    libraryID: Zotero.Libraries.userLibraryID,
  });
  s.reader = () => Zotero.Reader._readers.find((r) => r.itemID === s.item.id);
  Zotero.Reader.open(s.item.id);
  await s.wait(() => s.reader()?._internalReader?._readAloudManager, 23000);
  const r = s.reader(),
    tab = r.tabID,
    i = Cu.waiveXrays(r._internalReader),
    v = i._primaryView;
  s.flow = v.flowMode;
  s.same = () =>
    s.reader() === r &&
    r.tabID === tab &&
    w.Zotero_Tabs.selectedID === tab &&
    Cu.waiveXrays(r._internalReader)._primaryView === v;
  return JSON.stringify({ same: s.same(), flow: s.flow, active: i._readAloudManager.active, safe: s.safe() });
})();
