// Post-reinstall reopen of the same attachment, with the plugin startup gate
// already satisfied and the helper's readiness poll enforced.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const f = S.fixture;
  const win = Zotero.getMainWindow();
  if (!f?.itemID || !f?.key) throw new Error('replacement fixture is missing');
  if (win.windowState === win.STATE_MINIMIZED || win.windowState === 2) win.restore();
  await new Promise((resolve) => setTimeout(resolve, 400));
  win.focus();
  const item = Zotero.Items.get(f.itemID);
  if (!item || item.key !== f.key) throw new Error('replacement attachment key changed across reinstall');
  const reader = await Zotero.Reader.open(item.id);
  const started = Date.now();
  const readiness = [];
  let internal = null, manager = null;
  while (Date.now() - started < 24000) {
    internal = reader?._internalReader ?? null;
    manager = internal?._readAloudManager ?? null;
    readiness.push(`${Date.now() - started} ms internal=${!!internal} manager=${!!manager}`);
    if (internal && manager) break;
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  if (!internal || !manager) throw new Error('post-reinstall reader did not initialize');
  f.tabID = reader.tabID;
  f.currentEdition = 'B';
  S.fixture = f;
  const bytes = await IOUtils.read(await item.getFilePathAsync());
  return JSON.stringify({ step: '296-open-after-restart', sameItemID: item.id === f.itemID, sameKey: item.key === f.key, fileBytes: bytes.length, tabID: reader.tabID, readyMs: Date.now() - started, readiness, volume: Zotero.Prefs.get('zotero-tts.readAloud.volume') });
})();
