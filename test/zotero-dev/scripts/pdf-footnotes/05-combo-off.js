// Reopen and pause the fixture Player with both PDF switches off.
// The Engine diagnostic's session.pdfFootnotes stays null.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const out = {};
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === S.fixtureItemID);
  if (!reader) throw new Error('fixture reader missing');
  const ir = reader._internalReader;
  const m = Components.utils.waiveXrays(ir._readAloudManager);
  const doc = reader._iframeWindow.document;
  try { Zotero.getMainWindow().restore(); } catch {}
  await new Promise((r) => setTimeout(r, 800));
  ir.toggleReadAloudPopup(false);
  const closeUntil = Date.now() + 5000;
  while (Date.now() < closeUntil && m.active) await new Promise((r) => setTimeout(r, 200));
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnoteMarkers', false);
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnotes', false);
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
  out.comboOff = {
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
