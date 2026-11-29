(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === state.fixtureItemID);
  if (!reader) throw new Error('fixture reader missing');
  const ir = reader._internalReader;
  const manager = ir._readAloudManager;
  const doc = reader._iframeWindow.document;
  const out = {};
  const open = async () => {
    doc.getElementById('ztts-player-toggle').click();
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) {
      if (manager.active) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await new Promise((r) => setTimeout(r, 1200));
    return { activated: !!manager.active, segments: manager.segments?.length ?? null };
  };
  const close = async () => {
    ir.toggleReadAloudPopup(false);
    const t0 = Date.now();
    while (Date.now() - t0 < 5000) {
      if (!manager.active) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return { closed: !manager.active };
  };
  out.open = await open();
  const segments = Components.utils.waiveXrays(manager.segments || []);
  out.count = segments.length;
  out.segments = segments.map((s, i) => ({
    index: i,
    text: String(s.text ?? '').slice(0, 120),
    hasPosition: !!s.position,
    positionType: s.position ? (s.position.type ?? typeof s.position) : null,
    positionValue: s.position && typeof s.position.value === 'string' ? s.position.value.slice(0, 160) : null,
    hasSourcePosition: !!s.sourcePosition,
    sourcePositionType: s.sourcePosition ? (s.sourcePosition.type ?? typeof s.sourcePosition) : null,
    sourcePositionValue: s.sourcePosition && typeof s.sourcePosition.value === 'string' ? s.sourcePosition.value.slice(0, 160) : null,
  }));
  state.gapSegments = out.segments;
  state.gapSegmentsRealm = 'reader-realm';
  out.close = await close();
  out.windowState = Zotero.getMainWindow().windowState;
  return JSON.stringify(out, null, 1);
})()
