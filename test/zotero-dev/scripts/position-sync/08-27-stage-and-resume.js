// Stage the peer Position and press Shift+Space in the same runner call.
// No position() diagnostic is called between the PUT and the resume key;
// that diagnostic samples the reader and would create a local PDF row.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const f = S.pdf;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waive = (value) => { try { return Components.utils.waiveXrays(value) ?? value; } catch { return value; } };
  const d = Zotero.ZoteroTTS.diagnostics;
  const win = Zotero.getMainWindow();
  const reader = Zotero.Reader._readers.find((entry) => entry.itemID === f?.itemID) ?? null;
  if (!reader?._internalReader?._readAloudManager || !f?.openBeforeResume || !f.craftPos) throw new Error('open, unpositioned PDF precondition is missing');
  const defaultVoice = JSON.parse(Zotero.Prefs.get('zotero-tts.readAloud.defaultVoice') || 'null');
  const memory = JSON.parse(Zotero.Prefs.get('zotero-tts.readAloud.memory') || 'null');
  if (!String(defaultVoice?.id || '').startsWith('system::') || !String(memory?.voice?.id || '').startsWith('system::')) {
    throw new Error('local System voice is not selected before PDF Read Aloud');
  }
  const manager = reader._internalReader._readAloudManager;
  const selectedBefore = String(manager.selectedVoiceID ?? '');
  if (selectedBefore && !selectedBefore.startsWith('system::')) throw new Error('PDF manager has a non-local voice selected');
  if (win.windowState === win.STATE_MINIMIZED || win.windowState === 2) win.restore();
  await sleep(350);
  win.Zotero_Tabs.select(reader.tabID);
  win.focus();
  const view = waive(reader._internalReader._primaryView);
  let navigated = false;
  try { view.navigateToFirstPage(); navigated = true; } catch {}
  await sleep(400);
  const debugBefore = String(await Zotero.Debug.get()).split('\n').filter((line) => line.includes('position sync (resume)')).length;

  const base = String(S.loopbackFixture.url).replace(/\/+$/, '');
  const authBytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of authBytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const url = base + '/zotero-openreader-positions.json';
  const currentResponse = await fetch(url, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  if (currentResponse.status !== 200) throw new Error(`native positions file GET returned ${currentResponse.status}`);
  const currentText = await currentResponse.text();
  const file = JSON.parse(currentText);
  if (file.format !== 'zotero-tts-positions' || file.version !== 1 || !Array.isArray(file.items)) throw new Error('native position file format is unexpected');
  if (file.items.some((entry) => entry.lib === f.lib && entry.key === f.key)) throw new Error('PDF already has a remote Position');
  const ts = Date.now() + 60000;
  const staged = { lib: f.lib, key: f.key, pos: f.craftPos, ts };
  const items = file.items.concat([staged]).sort((a, b) => a.lib - b.lib || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const body = JSON.stringify({ format: file.format, version: file.version, items });
  const put = await fetch(url, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body, cache: 'no-store', redirect: 'error' });
  if (put.status !== 201 && put.status !== 204) throw new Error(`peer Position PUT returned ${put.status}`);
  f.remoteTs = ts;
  f.stagedText = body;
  f.remoteBaselineText = currentText;
  S.pdf = f;

  // No await or diagnostics that sample the reader between the staged PUT
  // and this trusted key event.
  const tip = Components.classes['@mozilla.org/text-input-processor;1'].createInstance(Components.interfaces.nsITextInputProcessor);
  tip.beginInputTransactionForTests(win);
  const key = (value, code, codePoint, shift) => new win.KeyboardEvent('', { key: value, code, keyCode: codePoint, shiftKey: !!shift });
  tip.keydown(key('Shift', 'ShiftLeft', win.KeyboardEvent.DOM_VK_SHIFT));
  const consumed = tip.keydown(key(' ', 'Space', win.KeyboardEvent.DOM_VK_SPACE, true));
  tip.keyup(key(' ', 'Space', win.KeyboardEvent.DOM_VK_SPACE, true));
  tip.keyup(key('Shift', 'ShiftLeft', win.KeyboardEvent.DOM_VK_SHIFT));

  let result;
  try {
    const started = Date.now();
    let firstText = null, firstPage = null, active = false;
    while (Date.now() - started < 25000) {
      const currentManager = reader?._internalReader?._readAloudManager ?? null;
      const m = currentManager ? waive(currentManager) : null;
      active = !!m?.active;
      const segment = m?.activeSegment ?? null;
      if (segment && typeof segment.text === 'string') {
        firstText = segment.text;
        const source = segment.sourcePosition ?? null;
        firstPage = typeof source?.pageIndex === 'number' ? source.pageIndex : null;
        if (firstPage !== null) break;
      }
      await sleep(200);
    }
    const sync = JSON.parse(d.positionSync());
    const debug = String(await Zotero.Debug.get()).split('\n').filter((line) => line.includes('position sync (resume)'));
    const resumeLines = debug.slice(debugBefore);
    const selected = String(waive(reader._internalReader._readAloudManager).selectedVoiceID ?? '');
    result = {
      step: '27-first-resume',
      target: 'page 4',
      navigateFirstPage: navigated,
      consumed,
      active,
      firstSegment: firstText,
      firstSegmentPageIndex: firstPage,
      resumeLines,
      nativeTransport: { lastTrigger: sync.transport?.lastTrigger, lastOutcome: sync.transport?.lastOutcome },
      selectedVoice: selected,
      volume: Zotero.Prefs.get('zotero-tts.readAloud.volume'),
      stagedPutStatus: put.status,
      remoteItemCountAfterStage: items.length,
    };
    if (!active || !resumeLines.some((line) => line.includes('position sync (resume)'))
      || sync.transport?.lastOutcome !== 'ok' || firstPage !== f.craftPos.pageIndex
      || !selected.startsWith('system::') || result.volume !== 0) {
      throw new Error('first PDF resume did not reach the staged peer Position under the local System voice');
    }
    return JSON.stringify(result);
  } finally {
    if (reader._internalReader._readAloudManager?.active) reader._internalReader.toggleReadAloudPopup(false);
    await sleep(600);
    if (win.minimize) win.minimize(); else win.windowState = win.STATE_MINIMIZED;
  }
})();
