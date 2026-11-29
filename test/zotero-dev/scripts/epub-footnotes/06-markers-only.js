(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === state.fixtureItemID);
  const ir = reader._internalReader;
  const doc = reader._iframeWindow.document;
  const out = {};
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnoteMarkers', true);
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnotes', false);
  await new Promise((r) => setTimeout(r, 300));
  doc.getElementById('ztts-player-toggle').click();
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    if (ir._readAloudManager?.active) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await new Promise((r) => setTimeout(r, 2000));
  const segs = ir._readAloudSegments?.segments || [];
  out.count = segs.length;
  out.segments = segs.map((s, index) => ({ index, text: String(s.text ?? '').slice(0, 160) }));
  const iface = ir._readAloudRemoteInterface;
  const voice = ir._readAloudManager._voice;
  if (!voice?.id?.startsWith('system::')) throw new Error('Select a local System voice before running this check');
  const results = [];
  for (let i = 0; i < Math.min(segs.length, 2); i++) {
    const result = await iface.getAudio(segs[i], voice, { held: false });
    results.push({ index: i, original: String(segs[i].text ?? ''), speechText: result?.speechText ?? null, audioSize: result?.audio?.size ?? null, timestamps: Array.isArray(result?.timestamps) ? result.timestamps.length : null });
  }
  out.getAudio = results;
  const prep = JSON.parse(Zotero.ZoteroTTS.diagnostics.segmentPreparation());
  out.prep = prep.readers.find((r) => r.itemID === state.fixtureItemID)?.state ?? null;
  ir.toggleReadAloudPopup(false);
  const t1 = Date.now();
  while (Date.now() - t1 < 5000) {
    if (!ir._readAloudManager?.active) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  out.closed = !ir._readAloudManager?.active;
  state.comboMarkersOn = { count: out.count, segments: out.segments, getAudio: out.getAudio };
  return JSON.stringify(out, null, 1);
})()
