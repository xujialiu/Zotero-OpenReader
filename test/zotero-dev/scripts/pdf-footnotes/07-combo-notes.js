// Note skipping only: reopen and pause the Player at page 1, ask the
// voice for the first Segments, and read the Engine diagnostic.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const out = {};
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === S.fixtureItemID);
  if (!reader) throw new Error('fixture reader missing');
  const ir = reader._internalReader;
  const m = Components.utils.waiveXrays(ir._readAloudManager);
  const doc = reader._iframeWindow.document;
  const P = 'zotero-tts.readAloud.skipPdfFootnoteMarkers';
  const N = 'zotero-tts.readAloud.skipPdfFootnotes';
  try { Zotero.getMainWindow().restore(); } catch {}
  await new Promise((r) => setTimeout(r, 800));
  ir.toggleReadAloudPopup(false);
  const closeUntil = Date.now() + 5000;
  while (Date.now() < closeUntil && m.active) await new Promise((r) => setTimeout(r, 200));
  Zotero.Prefs.set(P, false);
  Zotero.Prefs.set(N, true);
  await new Promise((r) => setTimeout(r, 300));
  doc.getElementById('ztts-player-toggle').click();
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline && !m.active) await new Promise((r) => setTimeout(r, 250));
  await new Promise((r) => setTimeout(r, 1500));
  const eng = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
  const er = (eng?.readers || []).find((x) => x.itemID === S.fixtureItemID) ?? null;
  out.engine = {
    attached: er?.attached ?? null,
    pdfFootnotes: er?.session?.pdfFootnotes ?? null,
    playing: er?.session?.playing ?? null,
    paused: er?.session?.paused ?? null,
    currentIndex: er?.session?.currentIndex ?? null,
    voice: er?.session?.voice ?? null,
    audioState: er?.audio?.state ?? null,
  };
  const collection = ir._readAloudSegments;
  const segments = Components.utils.waiveXrays(collection?.segments || []);
  out.sourceCount = segments.length;
  out.firstText = String(segments[0]?.text ?? '').slice(0, 200);
  out.publishedFirst = String(m.activeSegment?.text ?? '').slice(0, 200);
  out.publishedCount = m.segments?.length ?? null;
  const iface = ir._readAloudRemoteInterface;
  const voice = m._voice;
  if (!voice?.id?.startsWith('system::')) throw new Error('Select a local System voice before running this check');
  const results = [];
  const count = Math.min(segments.length, 5);
  for (let i = 0; i < count; i++) {
    const result = await iface.getAudio(segments[i], voice, { held: false });
    results.push({ index: i, original: String(segments[i].text ?? '').slice(0, 200), speechText: result?.speechText ?? null, audioSize: result?.audio?.size ?? null, timestamps: Array.isArray(result?.timestamps) ? result.timestamps.length : null });
  }
  out.getAudio = results;
  const prep = JSON.parse(Zotero.ZoteroTTS.diagnostics.segmentPreparation());
  out.prep = prep.readers.find((r) => r.itemID === S.fixtureItemID)?.state ?? null;
  out.comboNotes = {
    active: !!m.active,
    paused: !!m.paused,
    popupOpen: !!ir._state?.readAloudState?.popupOpen,
    publishedCount: m.segments?.length ?? null,
  };
  ir.toggleReadAloudPopup(false);
  const until = Date.now() + 5000;
  while (Date.now() < until && m.active) await new Promise((r) => setTimeout(r, 200));
  out.closed = { active: !!m.active, popupOpen: !!ir._state?.readAloudState?.popupOpen };
  Zotero.getMainWindow().minimize();
  out.windowState = Zotero.getMainWindow().windowState;
  return JSON.stringify(out, null, 1);
})()
