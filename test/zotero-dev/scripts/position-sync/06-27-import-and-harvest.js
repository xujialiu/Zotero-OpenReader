// Import a fresh generated PDF and harvest a valid page-4 Zotero Position
// from its live SDT without creating a local position row.
(async () => {
  const p = Zotero.ZoteroTTSRun.params;
  const S = Zotero.ZoteroTTSRun.state;
  const out = {};
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waive = (value) => { try { return Components.utils.waiveXrays(value) ?? value; } catch { return value; } };
  const f = await Zotero.Attachments.importFromFile({ file: p.fixturePath, libraryID: Zotero.Libraries.userLibraryID, title: p.fixtureTitle });
  S.pdf = { itemID: f.id, lib: f.libraryID, key: f.key, title: p.fixtureTitle };
  const before = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  S.pdfPositionBaseline = before;
  out.nativeRowsBefore = before.database?.rows ?? null;
  const base = String(S.loopbackFixture?.url || '').replace(/\/+$/, '');
  const authBytes = new TextEncoder().encode(`${S.loopbackFixture?.username || ''}:${S.loopbackFixture?.password || ''}`);
  let authBinary = '';
  for (const byte of authBytes) authBinary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(authBinary);
  const nativeFileResponse = await fetch(base + '/zotero-openreader-positions.json', { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  let nativeFileText = null;
  if (nativeFileResponse.status === 200) nativeFileText = await nativeFileResponse.text();
  else if (nativeFileResponse.status !== 404) throw new Error(`baseline native position file GET returned ${nativeFileResponse.status}`);
  S.positionNativeFileBefore = nativeFileText;
  let baselineItems = 0;
  if (nativeFileText) baselineItems = JSON.parse(nativeFileText).items?.length ?? 0;
  out.nativeFileBefore = { status: nativeFileResponse.status, chars: nativeFileText?.length ?? 0, items: baselineItems };

  const win = Zotero.getMainWindow();
  if (win.windowState === win.STATE_MINIMIZED || win.windowState === 2) win.restore();
  await sleep(400);
  win.focus();
  const reader = await Zotero.Reader.open(f.id);
  const readyStarted = Date.now();
  let internal = null, manager = null;
  while (Date.now() - readyStarted < 24000) {
    internal = reader?._internalReader ?? null;
    manager = internal?._readAloudManager ?? null;
    if (internal && manager) break;
    await sleep(700);
  }
  if (!internal || !manager) throw new Error('PDF reader did not initialize');
  S.pdf.tabID = reader.tabID;

  const sdtStarted = Date.now();
  let sdt = null;
  while (Date.now() - sdtStarted < 24000) {
    try { sdt = waive(await internal._loadSDT()) ?? null; } catch { sdt = null; }
    if (sdt?.structure?.content?.length) break;
    await sleep(700);
  }
  const content = sdt?.structure?.content;
  if (!content?.length) throw new Error('PDF analysis did not load');
  const targetPage = 3;
  const atPath = (root, path) => {
    let current = root;
    for (const index of path) current = waive(current?.[index]);
    return current;
  };
  let chosen = null;
  const walk = (nodes, path) => {
    if (!nodes || chosen) return;
    const length = Number(nodes.length) || 0;
    for (let i = 0; i < length && !chosen; i++) {
      const node = waive(nodes[i]);
      if (!node) continue;
      const anchor = waive(node.anchor);
      const pageRects = anchor?.pageRects;
      let pageRect = null;
      if (pageRects) {
        for (let j = 0; j < pageRects.length; j++) {
          const candidate = waive(pageRects[j]);
          if (Array.isArray(candidate) && candidate[0] === targetPage) { pageRect = Array.from(candidate); break; }
        }
      }
      const nodePath = path.concat(i);
      if (pageRect) {
        let textNode = typeof node.text === 'string' ? node : null;
        let textPath = nodePath;
        if (!textNode && node.content) {
          for (let k = 0; k < node.content.length && !textNode; k++) {
            const child = waive(node.content[k]);
            if (typeof child?.text === 'string') { textNode = child; textPath = nodePath.concat(k); }
          }
        }
        if (textNode) {
          const container = atPath(content, nodePath);
          if (container?.flowClass !== 'excluded') chosen = { node: textNode, path: textPath, pageRect, flowClass: container?.flowClass ?? null };
        }
      }
      if (!chosen && node.content) walk(node.content, nodePath);
    }
  };
  walk(content, []);
  if (!chosen) throw new Error('no included text line was found on PDF page 4');

  let point = null;
  try {
    const mapper = waive(sdt.mapper);
    const runData = mapper?._getRunData?.(chosen.node, chosen.path);
    if (Array.isArray(runData)) {
      for (let i = 0; i < runData.length; i++) {
        const row = waive(runData[i]);
        if (row?.pageIndex === targetPage && row.rect) {
          const rect = Array.from(row.rect);
          point = [Math.round((rect[0] + 1.5) * 10) / 10, Math.round((rect[1] + rect[3]) / 2 * 10) / 10];
          break;
        }
      }
    }
  } catch {}
  if (!point) {
    const rect = chosen.pageRect.slice(1, 5);
    point = [Math.round((rect[0] + 2) * 10) / 10, Math.round((rect[1] + rect[3]) / 2 * 10) / 10];
  }
  S.pdf.craftPos = { pageIndex: targetPage, rects: [[point[0], point[1], point[0], point[1]]] };
  const itemID = f.id;
  const libraryID = f.libraryID;
  const itemKey = f.key;
  const tabID = reader.tabID;
  const pageCount = internal._pdfViewer?.pagesCount ?? null;
  const textStart = String(chosen.node.text).slice(0, 60);
  const craftPos = structuredClone(S.pdf.craftPos);

  win.Zotero_Tabs.close(tabID);
  await sleep(1200);
  const after = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  let row = null;
  for (const entry of after.readers ?? []) if (entry.itemID === itemID) { row = entry; break; }
  let tabStillOpen = false;
  for (let i = 0; i < win.Zotero_Tabs._tabs.length; i++) if (win.Zotero_Tabs._tabs[i]?.id === tabID) tabStillOpen = true;
  out.pdf = { itemID, lib: libraryID, key: itemKey, pageCount, craftPos, flowClass: chosen.flowClass, textStart };
  out.afterHarvest = { nativeRows: after.database?.rows ?? null, rowForFixture: row?.stored ?? null, fixtureTabClosed: !tabStillOpen };
  out.noLocalPositionCreated = !row?.stored && after.database?.rows === before.database?.rows;
  if (win.minimize) win.minimize(); else win.windowState = win.STATE_MINIMIZED;
  if (!out.noLocalPositionCreated || !out.afterHarvest.fixtureTabClosed) throw new Error('PDF harvest changed local positions or left its tab open');
  return JSON.stringify(out);
})();
