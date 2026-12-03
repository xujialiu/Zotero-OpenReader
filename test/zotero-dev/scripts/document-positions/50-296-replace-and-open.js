// Close the A reader, replace bytes under the same attachment with generated
// edition B, and reopen only after the reader internals are ready.
(async () => {
  const p = Zotero.ZoteroTTSRun.params;
  const S = Zotero.ZoteroTTSRun.state;
  const f = S.fixture;
  const win = Zotero.getMainWindow();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const tabs = win?.Zotero_Tabs?._tabs ?? [];
  if (!f?.itemID || !f?.tabID) throw new Error('edition A attachment state is missing');
  if (tabs.some((tab) => tab.id === f.tabID)) {
    win.Zotero_Tabs.close(f.tabID);
    const closedBy = Date.now() + 10000;
    while (Date.now() < closedBy && Zotero.Reader._readers.some((reader) => reader.tabID === f.tabID)) await sleep(200);
  }
  const settleDeadline = Date.now() + 15000;
  while (Date.now() < settleDeadline) {
    const sync = JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
    if (sync.transport?.running === false && sync.shared?.transport?.running === false) break;
    await sleep(200);
  }
  const item = Zotero.Items.get(f.itemID);
  if (!item || item.key !== f.key) throw new Error('the same attachment key was not retained');
  const storedPath = await item.getFilePathAsync();
  const replacement = await IOUtils.read(p.fixtureBPath);
  await IOUtils.write(storedPath, replacement);
  const stat = await IOUtils.stat(storedPath);
  if (stat.size !== replacement.length) throw new Error('edition B bytes were not written in full');

  if (win.windowState === win.STATE_MINIMIZED || win.windowState === 2) win.restore();
  await sleep(400);
  win.focus();
  const reader = await Zotero.Reader.open(item.id);
  const started = Date.now();
  let internal = null;
  let manager = null;
  const readiness = [];
  while (Date.now() - started < 24000) {
    internal = reader?._internalReader ?? null;
    manager = internal?._readAloudManager ?? null;
    readiness.push(`${Date.now() - started} ms internal=${!!internal} manager=${!!manager}`);
    if (internal && manager) break;
    await sleep(700);
  }
  if (!internal || !manager) throw new Error('edition B reader did not initialize');
  f.tabID = reader.tabID;
  f.storedPath = storedPath;
  f.currentEdition = 'B';
  S.fixture = f;
  return JSON.stringify({
    step: '296-replace-and-open',
    sameItemID: item.id === f.itemID,
    sameKey: item.key === f.key,
    storedPathUnchanged: storedPath === S.fixturePathA,
    fileBytes: stat.size,
    readerReadyMs: Date.now() - started,
    readiness,
    tabID: reader.tabID,
    volume: Zotero.Prefs.get('zotero-tts.readAloud.volume'),
  });
})();
