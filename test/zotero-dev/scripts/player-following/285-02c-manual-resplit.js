(async () => {
  const run = Zotero.ZoteroTTSRun;
  const D = run.state.issue285Driver;
  const pdf = await D.open(run.params.itemPDF);
  const out = {};
  function nativeView(primary) {
    const view = pdf.view(primary);
    const w = Components.utils.waiveXrays(view?._iframeWindow);
    const state = view?._readAloudState;
    const viewer = w?.PDFViewerApplication?.pdfViewer;
    return { hidden: w?.document?.hidden, suspended: view?._suspended, hooked: !!Object.getOwnPropertyDescriptor(view,
      '_readAloudPositionLocked')?.get, pagesReady: viewer?.pageViewsReady, popup: state?.popupOpen,
      paused: state?.paused, active: state?.active, sourcePage: state?.activeSegment?.sourcePosition?.pageIndex + 1,
      visible: view?._iframe?.getBoundingClientRect().height };
  }
  async function nativeSplit(title) {
    const d = pdf.reader._iframeWindow.document;
    if (!d.querySelector('.appearance-popup')) d.getElementById('appearance').click();
    const b = await D.until(() => Array.from(d.querySelectorAll('.appearance-popup .split-toggle'))
      .map(group => Array.from(group.querySelectorAll('button')))
      .find(options => ['None', 'Vertical', 'Horizontal'].every(title => options.some(button => button.title === title)))
      ?.find(button => button.title === title), Boolean, 2200);
    D.insist(b, 'Appearance split control unavailable');
    b.click();
    await D.until(() => pdf.internal.splitType ?? null,
      type => type === (title === 'None' ? null : title.toLowerCase()), 2500);
    if (d.querySelector('.appearance-popup')) d.getElementById('appearance').click();
  }
  const sample = async () => ({ state: await pdf.read(), primary: nativeView(true), secondary: nativeView(false) });
  try {
    if ((await pdf.read()).mode === 'A') pdf.click('.mode');
    await pdf.settle(220);
    const original = pdf.view(false);
    await nativeSplit('None');
    D.insist(!pdf.view(false), 'not single pane');
    await nativeSplit('Horizontal');
    D.insist(pdf.view(false) !== original, 'not a new pane');
    let initialized = false;
    pdf.view(false).initializedPromise.then(() => initialized = true);
    const ready = await D.until(() => initialized && nativeView(false).pagesReady && nativeView(false).hooked,
      Boolean, 9000);
    D.insist(ready, 'new PDF pane never finished initialization');
    out.initial = await sample();
    D.insist(D.assertMode(out.initial.state, 'M') && out.initial.state.paused, 'new split did not inherit paused M');
    D.insist(out.initial.secondary.popup && out.initial.secondary.active && out.initial.secondary.paused &&
      out.initial.secondary.sourcePage === out.initial.state.segment?.page,
      'new secondary lacks the current paused Read Aloud snapshot at readiness');
    out.keys = [];
    for (const primary of [true, false]) {
      for (let i = 0; i < (primary ? 5 : 7); i++) {
        out.keys.push({ primary, sent: pdf.press(primary, 'down') });
        await D.sleep(85);
      }
    }
    await pdf.settle();
    out.offTarget = await sample();
    D.insist(out.offTarget.state.primary.page !== out.offTarget.state.segment.page &&
      out.offTarget.state.secondary.page !== out.offTarget.state.segment.page &&
      D.moved(out.initial.state.primary, out.offTarget.state.primary) &&
      D.moved(out.initial.state.secondary, out.offTarget.state.secondary),
      'trusted browse did not move both panes away from the spoken page');
    pdf.click('.mode');
    out.landed = await D.until(sample, v => D.assertMode(v.state, 'A') && v.state.primary.page === v.state.segment.page &&
      v.state.secondary.page === v.state.segment.page, 5800, 140);
    out.ok = D.assertMode(out.landed.state, 'A') && out.landed.state.paused &&
      D.moved(out.offTarget.state.primary, out.landed.state.primary) &&
      D.moved(out.offTarget.state.secondary, out.landed.state.secondary) &&
      out.landed.state.primary.page === out.landed.state.segment.page &&
      out.landed.state.secondary.page === out.landed.state.segment.page;
  } catch (e) {
    out.error = String(e);
    out.stack = e.stack;
  } finally {
    D.host.minimize();
  }
  return JSON.stringify(out);
})()
