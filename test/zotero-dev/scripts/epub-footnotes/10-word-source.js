(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === state.fixtureItemID);
  const ir = reader._internalReader;
  const collection = ir._readAloudSegments;
  const segments = Components.utils.waiveXrays(collection.segments || []);
  const seg = segments[0];
  const span = collection.getWordTextSpans(seg, 14, 18)[0];
  const mapper = ir._sdt.mapper;
  const rw = reader._iframeWindow;
  const raw = Components.utils.cloneInto([{ ref: JSON.parse(JSON.stringify(span.ref)), node: { text: String(span.node.text), anchor: JSON.parse(JSON.stringify(span.node.anchor)) }, block: { type: String(span.block.type), anchor: JSON.parse(JSON.stringify(span.block.anchor)), content: JSON.parse(JSON.stringify(span.block.content)) }, start: span.start, end: span.end }], rw);
  const source = mapper.textNodeSpansToSourcePosition(raw);
  const range = ir._primaryView.toDisplayedRange(source);
  return JSON.stringify({ spanText: String(seg.text).slice(14, 18), source: JSON.parse(JSON.stringify(source)), rangeText: range ? Components.utils.waiveXrays(range).toString() : null });
})()
