// Recover from a tester-side repeated precondition check after the peer row
// was staged: restore the saved isolated file, erase that unpositioned PDF,
// and leave the original position-sync condition ready for a clean pass.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const f = S.pdf;
  const prefix = 'extensions.zotero.zotero-tts.';
  const prefs = Services.prefs;
  const win = Zotero.getMainWindow();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const diag = () => JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
  if (!f?.itemID || typeof S.positionNativeFileBefore !== 'string') throw new Error('saved PDF or native file baseline is missing');
  if (f.tabID && win.Zotero_Tabs._tabs.some((tab) => tab.id === f.tabID)) win.Zotero_Tabs.close(f.tabID);
  const quiet = Date.now() + 15000;
  while (Date.now() < quiet) {
    const d = diag();
    if (!d.transport?.running && !d.shared?.transport?.running) break;
    await sleep(200);
  }
  prefs.setBoolPref(prefix + 'webdav.syncPositions', false);
  const offBy = Date.now() + 10000;
  while (Date.now() < offBy && diag().enabled !== false) await sleep(150);

  const base = String(S.loopbackFixture.url).replace(/\/+$/, '');
  const authBytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of authBytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const nativeURL = base + '/zotero-openreader-positions.json';
  const put = await fetch(nativeURL, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: S.positionNativeFileBefore, cache: 'no-store', redirect: 'error' });
  if (put.status !== 201 && put.status !== 204) throw new Error(`saved native file restore returned ${put.status}`);
  const check = await fetch(nativeURL, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  const restoredText = check.status === 200 ? await check.text() : null;
  if (restoredText !== S.positionNativeFileBefore) throw new Error('saved native position file did not restore exactly');

  const item = Zotero.Items.get(f.itemID);
  if (item) await item.eraseTx();
  const after = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  const expectedRows = S.pdfPositionBaseline?.database?.rows;
  if (expectedRows !== undefined && after.database?.rows !== expectedRows) throw new Error('reset changed the local native position row count');
  S.pdf = null;
  prefs.setBoolPref(prefix + 'webdav.syncPositions', true);
  const onBy = Date.now() + 15000;
  let final = diag();
  while (Date.now() < onBy) {
    final = diag();
    if (final.enabled === true && !final.transport?.running && !final.shared?.transport?.running) break;
    await sleep(250);
  }
  if (final.enabled !== true || final.transport?.running || final.shared?.transport?.running) throw new Error('position sync did not reenable after reset');
  if (win.minimize) win.minimize(); else win.windowState = win.STATE_MINIMIZED;
  return JSON.stringify({ step: '27-reset-harness-order', savedFileRestoredByteIdentical: true, staleFixtureErased: !Zotero.Items.get(f.itemID), nativeRowsRestored: after.database?.rows === expectedRows, positionSyncReenabled: true, hostMinimized: win.windowState === 2 });
})();
