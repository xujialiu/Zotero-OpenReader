// Start at the page-2 note's Position with note skipping on, gate page 3's
// getPage with a viewer-realm Promise that preserves the page result,
// release while that sentence is live, observe natural completion, then
// revisit the note index and confirm the following sentence.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const out = {};
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === S.fixtureItemID);
  if (!reader) throw new Error('fixture reader missing');
  const ir = reader._internalReader;
  const m = Components.utils.waiveXrays(ir._readAloudManager);
  const doc = reader._iframeWindow.document;
  const win = reader._iframeWindow;
  try { Zotero.getMainWindow().restore(); } catch {}
  await new Promise((r) => setTimeout(r, 800));
  ir.toggleReadAloudPopup(false);
  const closeUntil = Date.now() + 5000;
  while (Date.now() < closeUntil && m.active) await new Promise((r) => setTimeout(r, 200));
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnoteMarkers', false);
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnotes', true);
  await new Promise((r) => setTimeout(r, 300));
  // The collection persists from earlier opens; segment 5 is the page-2 note.
  const collection = Components.utils.waiveXrays(ir._readAloudSegments);
  const segments = Components.utils.waiveXrays(collection?.segments || []);
  out.sourceCount = segments.length;
  const noteSegment = segments[5];
  out.noteText = String(noteSegment?.text ?? '').slice(0, 80);
  if (!noteSegment?.position) throw new Error('page-2 note segment has no persisted position');
  // Gate page 3: keep the chain in the viewer's realm and resolve with the
  // original page after the gate opens.
  const viewWin = Components.utils.waiveXrays(ir._primaryView?._iframeWindow);
  const pdf = Components.utils.waiveXrays(viewWin.PDFViewerApplication?.pdfDocument);
  if (!pdf) throw new Error('pdf document missing');
  const originalGetPage = pdf.getPage;
  let releasePage3;
  const gate = new win.Promise((resolve) => { releasePage3 = resolve; });
  const wrappedGetPage = Components.utils.exportFunction(function (pageNumber) {
    const promise = originalGetPage.call(pdf, pageNumber);
    if (pageNumber === 3) {
      return promise.then((page) => gate.then(() => page));
    }
    return promise;
  }, pdf);
  pdf.getPage = wrappedGetPage;
  S.getPageWrapped268 = true;
  try {
    ir.startReadAloudAtPosition(Components.utils.cloneInto(noteSegment.position, win));
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && !m.active) await new Promise((r) => setTimeout(r, 200));
    const readSession = async () => {
      const eng = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
      const s = (eng?.readers || []).find((x) => x.itemID === S.fixtureItemID)?.session ?? null;
      const audio = (eng?.readers || []).find((x) => x.itemID === S.fixtureItemID)?.audio?.state ?? null;
      return { s, audio };
    };
    // Hold phase: the note is live speech; page 3 pending, page 3 failed 0.
    const t0 = Date.now();
    let held = null, heldAudio = null;
    while (Date.now() - t0 < 4000) {
      const r = await readSession();
      held = r.s; heldAudio = r.audio;
      if (held?.currentIndex === 5 && (held?.pdfFootnotes?.pending ?? 0) > 0) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    out.atNote = {
      currentIndex: held?.currentIndex ?? null,
      activeText: String(m.activeSegment?.text ?? '').slice(0, 120),
      playbackTime: held?.playbackTime ?? null,
      playing: held?.playing ?? null,
      audioState: heldAudio,
      pdfFootnotes: held?.pdfFootnotes ?? null,
    };
    out.heldOk = out.atNote.currentIndex === 5
      && (out.atNote.pdfFootnotes?.pending ?? 0) > 0
      && (out.atNote.pdfFootnotes?.failed ?? 1) === 0;
    // Release while the sentence is live.
    releasePage3();
    const releaseAt = Date.now();
    out.releasedWhilePlaying = held?.playing === true;
    // Wait for the full evidence to land: checked 3, failed 0, omitted 2.
    const deadline2 = Date.now() + 12000;
    let landed = null;
    while (Date.now() < deadline2) {
      const r = await readSession();
      landed = r.s;
      const pf = landed?.pdfFootnotes ?? null;
      if (pf?.checked === 3 && pf?.failed === 0 && pf?.omitted === 2) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    out.afterRelease = {
      msAfterRelease: Date.now() - releaseAt,
      currentIndex: landed?.currentIndex ?? null,
      activeText: String(m.activeSegment?.text ?? '').slice(0, 120),
      pdfFootnotes: landed?.pdfFootnotes ?? null,
      playing: landed?.playing ?? null,
    };
    // Natural completion: the same sentence finishes, then the session
    // advances past it on its own.
    const deadline3 = Date.now() + 20000;
    let advanced = null;
    let stayedUntilEnd = true;
    while (Date.now() < deadline3) {
      const r = await readSession();
      advanced = r.s;
      if ((advanced?.currentIndex ?? 0) >= 6) break;
      if ((advanced?.currentIndex ?? 5) !== 5) stayedUntilEnd = false;
      await new Promise((r) => setTimeout(r, 250));
    }
    out.naturalAdvance = {
      currentIndex: advanced?.currentIndex ?? null,
      playbackTime: advanced?.playbackTime ?? null,
      playing: advanced?.playing ?? null,
      stayedUntilEnd,
    };
    // Revisit the note index: it is now omitted, so the next spoken
    // sentence is index 6.
    m.repositionTo(5);
    const deadline4 = Date.now() + 10000;
    let revisited = null;
    while (Date.now() < deadline4) {
      const r = await readSession();
      revisited = r.s;
      if ((revisited?.currentIndex ?? 5) !== 5) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    out.afterRevisit = {
      currentIndex: revisited?.currentIndex ?? null,
      activeText: String(m.activeSegment?.text ?? '').slice(0, 120),
      pdfFootnotes: revisited?.pdfFootnotes ?? null,
    };
    out.finalFootnotes = out.afterRevisit.pdfFootnotes ?? null;
    out.publishedCountAfter = m.segments?.length ?? null;
    out.sourceCountAfter = Components.utils.waiveXrays(ir._readAloudSegments)?.segments?.length ?? null;
    out.pass = out.heldOk === true
      && out.releasedWhilePlaying === true
      && out.afterRelease.pdfFootnotes?.checked === 3
      && out.afterRelease.pdfFootnotes?.failed === 0
      && out.afterRelease.pdfFootnotes?.omitted === 2
      && out.naturalAdvance.stayedUntilEnd === true
      && (out.naturalAdvance.currentIndex ?? 0) >= 6
      && out.afterRevisit.currentIndex === 6
      && String(out.afterRevisit.activeText).startsWith('Last claim finishes');
  } finally {
    try { pdf.getPage = originalGetPage; } catch (e) { out.restoreError = String(e); }
    S.getPageWrapped268 = false;
    ir.toggleReadAloudPopup(false);
    const until = Date.now() + 5000;
    while (Date.now() < until && m.active) await new Promise((r) => setTimeout(r, 200));
  }
  out.closed = { active: !!m.active, popupOpen: !!ir._state?.readAloudState?.popupOpen };
  Zotero.getMainWindow().minimize();
  out.windowState = Zotero.getMainWindow().windowState;
  return JSON.stringify(out, null, 1);
})()
