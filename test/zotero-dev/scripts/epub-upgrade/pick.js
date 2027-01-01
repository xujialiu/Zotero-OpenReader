(async () => {
  const { state: s, params: p } = Zotero.ZoteroTTSRun,
    b = s.items[p.book],
    w = Zotero.getMainWindow();
  w.Zotero_Tabs.select(b.r.tabID);
  await s.wait(750);
  const e = await b.engine();
  return JSON.stringify({
    same: b.r._internalReader === b.i,
    active: b.m.active,
    paused: b.m.paused,
    saved: b.saved() === b.old,
    playing: e.session.playing,
    view: b.view() === b.anchor,
    selected: w.Zotero_Tabs.selectedID === b.r.tabID,
  });
})();
