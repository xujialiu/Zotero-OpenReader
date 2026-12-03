// Close the generated reader through Zotero's tab path before the in-place
// plugin reinstall, then wait for position transports to settle.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const f = S.fixture;
  const win = Zotero.getMainWindow();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  if (f?.tabID && win.Zotero_Tabs._tabs.some((tab) => tab.id === f.tabID)) win.Zotero_Tabs.close(f.tabID);
  const end = Date.now() + 10000;
  while (Date.now() < end && f?.tabID && Zotero.Reader._readers.some((reader) => reader.tabID === f.tabID)) await sleep(200);
  const settle = Date.now() + 15000;
  let positionSync;
  while (Date.now() < settle) {
    positionSync = JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
    if (positionSync.transport?.running === false && positionSync.shared?.transport?.running === false) break;
    await sleep(200);
  }
  positionSync ??= JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
  if (positionSync.transport?.running !== false || positionSync.shared?.transport?.running !== false) throw new Error('position transports did not settle before reinstall');
  if (win.minimize) win.minimize(); else win.windowState = win.STATE_MINIMIZED;
  return JSON.stringify({ step: '296-close-before-reinstall', tabClosed: !Zotero.Reader._readers.some((reader) => reader.tabID === f?.tabID), nativeOutcome: positionSync.transport.lastOutcome, sharedOutcome: positionSync.shared.transport.lastOutcome, hostMinimized: win.windowState === 2 });
})();
