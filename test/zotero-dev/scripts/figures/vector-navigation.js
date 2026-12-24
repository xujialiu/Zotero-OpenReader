(async () => {
  const { state } = Zotero.ZoteroTTSRun;
  const reader = state.r;
  const internal = reader._internalReader;
  const manager = internal._readAloudManager;
  const view = internal._primaryView;
  const position = async () => {
    const engine = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
    return engine.readers.find(row => row.itemID === reader.itemID).session;
  };
  const waitFor = async (index) => {
    for (let attempt = 0; attempt < 60; attempt++) {
      const session = await position();
      if (session.position === index && session.playing) return session.position;
      await Zotero.Promise.delay(40);
    }
    throw new Error('Timed out waiting for playing index ' + index);
  };
  const source = state.vectorOff;
  const following = source[6];
  const retained = state.vectorOn.map(segment => segment.text);
  if (JSON.stringify(retained) !== JSON.stringify([0, 1, 6, 7].map(index => source[index].text))) {
    throw new Error('Unexpected retained vector PDF text');
  }
  view.clearSelection();
  manager.repositionTo(0);
  if (manager.paused) manager.togglePaused();
  const referenceIndex = await waitFor(0);
  const label = source[4].sourcePosition;
  const plottedLabel = { pageIndex: label.pageIndex, rects: [label.rects[1]] };
  internal.startReadAloudAtPosition(Cu.cloneInto(plottedLabel, reader._iframeWindow));
  const jumped = await waitFor(2);
  if (!manager.paused) manager.togglePaused();
  await Zotero.Promise.delay(150);
  const expected = following.sourcePosition.rects[0];
  const page = view._iframeWindow.document.querySelector('.page[data-page-number="1"]');
  const canvas = page.querySelector('canvas').getBoundingClientRect();
  const scale = canvas.width / 612;
  const overlays = Array.from(page.querySelectorAll('.overlayRect'), element => {
    const box = element.getBoundingClientRect();
    return { fill: element.style.backgroundColor, rect: [box.left - canvas.left,
      canvas.bottom - box.bottom, box.right - canvas.left, canvas.bottom - box.top].map(n => n / scale) };
  });
  const sentence = overlays.find(row => row.rect.every((value, i) => Math.abs(value - expected[i]) < 0.5));
  if (!sentence) throw new Error('No drawn overlay at the saved rectangle: ' + JSON.stringify(overlays));
  manager.repositionTo(1);
  if (manager.paused) manager.togglePaused();
  const advanced = [await waitFor(1), await waitFor(2)];
  if (!manager.paused) manager.togglePaused();
  return JSON.stringify({ referenceIndex, plottedLabel, jumped, text: manager.segments[jumped].text,
    expected, painted: sentence.rect, fill: sentence.fill, advanced, voice: manager.selectedVoiceID });
})()
