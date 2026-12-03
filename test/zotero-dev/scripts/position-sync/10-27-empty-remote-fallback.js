// Empty-file fallback control: close the earlier generated readers, import a
// fresh PDF, stage an empty native file, and press Shift+Space immediately.
// No diagnostics.position() call occurs between staging and the key; that
// diagnostic invokes the sampler and can create a local row itself.
(async () => {
  const p = Zotero.ZoteroTTSRun.params;
  const S = Zotero.ZoteroTTSRun.state;
  const win = Zotero.getMainWindow();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waive = (value) => { try { return Components.utils.waiveXrays(value) ?? value; } catch { return value; } };
  const d = Zotero.ZoteroTTS.diagnostics;
  const prefix = 'extensions.zotero.zotero-tts.';
  const defaultVoice = JSON.parse(Zotero.Prefs.get('zotero-tts.readAloud.defaultVoice') || 'null');
  const memory = JSON.parse(Zotero.Prefs.get('zotero-tts.readAloud.memory') || 'null');
  if (!String(defaultVoice?.id || '').startsWith('system::') || !String(memory?.voice?.id || '').startsWith('system::')) {
    throw new Error('local System voice is not selected before fallback PDF');
  }

  const closeTab = async (tabID) => {
    if (!tabID) return;
    let exists = false;
    for (let i = 0; i < win.Zotero_Tabs._tabs.length; i++) if (win.Zotero_Tabs._tabs[i]?.id === tabID) exists = true;
    if (!exists) return;
    win.Zotero_Tabs.close(tabID);
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      let found = false;
      const readers = Zotero.Reader._readers ?? [];
      for (let i = 0; i < readers.length; i++) if (readers[i]?.tabID === tabID) found = true;
      if (!found) break;
      await sleep(200);
    }
  };
  await closeTab(S.pdf?.tabID);
  await closeTab(S.fixture?.tabID);
  const settlePrevious = Date.now() + 15000;
  let sync = JSON.parse(d.positionSync());
  while (Date.now() < settlePrevious) {
    sync = JSON.parse(d.positionSync());
    if (!sync.transport?.running && !sync.shared?.transport?.running) break;
    await sleep(200);
  }

  // With the generated readers closed, compare the new import against the
  // exact local row count; diagnostics.position samples only currently open
  // readers, so this read cannot create a row for the not-yet-opened PDF.
  const rowsBefore = JSON.parse(await d.position()).database?.rows ?? null;
  const item = await Zotero.Attachments.importFromFile({ file: p.fixturePath, libraryID: Zotero.Libraries.userLibraryID, title: p.fallbackTitle });
  const f = { itemID: item.id, lib: item.libraryID, key: item.key, title: p.fallbackTitle };
  S.pdfFallback = f;
  const rowsAfterImport = JSON.parse(await d.position()).database?.rows ?? null;
  if (rowsBefore !== null && rowsAfterImport !== rowsBefore) throw new Error('fresh PDF import changed the local Position row count');

  if (win.windowState === win.STATE_MINIMIZED || win.windowState === 2) win.restore();
  await sleep(350);
  win.focus();
  const reader = await Zotero.Reader.open(item.id);
  const readyStarted = Date.now();
  let internal = null, manager = null;
  while (Date.now() - readyStarted < 24000) {
    internal = reader?._internalReader ?? null;
    manager = internal?._readAloudManager ?? null;
    if (internal && manager) break;
    await sleep(700);
  }
  if (!internal || !manager) throw new Error('fallback PDF reader did not initialize');
  f.tabID = reader.tabID;
  S.pdfFallback = f;
  const selectedBefore = String(manager.selectedVoiceID ?? '');
  if (selectedBefore && !selectedBefore.startsWith('system::')) throw new Error('fallback PDF manager has a non-local voice selected');
  const settleBy = Date.now() + 20000;
  sync = JSON.parse(d.positionSync());
  while (Date.now() < settleBy) {
    sync = JSON.parse(d.positionSync());
    if (!sync.transport?.running && !sync.shared?.transport?.running) break;
    await sleep(200);
  }
  if (sync.transport?.running || sync.shared?.transport?.running) throw new Error('fallback PDF opening sync did not settle');

  // Set viewport, tab, focus and log floor before replacing the remote file.
  const view = waive(internal._primaryView);
  let navigated = false;
  try { view.navigateToFirstPage(); navigated = true; } catch {}
  await sleep(400);
  win.Zotero_Tabs.select(reader.tabID);
  win.focus();
  const debugBefore = String(await Zotero.Debug.get()).split('\n').filter((line) => line.includes('position sync (resume)')).length;
  const base = String(S.loopbackFixture.url).replace(/\/+$/, '');
  const authBytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of authBytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const url = base + '/zotero-openreader-positions.json';
  const emptyText = JSON.stringify({ format: 'zotero-tts-positions', version: 1, items: [] });
  const put = await fetch(url, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: emptyText, cache: 'no-store', redirect: 'error' });
  if (put.status !== 201 && put.status !== 204) throw new Error(`empty native file PUT returned ${put.status}`);
  // The authenticated PUT has committed an empty file. The next operation is
  // the trusted resume key; do not add a diagnostic or read-back round trip.
  const tip = Components.classes['@mozilla.org/text-input-processor;1'].createInstance(Components.interfaces.nsITextInputProcessor);
  tip.beginInputTransactionForTests(win);
  const key = (value, code, codePoint, shift) => new win.KeyboardEvent('', { key: value, code, keyCode: codePoint, shiftKey: !!shift });
  tip.keydown(key('Shift', 'ShiftLeft', win.KeyboardEvent.DOM_VK_SHIFT));
  const consumed = tip.keydown(key(' ', 'Space', win.KeyboardEvent.DOM_VK_SPACE, true));
  tip.keyup(key(' ', 'Space', win.KeyboardEvent.DOM_VK_SPACE, true));
  tip.keyup(key('Shift', 'ShiftLeft', win.KeyboardEvent.DOM_VK_SHIFT));

  const started = Date.now();
  let active = false, firstText = null, firstPage = null;
  while (Date.now() - started < 22000) {
    const current = reader?._internalReader?._readAloudManager ?? null;
    const m = current ? waive(current) : null;
    active = !!m?.active;
    const segment = m?.activeSegment ?? null;
    if (segment && typeof segment.text === 'string') {
      firstText = segment.text;
      const source = segment.sourcePosition ?? null;
      firstPage = typeof source?.pageIndex === 'number' ? source.pageIndex : null;
      break;
    }
    await sleep(200);
  }
  const afterSync = JSON.parse(d.positionSync());
  const resumeLines = String(await Zotero.Debug.get()).split('\n').filter((line) => line.includes('position sync (resume)')).slice(debugBefore);
  const result = {
    step: '27-empty-remote-fallback',
    itemID: f.itemID,
    key: f.key,
    rowCountBeforeImport: rowsBefore,
    rowCountAfterImport: rowsAfterImport,
    emptyFilePutStatus: put.status,
    emptyFileBytes: emptyText.length,
    selectedVoiceBefore: selectedBefore,
    navigatedToFirstPage: navigated,
    consumed,
    active,
    firstSegment: firstText,
    firstSegmentPageIndex: firstPage,
    resumeLines,
    lastTrigger: afterSync.transport?.lastTrigger,
    lastOutcome: afterSync.transport?.lastOutcome,
    localVoice: String(waive(reader._internalReader._readAloudManager).selectedVoiceID ?? ''),
    volume: Zotero.Prefs.get('zotero-tts.readAloud.volume'),
  };
  if (reader._internalReader._readAloudManager?.active) reader._internalReader.toggleReadAloudPopup(false);
  await sleep(500);
  win.Zotero_Tabs.close(reader.tabID);
  await sleep(1000);
  if (win.minimize) win.minimize(); else win.windowState = win.STATE_MINIMIZED;
  if (!result.active || !result.firstSegment || !result.resumeLines.some((line) => line.includes('position sync (resume)'))
    || result.lastOutcome !== 'ok' || !result.localVoice.startsWith('system::') || result.volume !== 0) {
    throw new Error('empty remote fallback did not start reading under the local System voice');
  }
  return JSON.stringify(result);
})();
