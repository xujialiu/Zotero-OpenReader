// Newest-Jump-wins with a held page 3: start a fresh session at 0, jump
// to 5 then 6 while the page-3 check is pending (pending>0, failed:0),
// release, and confirm the second target is the one in effect.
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
  const viewWin = Components.utils.waiveXrays(ir._primaryView?._iframeWindow);
  const pdf = Components.utils.waiveXrays(viewWin.PDFViewerApplication?.pdfDocument);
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
    doc.getElementById('ztts-player-toggle').click();
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && !m.active) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 1000));
    const readSession = async () => {
      const eng = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
      return (eng?.readers || []).find((x) => x.itemID === S.fixtureItemID)?.session ?? null;
    };
    // Jump twice while page 3 is held.
    m.repositionTo(5);
    await new Promise((r) => setTimeout(r, 300));
    const held = await readSession();
    out.held = {
      pdfFootnotes: held?.pdfFootnotes ?? null,
      pendingPositive: (held?.pdfFootnotes?.pending ?? 0) > 0,
      failedZero: (held?.pdfFootnotes?.failed ?? 1) === 0,
    };
    m.repositionTo(6);
    out.jumps = { first: 5, second: 6 };
    releasePage3();
    const deadline2 = Date.now() + 12000;
    let landed = null;
    while (Date.now() < deadline2) {
      landed = await readSession();
      const pf = landed?.pdfFootnotes ?? null;
      if (pf?.checked === 3 && pf?.failed === 0 && pf?.omitted === 2) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    out.afterRelease = {
      currentIndex: landed?.currentIndex ?? null,
      activeText: String(m.activeSegment?.text ?? '').slice(0, 120),
      pdfFootnotes: landed?.pdfFootnotes ?? null,
      playing: landed?.playing ?? null,
    };
    out.pass = out.held.pendingPositive === true
      && out.held.failedZero === true
      && out.afterRelease.currentIndex === 6
      && String(out.afterRelease.activeText).startsWith('Last claim finishes')
      && out.afterRelease.pdfFootnotes?.checked === 3
      && out.afterRelease.pdfFootnotes?.failed === 0
      && out.afterRelease.pdfFootnotes?.omitted === 2;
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
