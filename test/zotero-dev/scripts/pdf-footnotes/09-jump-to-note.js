// Jump to the first sentence after the omitted page-1 note and check the
// source index and the absence of a note audio request.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const out = {};
  const reader = (Zotero.Reader._readers || []).find((r) => r.itemID === S.fixtureItemID);
  if (!reader) throw new Error('fixture reader missing');
  const ir = reader._internalReader;
  const m = Components.utils.waiveXrays(ir._readAloudManager);
  const doc = reader._iframeWindow.document;
  try { Zotero.getMainWindow().restore(); } catch {}
  await new Promise((r) => setTimeout(r, 800));
  ir.toggleReadAloudPopup(false);
  const closeUntil = Date.now() + 5000;
  while (Date.now() < closeUntil && m.active) await new Promise((r) => setTimeout(r, 200));
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnoteMarkers', false);
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnotes', true);
  await new Promise((r) => setTimeout(r, 300));
  // Count getAudio calls per source index while this script is driving.
  const iface = ir._readAloudRemoteInterface;
  const originalGetAudio = iface.getAudio;
  S.audioLog268 = [];
  const wrapped = Components.utils.exportFunction(function (segment, voice, options) {
    try {
      const original = String(segment?.text ?? '').slice(0, 80);
      S.audioLog268.push(original);
    } catch (e) { /* logging must never break playback */ }
    return originalGetAudio.call(iface, segment, voice, options);
  }, iface);
  ir._readAloudRemoteInterface.getAudio = wrapped;
  S.getAudioWrapped268 = true;
  try {
    doc.getElementById('ztts-player-toggle').click();
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && !m.active) await new Promise((r) => setTimeout(r, 250));
    await new Promise((r) => setTimeout(r, 1500));
    out.opened = { active: !!m.active, paused: !!m.paused, publishedCount: m.segments?.length ?? null };
    const collection = Components.utils.waiveXrays(ir._readAloudSegments);
    const segments = Components.utils.waiveXrays(collection?.segments || []);
    out.sourceCount = segments.length;
    out.published = [];
    const pub = Components.utils.waiveXrays(m.segments || []);
    for (let i = 0; i < (pub?.length || 0); i++) {
      const seg = Components.utils.waiveXrays(pub[i]);
      out.published.push({ i, text: String(seg?.text ?? '').slice(0, 80) });
    }
    const targetIndex = 3;
    const engBefore = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
    const before = (engBefore?.readers || []).find((x) => x.itemID === S.fixtureItemID)?.session ?? null;
    out.beforeJump = { currentIndex: before?.currentIndex ?? null, position: before?.position ?? null, pdfFootnotes: before?.pdfFootnotes ?? null };
    m.repositionTo(targetIndex);
    await new Promise((r) => setTimeout(r, 2500));
    const engAfter = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
    const after = (engAfter?.readers || []).find((x) => x.itemID === S.fixtureItemID)?.session ?? null;
    out.afterJump = {
      currentIndex: after?.currentIndex ?? null,
      position: after?.position ?? null,
      playing: after?.playing ?? null,
      pdfFootnotes: after?.pdfFootnotes ?? null,
      activeText: String(m.activeSegment?.text ?? '').slice(0, 120),
    };
    out.audioLog = S.audioLog268;
    out.noteRequestedAfterIdentification = out.audioLog.some((text) => String(text).startsWith('1 Supporting'));
    out.pass = out.afterJump.currentIndex === targetIndex
      && String(out.afterJump.activeText).startsWith('Continue with the main text.')
      && !out.noteRequestedAfterIdentification;
  } finally {
    try { ir._readAloudRemoteInterface.getAudio = originalGetAudio; } catch (e) { out.restoreError = String(e); }
    S.getAudioWrapped268 = false;
    ir.toggleReadAloudPopup(false);
    const until = Date.now() + 5000;
    while (Date.now() < until && m.active) await new Promise((r) => setTimeout(r, 200));
  }
  out.closed = { active: !!m.active, popupOpen: !!ir._state?.readAloudState?.popupOpen };
  Zotero.getMainWindow().minimize();
  out.windowState = Zotero.getMainWindow().windowState;
  return JSON.stringify(out, null, 1);
})()
