(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const s = state.or411, w = Zotero.getMainWindow(), r = Zotero.Reader._readers[0];
  const item = Zotero.Items.get(r.itemID);
  if (item.key!==params.key || item.getField('title')!=='OpenRouter #411 fixture-a') throw Error('Wrong fixture');
  try {
    r._internalReader.toggleReadAloudPopup(false);
    await s.wait(async () => !(await s.player())?.open);
    w.Zotero_Tabs.close(r.tabID);
    await s.wait(() => !Zotero.Reader._readers.length);
    await item.eraseTx();
    await Zotero.Promise.delay(500);
  } finally {
    w.minimize();
    for (const [n,[value,user]] of Object.entries(s.prefs)) {
      if (JSON.stringify(s.read(n)) === JSON.stringify([value,user])) continue;
      if (user) Zotero.Prefs.set(s.full(n),value,true);
      else Services.prefs.clearUserPref(s.full(n));
    }
  }
  await Zotero.Promise.delay(500);
  return JSON.stringify({readerCount:Zotero.Reader._readers.length,selected:w.Zotero_Tabs.selectedID,
    erased:!Zotero.Items.getByLibraryAndKey(Zotero.Libraries.userLibraryID,params.key),
    state:w.windowState,bounds:s.bounds(),mismatch:Object.keys(s.prefs).filter(n=>
      JSON.stringify(s.read(n))!==JSON.stringify(s.prefs[n]))});
})()
