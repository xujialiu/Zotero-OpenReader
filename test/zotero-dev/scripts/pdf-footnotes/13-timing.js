// Play-to-first-audio measured from the actual Play action. Each document
// gets its own local System voice bootstrap (an earlier reader's pick does
// not carry over). The warm session materializes the SDT and provides the
// captured target Position: the short fixture's first sentence (page 1,
// index 0) and the long control's page-200 segment. The manager is paused
// and pre-positioned on the target, and the clock starts at the real
// toggleReadAloudPaused(false) Play. Reports targetPage/targetText,
// landing confirmation, source start (playing && !buffering) and
// playback-clock advance separately.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const out = { short: {}, long: {} };
  const longPath = Zotero.ZoteroTTSRun.params.longPdfPath;
  if (!longPath) throw new Error('params.longPdfPath is required');
  out.longPath = longPath;
  const memKey = 'extensions.zotero.zotero-tts.readAloud.memory';
  const readSession = async (itemID) => {
    const eng = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
    const r = (eng?.readers || []).find((x) => x.itemID === itemID) ?? null;
    return { session: r?.session ?? null, audioState: r?.audio?.state ?? null };
  };
  const pickVoice = async (mgr) => {
    const arr = Components.utils.waiveXrays(mgr._allVoices || []);
    let wanted = null;
    for (let i = 0; i < (arr?.length || 0); i++) {
      const v = Components.utils.waiveXrays(arr[i]);
      const id = String(v?.id ?? '');
      if (id.startsWith('system::') && String(v?.language ?? '').startsWith('en-US')) { wanted = id; break; }
    }
    if (!wanted) throw new Error('no en-US System voice in the catalog');
    await mgr.selectTier('local');
    await mgr.selectVoice(wanted);
    return wanted;
  };
  const memBefore = { value: Services.prefs.getStringPref(memKey, null), user: Services.prefs.prefHasUserValue(memKey) };
  const cacheBefore = { value: Zotero.Prefs.get('zotero-tts.cacheAudio'), user: Services.prefs.prefHasUserValue('extensions.zotero.zotero-tts.cacheAudio') };
  const autoplayBefore = { value: Services.prefs.getIntPref('media.autoplay.default', null), user: Services.prefs.prefHasUserValue('media.autoplay.default') };
  const restoreState = () => {
    if (memBefore.user) Services.prefs.setStringPref(memKey, memBefore.value); else Services.prefs.clearUserPref(memKey);
    const cacheFull = 'extensions.zotero.zotero-tts.cacheAudio';
    if (cacheBefore.user) Services.prefs.setBoolPref(cacheFull, cacheBefore.value); else Services.prefs.clearUserPref(cacheFull);
    if (autoplayBefore.user) Services.prefs.setIntPref('media.autoplay.default', autoplayBefore.value); else Services.prefs.clearUserPref('media.autoplay.default');
    Services.prefs.clearUserPref('extensions.zotero.zotero-tts.readAloud.skipPdfFootnoteMarkers');
    Services.prefs.clearUserPref('extensions.zotero.zotero-tts.readAloud.skipPdfFootnotes');
  };
  const cleanupItems = [];
  Services.prefs.setIntPref('media.autoplay.default', 0);
  Zotero.Prefs.set('zotero-tts.cacheAudio', false);
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnoteMarkers', true);
  Zotero.Prefs.set('zotero-tts.readAloud.skipPdfFootnotes', true);
  try {
    // ---- SHORT: fixture, first sentence (page 1, index 0) ----
    const fixturePath = PathUtils.join(Zotero.ZoteroTTSRun.params.fixturesDir, 'pdf-footnotes', 'pdf-footnotes.pdf');
    const imported = await Zotero.Attachments.importFromFile({ file: fixturePath, libraryID: Zotero.Libraries.userLibraryID, title: 'ZTTS 268 PDF footnotes' });
    const fixtureItem = typeof imported === 'number' ? Zotero.Items.get(imported) : imported;
    cleanupItems.push(fixtureItem);
    out.fixtureItemID = fixtureItem.id;
    await Zotero.Reader.open(fixtureItem.id);
    const openDeadline = Date.now() + 24000;
    let reader = null;
    while (!reader && Date.now() < openDeadline) {
      await new Promise((r) => setTimeout(r, 700));
      reader = (Zotero.Reader._readers || []).find((r) => r.itemID === fixtureItem.id);
      if (reader && !(reader._internalReader && reader._internalReader._readAloudManager)) reader = null;
    }
    if (!reader) throw new Error('fixture reader did not open');
    const ir = reader._internalReader;
    const m = Components.utils.waiveXrays(ir._readAloudManager);
    const doc = reader._iframeWindow.document;
    const win = reader._iframeWindow;
    try { Zotero.getMainWindow().restore(); } catch {}
    doc.getElementById('ztts-player-toggle').click();
    const voicesDeadline = Date.now() + 15000;
    while (Date.now() < voicesDeadline && (m._allVoices?.length ?? 0) === 0) await new Promise((r) => setTimeout(r, 200));
    out.short.voicesLoaded = m._allVoices?.length ?? 0;
    out.short.voiceBefore = m.selectedVoiceID ?? null;
    let shortVoice = m.selectedVoiceID;
    if (!shortVoice) shortVoice = await pickVoice(m);
    out.short.voicePicked = shortVoice;
    // Warm the session and the SDT: start at the document start.
    ir.startReadAloudAtPosition(0);
    const warmDeadline = Date.now() + 12000;
    while (Date.now() < warmDeadline && !(m.active && m.paused === false)) await new Promise((r) => setTimeout(r, 200));
    out.short.warmActive = !!m.active && m.paused === false;
    const segDeadline = Date.now() + 20000;
    let segments = [];
    while (Date.now() < segDeadline) {
      segments = Components.utils.waiveXrays(Components.utils.waiveXrays(ir._readAloudSegments)?.segments || []);
      if (segments.length > 0) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    out.short.sourceCount = segments.length;
    const firstSeg = Components.utils.waiveXrays(segments[0]);
    out.short.firstText = String(firstSeg?.text ?? '').slice(0, 90);
    out.short.firstPage = firstSeg?.sourcePosition?.pageIndex != null ? firstSeg.sourcePosition.pageIndex + 1 : null;
    if (!firstSeg?.position) throw new Error('fixture first segment has no position');
    const firstPos = firstSeg.position;
    if (!m.paused) ir.toggleReadAloudPaused();
    await new Promise((r) => setTimeout(r, 400));
    out.short.pausedBeforePlay = !!m.paused;
    m.repositionTo(0);
    await new Promise((r) => setTimeout(r, 400));
    const st0 = Date.now();
    let sSource = null, sClock = null;
    try { ir.toggleReadAloudPaused(false); } catch (e) { out.short.playApiError = String(e); }
    await new Promise((r) => setTimeout(r, 300));
    if (m.paused) { ir.toggleReadAloudPaused(); out.short.playApi = 'no-arg-toggle-fallback'; }
    else out.short.playApi = 'toggleReadAloudPaused(false)';
    const sDeadline = st0 + 20000;
    while (Date.now() < sDeadline && !(sSource && sClock)) {
      const r = await readSession(fixtureItem.id);
      const now = Date.now();
      if (r.session && r.session.playing === true && r.session.buffering === false && sSource === null) sSource = now;
      if (r.session && typeof r.session.playbackTime === 'number' && r.session.playbackTime > 0 && sClock === null) sClock = now;
      await new Promise((r) => setTimeout(r, 100));
    }
    const sFinal = await readSession(fixtureItem.id);
    out.short.page = 1;
    out.short.switches = { markers: true, notes: true };
    out.short.cacheAudio = false;
    out.short.landedOnIndex0 = (sFinal.session?.currentIndex ?? -1) === 0
      && String(m.activeSegment?.text ?? '').startsWith('First claim1');
    out.short.activeText = String(m.activeSegment?.text ?? '').slice(0, 90);
    out.short.sourceStartMs = sSource !== null ? sSource - st0 : null;
    out.short.playbackStartMs = sClock !== null ? sClock - st0 : null;
    out.short.audioState = sFinal.audioState;
    out.short.playbackTime = sFinal.session?.playbackTime ?? null;
    out.short.pdfFootnotes = sFinal.session?.pdfFootnotes ?? null;
    ir.toggleReadAloudPopup(false);
    const sClose = Date.now() + 5000;
    while (Date.now() < sClose && m.active) await new Promise((r) => setTimeout(r, 200));

    // ---- LONG: timing-220 control, page 200 ----
    const importedLong = await Zotero.Attachments.importFromFile({ file: longPath, libraryID: Zotero.Libraries.userLibraryID, title: 'ZTTS 268 timing 220' });
    const longItem = typeof importedLong === 'number' ? Zotero.Items.get(importedLong) : importedLong;
    cleanupItems.push(longItem);
    out.long.itemID = longItem.id;
    await Zotero.Reader.open(longItem.id);
    const longOpen = Date.now() + 30000;
    let longReader = null;
    while (!longReader && Date.now() < longOpen) {
      await new Promise((r) => setTimeout(r, 700));
      longReader = (Zotero.Reader._readers || []).find((r) => r.itemID === longItem.id);
      if (longReader && !(longReader._internalReader && longReader._internalReader._readAloudManager)) longReader = null;
    }
    if (!longReader) throw new Error('long reader did not open');
    const lir = longReader._internalReader;
    const lm = Components.utils.waiveXrays(lir._readAloudManager);
    const ldoc = longReader._iframeWindow.document;
    const lwin = longReader._iframeWindow;
    try { Zotero.getMainWindow().restore(); } catch {}
    out.long.voiceBefore = lm.selectedVoiceID ?? null;
    ldoc.getElementById('ztts-player-toggle').click();
    const lVoicesDeadline = Date.now() + 15000;
    while (Date.now() < lVoicesDeadline && (lm._allVoices?.length ?? 0) === 0) await new Promise((r) => setTimeout(r, 200));
    out.long.voicesLoaded = lm._allVoices?.length ?? 0;
    let longVoice = lm.selectedVoiceID;
    if (!longVoice) longVoice = await pickVoice(lm);
    out.long.voicePicked = longVoice;
    const lSdt0 = Date.now();
    lir.startReadAloudAtPosition(0);
    const warmActiveL = Date.now() + 12000;
    while (Date.now() < warmActiveL && !(lm.active && lm.paused === false)) await new Promise((r) => setTimeout(r, 200));
    out.long.warmActive = !!lm.active && lm.paused === false;
    let lsegments = [];
    const lSdtDeadline = lSdt0 + 120000;
    while (Date.now() < lSdtDeadline) {
      lsegments = Components.utils.waiveXrays(Components.utils.waiveXrays(lir._readAloudSegments)?.segments || []);
      if (lsegments.length > 0) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    out.long.sdtWaitMs = lsegments.length > 0 ? Date.now() - lSdt0 : null;
    out.long.totalSegments = lsegments.length;
    out.long.granularity = lm.segmentGranularity ?? null;
    let target = -1;
    for (let i = 0; i < (lsegments.length || 0); i++) {
      const seg = Components.utils.waiveXrays(lsegments[i]);
      const p = seg?.sourcePosition?.pageIndex ?? null;
      if (p !== null && p >= 199) { target = i; break; }
    }
    const targetSeg = target >= 0 ? Components.utils.waiveXrays(lsegments[target]) : null;
    out.long.targetIndex = target;
    out.long.targetText = targetSeg ? String(targetSeg?.text ?? '').slice(0, 100) : null;
    out.long.targetPage = targetSeg?.sourcePosition?.pageIndex != null ? targetSeg.sourcePosition.pageIndex + 1 : null;
    if (target < 0 || !targetSeg?.position) {
      out.long.error = 'no page-200 segment with a position after activation';
      lir.toggleReadAloudPopup(false);
      return JSON.stringify(out, null, 1);
    }
    const targetPos = targetSeg.position;
    if (!lm.paused) lir.toggleReadAloudPaused();
    await new Promise((r) => setTimeout(r, 400));
    out.long.pausedBeforePlay = !!lm.paused;
    lm.repositionTo(target);
    await new Promise((r) => setTimeout(r, 400));
    const lt0 = Date.now();
    let lSource = null, lClock = null;
    try { lir.toggleReadAloudPaused(false); } catch (e) { out.long.playApiError = String(e); }
    await new Promise((r) => setTimeout(r, 300));
    if (lm.paused) { lir.toggleReadAloudPaused(); out.long.playApi = 'no-arg-toggle-fallback'; }
    else out.long.playApi = 'toggleReadAloudPaused(false)';
    const lDeadline = lt0 + 30000;
    while (Date.now() < lDeadline && !(lSource && lClock)) {
      const r = await readSession(longItem.id);
      const now = Date.now();
      if (r.session && r.session.playing === true && r.session.buffering === false && lSource === null) lSource = now;
      if (r.session && typeof r.session.playbackTime === 'number' && r.session.playbackTime > 0 && lClock === null) lClock = now;
      await new Promise((r) => setTimeout(r, 100));
    }
    const lFinal = await readSession(longItem.id);
    out.long.page = 200;
    out.long.switches = { markers: true, notes: true };
    out.long.cacheAudio = false;
    out.long.landedOnTarget = (lFinal.session?.currentIndex ?? -1) === target
      && String(lm.activeSegment?.text ?? '').startsWith('Passage 200');
    out.long.activeText = String(lm.activeSegment?.text ?? '').slice(0, 100);
    out.long.sourceStartMs = lSource !== null ? lSource - lt0 : null;
    out.long.playbackStartMs = lClock !== null ? lClock - lt0 : null;
    out.long.audioState = lFinal.audioState;
    out.long.playbackTime = lFinal.session?.playbackTime ?? null;
    out.long.pdfFootnotes = lFinal.session?.pdfFootnotes ?? null;
    lir.toggleReadAloudPopup(false);
    const lDone = Date.now() + 5000;
    while (Date.now() < lDone && lm.active) await new Promise((r) => setTimeout(r, 200));
    out.pass = out.short.playbackStartMs > 0 && out.long.playbackStartMs > 0
      && out.short.landedOnIndex0 === true && out.long.landedOnTarget === true
      && out.long.targetPage === 200;
  } finally {
    for (const r of (Zotero.Reader._readers || [])) {
      try { r._internalReader.toggleReadAloudPopup(false); } catch (e) {}
    }
    await new Promise((r) => setTimeout(r, 500));
    for (const item of cleanupItems) {
      try { await item.eraseTx(); } catch (e) { out.eraseError = String(e); }
    }
    const remaining = await (async () => {
      const s = new Zotero.Search();
      s.addCondition('title', 'is', 'ZTTS 268');
      return s.search();
    })();
    out.remaining268Items = remaining;
    restoreState();
    out.restored = true;
    out.memoryRestoredUser = Services.prefs.prefHasUserValue(memKey);
    out.cacheRestored = Zotero.Prefs.get('zotero-tts.cacheAudio');
    out.autoplayRestored = Services.prefs.getIntPref('media.autoplay.default', null);
    Zotero.getMainWindow().minimize();
    out.windowState = Zotero.getMainWindow().windowState;
  }
  return JSON.stringify(out, null, 1);
})()
