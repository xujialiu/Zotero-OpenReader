(async () => {
  const run = Zotero.ZoteroTTSRun;
  const D = run.state.issue285Driver;
  const pdf = await D.open(run.params.itemPDF);
  const out = {};
  function readiness() {
    const v = pdf.view(false);
    const w = Components.utils.waiveXrays(v?._iframeWindow);
    const lock = Object.getOwnPropertyDescriptor(v, '_readAloudPositionLocked');
    return { at: Date.now(), initialized: !!w?.PDFViewerApplication?.pdfViewer?.pageViewsReady,
      hooked: typeof lock?.get === 'function', active: v._readAloudState?.active,
      paused: v._readAloudState?.paused, spokenPage: v._readAloudState?.activeSegment?.sourcePosition?.pageIndex + 1,
      measures: pdf.measures() };
  }
  try {
    out.taken = { ready: readiness(), state: await pdf.read() };
    if ((await pdf.read()).mode === 'A') pdf.click('.mode');
    await pdf.settle(230);
    pdf.place(true, 0.76);
    pdf.place(false, 0.96);
    await pdf.settle(250);
    out.before = { ready: readiness(), state: await pdf.read() };
    pdf.click('.mode');
    const landed = await D.until(pdf.read, now => now.mode === 'A' && now.primary.page === now.segment?.page &&
      now.secondary.page === now.segment?.page, 6200, 140);
    out.landed = landed;
    out.after = { ready: readiness(), state: await pdf.settle(230) };
    out.ok = landed.paused && landed.mode === 'A' &&
      landed.primary.page === landed.segment?.page && landed.secondary.page === landed.segment?.page;
  } catch (e) {
    out.failure = String(e);
  } finally {
    D.host.minimize();
  }
  return JSON.stringify(out);
})()
