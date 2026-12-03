// The PDF target is open before its peer Position is staged; assert that the
// fixture has no local row and the current server file has no matching item.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const f = S.pdf;
  const p = Zotero.ZoteroTTSRun.params;
  const win = Zotero.getMainWindow();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const diag = () => JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
  const position = async () => JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  if (!f?.itemID || !S.positionNativeFileBefore) throw new Error('harvested PDF or native-file baseline missing');
  if (win.windowState === win.STATE_MINIMIZED || win.windowState === 2) win.restore();
  await sleep(400);
  win.focus();
  const item = Zotero.Items.get(f.itemID);
  if (!item || item.key !== f.key) throw new Error('PDF attachment key changed before open');
  const reader = await Zotero.Reader.open(item.id);
  const readyStarted = Date.now();
  let internal = null, manager = null;
  const readiness = [];
  while (Date.now() - readyStarted < 24000) {
    internal = reader?._internalReader ?? null;
    manager = internal?._readAloudManager ?? null;
    readiness.push(`${Date.now() - readyStarted} ms internal=${!!internal} manager=${!!manager}`);
    if (internal && manager) break;
    await sleep(700);
  }
  if (!internal || !manager) throw new Error('PDF reader did not initialize');
  f.tabID = reader.tabID;
  S.pdf = f;
  const settleBy = Date.now() + 20000;
  let sync = diag();
  while (Date.now() < settleBy) {
    sync = diag();
    if (sync.transport?.running === false && sync.shared?.transport?.running === false) break;
    await sleep(250);
  }
  const local = await position();
  let localRow = null;
  for (const row of local.readers ?? []) if (row.itemID === f.itemID) { localRow = row; break; }
  const base = String(S.loopbackFixture.url).replace(/\/+$/, '');
  const bytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const remote = await fetch(base + '/zotero-openreader-positions.json', { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  const remoteText = remote.status === 200 ? await remote.text() : null;
  if (remote.status !== 200) throw new Error(`native positions file GET returned ${remote.status}`);
  const remoteFile = JSON.parse(remoteText);
  const remoteHasPdf = (remoteFile.items ?? []).some((entry) => entry.lib === f.lib && entry.key === f.key);
  if (localRow?.stored || remoteHasPdf) throw new Error('PDF had a Position before its first resume');
  S.pdf.openBeforeResume = { nativeRows: local.database?.rows ?? null, localEntries: sync.localEntries, remoteText, remoteFile };
  return JSON.stringify({
    step: '27-open-and-settle',
    itemID: f.itemID,
    libraryID: f.lib,
    key: f.key,
    tabID: reader.tabID,
    readyMs: Date.now() - readyStarted,
    readiness,
    localPositionAbsent: !localRow?.stored,
    remotePositionAbsent: !remoteHasPdf,
    nativeRows: local.database?.rows ?? null,
    localEntries: sync.localEntries,
    openSync: { lastTrigger: sync.transport?.lastTrigger, lastOutcome: sync.transport?.lastOutcome, sharedOutcome: sync.shared?.transport?.lastOutcome },
    remoteItemCount: remoteFile.items?.length ?? 0,
  });
})();
