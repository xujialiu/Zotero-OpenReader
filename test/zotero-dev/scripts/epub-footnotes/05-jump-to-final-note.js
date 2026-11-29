(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === state.fixtureItemID);
  if (!reader) throw new Error('fixture reader missing');
  const ir = reader._internalReader;
  const manager = ir._readAloudManager;
  const win = reader._iframeWindow;
  const doc = win.document;
  const out = {};
  try { Zotero.getMainWindow().restore(); } catch {}
  await new Promise((r) => setTimeout(r, 800));
  ir.toggleReadAloudPopup(false);
  const t0 = Date.now();
  while (Date.now() - t0 < 5000) { if (!manager.active) break; await new Promise((r) => setTimeout(r, 200)); }
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnoteMarkers', false);
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnotes', false);
  await new Promise((r) => setTimeout(r, 300));
  doc.getElementById('ztts-player-toggle').click();
  const t1 = Date.now();
  while (Date.now() - t1 < 12000) { if (manager.active) break; await new Promise((r) => setTimeout(r, 250)); }
  await new Promise((r) => setTimeout(r, 1200));
  const fullCount = manager.segments?.length ?? 0;
  ir.toggleReadAloudPopup(false);
  const t2 = Date.now();
  while (Date.now() - t2 < 5000) { if (!manager.active) break; await new Promise((r) => setTimeout(r, 200)); }
  const collection = ir._readAloudSegments;
  const segments = Components.utils.waiveXrays(collection?.segments || []);
  if (segments.length !== 9) throw new Error('full collection not available after materialization');
  const terminal = segments[8];
  const target = {
    text: String(terminal.text ?? ''),
    position: terminal.position ? JSON.parse(JSON.stringify({ start: terminal.position.start, end: terminal.position.end })) : null,
    sourcePosition: terminal.sourcePosition ? JSON.parse(JSON.stringify(terminal.sourcePosition)) : null,
  };
  out.materialization = { fullCount, collectionCount: segments.length };
  out.target = target;
  if (!terminal.position) throw new Error('terminal note has no retained position');
  Zotero.Prefs.set('zotero-tts.readAloud.skipEpubFootnotes', true);
  await new Promise((r) => setTimeout(r, 300));
  doc.getElementById('ztts-player-toggle').click();
  const t3 = Date.now();
  while (Date.now() - t3 < 12000) { if (manager.active) break; await new Promise((r) => setTimeout(r, 250)); }
  await new Promise((r) => setTimeout(r, 1200));
  if (!manager.active) throw new Error('player did not open');
  if (manager.paused) ir.toggleReadAloudPaused();
  await new Promise((r) => setTimeout(r, 500));
  let engineBefore = null;
  try { engineBefore = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine()).readers.find((r) => r.itemID === state.fixtureItemID)?.session ?? null; } catch (e) { out.engineBeforeError = String(e); }
  out.beforeJump = {
    active: !!manager.active,
    paused: !!manager.paused,
    popupOpen: !!ir._state?.readAloudState?.popupOpen,
    publishedCount: manager.segments?.length ?? null,
    position: engineBefore?.position ?? null,
    activeText: String(manager.activeSegment?.text ?? ''),
  };
  manager.jumpTo(Components.utils.cloneInto(terminal.position, win));
  await new Promise((r) => setTimeout(r, 2500));
  let engineAfter = null;
  try { engineAfter = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine()).readers.find((r) => r.itemID === state.fixtureItemID)?.session ?? null; } catch (e) { out.engineAfterError = String(e); }
  const prep = JSON.parse(Zotero.ZoteroTTS.diagnostics.segmentPreparation());
  out.afterJump = {
    active: !!manager.active,
    paused: manager ? !!manager.paused : null,
    popupOpen: !!ir._state?.readAloudState?.popupOpen,
    frameHidden: doc.getElementById('ztts-player-frame')?.hidden ?? null,
    publishedCount: manager.segments?.length ?? null,
    position: engineAfter?.position ?? null,
    activeText: String(manager.activeSegment?.text ?? ''),
    preparation: prep.readers.find((r) => r.itemID === state.fixtureItemID)?.state ?? null,
  };
  out.jumpOutcome = {
    playerClosed: out.afterJump.active === false,
    popupClosed: out.afterJump.popupOpen === false,
  };
  ir.toggleReadAloudPopup(false);
  const t4 = Date.now();
  while (Date.now() - t4 < 5000) { if (!manager.active) break; await new Promise((r) => setTimeout(r, 200)); }
  out.final = { active: !!manager.active, popupOpen: !!ir._state?.readAloudState?.popupOpen };
  state.gapTerminalResult = { before: out.beforeJump, after: out.afterJump, target: out.target };
  return JSON.stringify(out, null, 1);
})()
