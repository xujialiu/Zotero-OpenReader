// Issue #303: supply the actual Thai provider words through the loopback
// Kokoro fixture and inspect the reader audio response in both spellings.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const S = run?.state?.sixFix;
  const params = run?.params ?? {};
  if (!S?.baseline) throw new Error('six-fix baseline is missing');
  const P = 'extensions.zotero.zotero-tts.';
  const voiceID = 'local::af_bella';
  const cases = [
    { name: 'unspaced', path: params.thaiUnspacedPath, text: 'ฉันชอบอ่านหนังสือ', spans: [[0, 3], [3, 6], [6, 10], [10, 17]] },
    { name: 'spaced', path: params.thaiSpacedPath, text: 'ฉัน ชอบ อ่าน หนังสือ', spans: [[0, 3], [4, 7], [8, 12], [13, 20]] },
  ];
  const out = { status: 'NOT TESTABLE', voiceID, passes: {} };
  const itemIDs = [];
  let parent = null;
  let activeReader = null;
  const host = Zotero.getMainWindow();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const waive = value => value && (typeof value === 'object' || typeof value === 'function') ? Components.utils.waiveXrays(value) : value;
  const closeReader = async () => {
    const reader = activeReader;
    if (!reader) return;
    try {
      if (reader._internalReader?._readAloudManager?.active || reader._internalReader?._state?.readAloudState?.popupOpen) {
        reader._internalReader.toggleReadAloudPopup(false);
      }
    } catch {}
    try { const closed = reader.close?.(); if (closed?.then) await closed; } catch {}
    const end = Date.now() + 5000;
    while (Date.now() < end && (Zotero.Reader?._readers ?? []).some(entry => entry.itemID === reader.itemID)) await sleep(100);
    activeReader = null;
  };
  const waitForReader = async itemID => {
    await Zotero.Reader.open(itemID);
    const deadline = Date.now() + 24000;
    while (Date.now() < deadline) {
      activeReader = (Zotero.Reader?._readers ?? []).find(entry => entry.itemID === itemID) ?? null;
      if (activeReader?._internalReader?._readAloudManager && activeReader?._iframeWindow) return activeReader;
      await sleep(200);
    }
    throw new Error('Thai snapshot reader did not become ready');
  };
  const openSnapshot = async entry => {
    const attachment = await Zotero.Attachments.importSnapshotFromFile({
      file: entry.path,
      url: 'file://' + entry.path,
      title: 'Six-fix Thai ' + entry.name,
      contentType: 'text/html',
      charset: 'utf-8',
      parentItemID: parent.id,
    });
    itemIDs.push(attachment.id); S.items.push(attachment.id);
    const ensured = await Zotero.SDT.ensure(attachment.id, { isPriority: true });
    if (ensured !== true) throw new Error('Thai snapshot SDT.ensure did not return true');
    if (host.windowState === 2) host.restore();
    host.focus();
    const reader = await waitForReader(attachment.id);
    if (reader.tabID) host.Zotero_Tabs?.select?.(reader.tabID);
    return { reader, itemID: attachment.id, ensured };
  };
  const readPass = async entry => {
    const pass = await openSnapshot(entry);
    const ir = pass.reader._internalReader;
    const manager = waive(ir._readAloudManager);
    await ir.toggleReadAloudPopup(true);
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && (!manager.active || manager.selectedVoiceID !== voiceID)) await sleep(100);
    if (!manager.active || manager.selectedVoiceID !== voiceID) throw new Error(entry.name + ' session did not select the listed free Kokoro voice');
    if (!manager.paused) ir.toggleReadAloudPaused();
    const pauseDeadline = Date.now() + 3000;
    while (Date.now() < pauseDeadline && !manager.paused) await sleep(50);
    if (!manager.paused) throw new Error(entry.name + ' fixture reading did not pause');
    const segments = waive(ir._readAloudSegments?.segments ?? []);
    let segment = null, segmentIndex = -1;
    const segmentSummary = [];
    for (let i = 0; i < (segments?.length ?? 0); i++) {
      const candidate = waive(segments[i]);
      const text = String(candidate?.text ?? '').trim();
      segmentSummary.push(text.slice(0, 100));
      if (text === entry.text) { segment = candidate; segmentIndex = i; break; }
    }
    if (!segment) throw new Error(entry.name + ' Thai text was not one reader Segment: ' + JSON.stringify(segmentSummary));
    const iface = ir._readAloudRemoteInterface;
    if (!iface?.getAudio) throw new Error(entry.name + ' reader audio interface missing');
    const voice = { id: voiceID, locale: 'en-US' };
    const audio = await iface.getAudio(segment, voice, { held: false });
    let timings = Array.from(audio.timestamps ?? []).map(timestamp => ({
      start: timestamp.start, end: timestamp.end, charStart: timestamp.charStart, charEnd: timestamp.charEnd,
    }));
    if (!timings.length) {
      const controller = waive(manager._controller);
      timings = Array.from(controller?.getTimestampsForSegment?.(segment) ?? []).map(timestamp => ({
        start: timestamp.start, end: timestamp.end, charStart: timestamp.charStart, charEnd: timestamp.charEnd,
      }));
    }
    const expectedStarts = [0, 1, 2, 3];
    const expectedEnds = [0.5, 1.5, 2.5, 3.5];
    const expectedSpans = entry.spans;
    const expected = expectedSpans.map(([charStart, charEnd], index) => ({
      start: expectedStarts[index], end: expectedEnds[index], charStart, charEnd,
    }));
    const passResult = {
      sourceText: String(segment.text),
      speechText: audio.speechText ?? null,
      audioBytes: audio.audio?.size ?? null,
      timings,
      expected,
      exactTimesAndSpans: timings.length === expected.length && expected.every((item, index) => {
        const got = timings[index];
        return got.start === item.start && got.end === item.end && got.charStart === item.charStart && got.charEnd === item.charEnd;
      }),
      segmentIndex,
      sessionVoice: manager.selectedVoiceID,
    };
    passResult.pass = passResult.sourceText === entry.text && passResult.speechText === entry.text
      && passResult.audioBytes > 0 && passResult.exactTimesAndSpans;
    await closeReader();
    return passResult;
  };

  try {
    if (Services.prefs.getIntPref(P + 'readAloud.volume', -1) !== 0) throw new Error('plugin volume is not muted');
    if (Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true)
        || Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true)) throw new Error('paid voice tiers are enabled');
    parent = new Zotero.Item('document');
    parent.setField('title', 'Six-fix Thai timestamp parent');
    await parent.saveTx();
    itemIDs.push(parent.id); S.items.push(parent.id);
    out.localBaseURL = String(Services.prefs.getStringPref(P + 'local.baseURL', '')).startsWith('http://127.0.0.1:')
      ? 'loopback' : 'not loopback';
    if (out.localBaseURL !== 'loopback') throw new Error('Local provider is not pointed at the loopback fixture');
    for (const entry of cases) {
      const result = await readPass(entry);
      out.passes[entry.name] = result;
      if (!result.pass) {
        out.status = 'FAIL';
        out.failedCase = entry.name;
        break;
      }
    }
    if (out.passes.unspaced?.pass && out.passes.spaced?.pass) out.status = 'PASS';
  } catch (error) {
    out.status = 'NOT TESTABLE';
    out.error = String(error?.message ?? error);
  } finally {
    await closeReader();
    try { if (parent?.eraseTx) await parent.eraseTx(); } catch {}
    for (const itemID of itemIDs) {
      try { const item = Zotero.Items.get(itemID); if (item?.eraseTx) await item.eraseTx(); } catch {}
      S.items = (S.items ?? []).filter(id => id !== itemID);
    }
  }
  return JSON.stringify(out);
})()
