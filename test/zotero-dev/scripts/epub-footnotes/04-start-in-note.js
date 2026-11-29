(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === state.fixtureItemID);
  if (!reader) throw new Error('fixture reader missing');
  const ir = reader._internalReader;
  const manager = ir._readAloudManager;
  const win = reader._iframeWindow;
  const doc = win.document;
  const out = {};
  // Restore the host window, close any player, then enable note skipping.
  try { Zotero.getMainWindow().restore(); } catch {}
  await new Promise((r) => setTimeout(r, 800));
  ir.toggleReadAloudPopup(false);
  const t0 = Date.now();
  while (Date.now() - t0 < 5000) {
    if (!manager.active) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnoteMarkers', false);
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnotes', true);
  await new Promise((r) => setTimeout(r, 300));

  // Retained reader-realm target: the middle footnote body, inside the note,
  // not a shared boundary. Clone into the reader window before the native call.
  const collection = ir._readAloudSegments;
  const segments = Components.utils.waiveXrays(collection?.segments || []);
  if (segments.length < 3) throw new Error('collection not materialized');
  const note = segments[1];
  const target = {
    text: String(note.text ?? ''),
    position: note.position ? JSON.parse(JSON.stringify({ start: note.position.start, end: note.position.end })) : null,
    sourcePosition: note.sourcePosition ? JSON.parse(JSON.stringify(note.sourcePosition)) : null,
  };
  out.target = target;
  if (!note.position) throw new Error('middle note has no retained position');
  out.beforeStart = {
    active: !!manager.active,
    popupOpen: !!ir._state?.readAloudState?.popupOpen,
    switches: {
      markers: Zotero.Prefs.get('zotero-tts.readAloud.skipEpubFootnoteMarkers'),
      notes: Zotero.Prefs.get('zotero-tts.readAloud.skipEpubFootnotes'),
    },
  };
  ir.startReadAloudAtPosition(Components.utils.cloneInto(note.position, win));
  const t1 = Date.now();
  while (Date.now() - t1 < 12000) {
    if (manager.active) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await new Promise((r) => setTimeout(r, 1500));
  let engine = null;
  try {
    engine = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine()).readers.find((r) => r.itemID === state.fixtureItemID)?.session ?? null;
  } catch (e) { out.engineError = String(e); }
  const prep = JSON.parse(Zotero.ZoteroTTS.diagnostics.segmentPreparation());
  out.afterStart = {
    active: !!manager.active,
    paused: manager ? !!manager.paused : null,
    popupOpen: !!ir._state?.readAloudState?.popupOpen,
    publishedCount: manager.segments?.length ?? null,
    activeText: String(manager.activeSegment?.text ?? ''),
    engine: engine ? {
      position: engine.position,
      currentIndex: engine.currentIndex,
      paused: engine.paused,
      playing: engine.playing,
      prefetch: engine.prefetch,
    } : null,
    preparation: prep.readers.find((r) => r.itemID === state.fixtureItemID)?.state ?? null,
  };
  ir.toggleReadAloudPopup(false);
  const t2 = Date.now();
  while (Date.now() - t2 < 5000) {
    if (!manager.active) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  out.closed = { active: !!manager.active, popupOpen: !!ir._state?.readAloudState?.popupOpen };
  state.gapMiddleResult = out.afterStart;
  return JSON.stringify(out, null, 1);
})()
