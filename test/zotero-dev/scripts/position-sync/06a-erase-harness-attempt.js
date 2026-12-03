// Remove the first PDF fixture after the tester's own post-close dead-wrapper
// error; position sync is paused across the erase and the case state is reset.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const f = S.pdf;
  const prefix = 'extensions.zotero.zotero-tts.';
  const prefs = Services.prefs;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const diag = () => JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
  const position = async () => JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  if (!f?.itemID || !S.pdfPositionBaseline) throw new Error('failed PDF attempt state is missing');
  let current = diag();
  const quiet = Date.now() + 15000;
  while (Date.now() < quiet && (current.transport?.running || current.shared?.transport?.running)) { await sleep(200); current = diag(); }
  prefs.setBoolPref(prefix + 'webdav.syncPositions', false);
  const offBy = Date.now() + 10000;
  while (Date.now() < offBy && diag().enabled !== false) await sleep(150);
  const item = Zotero.Items.get(f.itemID);
  if (item) await item.eraseTx();
  const afterErase = await position();
  const expectedRows = S.pdfPositionBaseline.database?.rows;
  if (expectedRows !== undefined && afterErase.database?.rows !== expectedRows) throw new Error('failed PDF attempt changed the native position row count');
  S.pdf = null;
  prefs.setBoolPref(prefix + 'webdav.syncPositions', true);
  const onBy = Date.now() + 15000;
  while (Date.now() < onBy) {
    current = diag();
    if (current.enabled === true && current.transport?.running === false && current.shared?.transport?.running === false) break;
    await sleep(250);
  }
  current = diag();
  if (current.enabled !== true || current.transport?.running || current.shared?.transport?.running) throw new Error('position sync did not resume after harness cleanup');
  return JSON.stringify({ step: 'erase-harness-attempt', attachmentErased: !Zotero.Items.get(f.itemID), nativeRowsRestored: afterErase.database?.rows === expectedRows, positionSyncReenabled: current.enabled, noRowForFailedFixture: !(afterErase.readers ?? []).some((row) => row.itemID === f.itemID) });
})();
