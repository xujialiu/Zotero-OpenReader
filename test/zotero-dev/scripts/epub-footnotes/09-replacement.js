(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === state.fixtureItemID);
  const ir = reader._internalReader;
  const mgr = ir._readAloudManager;
  const doc = reader._iframeWindow.document;
  const out = {};
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnoteMarkers', true);
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnotes', false);
  await new Promise((r) => setTimeout(r, 300));
  doc.getElementById('ztts-player-toggle').click();
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    if (mgr.active) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await new Promise((r) => setTimeout(r, 1500));
  out.player = { active: !!mgr.active, paused: !!mgr.paused, segments: (mgr.segments || []).length };
  const iface = ir._readAloudRemoteInterface;
  const voice = ir._readAloudManager._voice;
  if (!voice?.id?.startsWith('system::')) throw new Error('Select a local System voice before running this check');
  const segment = (mgr.segments || [])[0];
  const result = await iface.getAudio(segment, voice, { held: false });
  out.getAudio = {
    original: String(segment.text ?? ''),
    speechText: result?.speechText ?? null,
    audioSize: result?.audio?.size ?? null,
    timestamps: Array.isArray(result?.timestamps) ? result.timestamps : null,
  };
  const prep = JSON.parse(Zotero.ZoteroTTS.diagnostics.segmentPreparation());
  out.preparation = prep.readers.find((r) => r.itemID === state.fixtureItemID)?.state ?? null;
  ir.toggleReadAloudPopup(false);
  const t1 = Date.now();
  while (Date.now() - t1 < 5000) {
    if (!mgr.active) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  out.closed = !mgr.active;
  return JSON.stringify(out, null, 1);
})()
