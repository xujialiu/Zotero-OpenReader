(async () => {
  const { state: s, params: p } = Zotero.ZoteroTTSRun,
    b = s.items[p.book],
    { m, i, v } = b,
    L = b.list();
  const j = Number(p.action),
    seg = L[j],
    merged = L[j === 11 || j === 1941 ? j + 1 : j];
  v.clearSelection();
  await s.wait(700);
  b.old = b.saved();
  b.selector = JSON.parse(JSON.stringify(seg.sourcePosition));
  b.pack = i._sdt;
  b.collection = i._readAloudSegments;
  b.anchor = b.view();
  const e = await b.engine(),
    pos = (await s.diag("position")).readers.find((x) => x.itemID === b.id);
  return JSON.stringify({
    n: L.length,
    order: L.length < 100 ? merged.text : merged.text.length,
    joined: b.terms?.every((term) => merged.text.includes(term)),
    active: m.activeSegment?.sourcePosition?.value === b.old,
    expected: seg.sourcePosition.value === b.old,
    stored: pos.stored?.value === b.old,
    paused: m.paused,
    selection: !!v.getSelectionPosition(),
    index: e.session.position,
    starts: b.starts,
  });
})();
