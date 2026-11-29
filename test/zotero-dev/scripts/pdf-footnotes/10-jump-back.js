// From the sentence after the note, jump backward one retained passage.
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
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnotes', true);
  await new Promise((r) => setTimeout(r, 300));
  doc.getElementById('ztts-player-toggle').click();
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline && !m.active) await new Promise((r) => setTimeout(r, 250));
  await new Promise((r) => setTimeout(r, 1500));
  const pub = Components.utils.waiveXrays(m.segments || []);
  const published = [];
  for (let i = 0; i < (pub?.length || 0); i++) {
    const seg = Components.utils.waiveXrays(pub[i]);
    published.push(String(seg?.text ?? '').slice(0, 80));
  }
  out.published = published;
  out.publishedCount = pub?.length ?? null;
  const collection = Components.utils.waiveXrays(ir._readAloudSegments);
  out.sourceCount = Components.utils.waiveXrays(collection?.segments || []).length;
  // Forward to index 3, then backward to index 1.
  m.repositionTo(3);
  await new Promise((r) => setTimeout(r, 2000));
  const mid = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
  out.mid = { currentIndex: (mid?.readers || []).find((x) => x.itemID === S.fixtureItemID)?.session?.currentIndex ?? null };
  m.repositionTo(1);
  await new Promise((r) => setTimeout(r, 2500));
  const eng = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
  const after = (eng?.readers || []).find((x) => x.itemID === S.fixtureItemID)?.session ?? null;
  out.afterBack = {
    currentIndex: after?.currentIndex ?? null,
    activeText: String(m.activeSegment?.text ?? '').slice(0, 120),
    pdfFootnotes: after?.pdfFootnotes ?? null,
    sourceCountStill: out.sourceCount,
  };
  out.pass = out.mid.currentIndex === 3
    && out.afterBack.currentIndex === 1
    && String(out.afterBack.activeText).startsWith('An ordinary line continues here.')
    && out.sourceCountStill === 8;
  ir.toggleReadAloudPopup(false);
  const until = Date.now() + 5000;
  while (Date.now() < until && m.active) await new Promise((r) => setTimeout(r, 200));
  out.closed = { active: !!m.active, popupOpen: !!ir._state?.readAloudState?.popupOpen };
  Zotero.getMainWindow().minimize();
  out.windowState = Zotero.getMainWindow().windowState;
  return JSON.stringify(out, null, 1);
})()
